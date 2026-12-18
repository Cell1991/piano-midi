from __future__ import annotations

import asyncio
import re
import threading
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import HTTPException, UploadFile, WebSocket
from pydantic import BaseModel

AI_ENGINE_VERSION = "ensemble_v6"
VOCAL_ENGINE_VERSION = "fcpe_vocal_v2"

YOUTUBE_URL_RE = re.compile(
    r"^https?://(www\.|m\.|music\.)?(youtube\.com|youtu\.be)/.+$", re.IGNORECASE
)

PIANO_CKPT_URL = (
    "https://zenodo.org/record/4034264/files/CRNN_note_F1%3D0.9677_pedal_F1%3D0.9186.pth?download=1"
)

# In-memory job tracker for real-time progress %
JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()
_JOB_TTL_SECONDS = 30 * 60
_GPU_JOB_SEM = threading.Semaphore(1)

# GPU model cache (loaded once, reused across requests for 0ms startup overhead)
_MODEL_LOCK = threading.Lock()
_CACHED_PIANO_MODEL = None
_CACHED_FCPE_MODEL = None
_CACHED_BEAT_THIS_MODEL = None
_CACHED_DEMUCS_NAME: str | None = None
_CACHED_DEMUCS_MODEL = None
_CACHED_BASIC_PITCH_MODEL = None

AiMode = Literal["piano_vocal", "piano_band", "solo_piano", "vocal_melody"]
AiQuality = Literal["ultra", "fast"]
DereverbMode = Literal["auto", "on", "off"]


class YoutubeRequest(BaseModel):
    url: str
    isolate_piano: bool = False
    mode: AiMode | None = None
    force_retranscribe: bool = False
    quality: AiQuality = "ultra"
    dereverb: DereverbMode = "auto"


class SongUpdateRequest(BaseModel):
    title: str | None = None
    artist: str | None = None
    bpm_override: float | None = None
    key_override: str | None = None
    youtube_offset_ms: int | None = None
    is_favorite: bool | None = None
    memo: str | None = None
    tags: list[str] | None = None


class BookmarkCreateRequest(BaseModel):
    label: str
    start_measure: int
    end_measure: int
    tempo_pct: int = 100


class NativeAudioStartRequest(BaseModel):
    monitor_device_id: int | None = None
    jam_device_id: int | None = None
    wasapi_exclusive: bool = False
    midi_port: str = "all"
    midi_out_port: str | None = None
    blocksize: int = 128
    volume: float | None = None
    jam_volume: float | None = None
    reverb_mix: float | None = None
    jam_reverb: bool | None = None
    jam_muted: bool | None = None
    preset: str | None = None
    voicing: str | None = None
    acoustic_space: str | None = None
    sf2_path: str | None = None
    sfz_path: str | None = None
    vst3_path: str | None = None


class NativeAudioParamsRequest(BaseModel):
    volume: float | None = None
    jam_volume: float | None = None
    reverb_mix: float | None = None
    jam_reverb: bool | None = None
    jam_muted: bool | None = None
    voicing: str | None = None
    acoustic_space: str | None = None
    midi_out_port: str | None = None


class NativeSfzLoadRequest(BaseModel):
    path: str


class NativeSfzInstallRequest(BaseModel):
    catalog_id: str


class NativeVst3LoadRequest(BaseModel):
    path: str


class NativeVst3ParamRequest(BaseModel):
    name: str
    value: float


_NATIVE_WS_CLIENTS: set[WebSocket] = set()
_NATIVE_SERVER_LOOP: asyncio.AbstractEventLoop | None = None


async def _broadcast_native_ws(payload: dict[str, Any]) -> None:
    if not _NATIVE_WS_CLIENTS:
        return
    dead: list[WebSocket] = []
    for ws in list(_NATIVE_WS_CLIENTS):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _NATIVE_WS_CLIENTS.discard(ws)


def _mirror_hw_midi_to_ws(payload: dict[str, Any]) -> None:
    loop = _NATIVE_SERVER_LOOP
    if loop is not None and _NATIVE_WS_CLIENTS:
        try:
            loop.call_soon_threadsafe(asyncio.create_task, _broadcast_native_ws(payload))
        except Exception:
            pass


def _prune_expired_jobs_locked(now: float | None = None) -> None:
    cutoff = (now if now is not None else time.time()) - _JOB_TTL_SECONDS
    expired = [
        jid
        for jid, job in JOBS.items()
        if job.get("done") and float(job.get("updated_at") or job.get("created_at") or 0.0) < cutoff
    ]
    for jid in expired:
        JOBS.pop(jid, None)


def update_job(job_id: str, **kwargs: Any) -> None:
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(kwargs)
            JOBS[job_id]["updated_at"] = time.time()


_MIDI_UPLOAD_MAX_BYTES = 20 * 1024 * 1024
_AUDIO_UPLOAD_MAX_BYTES = 150 * 1024 * 1024
_SF2_UPLOAD_MAX_BYTES = 512 * 1024 * 1024


async def _read_upload_bounded(file: UploadFile, max_bytes: int, label: str = "ไฟล์") -> bytes:
    """Reads an UploadFile in chunks and raises HTTP 413 if it exceeds max_bytes."""
    chunks: list[bytes] = []
    total = 0
    chunk_size = 1024 * 1024
    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            limit_mb = max_bytes // (1024 * 1024)
            raise HTTPException(
                status_code=413,
                detail=f"{label}มีขนาดใหญ่เกินกำหนด (สูงสุด {limit_mb} MB)",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _validate_local_path(raw_path: str, *, label: str) -> Path:
    if not raw_path or "\x00" in raw_path or not raw_path.strip():
        raise HTTPException(status_code=400, detail=f"{label}ไม่ถูกต้อง")
    return Path(raw_path.strip())
