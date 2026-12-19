"""Extract candidate labels from the opening text of a résumé."""
from langchain_openai import ChatOpenAI

from rag.config import CHAT_MODEL, DETAIL_CHARS, PROFILE_CHARS, PROFILE_PROMPT

SCHEMA = {
    "title": "candidate_profile",
    "type": "object",
    "properties": {
        "person": {"type": "string"},
        "current_job": {"type": "string"},
    },
    "required": ["person", "current_job"],
    "additionalProperties": False,
}

llm = ChatOpenAI(model=CHAT_MODEL).with_structured_output(SCHEMA, method="json_schema", strict=True)


def extract_profile(text):
    """Keep only labels that appear in the résumé. Missing names fall back to filenames in the UI."""
    excerpt = text[:PROFILE_CHARS]
    reply = llm.invoke([("system", PROFILE_PROMPT), ("human", excerpt)])
    source = " ".join(excerpt.split()).casefold()
    details = {}
    for field in ("person", "current_job"):
        value = " ".join(reply[field].split())
        if value and value.casefold() in source:
            if len(value) > DETAIL_CHARS:
                value = value[: DETAIL_CHARS - 1].rstrip() + "…"
            details[field.replace("_", " ")] = value
    return details
