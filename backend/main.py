from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from rag import chat, documents

app = FastAPI()


class AskRequest(BaseModel):
    question: str
    documents: list[str] = []
    history: list[dict[str, str]] = []  # earlier exchanges: {"question": ..., "answer": ...}


class TypeRequest(BaseModel):
    name: str
    type: str
    subtype: str | None = None


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/upload")
def upload(file: UploadFile):
    try:
        return documents.add_document(file.filename, file.file.read())
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.get("/api/documents")
def list_documents():
    return documents.list_documents()


@app.get("/api/types")
def list_types():
    return documents.list_types()


@app.put("/api/documents/type")
def set_type(request: TypeRequest):
    try:
        documents.set_type(request.name, request.type, request.subtype)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"changed": True}


@app.get("/api/documents/file")
def document_file(name: str):
    try:
        # No filename=: that would add "Content-Disposition: attachment" and download the
        # file instead of showing it in the preview.
        return FileResponse(documents.document_path(name))
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error))


@app.delete("/api/documents")
def delete_document(name: str):
    try:
        documents.delete_document(name)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"deleted": True}


@app.post("/api/ask")
def ask(request: AskRequest):
    try:
        lines = chat.ask(request.question, request.documents, request.history)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    # One JSON object per line (NDJSON): the sources, then the answer piece by piece.
    return StreamingResponse(lines, media_type="application/x-ndjson")
