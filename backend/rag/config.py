import os

from dotenv import load_dotenv

load_dotenv()  # reads OPENAI_API_KEY and ADMIN_PASSWORD from backend/.env into the environment

# Upload, delete, type changes and jobs (the /admin page) need this password. Empty: they're refused.
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")

# OpenAI models. Check OpenAI's models page for current names.
CHAT_MODEL = "gpt-5.4-mini"
# CHAT_MODEL's standard prices in US$ per 1M tokens, for the cost shown under each answer.
# From https://developers.openai.com/api/docs/models/gpt-5.4-mini, checked 2026-12-14.
# Update them together with CHAT_MODEL.
PRICES_PER_MILLION = {"input": 0.75, "cached_input": 0.075, "output": 4.50}
EMBEDDING_MODEL = "text-embedding-3-small"
EMBEDDING_SIZE = 1536  # must match EMBEDDING_MODEL (3072 for text-embedding-3-large)
SPARSE_MODEL = "Qdrant/bm25"  # keyword vectors for hybrid search (fastembed, runs locally)

# Qdrant runs in Docker (docker-compose.yml in the repo root: docker compose up -d)
# 127.0.0.1, not localhost: on Windows Python tries IPv6 (::1) first, Docker publishes the port on
# IPv4 only, and every request then waits ~2 s before falling back.
QDRANT_URL = "http://127.0.0.1:6333"

# Storage, relative to backend/
UPLOAD_DIR = "uploads"
COLLECTION = "documents"
DB_PATH = "app.db"  # SQLite: jobs and which résumés are linked to them (rag/jobs.py)

# Jobs (added on /admin): a description longer than this is refused
MAX_JOB_DESCRIPTION_CHARS = 20000

# Uploads
ALLOWED_TYPES = [".pdf", ".docx", ".txt", ".md"]
MAX_UPLOAD_MB = 20

# Document types: each upload gets one, picked by the model from this list (shown in the sidebar
# as groups). "subtypes" splits a type further; "details" are short facts the model copies from
# the text for that type. Keep "Other" last. Changing the list doesn't touch files already
# classified: run classify_documents.py --all to redo them.
DOCUMENT_TYPES = {
    "Resume": {"subtypes": [], "details": ["person", "current job"]},
    "Policy": {"subtypes": [], "details": ["title", "effective date"]},
    "Form": {"subtypes": ["Leave", "Expense", "Other"], "details": ["employee", "dates"]},
    "FAQ": {"subtypes": [], "details": ["topic"]},
    "Bank invoice": {"subtypes": ["Car", "Laptop", "Other"], "details": ["item", "bank", "amount", "date"]},
    "Other": {"subtypes": [], "details": []},
}
CLASSIFY_CHARS = 2000  # how much of the file's opening text the model reads to classify it
DETAIL_CHARS = 80  # a longer detail is cut: the model sometimes copies a whole section
CLASSIFY_PROMPT = (
    "Classify this document from its file name and opening text. Pick the closest type from "
    "the list, or Other if none fits; for Other, suggest a short name for its kind. "
    "Fill in the details the text states for that type, a few words each; leave the rest empty."
)

# Retrieval tuning
CHUNK_SIZE = 1000  # characters
CHUNK_OVERLAP = 150  # characters
TOP_K = 5  # chunks sent to the model with each question
# Reranker: the search fetches RERANK_CANDIDATES chunks, then a small cross-encoder (runs
# locally) reads each one together with the question and keeps the best TOP_K.
RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2"
RERANK_CANDIDATES = 20
# A file of at most WHOLE_FILE_CHUNKS chunks (a résumé, form, invoice: up to ~6,000 characters)
# is sent whole when any of its chunks is picked, and takes one of the TOP_K places.
WHOLE_FILE_CHUNKS = 6

SYSTEM_PROMPT = (
    "Answer from the numbered sources, and for questions about jobs, from the list of jobs in "
    "the system at the end of these instructions. Cite each fact from a source by its number, "
    "like [1]; the job list has no number, so what comes from it gets no citation mark. "
    "Facts about a person or document come only from the numbered sources: if they aren't there, say so. "
    "Each source starts with the file it comes from: its text is about that file's person or "
    "subject, even where the text doesn't name them. "
    "When you list jobs, give each one's category and a one-line summary of its description, "
    "and name only jobs from the list. To say which jobs suit a candidate, compare their "
    "sources with the jobs' descriptions. If a job description is given with the question, "
    "judge the candidates against it. "
    "For résumé questions, check all pages for each person together. List every person meeting "
    "the requested criteria, even if the question uses the singular. Cite each person’s own sources. "
    "Web API and REST APIs both count as APIs. A general API mention does not establish REST. "
    "Do not confuse GitHub or GitFlow with Git. Separate mentions from proof of proficiency. "
    "Earlier messages only explain what the question means; take facts from the sources."
)
# The jobs in the system go after SYSTEM_PROMPT on every question, each description cut to this
# many characters (the picked job's full description also goes with the question). The prompt
# grows with each job added: about 400 tokens per job with a long description.
CATALOGUE_DESCRIPTION_CHARS = 1500

# Chat history: the last HISTORY_TURNS finished exchanges go with each question, each
# answer cut to HISTORY_ANSWER_CHARS. A follow-up is first rewritten with REWRITE_PROMPT
# into a question that makes sense alone, and that is what gets searched.
HISTORY_TURNS = 3
HISTORY_ANSWER_CHARS = 1500
REWRITE_PROMPT = (
    "You rewrite the user's last message into a question for a document search; you never "
    "answer it. Make it make sense without the conversation: replace words like they, their, "
    "him, it, that, each and all with the people or things they refer to, by name. A short "
    "follow-up like \"what about X?\" asks the previous question again about X: write that "
    "question out. Keep what it asks for, including a format such as a table, and keep its "
    "language. If it already makes sense alone, repeat it unchanged. Reply with the question "
    "only, on one line."
)

# Suggested next questions, from one extra model call after each answer.
FOLLOWUP_PROMPT = (
    "Suggest up to 3 short follow-up questions the user could ask next, each one answerable "
    "from the numbered sources or the list of jobs. One question per line, no numbering, nothing else."
)
