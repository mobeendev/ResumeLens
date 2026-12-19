from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from threading import Lock
from uuid import uuid4

from qdrant_client import models

from langchain_community.document_loaders import Docx2txtLoader, PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter

from rag import jobs
from rag.config import (
    ALLOWED_TYPES,
    CHUNK_OVERLAP,
    CHUNK_SIZE,
    COLLECTION,
    MAX_UPLOAD_MB,
    UPLOAD_DIR,
)
from rag.profile import extract_profile
from rag.store import client, source_filter, vector_store


# Serialize publication and deletion within this API process.
_publish_lock = Lock()


def add_document(name, data, job=None):
    """Index a résumé, save candidate labels and optionally link it to a job."""
    name = Path(name).name  # base name only, so a crafted name can't leave uploads/
    extension = Path(name).suffix.lower()
    if extension not in ALLOWED_TYPES:
        raise ValueError(f"Unsupported file type. Allowed: {', '.join(ALLOWED_TYPES)}")
    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise ValueError(f"File is larger than {MAX_UPLOAD_MB} MB.")
    if job is not None:
        jobs.get_job(job)  # ValueError before any work if the job doesn't exist

    folder = Path(UPLOAD_DIR)
    folder.mkdir(exist_ok=True)
    path = folder / name
    # Same filesystem for atomic replacement. The temporary directory is not a listed file.
    with TemporaryDirectory(dir=folder) as work:
        staged = Path(work) / name
        staged.write_bytes(data)
        pages = load_pages(staged)

        # add_start_index records where each chunk starts on its page (or in its file).
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP, add_start_index=True
        )
        chunks = splitter.split_documents(pages)
        if not chunks:
            raise ValueError("No text found in the file. Scanned PDFs need OCR.")

        # One model call before embedding, so a failure here costs no embeddings.
        details = extract_profile("\n".join(page.page_content for page in pages))
        # Existing chat filters use this marker to distinguish résumés from older uploads.
        profile = {"type": "Resume", "details": details}

        for chunk in chunks:
            # start: lets chat.py put a page's chunks back in reading order.
            metadata = {"source": name, "start": chunk.metadata["start_index"], **profile}
            if extension == ".pdf":
                metadata["page"] = chunk.metadata["page"] + 1  # PyPDFLoader counts from 0
            chunk.metadata = metadata

        # Distinct IDs let us undo even a partially completed batch without
        # deleting the existing version's points or forgetting its job links.
        ids = [str(uuid4()) for _ in chunks]
        with _publish_lock:
            previous = Path(work) / "previous"
            if path.exists():
                copyfile(path, previous)
            try:
                vector_store.add_documents(chunks, ids=ids)
                staged.replace(path)
                try:
                    jobs.register_document(name, job)
                except Exception:
                    if previous.exists():
                        previous.replace(path)
                    else:
                        path.unlink(missing_ok=True)
                    raise
            except Exception:
                client.delete(COLLECTION, points_selector=ids)
                raise

            # Publish succeeded. Never undo the new version on a cleanup failure.
            if previous.exists():
                stale = source_filter(name)
                stale.must_not = [models.HasIdCondition(has_id=ids)]
                client.delete(COLLECTION, points_selector=stale)

    return {"name": name, "chunks": len(chunks), **profile}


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


def list_documents(job=None):
    """Return files with their candidate labels and job links, optionally scoped to one job."""
    folder = Path(UPLOAD_DIR)
    if not folder.exists():
        return []
    names = sorted(file.name for file in folder.iterdir() if file.is_file())
    if job is not None:
        linked = jobs.get_job(job)["documents"]
        names = [name for name in names if name in linked]
    linked_jobs = jobs.jobs_by_document()
    document_ids = jobs.document_ids()
    documents = []
    for name in names:
        points, _ = client.scroll(COLLECTION, scroll_filter=source_filter(name), limit=1, with_payload=True)
        metadata = points[0].payload["metadata"] if points else {}
        # Older indexes can contain non-résumé files. Keep those files accessible
        # without exposing their retired labels or counting them as candidates.
        resume = metadata.get("type") == "Resume"
        details = metadata.get("details", {}) if resume else {}
        documents.append({
            "id": document_ids.get(name),
            "name": name,
            "type": "Resume" if resume else None,
            "details": {k: details[k] for k in ("person", "current job") if details.get(k)},
            "jobs": linked_jobs.get(name, []),
        })
    return documents


def document_path(name):
    """The uploaded file, for the source preview."""
    path = Path(UPLOAD_DIR) / Path(name).name  # base name only, as in add_document
    if not path.is_file():
        raise ValueError(f"{name} isn't uploaded.")
    return path


def delete_document(name):
    """Deletes the file, its chunks and its links to jobs."""
    with _publish_lock:
        remove_stored(name)
        jobs.forget_document(name)


def remove_stored(name):
    """Deletes the file and its chunks (not its job links: a re-upload keeps them)."""
    name = Path(name).name
    # File first: if another program has it open (Windows), nothing has changed yet.
    try:
        (Path(UPLOAD_DIR) / name).unlink(missing_ok=True)
    except PermissionError:
        raise ValueError(f"{name} is open in another program. Close it and try again.")
    client.delete(COLLECTION, points_selector=source_filter(name))
