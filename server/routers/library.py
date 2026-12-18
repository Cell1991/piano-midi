from __future__ import annotations

import sys
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response

import song_db
import state

router = APIRouter()


def _get_midi_upload_max_bytes() -> int:
    for mod_name in ("transcribe_server", "server.transcribe_server"):
        mod = sys.modules.get(mod_name)
        if mod is not None and hasattr(mod, "_MIDI_UPLOAD_MAX_BYTES"):
            return int(getattr(mod, "_MIDI_UPLOAD_MAX_BYTES"))
    return state._MIDI_UPLOAD_MAX_BYTES


@router.get("/library/stats")
def library_stats():
    return song_db.get_library_db().get_stats()


@router.get("/library/tags")
def library_tags():
    return {"tags": song_db.get_library_db().list_tags()}


@router.get("/library/songs")
def library_list_songs(
    q: str | None = Query(default=None),
    source: str | None = Query(default=None),
    favorites: bool = Query(default=False),
    tag: str | None = Query(default=None),
    trash: bool = Query(default=False),
    limit: int = Query(default=200, ge=1, le=500),
):
    db = song_db.get_library_db()
    songs = db.list_songs(
        q=q,
        source_type=source,
        favorites_only=favorites,
        tag=tag,
        include_deleted=trash,
        limit=limit,
    )
    return {"songs": songs, "stats": db.get_stats()}


@router.post("/library/songs/upload")
async def library_upload_song(
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    artist: str | None = Form(default=None),
    source_type: Literal["upload", "harmony_export"] = Form(default="upload"),
    detected_key: str | None = Form(default=None),
):
    midi_bytes = await state._read_upload_bounded(file, _get_midi_upload_max_bytes(), "ไฟล์ MIDI")
    if len(midi_bytes) < 14 or not midi_bytes.startswith(b"MThd"):
        raise HTTPException(status_code=400, detail="ไฟล์ไม่ใช่ MIDI (.mid) ที่ถูกต้อง")
    db = song_db.get_library_db()
    saved = db.save_song(
        title=title or (file.filename or "Untitled.mid"),
        artist=artist,
        midi_bytes=midi_bytes,
        source_type=source_type,
        detected_key=detected_key,
    )
    return {"song": saved}


@router.get("/library/songs/{song_id}/midi")
def library_get_song_midi(
    song_id: str,
    download: bool = Query(default=False),
):
    loaded = song_db.get_library_db().get_song_midi(song_id, touch_play=not download)
    if not loaded:
        raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในคลัง")
    meta, midi_bytes = loaded
    filename = f"{meta['title']}.mid"
    headers = {
        "X-Song-Title": quote(filename),
        "X-Song-Id": str(meta["id"]),
    }
    if download:
        headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
    return Response(content=midi_bytes, media_type="audio/midi", headers=headers)


@router.patch("/library/songs/{song_id}")
def library_update_song(song_id: str, req: state.SongUpdateRequest):
    payload = req.model_dump(exclude_unset=True)
    updated = song_db.get_library_db().update_song(song_id, payload)
    if not updated:
        raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในคลัง")
    return {"song": updated}


@router.delete("/library/songs/{song_id}")
def library_delete_song(song_id: str, hard: bool = Query(default=False)):
    ok = song_db.get_library_db().delete_song(song_id, hard=hard)
    if not ok:
        raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในคลัง")
    return {"deleted": True, "hard": hard}


@router.post("/library/songs/{song_id}/restore")
def library_restore_song(song_id: str):
    restored = song_db.get_library_db().restore_song(song_id)
    if not restored:
        raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในถังขยะ")
    return {"song": restored}


@router.get("/library/songs/{song_id}/bookmarks")
def library_list_bookmarks(song_id: str):
    return {"bookmarks": song_db.get_library_db().list_bookmarks(song_id)}


@router.post("/library/songs/{song_id}/bookmarks")
def library_add_bookmark(song_id: str, req: state.BookmarkCreateRequest):
    db = song_db.get_library_db()
    if not db.get_song(song_id):
        raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในคลัง")
    bm = db.add_bookmark(
        song_id=song_id,
        label=req.label,
        start_measure=req.start_measure,
        end_measure=req.end_measure,
        tempo_pct=req.tempo_pct,
    )
    return {"bookmark": bm}


@router.delete("/library/bookmarks/{bookmark_id}")
def library_delete_bookmark(bookmark_id: str):
    ok = song_db.get_library_db().delete_bookmark(bookmark_id)
    if not ok:
        raise HTTPException(status_code=404, detail="ไม่พบ Bookmark")
    return {"deleted": True}
