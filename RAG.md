# How ResumeLens answers a résumé question

[Project overview](README.md) · [System diagram](resumelens-architecture.png) · [Run the example](README.md#first-upload)

**Retrieval-augmented generation (RAG)** means finding relevant text at question time and supplying it to a model as evidence for its answer. ResumeLens uses this in recruiter chat. The same chat endpoint also handles a local skill checklist. The wording and file selection determine which path runs.

![Two questions about Alex Rivera follow different paths from FastAPI to the original résumé](assets/resumelens-rag-workflow.png)

[Full-size PNG](assets/resumelens-rag-workflow.png) · [Editable SVG](assets/resumelens-rag-workflow.svg)

## See both paths in the app

Upload the [fictional Alex Rivera résumé](README.md#first-upload) and select the *Software Engineer* job in chat. Use the same files for both questions.

| Ask in chat | What to look for |
| --- | --- |
| *What did Alex build with Docker?* | A generated answer should describe the inventory reporting Web API. Open its numbered citation. **Why this answer** shows the passages found, their search ranks, reranker scores and which reached the model. |
| *Who mentions Git, APIs and Docker?* | A skill grid should show Git, Web API and Docker for Alex. Select the API cell to see the exact wording. **Why this answer** shows **Checked locally**. |

The first question asks for an explanation. The second asks which files contain specific terms. A search that keeps only the highest-ranked passages could miss a skill listed on another page. That is why ResumeLens scans the original files for supported checklists.

## Before the question · Build the index

An admin uploads a file through `POST /api/upload`. [Document processing](backend/rag/documents.py) extracts readable text, splits it into overlapping chunks and records the filename, starting offset and PDF page number where available. [Profile extraction](backend/rag/profile.py) uses OpenAI to read the candidate’s name and current role from the opening text when available.

[The vector store](backend/rag/store.py) builds two representations of each chunk. OpenAI embeddings capture meaning. A local BM25 model captures keywords such as tool names. Qdrant stores both alongside the passage and its metadata. The original file stays on disk. [SQLite](backend/rag/jobs.py) records document identity and job links.

## At question time · Follow the request

### 1. Choose the files and the workflow

[Angular](frontend/src/app/api.ts) sends the question, selected filenames, optional job ID and recent conversation to [FastAPI](backend/main.py) at `POST /api/ask`. In [`chat.ask()`](backend/rag/chat.py), a selected job limits retrieval to its linked files. Selecting particular files narrows that set further. Without a job or file selection, search covers the library.

[`skill_query.lookup()`](backend/rag/skill_query.py) runs before query rewriting or embedding. It recognizes a narrow set of requests for 2–10 distinct skills. For a supported request, [local matching rules](backend/rag/skills.py) scan every readable page of each eligible file. The response identifies unreadable files and separates title-only mentions from direct evidence. This path makes no OpenAI request. Questions about projects, alternatives, years of experience or relative strengths continue to the RAG path.

### 2. Retrieve relevant passages

When there is prior conversation, the model first rewrites the follow-up into a standalone search query. Qdrant searches by both meaning and keywords and combines the rankings with reciprocal rank fusion. A local cross-encoder reads the question alongside each of up to 20 results and reorders them by relevance.

### 3. Augment the prompt

The backend fills up to five places in reranked order. A selected file with six or fewer chunks is included in full and uses one place. Each selected chunk from a longer file uses one place. This means **five places can produce more than five passages or citations**.

The backend groups passages by filename and page, restores reading order within each page and assigns source numbers. For Alex, one source contains the sentence “Built a Web API for inventory reports and packaged it with Docker.”

The prompt includes the numbered evidence, question, recent conversation and job context. The job catalogue is separate from the numbered résumé sources. It includes linked filenames and abbreviated job descriptions even when résumé retrieval is filtered. The selected job also supplies its full description.

### 4. Generate and check the answer

OpenAI streams the answer. [FastAPI](backend/main.py) sends newline-delimited JSON to the [chat UI](frontend/src/app/chat/chat.ts). A successful RAG response normally includes `sources`, `debug`, one or more `text` events, suggested `followups` and `stats`.

A possible answer is *“Alex built a Web API for inventory reports and packaged it with Docker [1].”* The number belongs to this answer. Select it to inspect [the evidence](frontend/src/app/chat/evidence.html) and, for PDFs, [the original page](frontend/src/app/preview). Verify that the passage supports the claim. An omitted résumé or missing mention does not establish that a candidate lacks a skill.

## What uses the model outside RAG?

- **Uploading** uses OpenAI for candidate profile extraction and embeddings. This prepares the index for future questions.
- **Admin AI matching and Compare** use `POST /api/admin/jobs/{job_id}/match`. [The evaluator](backend/rag/matching.py) extracts job requirements and reads the linked résumés directly. It checks proposed quotes against the source text, verifies named skills and calculates weighted coverage. The reviewer can inspect the evidence and gaps. There is no ranked passage search in this assessment.
- **Revisiting a comparison** reuses matching results held in [browser memory](frontend/src/app/matching/match-session.ts). Editing weights recalculates the scores locally. Running a fresh assessment uses OpenAI again.

## Defaults and diagnostics

The defaults below come from [`backend/rag/config.py`](backend/rag/config.py).

| Setting | Default |
| --- | --- |
| Text chunk size / overlap | 1,000 / 150 characters |
| Semantic embeddings | `text-embedding-3-small` · 1,536 dimensions |
| Keyword vectors | `Qdrant/bm25` · local |
| Reranker | `Xenova/ms-marco-MiniLM-L-6-v2` · local |
| Retrieved chunks / selected places / whole-file threshold | 20 / 5 / 6 chunks |
| Conversation history | Last 3 exchanges, up to 1,500 characters per prior answer |
| Chat model | `gpt-5.4-mini` |

[Why this answer](frontend/src/app/why/why.html) shows the rewritten query when it differs from the original, search results, timing and estimated chat-model cost. The cost excludes embeddings and earlier upload processing. If a result surprises you, check the file selection, then compare **Search rank**, **Reranker** and **Sent as**. An entry marked **left out** was retrieved but excluded from the answer prompt.
