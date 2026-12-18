from __future__ import annotations

import asyncio
import tempfile
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response

import song_db
import state
from services import pipeline

router = APIRouter()


@router.get("/health")
def health():
    deps = pipeline.check_dependencies()
    ready = bool(deps["yt_dlp"]) and (
        bool(deps["transkun"]) or bool(deps["piano_transcription"]) or bool(deps["basic_pitch"])
    )
    stats = song_db.get_library_db().get_stats()
    return {
        "status": "ok" if ready else "missing_deps",
        "engine": "PiaMid Pro AI v6 (BS-RoFormer + Transkun V2 + CRNN Ensemble + Viterbi DP + Beat This! GPU)",
        "engine_version": state.AI_ENGINE_VERSION,
        "modes": ["piano_vocal", "piano_band", "solo_piano", "vocal_melody"],
        "library": stats,
        "deps": deps,
    }


@router.post("/transcribe/youtube/start")
def start_youtube_job(req: state.YoutubeRequest):
    url = req.url.strip()
    if not state.YOUTUBE_URL_RE.match(url):
        raise HTTPException(status_code=400, detail="ลิงก์ YouTube ไม่ถูกต้อง")

    resolved_mode: state.AiMode
    if req.mode is not None:
        resolved_mode = req.mode
    else:
        resolved_mode = "piano_band" if req.isolate_piano else "solo_piano"

    job_id = uuid.uuid4().hex

    # Instant SQLite Cache Hit: if same YouTube video + same AI mode already saved, return in < 10ms!
    if not req.force_retranscribe:
        yt_id = song_db.extract_youtube_video_id(url)
        if yt_id:
            db = song_db.get_library_db()
            cached = db.find_youtube_cache(yt_id, resolved_mode)
            if cached:
                loaded = db.get_song_midi(cached["id"], touch_play=True)
                if loaded:
                    meta, midi_bytes = loaded
                    with state.JOBS_LOCK:
                        now = time.time()
                        state._prune_expired_jobs_locked(now)
                        state.JOBS[job_id] = {
                            "progress": 100,
                            "stage": "โหลดจากคลังเพลงทันที (ไม่ต้องแกะใหม่)!",
                            "done": True,
                            "error": None,
                            "title": f"{meta['title']}.mid",
                            "song_id": meta["id"],
                            "youtube_video_id": meta.get("youtube_video_id") or yt_id,
                            "youtube_offset_ms": int(meta.get("youtube_offset_ms") or 0),
                            "cached": True,
                            "midi_bytes": midi_bytes,
                            "created_at": now,
                            "updated_at": now,
                        }
                    return {"job_id": job_id, "cached": True, "song_id": meta["id"]}

    with state.JOBS_LOCK:
        now = time.time()
        state._prune_expired_jobs_locked(now)
        state.JOBS[job_id] = {
            "progress": 2,
            "stage": "เริ่มต้นการทำงาน...",
            "done": False,
            "error": None,
            "title": None,
            "song_id": None,
            "cached": False,
            "midi_bytes": None,
            "created_at": now,
            "updated_at": now,
        }

    t = threading.Thread(
        target=pipeline.process_youtube_job,
        args=(job_id, url, resolved_mode, req.quality, req.dereverb),
        daemon=True,
    )
    t.start()
    return {"job_id": job_id, "cached": False}


@router.get("/transcribe/status/{job_id}")
def get_job_status(job_id: str):
    with state.JOBS_LOCK:
        state._prune_expired_jobs_locked()
        job = state.JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="ไม่พบ Job")
        return {
            "progress": job["progress"],
            "stage": job["stage"],
            "done": job["done"],
            "error": job["error"],
            "title": job["title"],
            "song_id": job.get("song_id"),
            "cached": bool(job.get("cached", False)),
        }


@router.get("/transcribe/result/{job_id}")
def get_job_result(job_id: str):
    with state.JOBS_LOCK:
        state._prune_expired_jobs_locked()
        job = state.JOBS.pop(job_id, None)
        if not job or not job.get("midi_bytes"):
            raise HTTPException(status_code=404, detail="ไม่พบผลลัพธ์ MIDI")
        headers = {
            "X-Song-Title": quote(job["title"] or "YouTube_Piano.mid"),
            "X-Cache-Hit": "1" if job.get("cached") else "0",
            "X-Youtube-Offset-Ms": str(int(job.get("youtube_offset_ms") or 0)),
        }
        if job.get("song_id"):
            headers["X-Song-Id"] = str(job["song_id"])
        if job.get("youtube_video_id"):
            headers["X-Youtube-Video-Id"] = str(job["youtube_video_id"])
        return Response(
            content=job["midi_bytes"],
            media_type="audio/midi",
            headers=headers,
        )


@router.post("/transcribe/audio")
async def transcribe_audio(
    file: UploadFile = File(...),
    mode: state.AiMode = "solo_piano",
    quality: state.AiQuality = "ultra",
    dereverb: state.DereverbMode = "auto",
):
    deps = pipeline.check_dependencies()
    audio_bytes = await state._read_upload_bounded(file, state._AUDIO_UPLOAD_MAX_BYTES, "ไฟล์เสียง")
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        suffix = Path(file.filename or "audio.wav").suffix or ".wav"
        raw_audio = tmp_dir / f"input{suffix}"
        raw_audio.write_bytes(audio_bytes)

        def _run_audio_transcription() -> tuple[bytes, str]:
            with state._GPU_JOB_SEM:
                if mode == "vocal_melody":
                    use_roformer = bool(deps.get("audio_separator", False))
                    if use_roformer or deps["demucs"]:
                        vocals_16k, full_mix_16k = pipeline.separate_vocals_from_mix_gpu(
                            raw_audio, work_dir=tmp_dir, use_roformer=use_roformer
                        )
                    else:
                        direct_16k = pipeline.decode_audio_ffmpeg(raw_audio, sr=16000, channels=1)
                        vocals_16k, full_mix_16k = direct_16k, direct_16k
                    mid_path, _offset_ms = pipeline.transcribe_vocal_melody_waveform(
                        vocals_16k, full_mix_16k, tmp_dir
                    )
                    label = "Vocal Melody"
                else:
                    stereo_44k, strict_band = pipeline.extract_piano_audio_for_mode(
                        raw_audio, mode, deps, work_dir=tmp_dir, dereverb=dereverb
                    )
                    mid_path, _offset_ms = pipeline.transcribe_piano_waveform(
                        stereo_44k,
                        tmp_dir,
                        vocals_16k=None,
                        strict_full_band=strict_band,
                        quality=quality,
                        src_sr=44100,
                    )
                    label = "Piano"
                return mid_path.read_bytes(), label

        try:
            midi_bytes, suffix_label = await asyncio.to_thread(_run_audio_transcription)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"แกะโน้ตไม่สำเร็จ: {exc}")

        title = Path(file.filename or "audio").stem
        return Response(
            content=midi_bytes,
            media_type="audio/midi",
            headers={"X-Song-Title": quote(f"{title} ({suffix_label}).mid")},
        )
