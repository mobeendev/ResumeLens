import json
import re
import time
import traceback

from fastembed.rerank.cross_encoder import TextCrossEncoder
from langchain_core.documents import Document
from langchain_core.messages import AIMessage, HumanMessage
from langchain_openai import ChatOpenAI
from qdrant_client import models

from rag.config import (
    CHAT_MODEL,
    COLLECTION,
    FOLLOWUP_PROMPT,
    HISTORY_ANSWER_CHARS,
    HISTORY_TURNS,
    PRICES_PER_MILLION,
    RERANK_CANDIDATES,
    RERANK_MODEL,
    REWRITE_PROMPT,
    SYSTEM_PROMPT,
    TOP_K,
    WHOLE_FILE_CHUNKS,
)
from rag.store import client, source_filter, vector_store

# No temperature: some models accept only the default. The prompt keeps answers to the sources.
# stream_usage: without it, a streamed reply reports no token counts.
llm = ChatOpenAI(model=CHAT_MODEL, stream_usage=True)

# Scores how well a chunk answers the question, reading both together (the search only
# compares them separately). Downloaded on first use, then runs locally: no API call.
reranker = TextCrossEncoder(RERANK_MODEL)


def ask(question, names, history=()):
    """Search now, then return a generator of NDJSON lines, in this order:
    {"sources": [...]}, {"debug": {...}} (what the search and reranker did),
    {"text": "..."} pieces of the answer as the model writes them, {"followups": [...]}
    (suggested next questions), {"stats": {...}} (time and tokens). If the model fails
    mid-answer, an {"error": "..."} line replaces the rest.

    Everything that can be refused (a blank question) happens before the generator starts,
    so main.py can still turn it into a 400.
    """
    started = time.perf_counter()
    question = question.strip()
    if not question:
        raise ValueError("Please type a question.")

    timings = {}  # seconds per step, shown in the "Why this answer" panel
    usage = []  # token counts of every model call

    # The last few finished exchanges, as chat messages. Their [n] citations are removed:
    # they pointed at an older list of sources, and the model would reuse the numbers.
    earlier = []
    transcript = []  # the same exchanges as plain text, for the rewrite
    for turn in list(history)[-HISTORY_TURNS:]:
        answer = re.sub(r"\s*\[\d+\]", "", turn["answer"])[:HISTORY_ANSWER_CHARS]
        earlier += [HumanMessage(turn["question"]), AIMessage(answer)]
        transcript.append(f"User: {turn['question']}\nAssistant: {answer}")

    # A follow-up like "which companies did they hit?" finds nothing on its own, so it is
    # rewritten into a complete question first. The first question of a chat skips this.
    # The conversation goes in as text to read, not as chat messages: given those, the model
    # took "in tabular format" as its next turn and answered it with a table, which was then searched.
    search = question
    if earlier:
        step = time.perf_counter()
        conversation = "\n\n".join(transcript)
        reply = llm.invoke(
            [("system", REWRITE_PROMPT), ("human", f"Conversation:\n\n{conversation}\n\nLast message: {question}")]
        )
        usage.append(reply.usage_metadata)
        search = reply.text.strip()
        if not search or "\n" in search:
            # Not one question (it answered after all): search the last question with this one.
            search = f"{history[-1]['question']} {question}"
        timings["rewrite"] = time.perf_counter() - step
        print(f"Follow-up searched as: {search}")

    search_filter = None
    if names:
        search_filter = models.Filter(
            must=[models.FieldCondition(key="metadata.source", match=models.MatchAny(any=names))]
        )

    step = time.perf_counter()  # includes the OpenAI call that embeds the question
    found = vector_store.similarity_search_with_score(search, k=RERANK_CANDIDATES, filter=search_filter)
    timings["search"] = time.perf_counter() - step
    if not found:
        return iter([line(sources=[]), line(text="There are no documents to search. Upload a document first.")])

    step = time.perf_counter()
    scores = list(reranker.rerank(search, [chunk.page_content for chunk, _ in found]))
    timings["rerank"] = time.perf_counter() - step
    # Each candidate: (search rank, search score, reranker score, chunk), best reranker score first.
    ranked = sorted(
        ((rank, search_score, float(score), chunk) for rank, ((chunk, search_score), score) in enumerate(zip(found, scores), start=1)),
        key=lambda candidate: candidate[2],
        reverse=True,
    )
    # The best TOP_K places, in reranker order. A small file (a résumé, form, invoice) is sent
    # whole and takes one place, so its other chunks don't take more. Asked for three résumés'
    # education, the reranker scored all their chunks about the same (about -11): one CV took
    # three places and another person's degrees were left out, and a section split across two
    # chunks (the heading ending one, the degrees in the next) arrived as the heading only.
    # A large file (a long PDF) still goes chunk by chunk.
    chunks = []
    whole = {}  # file name -> all its chunks if it's small, else None
    places = 0
    for *_, chunk in ranked:
        name = chunk.metadata["source"]
        if whole.get(name):
            continue  # already sent whole
        if places == TOP_K:
            break
        places += 1
        if name not in whole:
            whole[name] = whole_file(name)
        chunks += whole[name] or [chunk]

    # Chunks from the same file and page share one number, so each page is cited and shown once.
    # The best-matching page comes first (dicts keep insertion order). Within a page, chunks go
    # back into reading order: in the order the search ranks them, the model mixes up list rows.
    pages = {}
    for chunk in chunks:
        pages.setdefault((chunk.metadata["source"], chunk.metadata.get("page")), []).append(chunk)
    for page_chunks in pages.values():
        # Files indexed before "start" existed get 0, so they keep the search order.
        page_chunks.sort(key=lambda chunk: chunk.metadata.get("start", 0))

    # Sources are built from metadata only. "passages" are the chunks the model read for that
    # source: the preview highlights them on the PDF page, or shows them for other files.
    sources = []
    headings = []  # the line above each source's text for the model: which file it is
    number_of = {}  # (file, start) of each chunk sent -> its source number, for the debug panel
    for number, ((name, page), page_chunks) in enumerate(pages.items(), start=1):
        passages = [chunk.page_content for chunk in page_chunks]
        source = {"number": number, "name": name, "snippet": passages[0][:200], "passages": passages}
        if page is not None:
            source["page"] = page
        sources.append(source)
        headings.append(heading(source, page_chunks[0].metadata))
        number_of.update((place(chunk), number) for chunk in page_chunks)

    debug = {
        "question": question,
        "searched": search if search != question else None,  # the rewritten follow-up
        "candidates": [
            {
                "rank": rank,
                "name": chunk.metadata["source"],
                "page": chunk.metadata.get("page"),
                "search_score": round(search_score, 4),
                "rerank_score": round(rerank_score, 2),
                "source": number_of.get(place(chunk)),  # None: not sent to the model
                "snippet": chunk.page_content[:200],
            }
            for rank, search_score, rerank_score, chunk in ranked
        ],
    }

    numbered = "\n\n".join(
        f"{line}\n" + "\n\n".join(source["passages"]) for line, source in zip(headings, sources)
    )
    messages = [
        ("system", SYSTEM_PROMPT),
        *earlier,
        ("human", f"Sources:\n\n{numbered}\n\nQuestion: {question}"),
    ]

    def stream():
        yield line(sources=sources)
        yield line(debug=debug)

        step = time.perf_counter()
        answer = ""
        try:
            for piece in llm.stream(messages):
                if piece.text:
                    timings.setdefault("first_token", time.perf_counter() - step)
                    answer += piece.text
                    yield line(text=piece.text)
                if piece.usage_metadata:  # arrives on the last piece, which has no text
                    usage.append(piece.usage_metadata)
        except Exception:
            # The response has already started, so this can't become a 500 any more.
            traceback.print_exc()  # the real message, in the backend terminal
            yield line(error="The server hit an error. The backend terminal shows the details.")
            return
        timings["answer"] = time.perf_counter() - step

        # A failure here only loses the suggestions, never the answer that already streamed.
        step = time.perf_counter()
        try:
            reply = llm.invoke([
                ("system", FOLLOWUP_PROMPT),
                ("human", f"Sources:\n\n{numbered}\n\nQuestion: {question}\n\nAnswer: {answer}"),
            ])
            usage.append(reply.usage_metadata)
            followups = [re.sub(r"^[\s\-*•\d.)]+", "", text).strip() for text in reply.text.splitlines()]
            # Only questions: the model sometimes repeats its answer as a line.
            yield line(followups=[text for text in followups if text.endswith("?")][:3])
        except Exception:
            traceback.print_exc()
        timings["followups"] = time.perf_counter() - step

        timings["total"] = time.perf_counter() - started
        yield line(stats={"seconds": {key: round(value, 2) for key, value in timings.items()}, **cost(usage)})

    return stream()


