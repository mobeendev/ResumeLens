from langchain_openai import OpenAIEmbeddings
from langchain_qdrant import FastEmbedSparse, QdrantVectorStore, RetrievalMode
from qdrant_client import QdrantClient, models

from rag.config import COLLECTION, EMBEDDING_MODEL, EMBEDDING_SIZE, QDRANT_URL, SPARSE_MODEL

embeddings = OpenAIEmbeddings(model=EMBEDDING_MODEL)

# Keyword (BM25) vectors, computed locally by fastembed: no API call. They catch exact
# names, codes and reference lines that the meaning-based embeddings rank too low.
sparse_embeddings = FastEmbedSparse(model_name=SPARSE_MODEL)

def source_filter(name):
    """Matches every chunk of one file."""
    return models.Filter(
        must=[models.FieldCondition(key="metadata.source", match=models.MatchValue(value=name))]
    )


# The Qdrant server in Docker. Its dashboard is at http://localhost:6333/dashboard.
client = QdrantClient(url=QDRANT_URL)

try:
    exists = client.collection_exists(COLLECTION)
except Exception as error:
    raise RuntimeError(
        f"Can't reach Qdrant at {QDRANT_URL}. Start Docker Desktop, then run "
        "'docker compose up -d' in the repo folder."
    ) from error

if not exists:
    client.create_collection(
        COLLECTION,
        vectors_config=models.VectorParams(size=EMBEDDING_SIZE, distance=models.Distance.COSINE),
        # IDF: Qdrant weighs each word by how rare it is across all chunks (the BM25 part
        # that makes "DeepSeek-R1" count for more than "paper"). The name is LangChain's default.
        sparse_vectors_config={
            "langchain-sparse": models.SparseVectorParams(modifier=models.Modifier.IDF)
        },
    )
    # Every search filter and delete matches on the file name; an index keeps those fast.
    client.create_payload_index(COLLECTION, "metadata.source", field_schema=models.PayloadSchemaType.KEYWORD)

# HYBRID: each search runs the embedding search and the keyword search, then merges the
# two rankings (reciprocal rank fusion), so a chunk ranked high by either one comes up.
# validate_collection_config=False: otherwise LangChain embeds a test string on
# every start (an OpenAI call) just to check the size we set above.
vector_store = QdrantVectorStore(
    client=client,
    collection_name=COLLECTION,
    embedding=embeddings,
    sparse_embedding=sparse_embeddings,
    retrieval_mode=RetrievalMode.HYBRID,
    validate_collection_config=False,
)
