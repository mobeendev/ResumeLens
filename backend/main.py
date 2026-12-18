import secrets

from fastapi import Depends, FastAPI, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from rag import chat, documents, jobs
from rag.config import ADMIN_PASSWORD

app = FastAPI()


class AskRequest(BaseModel):
    question: str
    documents: list[str] = []
    history: list[dict[str, str]] = []  # earlier exchanges: {"question": ..., "answer": ...}
    job: int | None = None  # the job picked on the main page: search only its résumés


class TypeRequest(BaseModel):
    name: str
    type: str
    subtype: str | None = None


class CategoryRequest(BaseModel):
    name: str


class JobRequest(BaseModel):
    category_id: int
    title: str
    description: str


class JobDocumentsRequest(BaseModel):
    names: list[str]


def admin(x_admin_password: str = Header(default="")):
    """Routes that change documents or jobs need the X-Admin-Password header (the /admin page)."""
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=503, detail="Set ADMIN_PASSWORD in backend/.env, then restart the backend.")
    # compare_digest: the time taken doesn't reveal how much of a guess was right
    if not secrets.compare_digest(x_admin_password.encode(), ADMIN_PASSWORD.encode()):
        raise HTTPException(status_code=401, detail="Wrong admin password.")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/admin/check", dependencies=[Depends(admin)])
def admin_check():
    return {"ok": True}


@app.post("/api/upload", dependencies=[Depends(admin)])
def upload(file: UploadFile, job: int | None = Form(None)):
    try:
        return documents.add_document(file.filename, file.file.read(), job)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.get("/api/documents")
def list_documents(job: int | None = None):
    try:
        return documents.list_documents(job)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error))


@app.get("/api/types")
def list_types():
    return documents.list_types()


@app.put("/api/documents/type", dependencies=[Depends(admin)])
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


@app.delete("/api/documents", dependencies=[Depends(admin)])
def delete_document(name: str):
    try:
        documents.delete_document(name)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"deleted": True}


@app.get("/api/categories")
def list_categories():
    return jobs.list_categories()


@app.post("/api/categories", dependencies=[Depends(admin)])
def add_category(request: CategoryRequest):
    try:
        return jobs.add_category(request.name)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.put("/api/categories/{category_id}", dependencies=[Depends(admin)])
def rename_category(category_id: int, request: CategoryRequest):
    try:
        jobs.rename_category(category_id, request.name)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"changed": True}


@app.delete("/api/categories/{category_id}", dependencies=[Depends(admin)])
def delete_category(category_id: int):
    try:
        jobs.delete_category(category_id)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"deleted": True}


@app.get("/api/jobs")
def list_jobs():
    return jobs.list_jobs()


@app.get("/api/jobs/{job_id}")
def get_job(job_id: int):
    try:
        return jobs.get_job(job_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error))


@app.post("/api/jobs", dependencies=[Depends(admin)])
def add_job(request: JobRequest):
    try:
        return jobs.add_job(request.category_id, request.title, request.description)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.put("/api/jobs/{job_id}", dependencies=[Depends(admin)])
def update_job(job_id: int, request: JobRequest):
    try:
        return jobs.update_job(job_id, request.category_id, request.title, request.description)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.delete("/api/jobs/{job_id}", dependencies=[Depends(admin)])
def delete_job(job_id: int):
    try:
        jobs.delete_job(job_id)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    return {"deleted": True}


@app.put("/api/jobs/{job_id}/documents", dependencies=[Depends(admin)])
def set_job_documents(job_id: int, request: JobDocumentsRequest):
    try:
        return jobs.set_job_documents(job_id, request.names)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.post("/api/ask")
def ask(request: AskRequest):
    try:
        lines = chat.ask(request.question, request.documents, request.history, request.job)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    # One JSON object per line (NDJSON): the sources, then the answer piece by piece.
    return StreamingResponse(lines, media_type="application/x-ndjson")


class MatchWeights(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    skills: int = Field(ge=0, le=100)
    experience: int = Field(ge=0, le=100)
    education: int = Field(ge=0, le=100)

    @model_validator(mode="after")
    def check_total(self):
        if self.skills + self.experience + self.education != 100:
            raise ValueError("Weights must add up to 100%.")
        return self


class MatchRequest(BaseModel):
    weights: MatchWeights


@app.post("/api/admin/jobs/{job_id}/match", dependencies=[Depends(admin)])
def match_job(job_id: int, request: MatchRequest):
    from rag.matching import evaluate

    try:
        return evaluate(job_id, request.weights.model_dump())
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail="Could not evaluate the job. Check model access and retry.") from error
