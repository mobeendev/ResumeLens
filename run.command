#!/bin/zsh
# Double-click in Finder or run ./run.command from Terminal.
cd "${0:A:h}" || exit 1
export PATH="$PWD/frontend/.angular/runtime/node_modules/.bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

fail() {
  print -u2 -- "$1"
  if [[ -t 0 ]]; then read -r '?Press Return to close.'; fi
  exit 1
}

listening() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

[[ -x backend/venv/bin/python ]] || fail 'Create the Python environment in backend/venv first.'
[[ -f backend/.env ]] || fail 'Copy backend/.env.example to backend/.env and set OPENAI_API_KEY and ADMIN_PASSWORD.'
backend/venv/bin/python -c 'from dotenv import dotenv_values
import os, sys
key = os.getenv("OPENAI_API_KEY") or dotenv_values("backend/.env").get("OPENAI_API_KEY")
sys.exit(not (key or "").strip())' || fail 'Set OPENAI_API_KEY in backend/.env, save it, then run this launcher again.'

wait_ready() {
  local url=$1 attempts=$2 pid=$3
  for ((i=1; i<=attempts; i++)); do
    [[ -z "$pid" ]] || kill -0 "$pid" 2>/dev/null || return 1
    curl -fsS --max-time 2 "$url" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# Uvicorn reserves its port before it starts listening. Serialize Finder launches.
zmodload zsh/system || fail 'Could not load zsh/system.'
lock=backend/venv/.launcher.lock
touch "$lock" || fail 'Cannot create the launcher lock.'
app_url=http://127.0.0.1:4200
if ! zsystem flock -t 0 "$lock"; then
  echo 'Another launcher is running. Waiting for the app…'
  wait_ready "$app_url/api/health" 420 || fail 'Check the original launcher window.'
  open "$app_url"
  exit $?
fi
if listening 4200 && wait_ready "$app_url/api/health" 1; then
  echo "Already running at $app_url"
  open "$app_url"
  exit $?
fi

command -v docker >/dev/null || fail 'Install Docker Desktop first.'
if ! docker info >/dev/null 2>&1; then
  echo 'Starting Docker Desktop…'
  open -a Docker || fail 'Could not open Docker Desktop.'
  for i in {1..60}; do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
fi
docker compose up -d qdrant || fail 'Could not start Qdrant. Check Docker Desktop.'
wait_ready http://127.0.0.1:6333/readyz 30 || fail 'Qdrant did not become ready.'

# Only stop processes this launcher started. Qdrant persists in Docker.
typeset -a children
cleanup() {
  for pid in "${children[@]}"; do kill "$pid" 2>/dev/null; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

if listening 8000; then
  wait_ready http://127.0.0.1:8000/api/health 1 || fail 'Port 8000 is busy and the API health check failed.'
  echo 'Reusing the running API on port 8000.'
else
  (cd backend && exec venv/bin/python -m uvicorn main:app --reload --port 8000) &
  children+=($!)
  echo 'Waiting for the API. The first launch may download search models.'
  wait_ready http://127.0.0.1:8000/api/health 300 "$!" || fail 'API unavailable. Check the backend output above.'
fi

if listening 4200; then
  echo 'Port 4200 is busy. Skipping frontend startup. Visit http://localhost:4200'
else
  [[ -x frontend/node_modules/.bin/ng ]] || (cd frontend && npm ci) || fail 'Frontend installation failed.'
  (cd frontend && exec node --dns-result-order=ipv4first node_modules/@angular/cli/bin/ng.js serve --open) &
  children+=($!)
fi
if (( ${#children} )); then
  echo 'Press Ctrl+C to stop the services started in this window.'
  while true; do
    for pid in "${children[@]}"; do
      kill -0 "$pid" 2>/dev/null || fail 'A service stopped. Check the output above.'
    done
    sleep 2
  done
fi
