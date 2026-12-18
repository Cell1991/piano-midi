from __future__ import annotations

import asyncio
import math
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect

import state
from native_piano_engine import SOUNDFONT_DIR, native_engine
from pro_audio_engines import (
    scan_installed_sfz_libraries,
    scan_installed_vst3_plugins,
    sfz_installer,
)

router = APIRouter()


@router.get("/native-audio/devices")
def native_audio_devices():
    st = native_engine.get_status()
    return {
        **native_engine.list_devices_and_status(refresh_pa=False),
        "status": st,
    }


@router.get("/native-audio/status")
def native_audio_status():
    return {"status": native_engine.get_status()}


@router.post("/native-audio/start")
def native_audio_start(req: state.NativeAudioStartRequest):
    try:
        status = native_engine.start(
            monitor_device_id=req.monitor_device_id,
            jam_device_id=req.jam_device_id,
            wasapi_exclusive=req.wasapi_exclusive,
            midi_port=req.midi_port,
            midi_out_port=req.midi_out_port,
            blocksize=req.blocksize,
            volume=req.volume,
            jam_volume=req.jam_volume,
            reverb_mix=req.reverb_mix,
            jam_reverb=req.jam_reverb,
            jam_muted=req.jam_muted,
            preset=req.preset,
            voicing=req.voicing,
            acoustic_space=req.acoustic_space,
            sf2_path=req.sf2_path,
            sfz_path=req.sfz_path,
            vst3_path=req.vst3_path,
        )
        return {"status": status}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ไม่สามารถเปิด Native Studio Engine ได้: {exc}")


@router.post("/native-audio/stop")
def native_audio_stop():
    return {"status": native_engine.stop()}


@router.patch("/native-audio/params")
def native_audio_params(req: state.NativeAudioParamsRequest):
    return {
        "status": native_engine.update_params(
            volume=req.volume,
            jam_volume=req.jam_volume,
            reverb_mix=req.reverb_mix,
            jam_reverb=req.jam_reverb,
            jam_muted=req.jam_muted,
            voicing=req.voicing,
            acoustic_space=req.acoustic_space,
            midi_out_port=req.midi_out_port,
        )
    }


@router.post("/native-audio/panic")
def native_audio_panic():
    native_engine.panic()
    return {"ok": True}


@router.post("/native-audio/test-chord")
def native_audio_test_chord():
    if not native_engine.get_status()["running"]:
        raise HTTPException(status_code=400, detail="กรุณาเปิด Native Studio Engine ก่อนทดสอบเสียง")
    native_engine.play_test_chord()
    return {"ok": True}


@router.post("/native-audio/sf2/upload")
async def native_audio_upload_sf2(file: UploadFile = File(...)):
    orig_name = Path(file.filename or "piano.sf2").name
    if not orig_name.lower().endswith(".sf2"):
        raise HTTPException(status_code=400, detail="รองรับเฉพาะไฟล์ SoundFont (.sf2)")
    SOUNDFONT_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._\- ]+", "_", orig_name).strip() or "piano.sf2"
    target_path = SOUNDFONT_DIR / safe_name
    content = await state._read_upload_bounded(file, state._SF2_UPLOAD_MAX_BYTES, "ไฟล์ SoundFont")
    target_path.write_bytes(content)
    try:
        info = native_engine.load_sf2(target_path)
        return {"soundfont": info, "status": native_engine.get_status()}
    except Exception as exc:
        target_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"โหลดไฟล์ .sf2 ไม่สำเร็จ: {exc}")


@router.post("/native-audio/sfz/load")
def native_audio_load_sfz(req: state.NativeSfzLoadRequest):
    sfz_file = state._validate_local_path(req.path, label="เส้นทางไฟล์ .sfz")
    if not sfz_file.is_file() or sfz_file.suffix.lower() != ".sfz":
        raise HTTPException(status_code=400, detail="ไม่พบไฟล์ .sfz หรือนามสกุลไม่ถูกต้อง")
    try:
        info = native_engine.load_sfz(str(sfz_file))
        return {"sfz": info, "status": native_engine.get_status()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"โหลดไฟล์ .sfz ไม่สำเร็จ: {exc}")


