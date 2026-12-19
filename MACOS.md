# Run on macOS

The launcher uses Docker Desktop for Qdrant, the Python 3.12 virtual environment in `backend/venv`, and the local Node 24 installation in `frontend/.angular/runtime`. You can leave your system Node version unchanged.

## First installation on an Intel Mac

Skip this section if the project is already installed. Install Docker Desktop with Compose, `uv`, and Node.js with `npm`. From the repository root, run these commands in Terminal. The Windows lockfile pins an ONNX Runtime release without an Intel Mac build, so use the compatible package resolver here.

```sh
(
  set -e
  cd backend
  uv venv --python 3.12 venv
  source venv/bin/activate
  uv pip install --only-binary :all: -r requirements.txt 'numpy<2'
  if [ ! -e .env ]; then
    umask 077
    password=$(openssl rand -hex 16)
    printf 'OPENAI_API_KEY=\nADMIN_PASSWORD=%s\n' "$password" > .env
  fi
)
(
  set -e
  cd frontend
  npm install --prefix .angular/runtime node@24
  export PATH="$PWD/.angular/runtime/node_modules/.bin:$PATH"
  npm ci
)
chmod +x run.command
```

## Start the app

1. Open `backend/.env` in a text editor. In Finder, press **Command + Shift + .** to show hidden files. If the file is missing, copy `backend/.env.example` to `backend/.env`.
2. Set `OPENAI_API_KEY` to your OpenAI API key. Keep the generated `ADMIN_PASSWORD` or choose your own password. Save the file and keep it private.
3. Double-click **run.command** in Finder, or run `./run.command` from the project folder in Terminal. Leave the Terminal window open. The launcher starts Docker Desktop if needed, waits for Qdrant and the API, then starts Angular. The first launch may take several minutes while search models download.
4. Open [ResumeLens](http://127.0.0.1:4200/) or [Admin](http://127.0.0.1:4200/admin). Sign in to Admin with the value of `ADMIN_PASSWORD`.

To verify search, follow the [first upload example](README.md#first-upload). Expand **Why this answer** in chat to compare [RAG and local skill lookup](RAG.md).

Press **Control + C** in the launcher window to stop the frontend and backend it started. Qdrant keeps running. To stop it separately, run `docker compose stop qdrant` from the project folder.
