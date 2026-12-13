from langchain_openai import OpenAIEmbeddings
from langchain_qdrant import QdrantVectorStore
from qdrant_client import QdrantClient, models

from rag.config import COLLECTION, EMBEDDING_MODEL, EMBEDDING_SIZE, QDRANT_PATH

embeddings = OpenAIEmbeddings(model=EMBEDDING_MODEL)

# Qdrant running inside this process, saving to the qdrant_data/ folder.
client = QdrantClient(path=QDRANT_PATH)

if not client.collection_exists(COLLECTION):
    client.create_collection(
        COLLECTION,
        vectors_config=models.VectorParams(size=EMBEDDING_SIZE, distance=models.Distance.COSINE),
    )

# validate_collection_config=False: otherwise LangChain embeds a test string on
# every start (an OpenAI call) just to check the size we set above.
vector_store = QdrantVectorStore(
    client=client,
    collection_name=COLLECTION,
    embedding=embeddings,
    validate_collection_config=False,
)
