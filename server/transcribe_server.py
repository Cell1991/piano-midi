from __future__ import annotations

import asyncio
import os
import sys
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

_SERVER_DIR = str(Path(__file__).resolve().parent)
if _SERVER_DIR not in sys.path:
    sys.path.insert(0, _SERVER_DIR)

import song_db  # noqa: E402
import state  # noqa: E402
from native_piano_engine import native_engine  # noqa: E402
from routers import library, native_audio, transcribe  # noqa: E402
from services.pipeline import (  # noqa: E402
    check_dependencies,
    get_fast_piano_model,
    transcribe_piano_waveform,
    transcribe_vocal_melody_waveform,
)
from state import (  # noqa: E402
    JOBS,
    JOBS_LOCK,
    _JOB_TTL_SECONDS,
    _MIDI_UPLOAD_MAX_BYTES,
    _prune_expired_jobs_locked,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    state._NATIVE_SERVER_LOOP = asyncio.get_running_loop()
    native_engine.set_midi_mirror_callback(state._mirror_hw_midi_to_ws)

    # Initialize SQLite Song Library immediately on startup
    try:
        db = song_db.get_library_db()
        print(f"[PiaMid Library] SQLite ready at {db.db_path}")
    except Exception as exc:
        print(f"[PiaMid Library init warning] {exc}")

    # Preload the GPU Piano AI model in background so first transcription starts immediately
    def _warmup():
        try:
            deps = check_dependencies()
            if deps["piano_transcription"]:
                get_fast_piano_model()
        except Exception as exc:
            print(f"[PiaMid AI warmup warning] {exc}")

    threading.Thread(target=_warmup, daemon=True).start()
    try:
        yield
    finally:
        native_engine.stop()
        native_engine.set_midi_mirror_callback(None)
        state._NATIVE_SERVER_LOOP = None


_DEFAULT_CORS_ORIGINS = [
    "http://localhost:5004",
    "http://127.0.0.1:5004",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
_extra_cors_origins = [
    origin.strip()
    for origin in os.environ.get("PIAMID_CORS_ORIGINS", "").split(",")
    if origin.strip()
]
_ALLOWED_CORS_ORIGINS = list(dict.fromkeys([*_DEFAULT_CORS_ORIGINS, *_extra_cors_origins]))

app = FastAPI(title="PiaMid Precision AI Transcription Server", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "X-Song-Title",
        "X-Song-Id",
        "X-Cache-Hit",
        "X-Youtube-Video-Id",
        "X-Youtube-Offset-Ms",
    ],
)

app.include_router(transcribe.router)
app.include_router(library.router)
app.include_router(native_audio.router)

__all__ = [
    "app",
    "JOBS",
    "JOBS_LOCK",
    "_JOB_TTL_SECONDS",
    "_prune_expired_jobs_locked",
    "_MIDI_UPLOAD_MAX_BYTES",
    "native_engine",
    "check_dependencies",
    "transcribe_piano_waveform",
    "transcribe_vocal_melody_waveform",
]

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=5404)
