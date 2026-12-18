# ResumeLens

ResumeLens uses **retrieval-augmented generation (RAG) for open-ended résumé questions**. Ask which projects demonstrate a skill, then click a citation to check the candidate’s own words. For an explicit list of skills, ResumeLens scans every readable résumé in scope so a lower search rank cannot hide a match.

![ResumeLens comparing skills and displaying résumé evidence](assets/resumelens-demo.gif)

*This illustrated walkthrough uses fictional résumés. It shows a local skill check followed by a RAG question about Docker projects. A fresh installation starts with an empty library.*

[How RAG works](#how-rag-works) · [Windows](#windows-powershell) · [macOS](#macos) · [Linux](#linux-manual-start) · [First upload](#first-upload) · [Tests](#tests)

## How RAG works

Ask *“Which projects show Docker experience?”* in recruiter chat. Angular sends the question, selected files, job and relevant conversation history to FastAPI at `POST /api/ask`.

![Upload, indexing, retrieval and answer generation in ResumeLens](resumelens-architecture.png)

[Full-size PNG](resumelens-architecture.png) · [Editable SVG](resumelens-architecture.svg) · [Animated demo](assets/resumelens-demo.gif)

1. **Retrieve.** [The chat service](backend/rag/chat.py) rewrites follow-ups when needed and limits the search to the chosen files. Qdrant combines semantic and keyword search. A local model reranks up to 20 passages.
2. **Augment.** The service takes up to five results, including short files in full. It groups passages by file and page, numbers the sources and adds the job context to the prompt.
3. **Generate.** OpenAI writes the answer using those sources. [FastAPI](backend/main.py) streams the response to the [chat workspace](frontend/src/app/chat/chat.ts). Expand **Why this answer** to see which passages reached the model and the estimated cost.

**How files become searchable.** At upload, [document processing](backend/rag/documents.py) extracts text, records PDF page numbers and splits text into overlapping chunks. [The vector store](backend/rag/store.py) saves these in Qdrant with OpenAI embeddings for meaning and locally computed BM25 vectors for keywords. The [retrieval settings](backend/rag/config.py) control chunk size, overlap, search limits and conversation history.

### Which features work without RAG?

- **Local skill lookup** answers questions such as *“Who mentions Git, APIs and Docker?”* For [supported lists of 2–10 skills](backend/rag/skill_query.py), it checks every readable page of each résumé in scope without a new model call. Select a cell to see its source. The [matching rules](backend/rag/skills.py) recognize Web API as an API mention and keep Git distinct from GitHub. A job title alone stays unverified.
- **Admin matching** compares linked résumés against the job description. [The scoring code](backend/rag/matching.py) uses a model to extract requirements and assess evidence, checks quotes against the file and computes weighted coverage for skills, experience and education. Review the evidence and unknowns before making any hiring decision.

## Install and run

Install Git, Docker with Compose v2 and Node.js 24.x (24.15 or later) with npm. Start Docker Desktop on Windows or macOS. Clone the branch and run the setup for your operating system from the repository root.

```sh
git clone --branch admin-jobs https://github.com/mobeendev/learning-rag-demo.git
cd learning-rag-demo
```

Each setup copies [the environment template](backend/.env.example) if needed. In `backend/.env`, set `OPENAI_API_KEY` to a key with access to `gpt-5.4-mini` and `text-embedding-3-small`. Choose a separate, strong `ADMIN_PASSWORD` for Admin. Restart the backend after changing either value.

### Windows PowerShell

Install Python 3.12 with the Python launcher.

```powershell
py -3.12 -m venv backend\venv
.\backend\venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
if (-not (Test-Path backend\.env)) {
    Copy-Item backend\.env.example backend\.env
}
notepad.exe backend\.env
```

Save both values. Double-click [run.cmd](run.cmd) or run the following in PowerShell.

```powershell
.\run.cmd
```

The launcher starts Qdrant and opens separate backend and frontend windows. Keep them open while using the app.

### macOS

Install `uv` to provision Python 3.12. On Apple silicon and Intel Macs, let the package resolver choose compatible wheels. The NumPy limit below keeps the Intel Mac setup compatible with ONNX Runtime.

```sh
uv venv --python 3.12 backend/venv
uv pip install --python backend/venv/bin/python --only-binary :all: -r backend/requirements.txt 'numpy<2'
npm --prefix frontend ci
cp -n backend/.env.example backend/.env
chmod +x run.command
open -e backend/.env
```

Save both values as plain text. Run [run.command](run.command) from Terminal. For a Finder launch with a version-managed Node installation, follow the [project-local Node setup](MACOS.md).

```sh
./run.command
```

The launcher waits for Qdrant and the API before starting Angular. Leave its Terminal window open.

### Linux manual start

Install Python 3.12 with `venv` support and start Docker Engine. In the first terminal, prepare the app and start Qdrant.

```sh
python3.12 -m venv backend/venv
backend/venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
cp -n backend/.env.example backend/.env
docker compose up -d qdrant
```

Edit `backend/.env` and save both values. Once [Qdrant is ready](http://127.0.0.1:6333/readyz), start the API in the same terminal.

```sh
cd backend
venv/bin/python -m uvicorn main:app --reload --port 8000
```

Start Angular from the repository root in a second terminal.

```sh
NODE_OPTIONS=--dns-result-order=ipv4first npm --prefix frontend start
```

### Check the services

Open [ResumeLens](http://localhost:4200/) and [Admin](http://localhost:4200/admin). The first start can take a few minutes while local search models download. If the app cannot connect, check [API health](http://127.0.0.1:8000/api/health) directly and [through Angular](http://localhost:4200/api/health). Both should return `{"status":"ok"}`. If a port is busy, check for an existing instance before launching another.

Press **Ctrl+C** in the launcher or server windows to stop development servers. Run `docker compose stop qdrant` from the repository root to stop the database while keeping its volume.

## First upload

1. Sign in to [Admin](http://localhost:4200/admin) with `ADMIN_PASSWORD`. In [Jobs](http://localhost:4200/admin/jobs), add a category such as *Engineering*.
2. Choose **New job**, enter *Software Engineer* and a description such as *“Build web services. Bring experience with Git, APIs and Docker.”* Select **Add job**.
3. Choose **Upload new résumés** in the saved job. Each file is linked automatically. For a quick example, save the text below as `alex.txt` and upload it.

   ```text
   Alex Rivera
   Software Engineer
   Skills include Git and Docker.
   Built a Web API for inventory reports and packaged it with Docker.
   ```

4. In [Chat](http://localhost:4200/), select *Software Engineer* and ask *“Who mentions Git, APIs and Docker?”* Select the API cell to verify the Web API passage. Then ask *“What did Alex build?”* to try RAG.
5. Add another résumé to compare candidates in [Matching](http://localhost:4200/admin/matching). Use [Documents](http://localhost:4200/admin/documents) to manage uploads and review classifications.

Uploads support PDF, DOCX, UTF-8 TXT and Markdown (`.md`) up to 20 MB per file. Run OCR on scanned PDFs first. With no candidate boxes checked, chat searches all files in the selected scope.

## Data and privacy

Use synthetic or authorized files. Uploads send text to OpenAI for classification and embeddings. Generated answers can include questions, recent conversation, job descriptions and retrieved passages in model requests. Admin matching can send full résumé text. OpenAI API usage can incur charges.

The [admin password](backend/main.py) protects changes and matching. Anyone with access to the running app can ask questions, read jobs and download files. Keep this demo on a trusted machine. Keep `backend/.env`, original files in `backend/uploads/`, the SQLite job database in `backend/app.db` and the [Qdrant volume](docker-compose.yml) private.

## Tests

Run the backend unit tests from the repository root with the installed environment. They use temporary data and mocked model calls.

**Windows PowerShell**

```powershell
Push-Location backend
.\venv\Scripts\python.exe -m unittest discover -s tests -v
Pop-Location
```

**macOS and Linux**

```sh
(cd backend && venv/bin/python -m unittest discover -s tests -v)
```

Run the [chat regression tests](frontend/tests/chat.test.mjs) and production build from the repository root. In PowerShell, use `npm.cmd` in place of `npm`.

```sh
npm --prefix frontend run test:chat
npm --prefix frontend run build
```
