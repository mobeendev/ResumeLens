# ResumeLens

ResumeLens helps recruiters search résumés, check skills and compare candidates against a job description. **Recruiter chat uses retrieval-augmented generation (RAG) for open-ended questions.** Ask what a candidate built, then open a citation to read the evidence.

[Where RAG is used](#where-rag-is-used) · [RAG walkthrough](RAG.md) · [System architecture](#system-architecture) · [Install](#install-and-run) · [First upload](#first-upload) · [Admin](#admin-workspace) · [Tests](#tests)

![ResumeLens comparing skills and displaying résumé evidence](assets/resumelens-demo.gif)

*This illustrated demo uses fictional résumés. It shows a local skill check followed by a RAG question about Docker projects. A fresh installation starts with an empty library.*

## Where RAG is used

| Action | Uses RAG? | How ResumeLens selects evidence |
| --- | --- | --- |
| Ask *“What did Alex build with Docker?”* in chat | **Yes** | [Hybrid search](backend/rag/store.py) finds relevant passages. [Chat](backend/rag/chat.py) gives the best evidence to OpenAI and streams a cited answer. |
| Ask *“Who mentions Git, APIs and Docker?”* | **No** for supported checklists | [Local skill lookup](backend/rag/skill_query.py) checks every readable résumé in scope, including files a ranked search might miss. |
| Upload a résumé | **Prepares the index** | [Document processing](backend/rag/documents.py) extracts text, identifies the candidate’s name and current role when available, and stores searchable passages and vectors in Qdrant. |
| Run AI matching or a comparison in Admin | **No** | [Matching](backend/rag/matching.py) assesses linked résumés directly against job requirements. Python verifies quotes and calculates weighted scores. |

A citation can appear in either chat workflow. Expand **Why this answer** to tell them apart. RAG displays search ranks and reranker scores. A local scan displays **Checked locally** and the files it read.

## How RAG works

![FastAPI routes an open Docker question through retrieval, augmentation and generation, while a Git, API and Docker checklist triggers a local scan](assets/resumelens-rag-workflow.png)

[Open the workflow PNG](assets/resumelens-rag-workflow.png) · [Editable SVG](assets/resumelens-rag-workflow.svg) · [Follow a request through the code](RAG.md)

1. **Retrieve** — Qdrant combines semantic and BM25 keyword search within the selected files and job. A local model reranks up to 20 passages.
2. **Augment** — FastAPI selects up to five results. A short résumé can occupy one place in full. The service groups passages by file and page, numbers them and adds the job context.
3. **Generate** — OpenAI uses the supplied evidence to answer. Choose a numbered source to inspect the passage or open the cited PDF page.

### Why ResumeLens pairs RAG with a full résumé scan

**Top-K retrieval can miss candidates.** Suppose six résumés each mention Git, APIs and Docker. With the [default limit of five results](backend/rag/config.py), at least one résumé will be absent from the evidence sent to the model, even if every file is short enough to include in full. Raising the limit can increase cost and latency while still missing candidates in a larger pool.

When you ask *“Who mentions Git, APIs and Docker?”*, [chat recognizes the checklist](backend/rag/chat.py) before ranked search begins. For supported requests with 2–10 distinct skills, [Python scans every page](backend/rag/skill_query.py) of each readable résumé in scope, flags unreadable files and links each match to its source passage. This lookup makes **no additional OpenAI call**.

The [matching rules](backend/rag/skills.py) count *Web API* as an API mention and distinguish *Git* from *GitHub*. A job title alone stays unverified. A mention tells you where a skill appears. To investigate how the candidate used it, ask a follow-up such as *“What did Alex build with Docker?”*

## System architecture

[Angular](frontend/src/app) sends requests to [FastAPI](backend/main.py). Original files stay in `backend/uploads/`. SQLite stores jobs, categories, document IDs and links. Qdrant stores searchable text, vectors and metadata. See [data and privacy](#data-and-privacy) for what goes to OpenAI.

[Full architecture PNG](resumelens-architecture.png) · [Editable SVG](resumelens-architecture.svg)

<details>
<summary>View the system diagram with upload, chat and admin matching</summary>

![ResumeLens architecture showing Angular, FastAPI, OpenAI, Qdrant, SQLite and original files](resumelens-architecture.png)

</details>

## Install and run

[Windows](#windows-powershell) · [macOS](#macos) · [Linux](#linux-manual-start)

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

1. Sign in to [Admin](http://localhost:4200/admin) with `ADMIN_PASSWORD`. In [Categories](http://localhost:4200/admin/categories), add a category such as *Engineering*.
2. Choose **New job**, enter *Software Engineer* and a description such as *“Build web services. Bring experience with Git, APIs and Docker.”* Select **Create job**.
3. Choose **Upload and link résumés** in the saved job. Each file is linked automatically. For a quick example, save the text below as `alex.txt` and upload it.

   ```text
   Alex Rivera
   Software Engineer
   Skills include Git and Docker.
   Built a Web API for inventory reports and packaged it with Docker.
   ```

4. In [Chat](http://localhost:4200/), select *Software Engineer* and ask *“Who mentions Git, APIs and Docker?”* Select the API cell to verify the Web API passage. Then ask *“What did Alex build with Docker?”* to try RAG. Select the citation and check it against the last line of `alex.txt`.
5. Add another résumé to compare candidates in [Matching](http://localhost:4200/admin/matching). Use [Documents](http://localhost:4200/admin/documents) to manage uploads and check job links.

Uploads support PDF, DOCX, UTF-8 TXT and Markdown (`.md`) up to 20 MB per file. Run OCR on scanned PDFs first. With no candidate boxes checked, chat searches all files in the selected scope.

## Admin workspace

**Upgrading an existing library** — Files indexed before candidate profiles were added remain searchable in chat. If a résumé is missing from Candidates, upload the original again under the same filename in Documents and choose **Replace**. This refreshes its profile and search index, preserves job links and clears any previous shortlist star for that file. Profile extraction and embeddings use OpenAI credits.

[Dashboard](http://localhost:4200/admin/dashboard) shows counts from your library. Choose a job on the chart to edit it, or select the linked or unlinked document count to open a filtered list. Use **⌘ K** on macOS or **Ctrl K** on Windows and Linux to find candidates, jobs or pages.

- [Jobs](http://localhost:4200/admin/jobs) and [Candidates](http://localhost:4200/admin/candidates) open individual records with their own URLs. **Ask in chat** limits the search to that candidate’s résumé.
- Star candidates to add them to [Shortlisted](http://localhost:4200/admin/shortlisted). The list stays in this tab across refreshes until sign-out or tab close.
- Run [AI matching](http://localhost:4200/admin/matching) and open [Compare](http://localhost:4200/admin/compare) for side-by-side evidence. Switching pages reuses the results. Refreshing the app or signing out clears them.
- [Activity](http://localhost:4200/admin/activity) shows recent changes in the current session. [Settings](http://localhost:4200/admin/settings) saves sidebar and dashboard preferences in this browser.

## Data and privacy

Use synthetic or authorized files. Uploads send text to OpenAI for candidate profile extraction and embeddings. For RAG, OpenAI receives the search text for embedding. Chat requests can include recent conversation, the job catalogue with linked filenames, the selected job description and retrieved passages. Job and file filters limit résumé retrieval. They do not hide the catalogue from the model. Admin matching can send full résumé text. OpenAI API usage can incur charges.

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

Run the [chat](frontend/tests/chat.test.mjs) and [admin](frontend/tests/admin.test.mjs) regression tests and production build from the repository root. In PowerShell, use `npm.cmd` in place of `npm`.

```sh
npm --prefix frontend test
npm --prefix frontend run build
```
