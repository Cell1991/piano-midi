import io
import tempfile
from pathlib import Path

from mido import Message, MetaMessage, MidiFile, MidiTrack

from song_db import SongLibraryDB, extract_youtube_video_id


def make_test_midi(bpm: float = 111.0, notes: tuple[int, ...] = (60, 64, 67, 72)) -> bytes:
    mid = MidiFile(type=1, ticks_per_beat=480)
    meta = MidiTrack()
    meta.append(MetaMessage("set_tempo", tempo=int(round(60_000_000 / bpm)), time=0))
    meta.append(MetaMessage("time_signature", numerator=4, denominator=4, time=0))
    meta.append(MetaMessage("end_of_track", time=0))
    mid.tracks.append(meta)

    tr = MidiTrack()
    for p in notes:
        tr.append(Message("note_on", note=p, velocity=90, time=0))
        tr.append(Message("note_off", note=p, velocity=0, time=480))
    tr.append(MetaMessage("end_of_track", time=0))
    mid.tracks.append(tr)

    buf = io.BytesIO()
    mid.save(file=buf)
    return buf.getvalue()


def run_all() -> None:
    # 1. YouTube ID extraction
    assert extract_youtube_video_id("https://www.youtube.com/watch?v=6jv2C-Abc12&t=45s") == "6jv2C-Abc12"
    assert extract_youtube_video_id("https://youtu.be/6jv2C-Abc12?si=xyz") == "6jv2C-Abc12"
    assert extract_youtube_video_id("https://music.youtube.com/watch?v=dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert extract_youtube_video_id("https://youtube.com/shorts/abcdefghijk") == "abcdefghijk"

    with tempfile.TemporaryDirectory() as tmp:
        db = SongLibraryDB(Path(tmp) / "test.db")
        mid_a = make_test_midi(bpm=111.0, notes=(64, 67, 71, 76))
        mid_b = make_test_midi(bpm=142.0, notes=(62, 65, 69))

        # 2. Save YouTube song + instant cache hit across URL variants + mode separation
        s1 = db.save_song(
            title="Cinderella (Piano & i Live).mid",
            artist="Tor Saksit",
            midi_bytes=mid_a,
            source_type="youtube",
            youtube_url="https://www.youtube.com/watch?v=6jv2C-Abc12",
            ai_mode="piano_vocal",
            ai_engine_version="crnn_v3",
            tags=["Piano & i", "Pop"],
        )
        assert s1["title"] == "Cinderella (Piano & i Live)"
        assert abs(s1["bpm"] - 111.0) < 0.2
        assert s1["note_count"] == 4
        assert len(s1["tags"]) == 2

        hit = db.find_youtube_cache(
            extract_youtube_video_id("https://youtu.be/6jv2C-Abc12?t=10"), "piano_vocal"
        )
        assert hit is not None and hit["id"] == s1["id"]
        # Different AI mode is NOT a cache collision — same video can be saved as Piano AND Vocal Melody!
        assert db.find_youtube_cache("6jv2C-Abc12", "solo_piano") is None
        assert db.find_youtube_cache("6jv2C-Abc12", "vocal_melody") is None

        s_vocal = db.save_song(
            title="Cinderella (Vocal Melody).mid",
            midi_bytes=mid_a,
            source_type="youtube",
            youtube_url="https://www.youtube.com/watch?v=6jv2C-Abc12",
            ai_mode="vocal_melody",
            ai_engine_version="fcpe_vocal_v1",
        )
        assert s_vocal["id"] != s1["id"]
        assert s_vocal["ai_mode"] == "vocal_melody"
        hit_vocal = db.find_youtube_cache("6jv2C-Abc12", "vocal_melody")
        assert hit_vocal is not None and hit_vocal["id"] == s_vocal["id"]
        # Remove vocal song so downstream count assertions stay exact
        assert db.delete_song(s_vocal["id"], hard=True) is True

        # 3. Upload deduplication by SHA256
        u1 = db.save_song(title="He's A Pirate.mid", midi_bytes=mid_b, source_type="upload")
        u2 = db.save_song(title="He's A Pirate.mid", midi_bytes=mid_b, source_type="upload")
        assert u1["id"] == u2["id"]
        assert db.get_stats()["total_songs"] == 2

        # 4. Update, favorite, Thai memo & FTS5 + substring search
        updated = db.update_song(
            s1["id"],
            {
                "title": "ซินเดอเรลล่า (Cinderella)",
                "is_favorite": True,
                "bpm_override": 108,
                "youtube_offset_ms": 2350,
                "memo": "ท่อนเขบ็ตสามชั้นห้อง 62",
                "tags": ["ฝึกซ้อม", "Piano & i"],
            },
        )
        assert updated is not None
        assert updated["is_favorite"] is True
        assert updated["bpm_override"] == 108
        assert updated["youtube_offset_ms"] == 2350
        assert len(db.list_songs(q="เขบ็ตสามชั้น")) == 1
        assert len(db.list_songs(q="Cinderella")) == 1
        assert len(db.list_songs(favorites_only=True)) == 1
        assert len(db.list_songs(tag="ฝึกซ้อม")) == 1

        # 5. Stream MIDI + increment play_count
        loaded = db.get_song_midi(s1["id"], touch_play=True)
        assert loaded is not None
        meta, raw = loaded
        assert raw == mid_a
        assert meta["play_count"] == 1

        # 6. Practice Bookmarks
        bm = db.add_bookmark(s1["id"], "ท่อน Intro", 1, 8, 80)
        assert len(db.list_bookmarks(s1["id"])) == 1
        assert db.delete_bookmark(bm["id"]) is True

        # 7. Soft delete -> Trash -> Restore -> Hard delete
        assert db.delete_song(u1["id"], hard=False) is True
        assert db.get_stats()["total_songs"] == 1
        assert db.get_stats()["trash_count"] == 1
        assert len(db.list_songs(include_deleted=True)) == 1

        restored = db.restore_song(u1["id"])
        assert restored is not None and restored["deleted_at"] is None
        assert db.get_stats()["total_songs"] == 2

        assert db.delete_song(u1["id"], hard=True) is True
        assert db.get_song(u1["id"]) is None
        assert db.get_stats()["total_songs"] == 1

    print("ALL SQLITE SONG LIBRARY TESTS PASSED!")


if __name__ == "__main__":
    run_all()