def cost(usage):
    """Tokens of every chat-model call, and their approximate price in US$.
    Leaves out the question's embedding, which costs a tiny fraction of this."""
    tokens = {"input": 0, "cached_input": 0, "output": 0}
    for counts in filter(None, usage):
        cached = (counts.get("input_token_details") or {}).get("cache_read", 0)
        tokens["input"] += counts["input_tokens"] - cached
        tokens["cached_input"] += cached
        tokens["output"] += counts["output_tokens"]
    dollars = sum(tokens[kind] * PRICES_PER_MILLION[kind] for kind in tokens) / 1_000_000
    return {"tokens": tokens, "cost": round(dollars, 6)}


def whole_file(name):
    """All of a file's chunks in reading order, if it has at most WHOLE_FILE_CHUNKS; else None."""
    points, _ = client.scroll(
        COLLECTION, scroll_filter=source_filter(name), limit=WHOLE_FILE_CHUNKS + 1, with_payload=True
    )
    if len(points) > WHOLE_FILE_CHUNKS:
        return None
    chunks = [Document(page_content=p.payload["page_content"], metadata=p.payload["metadata"]) for p in points]
    return sorted(chunks, key=lambda c: (c.metadata.get("page") or 0, c.metadata.get("start", 0)))


def place(chunk):
    """Where a chunk is in its file: the same chunk from the search or from whole_file() matches."""
    return chunk.metadata["source"], chunk.metadata.get("page"), chunk.metadata.get("start")


def heading(source, metadata):
    """
    '[1] From "cv.pdf", page 2. Resume; person: Sohaib Farooq'. Without the file, the model
    guessed whose a passage was: an education section rarely names its person, so three
    résumés' schools went to the wrong names. The type and details are there once the file is
    classified.
    """
    text = f'[{source["number"]}] From "{source["name"]}"'
    if "page" in source:
        text += f", page {source['page']}"
    about = [" / ".join(filter(None, [metadata.get("type"), metadata.get("subtype")]))]
    about += [f"{name}: {value}" for name, value in metadata.get("details", {}).items()]
    about = "; ".join(filter(None, about))
    return f"{text}. {about}" if about else f"{text}."


def line(**fields):
    """One line of the NDJSON stream."""
    return json.dumps(fields) + "\n"
