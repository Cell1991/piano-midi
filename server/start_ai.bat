@echo off
cd /d "%~dp0\.."
echo ============================================
echo  AetherKeys YouTube-to-MIDI AI Server (5404)
echo ============================================

if not exist "server\.venv" (
  echo Creating Python virtual environment...
  python -m venv server\.venv
)

call server\.venv\Scripts\activate.bat

python -c "import basic_pitch, yt_dlp, fastapi, uvicorn" 2>nul
if errorlevel 1 (
  echo Installing AI transcription dependencies ^(first time only^)...
  pip install -r server\requirements.txt
)

echo Starting AI Server at http://127.0.0.1:5404 ...
python server\transcribe_server.py
pause