@router.post("/native-audio/sfz/install")
def native_audio_install_sfz(req: state.NativeSfzInstallRequest):
    try:
        progress = sfz_installer.start_install(req.catalog_id)
        return {"install": progress}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"ไม่สามารถเริ่มติดตั้ง SFZ ได้: {exc}")


@router.get("/native-audio/sfz/install-progress")
def native_audio_sfz_install_progress():
    return {
        "install": sfz_installer.get_progress(),
        "sfz_libraries": scan_installed_sfz_libraries(),
    }


@router.get("/native-audio/vst3/scan")
def native_audio_scan_vst3(folder: str | None = Query(default=None)):
    extra: list[str] | None = None
    if folder is not None:
        if "\x00" in folder:
            raise HTTPException(status_code=400, detail="โฟลเดอร์ VST3 ไม่ถูกต้อง")
        if folder.strip():
            scan_dir = Path(folder.strip())
            if not scan_dir.is_dir():
                raise HTTPException(status_code=400, detail="ไม่พบโฟลเดอร์ VST3 ที่ระบุ")
            extra = [str(scan_dir)]
    return {"vst3_plugins": scan_installed_vst3_plugins(extra)}


@router.post("/native-audio/vst3/load")
def native_audio_load_vst3(req: state.NativeVst3LoadRequest):
    vst3_path = state._validate_local_path(req.path, label="เส้นทางปลั๊กอิน .vst3")
    if not vst3_path.exists() or not (vst3_path.is_file() or vst3_path.is_dir()) or vst3_path.suffix.lower() != ".vst3":
        raise HTTPException(status_code=400, detail="ไม่พบปลั๊กอิน .vst3 หรือนามสกุลไม่ถูกต้อง")
    try:
        info = native_engine.load_vst3(str(vst3_path))
        return {"vst3": info, "status": native_engine.get_status()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"โหลดปลั๊กอิน VST3 ไม่สำเร็จ: {exc}")


@router.post("/native-audio/vst3/param")
def native_audio_set_vst3_param(req: state.NativeVst3ParamRequest):
    return native_engine.set_vst3_parameter(req.name, req.value)


def _parse_ws_midi_int(raw: Any, *, default: int | None = None, min_val: int = 0, max_val: int = 127) -> int | None:
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
        return None
    val = int(raw)
    if val < min_val or val > max_val:
        return None
    return val


def _parse_ws_clamped_int(raw: Any, *, min_val: int = 0, max_val: int = 127) -> int | None:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
        return None
    return max(min_val, min(max_val, int(raw)))


@router.websocket("/ws/native-audio")
async def native_audio_ws(ws: WebSocket):
    await ws.accept()
    state._NATIVE_WS_CLIENTS.add(ws)

    async def _telemetry_loop():
        try:
            while True:
                await asyncio.sleep(0.085)
                if ws not in state._NATIVE_WS_CLIENTS:
                    break
                await ws.send_json({"type": "telemetry", "status": native_engine.get_status()})
        except Exception:
            pass

    telem_task = asyncio.create_task(_telemetry_loop())
    try:
        while True:
            try:
                msg = await ws.receive_json()
            except (ValueError, TypeError):
                continue
            if not isinstance(msg, dict):
                continue
            kind = msg.get("kind")
            if kind == "on":
                note = _parse_ws_midi_int(msg.get("note"), default=60)
                velocity = _parse_ws_midi_int(msg.get("velocity"), default=96)
                if note is None or velocity is None:
                    continue
                native_engine.enqueue_note_on(note, velocity)
            elif kind == "off":
                note = _parse_ws_midi_int(msg.get("note"), default=60)
                if note is None:
                    continue
                native_engine.enqueue_note_off(note)
            elif kind == "sustain":
                val = _parse_ws_clamped_int(msg.get("value"))
                native_engine.enqueue_sustain(bool(msg.get("down", False)), value=val)
            elif kind == "panic":
                native_engine.panic()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        telem_task.cancel()
        state._NATIVE_WS_CLIENTS.discard(ws)
