from pathlib import Path

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from qdrant_client import models

from rag.classify import classify
from rag.config import (
    ALLOWED_TYPES,
    CHUNK_OVERLAP,
    CHUNK_SIZE,
    COLLECTION,
    DOCUMENT_TYPES,
    MAX_UPLOAD_MB,
    UPLOAD_DIR,
)
from rag.store import client, vector_store


def add_document(name, data):
    name = Path(name).name  # base name only, so a crafted name can't leave uploads/
    extension = Path(name).suffix.lower()
    if extension not in ALLOWED_TYPES:
        raise ValueError(f"Unsupported file type. Allowed: {', '.join(ALLOWED_TYPES)}")
    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise ValueError(f"File is larger than {MAX_UPLOAD_MB} MB.")

    delete_document(name)  # clear any older version
    Path(UPLOAD_DIR).mkdir(exist_ok=True)
    path = Path(UPLOAD_DIR) / name
    path.write_bytes(data)

    try:
        pages = load_pages(path)

        # add_start_index records where each chunk starts on its page (or in its file).
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP, add_start_index=True
        )
        chunks = splitter.split_documents(pages)
        if not chunks:
            raise ValueError("No text found in the file. Scanned PDFs need OCR.")

        # One model call before embedding, so a failure here costs no embeddings.
        kind = classify(name, "\n".join(page.page_content for page in pages))

        for chunk in chunks:
            # start: lets chat.py put a page's chunks back in reading order.
            # Every chunk carries the file's type, so a search filter could use it later.
            metadata = {"source": name, "start": chunk.metadata["start_index"], **kind}
            if extension == ".pdf":
                metadata["page"] = chunk.metadata["page"] + 1  # PyPDFLoader counts from 0
            chunk.metadata = metadata

        vector_store.add_documents(chunks)
    except Exception:
        delete_document(name)  # don't leave a file in uploads/ with no chunks behind it
        raise

    return {"name": name, "chunks": len(chunks), **kind}


def load_pages(path):
    """The file's text as LangChain documents: one per PDF page, one for any other file."""
    extension = path.suffix.lower()
    if extension == ".pdf":
        loader = PyPDFLoader(str(path))
    elif extension == ".docx":
        loader = Docx2txtLoader(str(path))
    else:
        loader = TextLoader(str(path), encoding="utf-8")
    return loader.load()


def source_filter(name):
    """Matches every chunk of one file."""
    return models.Filter(
        must=[models.FieldCondition(key="metadata.source", match=models.MatchValue(value=name))]
    )


def list_documents():
    """Each uploaded file with its type, read from one of its chunks (type None if not classified)."""
    folder = Path(UPLOAD_DIR)
    if not folder.exists():
        return []
    documents = []
    for name in sorted(file.name for file in folder.iterdir() if file.is_file()):
        points, _ = client.scroll(COLLECTION, scroll_filter=source_filter(name), limit=1, with_payload=True)
        metadata = points[0].payload["metadata"] if points else {}
        documents.append({
            "name": name,
            "type": metadata.get("type"),
            "subtype": metadata.get("subtype"),
            "details": metadata.get("details", {}),
            "suggested": metadata.get("suggested"),
        })
    return documents


def list_types():
    """Each type and its subtypes, for the sidebar's groups and its change-type list."""
    return {kind: settings["subtypes"] for kind, settings in DOCUMENT_TYPES.items()}


def set_type(name, kind, subtype=None):
    """Correct a file's type by hand. Changes only the stored type, so nothing is re-embedded."""
    name = document_path(name).name  # ValueError if it isn't uploaded
    if kind not in DOCUMENT_TYPES:
        raise ValueError(f"Unknown type: {kind}")
    subtypes = DOCUMENT_TYPES[kind]["subtypes"]
    if (subtype or subtypes) and subtype not in subtypes:
        raise ValueError(f"{kind} has no subtype {subtype}." if subtype else f"Pick a subtype of {kind}.")
    # key="metadata" sets these fields inside each chunk's metadata and keeps the others.
    # The details stay: they're facts from the text whatever the type.
    client.set_payload(
        COLLECTION,
        payload={"type": kind, "subtype": subtype, "suggested": None},
        points=source_filter(name),
        key="metadata",
    )


def reclassify(name):
    """Classify an uploaded file again from its text and store the result on its chunks."""
    path = document_path(name)
    kind = classify(path.name, "\n".join(page.page_content for page in load_pages(path)))
    client.set_payload(COLLECTION, payload=kind, points=source_filter(path.name), key="metadata")
    return kind


def document_path(name):
    """The uploaded file, for the source preview."""
    path = Path(UPLOAD_DIR) / Path(name).name  # base name only, as in add_document
    if not path.is_file():
        raise ValueError(f"{name} isn't uploaded.")
    return path


def delete_document(name):
    name = Path(name).name
    # File first: if another program has it open (Windows), nothing has changed yet.
    try:
        (Path(UPLOAD_DIR) / name).unlink(missing_ok=True)
    except PermissionError:
        raise ValueError(f"{name} is open in another program. Close it and try again.")
    client.delete(COLLECTION, points_selector=source_filter(name))
