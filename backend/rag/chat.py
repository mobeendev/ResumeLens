from langchain_openai import ChatOpenAI
from qdrant_client import models

from rag.config import CHAT_MODEL, SYSTEM_PROMPT, TOP_K
from rag.store import vector_store

# No temperature: some models accept only the default. The prompt keeps answers to the sources.
llm = ChatOpenAI(model=CHAT_MODEL)


def ask(question, names):
    question = question.strip()
    if not question:
        raise ValueError("Please type a question.")

    search_filter = None
    if names:
        search_filter = models.Filter(
            must=[models.FieldCondition(key="metadata.source", match=models.MatchAny(any=names))]
        )

    chunks = vector_store.similarity_search(question, k=TOP_K, filter=search_filter)
    if not chunks:
        return {"answer": "There are no documents to search. Upload a document first.", "sources": []}

    # Chunks from the same file and page share one number, so each page is cited and shown once.
    # The best-matching page comes first (dicts keep insertion order). Within a page, chunks go
    # back into reading order: in the order the search ranks them, the model mixes up list rows.
    pages = {}
    for chunk in chunks:
        pages.setdefault((chunk.metadata["source"], chunk.metadata.get("page")), []).append(chunk)
    for page_chunks in pages.values():
        # Files indexed before "start" existed get 0, so they keep the search order.
        page_chunks.sort(key=lambda chunk: chunk.metadata.get("start", 0))

    numbered = "\n\n".join(
        f"[{number}] " + "\n\n".join(chunk.page_content for chunk in page_chunks)
        for number, page_chunks in enumerate(pages.values(), start=1)
    )
    reply = llm.invoke([
        ("system", SYSTEM_PROMPT),
        ("human", f"Sources:\n\n{numbered}\n\nQuestion: {question}"),
    ])

    sources = []
    for number, ((name, page), page_chunks) in enumerate(pages.items(), start=1):
        source = {"number": number, "name": name, "snippet": page_chunks[0].page_content[:200]}
        if page is not None:
            source["page"] = page
        sources.append(source)

    return {"answer": reply.text, "sources": sources}
