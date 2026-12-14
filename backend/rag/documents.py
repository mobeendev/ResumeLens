from pathlib import Path

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from qdrant_client import models

from rag.config import ALLOWED_TYPES, CHUNK_OVERLAP, CHUNK_SIZE, COLLECTION, MAX_UPLOAD_MB, UPLOAD_DIR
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
        if extension == ".pdf":
            loader = PyPDFLoader(str(path))
        elif extension == ".docx":
            loader = Docx2txtLoader(str(path))
        else:
            loader = TextLoader(str(path), encoding="utf-8")
        pages = loader.load()

        # add_start_index records where each chunk starts on its page (or in its file).
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP, add_start_index=True
        )
        chunks = splitter.split_documents(pages)
        if not chunks:
            raise ValueError("No text found in the file. Scanned PDFs need OCR.")

        for chunk in chunks:
            # start: lets chat.py put a page's chunks back in reading order
            metadata = {"source": name, "start": chunk.metadata["start_index"]}
            if extension == ".pdf":
                metadata["page"] = chunk.metadata["page"] + 1  # PyPDFLoader counts from 0
            chunk.metadata = metadata

        vector_store.add_documents(chunks)
    except Exception:
        delete_document(name)  # don't leave a file in uploads/ with no chunks behind it
        raise

    return {"name": name, "chunks": len(chunks)}


def list_documents():
    folder = Path(UPLOAD_DIR)
    if not folder.exists():
        return []
    return sorted(file.name for file in folder.iterdir() if file.is_file())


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
    client.delete(
        COLLECTION,
        points_selector=models.Filter(
            must=[models.FieldCondition(key="metadata.source", match=models.MatchValue(value=name))]
        ),
    )
