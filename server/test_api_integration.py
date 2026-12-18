import io
import sys
import tempfile
import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main(verbosity=2)
