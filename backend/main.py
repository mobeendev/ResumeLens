from fastapi import FastAPI, HTTPException, UploadFile
from pydantic import BaseModel

from rag import chat, documents

app = FastAPI()


class AskRequest(BaseModel):
    question: str
    documents: list[str] = []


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
        return chat.ask(request.question, request.documents)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
