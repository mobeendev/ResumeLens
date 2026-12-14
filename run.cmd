@echo off
rem Starts Qdrant in Docker (port 6333), then the backend (port 8000) and the frontend (port 4200), each in its own window,
rem then opens http://localhost:4200 once the frontend is ready.
rem Double-click this file, or run .\run.cmd from the repo folder.
rem To stop a part, press Ctrl+C in its window or close the window.
cd /d "%~dp0"

if not exist backend\venv\Scripts\python.exe (
  echo The backend venv is missing. In backend\ run:
  echo   py -3.12 -m venv venv
  echo   venv\Scripts\python.exe -m pip install -r requirements.txt
  pause
  exit /b 1
)
if not exist backend\.env (
  echo backend\.env is missing. Copy backend\.env.example to backend\.env and put your OpenAI key in it.
  pause
  exit /b 1
)

rem Qdrant (the vector database) runs in Docker: docker-compose.yml. It must be up before the backend starts.
where docker >nul 2>nul
if errorlevel 1 (
  echo Docker isn't installed, or this window started before it was. Install Docker Desktop, then open a new window.
  pause
  exit /b 1
)
docker compose up -d qdrant
if errorlevel 1 (
  echo Qdrant didn't start. Open Docker Desktop, wait until it says it's running, then run this again.
  pause
  exit /b 1
)

netstat -ano | findstr /c:":8000 " | findstr LISTENING >nul
if %errorlevel%==0 (
  echo Port 8000 is already in use, so the backend was not started. Is it already running?
) else (
  start "Backend - port 8000" /d backend cmd /k venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
)

netstat -ano | findstr /c:":4200 " | findstr LISTENING >nul
if %errorlevel%==0 (
  echo Port 4200 is already in use, so the frontend was not started. Open http://localhost:4200
) else (
  start "Frontend - port 4200" /d frontend cmd /k "(if not exist node_modules call npm install) & call npm start -- --open"
)
