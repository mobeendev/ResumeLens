import json
import re
import traceback

from fastembed.rerank.cross_encoder import TextCrossEncoder
from langchain_core.messages import AIMessage, HumanMessage
from langchain_openai import ChatOpenAI
from qdrant_client import models

from rag.config import (
    CHAT_MODEL,
    HISTORY_ANSWER_CHARS,
    HISTORY_TURNS,
    RERANK_CANDIDATES,
    RERANK_MODEL,
    REWRITE_PROMPT,
    SYSTEM_PROMPT,
    TOP_K,
)
from rag.store import vector_store

# No temperature: some models accept only the default. The prompt keeps answers to the sources.
llm = ChatOpenAI(model=CHAT_MODEL)

# Scores how well a chunk answers the question, reading both together (the search only
# compares them separately). Downloaded on first use, then runs locally: no API call.
reranker = TextCrossEncoder(RERANK_MODEL)


def ask(question, names, history=()):
    """Search now, then return a generator of NDJSON lines: {"sources": [...]} first,
    then {"text": "..."} pieces of the answer as the model writes them, or {"error": "..."}.

    Everything that can be refused (a blank question) happens before the generator starts,
    so main.py can still turn it into a 400.
    """
    question = question.strip()
    if not question:
        raise ValueError("Please type a question.")

    # The last few finished exchanges, as chat messages. Their [n] citations are removed:
    # they pointed at an older list of sources, and the model would reuse the numbers.
    earlier = []
    for turn in list(history)[-HISTORY_TURNS:]:
        earlier.append(HumanMessage(turn["question"]))
        answer = re.sub(r"\s*\[\d+\]", "", turn["answer"])[:HISTORY_ANSWER_CHARS]
        earlier.append(AIMessage(answer))

    # A follow-up like "which companies did they hit?" finds nothing on its own, so it is
    # rewritten into a complete question first. The first question of a chat skips this.
    search = question
    if earlier:
        search = llm.invoke([("system", REWRITE_PROMPT), *earlier, ("human", question)]).text.strip()
        search = search or question
        print(f"Follow-up searched as: {search}")

    search_filter = None
    if names:
        search_filter = models.Filter(
            must=[models.FieldCondition(key="metadata.source", match=models.MatchAny(any=names))]
        )

    chunks = vector_store.similarity_search(search, k=RERANK_CANDIDATES, filter=search_filter)
    if not chunks:
        return iter([line(sources=[]), line(text="There are no documents to search. Upload a document first.")])

    scores = list(reranker.rerank(search, [chunk.page_content for chunk in chunks]))
    ranked = sorted(zip(scores, chunks), key=lambda pair: pair[0], reverse=True)
    chunks = [chunk for _, chunk in ranked[:TOP_K]]

    # Chunks from the same file and page share one number, so each page is cited and shown once.
    # The best-matching page comes first (dicts keep insertion order). Within a page, chunks go
    # back into reading order: in the order the search ranks them, the model mixes up list rows.
    pages = {}
    for chunk in chunks:
        pages.setdefault((chunk.metadata["source"], chunk.metadata.get("page")), []).append(chunk)
    for page_chunks in pages.values():
        # Files indexed before "start" existed get 0, so they keep the search order.
        page_chunks.sort(key=lambda chunk: chunk.metadata.get("start", 0))

    # Sources are built from metadata only. "text" is everything the model read for that
    # source, shown in the preview pane for files the browser can't display.
    sources = []
    for number, ((name, page), page_chunks) in enumerate(pages.items(), start=1):
        text = "\n\n".join(chunk.page_content for chunk in page_chunks)
        source = {"number": number, "name": name, "snippet": text[:200], "text": text}
        if page is not None:
            source["page"] = page
        sources.append(source)

    numbered = "\n\n".join(f"[{source['number']}] {source['text']}" for source in sources)
    messages = [
        ("system", SYSTEM_PROMPT),
        *earlier,
        ("human", f"Sources:\n\n{numbered}\n\nQuestion: {question}"),
    ]

    def stream():
        yield line(sources=sources)
        try:
            for piece in llm.stream(messages):
                if piece.text:
                    yield line(text=piece.text)
        except Exception:
            # The response has already started, so this can't become a 500 any more.
            traceback.print_exc()  # the real message, in the backend terminal
            yield line(error="The server hit an error. The backend terminal shows the details.")

    return stream()


def line(**fields):
    """One line of the NDJSON stream."""
    return json.dumps(fields) + "\n"
