from dotenv import load_dotenv

load_dotenv()  # reads OPENAI_API_KEY from backend/.env into the environment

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

# Uploads
ALLOWED_TYPES = [".pdf", ".docx", ".txt", ".md"]
MAX_UPLOAD_MB = 20

# Retrieval tuning
CHUNK_SIZE = 1000  # characters
CHUNK_OVERLAP = 150  # characters
TOP_K = 5  # chunks sent to the model with each question
# Reranker: the search fetches RERANK_CANDIDATES chunks, then a small cross-encoder (runs
# locally) reads each one together with the question and keeps the best TOP_K.
RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2"
RERANK_CANDIDATES = 20

SYSTEM_PROMPT = (
    "Answer only from the numbered sources. Cite them like [1]. "
    "If the answer isn't in the sources, say so. "
    "Earlier messages only explain what the question means; take facts from the sources."
)

# Chat history: the last HISTORY_TURNS finished exchanges go with each question, each
# answer cut to HISTORY_ANSWER_CHARS. A follow-up is first rewritten with REWRITE_PROMPT
# into a question that makes sense alone, and that is what gets searched.
HISTORY_TURNS = 3
HISTORY_ANSWER_CHARS = 1500
REWRITE_PROMPT = (
    "Rewrite the user's last question so it makes sense without the conversation above. "
    "Keep its meaning and language. If it already makes sense alone, repeat it unchanged. "
    "Reply with the question only."
)

# Suggested next questions, from one extra model call after each answer.
FOLLOWUP_PROMPT = (
    "Suggest up to 3 short follow-up questions the user could ask next, each one answerable "
    "from the numbered sources. One question per line, no numbering, nothing else."
)
