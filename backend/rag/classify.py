from langchain_openai import ChatOpenAI

from rag.config import CHAT_MODEL, CLASSIFY_CHARS, CLASSIFY_PROMPT, DETAIL_CHARS, DOCUMENT_TYPES

# Every choice as one label ("Form / Leave"). The model must pick one of them, so it can't
# invent a type or put a subtype under the wrong type.
LABELS = [
    f"{kind} / {subtype}" if subtype else kind
    for kind, settings in DOCUMENT_TYPES.items()
    for subtype in settings["subtypes"] or [None]
]

# Each detail of every type, and the types that use it (several types can share one).
DETAILS = {}
for kind, settings in DOCUMENT_TYPES.items():
    for detail in settings["details"]:
        DETAILS.setdefault(detail, []).append(kind)


def key(detail):
    return detail.replace(" ", "_")  # JSON schema keys: "current job" → "current_job"


# Strict JSON schema: the reply always has every field, and type is always one of LABELS.
SCHEMA = {
    "title": "document_type",
    "description": "The document's type and the details it states.",
    "type": "object",
    "properties": {
        "type": {"type": "string", "enum": LABELS},
        "suggested_type": {
            "type": "string",
            "description": "Only when type is Other: a short name for this kind of document. Otherwise empty.",
        },
        "details": {
            "type": "object",
            "properties": {
                key(detail): {"type": "string", "description": f"A few words. Only for {', '.join(kinds)}; otherwise empty."}
                for detail, kinds in DETAILS.items()
            },
            "required": [key(detail) for detail in DETAILS],
            "additionalProperties": False,
        },
    },
    "required": ["type", "suggested_type", "details"],
    "additionalProperties": False,
}

llm = ChatOpenAI(model=CHAT_MODEL).with_structured_output(SCHEMA, method="json_schema", strict=True)


def classify(name, text):
    """The file's type, subtype, details and (for Other) a suggested type name."""
    reply = llm.invoke(
        [("system", CLASSIFY_PROMPT), ("human", f"File name: {name}\n\n{text[:CLASSIFY_CHARS]}")]
    )
    kind, _, subtype = reply["type"].partition(" / ")
    details = {}
    for detail in DOCUMENT_TYPES[kind]["details"]:
        value = " ".join(reply["details"].get(key(detail), "").split())  # one line
        if len(value) > DETAIL_CHARS:
            value = value[: DETAIL_CHARS - 1].rstrip() + "\u2026"
        if value:
            details[detail] = value
    suggested = reply["suggested_type"].strip() if kind == "Other" else ""
    return {"type": kind, "subtype": subtype or None, "details": details, "suggested": suggested or None}
