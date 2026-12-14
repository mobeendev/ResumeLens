from dotenv import load_dotenv

load_dotenv()  # reads OPENAI_API_KEY from backend/.env into the environment

# OpenAI models. Check OpenAI's models page for current names.
CHAT_MODEL = "gpt-5.4-mini"
EMBEDDING_MODEL = "text-embedding-3-small"
EMBEDDING_SIZE = 1536  # must match EMBEDDING_MODEL (3072 for text-embedding-3-large)
SPARSE_MODEL = "Qdrant/bm25"  # keyword vectors for hybrid search (fastembed, runs locally)

# Storage, relative to backend/
UPLOAD_DIR = "uploads"
QDRANT_PATH = "qdrant_data"
COLLECTION = "documents"

# Uploads
ALLOWED_TYPES = [".pdf", ".docx", ".txt", ".md"]
MAX_UPLOAD_MB = 20

# Retrieval tuning
CHUNK_SIZE = 1000  # characters
CHUNK_OVERLAP = 150  # characters
TOP_K = 5  # chunks sent to the model with each question

SYSTEM_PROMPT = (
    "Answer only from the numbered sources. Cite them like [1]. "
    "If the answer isn't in the sources, say so."
)
