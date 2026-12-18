import io
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

# Ensure `server/` modules are importable when run from repo root
SERVER_DIR = Path(__file__).resolve().parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from mido import Message, MetaMessage, MidiFile, MidiTrack  # noqa: E402

import song_db  # noqa: E402
import transcribe_server  # noqa: E402


def make_minimal_midi(bpm: float = 120.0) -> bytes:
    """Create a valid minimal Standard MIDI File starting with MThd."""
    mid = MidiFile(type=1, ticks_per_beat=480)
    meta = MidiTrack()
    meta.append(MetaMessage("set_tempo", tempo=int(round(60_000_000 / bpm)), time=0))
    meta.append(MetaMessage("time_signature", numerator=4, denominator=4, time=0))
    meta.append(MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    tr = MidiTrack()
    tr.append(Message("note_on", note=60, velocity=90, time=0))
    tr.append(Message("note_off", note=60, velocity=0, time=480))
    tr.append(MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)

    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


class ApiIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._orig_singleton = song_db._SINGLETON_DB
        self._test_db = song_db.SongLibraryDB(Path(self._tmp_dir.name) / "test_library.db")
        song_db._SINGLETON_DB = self._test_db
        self.client = TestClient(transcribe_server.app)

    def tearDown(self) -> None:
        self.client.close()
        song_db._SINGLETON_DB = self._orig_singleton
        self._tmp_dir.cleanup()

    def test_health_endpoint(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertIn("status", body)
        self.assertIn("deps", body)
        self.assertIsInstance(body["deps"], dict)

    def test_library_upload_valid_and_invalid_midi(self) -> None:
        # 1) Valid minimal MIDI (starts with MThd)
        midi_bytes = make_minimal_midi(bpm=120.0)
        res = self.client.post(
            "/library/songs/upload",
            files={"file": ("minimal_test.mid", midi_bytes, "audio/midi")},
            data={"title": "Minimal Test", "source_type": "upload", "detected_key": "C"},
        )
        self.assertEqual(res.status_code, 200, res.text)
        song = res.json()["song"]
        self.assertEqual(song["title"], "Minimal Test")
        self.assertEqual(song["source_type"], "upload")
        self.assertEqual(song["note_count"], 1)

        # 2) Invalid non-MIDI payload must return HTTP 400
        bad_res = self.client.post(
            "/library/songs/upload",
            files={"file": ("not_a_midi.mid", b"NOT_A_MIDI_FILE_HEADER_12345", "audio/midi")},
            data={"title": "Bad File"},
        )
        self.assertEqual(bad_res.status_code, 400)

    def test_library_song_bookmarks_with_tempo_pct(self) -> None:
        midi_bytes = make_minimal_midi(bpm=100.0)
        upload_res = self.client.post(
            "/library/songs/upload",
            files={"file": ("bookmark_song.mid", midi_bytes, "audio/midi")},
            data={"title": "Bookmark Song"},
        )
        self.assertEqual(upload_res.status_code, 200)
        song_id = upload_res.json()["song"]["id"]

        bm_res = self.client.post(
            f"/library/songs/{song_id}/bookmarks",
            json={
                "label": "Chorus Practice",
                "start_measure": 1,
                "end_measure": 8,
                "tempo_pct": 75,
            },
        )
        self.assertEqual(bm_res.status_code, 200, bm_res.text)
        bm = bm_res.json()["bookmark"]
        self.assertEqual(bm["label"], "Chorus Practice")
        self.assertEqual(bm["start_measure"], 1)
        self.assertEqual(bm["end_measure"], 8)
        self.assertEqual(bm["tempo_pct"], 75)

        list_res = self.client.get(f"/library/songs/{song_id}/bookmarks")
        self.assertEqual(list_res.status_code, 200)
        bookmarks = list_res.json()["bookmarks"]
        self.assertEqual(len(bookmarks), 1)
        self.assertEqual(bookmarks[0]["tempo_pct"], 75)

        # Non-existent song returns 404
        missing_res = self.client.post(
            "/library/songs/non-existent-song-id/bookmarks",
            json={"label": "Ghost", "start_measure": 1, "end_measure": 2, "tempo_pct": 90},
        )
        self.assertEqual(missing_res.status_code, 404)

    def test_native_audio_devices_and_status(self) -> None:
        dev_res = self.client.get("/native-audio/devices")
        self.assertEqual(dev_res.status_code, 200)
        dev_body = dev_res.json()
        self.assertIn("available", dev_body)
        self.assertIn("outputs", dev_body)
        self.assertIn("status", dev_body)

        status_res = self.client.get("/native-audio/status")
        self.assertEqual(status_res.status_code, 200)
        status_body = status_res.json()
        self.assertIn("status", status_body)
        self.assertIn("running", status_body["status"])
        self.assertIn("preset", status_body["status"])

    def test_invalid_sfz_and_vst3_path_rejection(self) -> None:
        # Missing file / wrong extension / null byte / empty path -> HTTP 400
        for bad_sfz in [
            "",
            "   ",
            "bad\x00path.sfz",
            str(Path(self._tmp_dir.name) / "nonexistent.sfz"),
            str(Path(self._tmp_dir.name) / "wrong_ext.txt"),
        ]:
            res = self.client.post("/native-audio/sfz/load", json={"path": bad_sfz})
            self.assertEqual(res.status_code, 400, f"Expected 400 for SFZ path {bad_sfz!r}, got {res.status_code}")

        for bad_vst3 in [
            "",
            "   ",
            "bad\x00plugin.vst3",
            str(Path(self._tmp_dir.name) / "nonexistent.vst3"),
            str(Path(self._tmp_dir.name) / "wrong_ext.dll"),
        ]:
            res = self.client.post("/native-audio/vst3/load", json={"path": bad_vst3})
            self.assertEqual(res.status_code, 400, f"Expected 400 for VST3 path {bad_vst3!r}, got {res.status_code}")

    def test_cors_headers(self) -> None:
        allowed = self.client.get("/health", headers={"Origin": "http://localhost:5004"})
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(allowed.headers.get("access-control-allow-origin"), "http://localhost:5004")

        disallowed = self.client.get("/health", headers={"Origin": "https://untrusted.example.com"})
        self.assertEqual(disallowed.status_code, 200)
        self.assertIsNone(disallowed.headers.get("access-control-allow-origin"))

    def test_upload_size_limit_rejection(self) -> None:
        oversized = b"MThd" + (b"\x00" * 60)
        with patch.object(transcribe_server, "_MIDI_UPLOAD_MAX_BYTES", 32):
            res = self.client.post(
                "/library/songs/upload",
                files={"file": ("too_big.mid", oversized, "audio/midi")},
                data={"title": "Too Big"},
            )
        self.assertEqual(res.status_code, 413)

    def test_jobs_ttl_pruning(self) -> None:
        now = time.time()
        ttl = getattr(transcribe_server, "_JOB_TTL_SECONDS", 1800)
        expired_id = "test-expired-job"
        fresh_id = "test-fresh-job"
        running_id = "test-running-job"
        with transcribe_server.JOBS_LOCK:
            transcribe_server.JOBS[expired_id] = {
                "done": True,
                "created_at": now - ttl - 120,
                "updated_at": now - ttl - 60,
            }
            transcribe_server.JOBS[fresh_id] = {
                "done": True,
                "created_at": now - 10,
                "updated_at": now - 5,
            }
            transcribe_server.JOBS[running_id] = {
                "done": False,
                "created_at": now - ttl - 120,
                "updated_at": now - ttl - 60,
            }
            try:
                transcribe_server._prune_expired_jobs_locked(now=now)
                self.assertNotIn(expired_id, transcribe_server.JOBS)
                self.assertIn(fresh_id, transcribe_server.JOBS)
                self.assertIn(running_id, transcribe_server.JOBS)
            finally:
                transcribe_server.JOBS.pop(expired_id, None)
                transcribe_server.JOBS.pop(fresh_id, None)
                transcribe_server.JOBS.pop(running_id, None)

    def test_ws_native_audio_sustain_forwards_value(self) -> None:
        calls: list[tuple[tuple, dict]] = []

        def fake_enqueue_sustain(*args, **kwargs):
            calls.append((args, kwargs))

        with patch.object(transcribe_server.native_engine, "enqueue_sustain", side_effect=fake_enqueue_sustain):
            with self.client.websocket_connect("/ws/native-audio") as ws:
                ws.send_json({"kind": "sustain", "down": True, "value": 64})
                # Send a follow-up ping/panic or brief yield so server processes the sustain frame
                ws.send_json({"kind": "panic"})

        self.assertGreaterEqual(len(calls), 1, "Expected enqueue_sustain to be called")
        args, kwargs = calls[0]
        self.assertTrue(args[0] if args else kwargs.get("down"))
        passed_value = args[1] if len(args) >= 2 else kwargs.get("value")
        self.assertEqual(passed_value, 64)


if __name__ == "__main__":
    unittest.main(verbosity=2)
