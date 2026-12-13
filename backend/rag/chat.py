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

    numbered = "\n\n".join(f"[{number}] {chunk.page_content}" for number, chunk in enumerate(chunks, start=1))
    reply = llm.invoke([
        ("system", SYSTEM_PROMPT),
        ("human", f"Sources:\n\n{numbered}\n\nQuestion: {question}"),
    ])

    sources = []
    for number, chunk in enumerate(chunks, start=1):
        source = {"number": number, "name": chunk.metadata["source"], "snippet": chunk.page_content[:200]}
        if "page" in chunk.metadata:
            source["page"] = chunk.metadata["page"]
        sources.append(source)

    return {"answer": reply.text, "sources": sources}
