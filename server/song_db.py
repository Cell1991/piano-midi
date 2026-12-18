import hashlib
import io
import re
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DB_DIR = Path(__file__).resolve().parent / "data"
DB_PATH = DB_DIR / "piamid.db"

_DB_LOCK = threading.RLock()

YOUTUBE_ID_PATTERNS = [
    re.compile(r"(?:v=|/v/|/embed/|/shorts/|/live/)([A-Za-z0-9_-]{11})"),
    re.compile(r"youtu\.be/([A-Za-z0-9_-]{11})"),
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def extract_youtube_video_id(url: str | None) -> str | None:
    if not url:
        return None
    for pat in YOUTUBE_ID_PATTERNS:
        m = pat.search(url.strip())
        if m:
            return m.group(1)
    return None


def inspect_midi_bytes(midi_bytes: bytes) -> dict[str, Any]:
    """Extracts accurate musical metadata (BPM, time sig, duration_ms, note_count) from MIDI bytes."""
    sha256 = hashlib.sha256(midi_bytes).hexdigest()
    meta: dict[str, Any] = {
        "bpm": 120.0,
        "time_sig_num": 4,
        "time_sig_den": 4,
        "duration_ms": 0,
        "note_count": 0,
        "midi_sha256": sha256,
        "byte_size": len(midi_bytes),
    }
    try:
        from mido import MidiFile

        mid = MidiFile(file=io.BytesIO(midi_bytes))
        meta["duration_ms"] = int(round(max(0.0, mid.length) * 1000.0))

        tempo_counts: dict[int, int] = {}
        current_tempo = 500000
        note_count = 0
        got_ts = False

        # Walk merged track for accurate dominant tempo, first time signature, and note count
        for msg in mid:
            if msg.is_meta:
                if msg.type == "set_tempo":
                    current_tempo = int(msg.tempo)
                elif msg.type == "time_signature" and not got_ts:
                    meta["time_sig_num"] = int(msg.numerator)
                    meta["time_sig_den"] = int(msg.denominator)
                    got_ts = True
            elif msg.type == "note_on" and getattr(msg, "velocity", 0) > 0:
                note_count += 1
                tempo_counts[current_tempo] = tempo_counts.get(current_tempo, 0) + 1

        meta["note_count"] = note_count
        if tempo_counts:
            dominant_mpb = max(tempo_counts.items(), key=lambda kv: kv[1])[0]
            meta["bpm"] = round(max(30.0, min(300.0, 60_000_000.0 / dominant_mpb)), 1)
    except Exception:
        pass
    return meta


SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS songs (
    id                TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    artist            TEXT,
    source_type       TEXT NOT NULL CHECK (source_type IN ('youtube', 'upload', 'harmony_export')),

    youtube_video_id  TEXT,
    youtube_url       TEXT,
    youtube_offset_ms INTEGER NOT NULL DEFAULT 0,
    ai_mode           TEXT CHECK (ai_mode IS NULL OR ai_mode IN ('piano_vocal', 'piano_band', 'solo_piano', 'vocal_melody')),
    ai_engine_version TEXT,

    bpm               REAL NOT NULL DEFAULT 120.0,
    bpm_override      REAL,
    time_sig_num      INTEGER NOT NULL DEFAULT 4,
    time_sig_den      INTEGER NOT NULL DEFAULT 4,
    detected_key      TEXT,
    key_override      TEXT,
    duration_ms       INTEGER NOT NULL DEFAULT 0,
    note_count        INTEGER NOT NULL DEFAULT 0,

    midi_sha256       TEXT NOT NULL,
    is_favorite       INTEGER NOT NULL DEFAULT 0,
    memo              TEXT,
    play_count        INTEGER NOT NULL DEFAULT 0,
    last_played_at    TEXT,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    deleted_at        TEXT
);

CREATE TABLE IF NOT EXISTS song_midi_blobs (
    song_id     TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
    midi_bytes  BLOB NOT NULL,
    byte_size   INTEGER NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS song_practice_bookmarks (
    id            TEXT PRIMARY KEY,
    song_id       TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    label         TEXT NOT NULL,
    start_measure INTEGER NOT NULL,
    end_measure   INTEGER NOT NULL,
    tempo_pct     INTEGER NOT NULL DEFAULT 100,
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    name  TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL DEFAULT '#a1a1aa'
);

CREATE TABLE IF NOT EXISTS song_tags (
    song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    tag_id  INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (song_id, tag_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_yt_cache
    ON songs(youtube_video_id, ai_mode)
    WHERE youtube_video_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_songs_recent
    ON songs(deleted_at, last_played_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_songs_favorite
    ON songs(deleted_at, is_favorite DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_songs_sha256
    ON songs(midi_sha256);

CREATE VIRTUAL TABLE IF NOT EXISTS songs_fts USING fts5(
    title, artist, memo,
    content='songs', content_rowid='rowid'
);

CREATE TRIGGER IF NOT EXISTS songs_ai AFTER INSERT ON songs BEGIN
    INSERT INTO songs_fts(rowid, title, artist, memo)
    VALUES (new.rowid, new.title, COALESCE(new.artist, ''), COALESCE(new.memo, ''));
END;

CREATE TRIGGER IF NOT EXISTS songs_ad AFTER DELETE ON songs BEGIN
    INSERT INTO songs_fts(songs_fts, rowid, title, artist, memo)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.artist, ''), COALESCE(old.memo, ''));
END;

CREATE TRIGGER IF NOT EXISTS songs_au AFTER UPDATE ON songs BEGIN
    INSERT INTO songs_fts(songs_fts, rowid, title, artist, memo)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.artist, ''), COALESCE(old.memo, ''));
    INSERT INTO songs_fts(rowid, title, artist, memo)
    VALUES (new.rowid, new.title, COALESCE(new.artist, ''), COALESCE(new.memo, ''));
END;
"""


class SongLibraryDB:
    def __init__(self, db_path: Path = DB_PATH):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _init_schema(self) -> None:
        with _DB_LOCK:
            conn = self._connect()
            try:
                conn.executescript(SCHEMA_SQL)
                # Safe idempotent migration for existing databases created before youtube_offset_ms
                cols = {
                    str(r["name"])
                    for r in conn.execute("PRAGMA table_info(songs)").fetchall()
                }
                if "youtube_offset_ms" not in cols:
                    conn.execute(
                        "ALTER TABLE songs ADD COLUMN youtube_offset_ms INTEGER NOT NULL DEFAULT 0"
                    )
                # Safe lossless migration for existing databases whose CHECK constraint predates 'vocal_melody'
                ddl_row = conn.execute(
                    "SELECT sql FROM sqlite_master WHERE type='table' AND name='songs'"
                ).fetchone()
                table_sql = str(ddl_row["sql"]) if ddl_row and ddl_row["sql"] else ""
                if "'vocal_melody'" not in table_sql:
                    conn.commit()
                    conn.execute("PRAGMA foreign_keys = OFF;")
                    conn.execute("PRAGMA legacy_alter_table = ON;")
                    conn.execute("BEGIN;")
                    try:
                        conn.execute("DROP TRIGGER IF EXISTS songs_ai;")
                        conn.execute("DROP TRIGGER IF EXISTS songs_ad;")
                        conn.execute("DROP TRIGGER IF EXISTS songs_au;")
                        conn.execute("DROP INDEX IF EXISTS idx_songs_yt_cache;")
                        conn.execute("DROP INDEX IF EXISTS idx_songs_recent;")
                        conn.execute("DROP INDEX IF EXISTS idx_songs_favorite;")
                        conn.execute("DROP INDEX IF EXISTS idx_songs_sha256;")
                        conn.execute("ALTER TABLE songs RENAME TO songs_legacy_migration;")
                        conn.execute(
                            """
                            CREATE TABLE songs (
                                id                TEXT PRIMARY KEY,
                                title             TEXT NOT NULL,
                                artist            TEXT,
                                source_type       TEXT NOT NULL CHECK (source_type IN ('youtube', 'upload', 'harmony_export')),
                                youtube_video_id  TEXT,
                                youtube_url       TEXT,
                                youtube_offset_ms INTEGER NOT NULL DEFAULT 0,
                                ai_mode           TEXT CHECK (ai_mode IS NULL OR ai_mode IN ('piano_vocal', 'piano_band', 'solo_piano', 'vocal_melody')),
                                ai_engine_version TEXT,
                                bpm               REAL NOT NULL DEFAULT 120.0,
                                bpm_override      REAL,
                                time_sig_num      INTEGER NOT NULL DEFAULT 4,
                                time_sig_den      INTEGER NOT NULL DEFAULT 4,
                                detected_key      TEXT,
                                key_override      TEXT,
                                duration_ms       INTEGER NOT NULL DEFAULT 0,
                                note_count        INTEGER NOT NULL DEFAULT 0,
                                midi_sha256       TEXT NOT NULL,
                                is_favorite       INTEGER NOT NULL DEFAULT 0,
                                memo              TEXT,
                                play_count        INTEGER NOT NULL DEFAULT 0,
                                last_played_at    TEXT,
                                created_at        TEXT NOT NULL,
                                updated_at        TEXT NOT NULL,
                                deleted_at        TEXT
                            );
                            """
                        )
                        conn.execute(
                            """
                            INSERT INTO songs (
                                id, title, artist, source_type,
                                youtube_video_id, youtube_url, youtube_offset_ms,
                                ai_mode, ai_engine_version,
                                bpm, bpm_override, time_sig_num, time_sig_den,
                                detected_key, key_override, duration_ms, note_count,
                                midi_sha256, is_favorite, memo, play_count,
                                last_played_at, created_at, updated_at, deleted_at
                            )
                            SELECT
                                id, title, artist, source_type,
                                youtube_video_id, youtube_url, youtube_offset_ms,
                                ai_mode, ai_engine_version,
                                bpm, bpm_override, time_sig_num, time_sig_den,
                                detected_key, key_override, duration_ms, note_count,
                                midi_sha256, is_favorite, memo, play_count,
                                last_played_at, created_at, updated_at, deleted_at
                            FROM songs_legacy_migration;
                            """
                        )
                        conn.execute("DROP TABLE songs_legacy_migration;")
                        conn.execute(
                            """
                            CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_yt_cache
                                ON songs(youtube_video_id, ai_mode)
                                WHERE youtube_video_id IS NOT NULL AND deleted_at IS NULL;
                            """
                        )
                        conn.execute(
                            "CREATE INDEX IF NOT EXISTS idx_songs_recent ON songs(deleted_at, last_played_at DESC, created_at DESC);"
                        )
                        conn.execute(
                            "CREATE INDEX IF NOT EXISTS idx_songs_favorite ON songs(deleted_at, is_favorite DESC, updated_at DESC);"
                        )
                        conn.execute(
                            "CREATE INDEX IF NOT EXISTS idx_songs_sha256 ON songs(midi_sha256);"
                        )
                        conn.execute(
                            """
                            CREATE TRIGGER IF NOT EXISTS songs_ai AFTER INSERT ON songs BEGIN
                                INSERT INTO songs_fts(rowid, title, artist, memo)
                                VALUES (new.rowid, new.title, COALESCE(new.artist, ''), COALESCE(new.memo, ''));
                            END;
                            """
                        )
                        conn.execute(
                            """
                            CREATE TRIGGER IF NOT EXISTS songs_ad AFTER DELETE ON songs BEGIN
                                INSERT INTO songs_fts(songs_fts, rowid, title, artist, memo)
                                VALUES ('delete', old.rowid, old.title, COALESCE(old.artist, ''), COALESCE(old.memo, ''));
                            END;
                            """
                        )
                        conn.execute(
                            """
                            CREATE TRIGGER IF NOT EXISTS songs_au AFTER UPDATE ON songs BEGIN
                                INSERT INTO songs_fts(songs_fts, rowid, title, artist, memo)
                                VALUES ('delete', old.rowid, old.title, COALESCE(old.artist, ''), COALESCE(old.memo, ''));
                                INSERT INTO songs_fts(rowid, title, artist, memo)
                                VALUES (new.rowid, new.title, COALESCE(new.artist, ''), COALESCE(new.memo, ''));
                            END;
                            """
                        )
                        conn.execute("INSERT INTO songs_fts(songs_fts) VALUES('rebuild');")
                        conn.commit()
                    except Exception:
                        conn.rollback()
                        raise
                    finally:
                        conn.execute("PRAGMA legacy_alter_table = OFF;")
                        conn.execute("PRAGMA foreign_keys = ON;")
                conn.commit()
            finally:
                conn.close()

    def _row_to_song_dict(self, conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["is_favorite"] = bool(d.get("is_favorite", 0))
        tag_rows = conn.execute(
            """
            SELECT t.id, t.name, t.color
            FROM tags t
            INNER JOIN song_tags st ON st.tag_id = t.id
            WHERE st.song_id = ?
            ORDER BY t.name COLLATE NOCASE ASC
            """,
            (d["id"],),
        ).fetchall()
        d["tags"] = [dict(tr) for tr in tag_rows]
        return d

    def find_youtube_cache(
        self, youtube_video_id: str | None, ai_mode: str
    ) -> dict[str, Any] | None:
        if not youtube_video_id:
            return None
        with _DB_LOCK:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.youtube_video_id = ?
                      AND s.ai_mode = ?
                      AND s.deleted_at IS NULL
                    LIMIT 1
                    """,
                    (youtube_video_id, ai_mode),
                ).fetchone()
                return self._row_to_song_dict(conn, row) if row else None
            finally:
                conn.close()

    def save_song(
        self,
        *,
        title: str,
        midi_bytes: bytes,
        source_type: str,
        artist: str | None = None,
        youtube_url: str | None = None,
        youtube_video_id: str | None = None,
        youtube_offset_ms: int = 0,
        ai_mode: str | None = None,
        ai_engine_version: str | None = None,
        detected_key: str | None = None,
        memo: str | None = None,
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        clean_title = (title or "Untitled.mid").strip()
        if clean_title.lower().endswith(".mid"):
            clean_title = clean_title[:-4].strip() or "Untitled"

        yt_id = youtube_video_id or extract_youtube_video_id(youtube_url)
        meta = inspect_midi_bytes(midi_bytes)
        now = utc_now_iso()

        with _DB_LOCK:
            conn = self._connect()
            try:
                existing_id: str | None = None
                if source_type == "youtube" and yt_id and ai_mode:
                    row = conn.execute(
                        """
                        SELECT id FROM songs
                        WHERE youtube_video_id = ? AND ai_mode = ? AND deleted_at IS NULL
                        LIMIT 1
                        """,
                        (yt_id, ai_mode),
                    ).fetchone()
                    if row:
                        existing_id = str(row["id"])
                elif source_type in ("upload", "harmony_export"):
                    # Deduplicate identical uploaded MIDI binary automatically
                    row = conn.execute(
                        """
                        SELECT id FROM songs
                        WHERE midi_sha256 = ? AND source_type = ? AND deleted_at IS NULL
                        LIMIT 1
                        """,
                        (meta["midi_sha256"], source_type),
                    ).fetchone()
                    if row:
                        existing_id = str(row["id"])

                if existing_id:
                    song_id = existing_id
                    conn.execute(
                        """
                        UPDATE songs
                        SET title = COALESCE(NULLIF(?, ''), title),
                            artist = COALESCE(?, artist),
                            youtube_url = COALESCE(?, youtube_url),
                            youtube_offset_ms = ?,
                            ai_engine_version = COALESCE(?, ai_engine_version),
                            bpm = ?,
                            time_sig_num = ?,
                            time_sig_den = ?,
                            detected_key = COALESCE(?, detected_key),
                            duration_ms = ?,
                            note_count = ?,
                            midi_sha256 = ?,
                            updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            clean_title,
                            artist,
                            youtube_url,
                            int(youtube_offset_ms),
                            ai_engine_version,
                            meta["bpm"],
                            meta["time_sig_num"],
                            meta["time_sig_den"],
                            detected_key,
                            meta["duration_ms"],
                            meta["note_count"],
                            meta["midi_sha256"],
                            now,
                            song_id,
                        ),
                    )
                    conn.execute(
                        """
                        INSERT INTO song_midi_blobs(song_id, midi_bytes, byte_size, updated_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(song_id) DO UPDATE SET
                            midi_bytes = excluded.midi_bytes,
                            byte_size = excluded.byte_size,
                            updated_at = excluded.updated_at
                        """,
                        (song_id, sqlite3.Binary(midi_bytes), meta["byte_size"], now),
                    )
                else:
                    song_id = uuid.uuid4().hex
                    conn.execute(
                        """
                        INSERT INTO songs (
                            id, title, artist, source_type,
                            youtube_video_id, youtube_url, youtube_offset_ms, ai_mode, ai_engine_version,
                            bpm, time_sig_num, time_sig_den, detected_key,
                            duration_ms, note_count, midi_sha256,
                            is_favorite, memo, play_count,
                            created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
                        """,
                        (
                            song_id,
                            clean_title,
                            artist,
                            source_type,
                            yt_id,
                            youtube_url,
                            int(youtube_offset_ms),
                            ai_mode,
                            ai_engine_version,
                            meta["bpm"],
                            meta["time_sig_num"],
                            meta["time_sig_den"],
                            detected_key,
                            meta["duration_ms"],
                            meta["note_count"],
                            meta["midi_sha256"],
                            memo,
                            now,
                            now,
                        ),
                    )
                    conn.execute(
                        """
                        INSERT INTO song_midi_blobs(song_id, midi_bytes, byte_size, updated_at)
                        VALUES (?, ?, ?, ?)
                        """,
                        (song_id, sqlite3.Binary(midi_bytes), meta["byte_size"], now),
                    )

                if tags is not None:
                    self._set_song_tags(conn, song_id, tags)

                conn.commit()
                saved_row = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                return self._row_to_song_dict(conn, saved_row)
            finally:
                conn.close()

    def _set_song_tags(self, conn: sqlite3.Connection, song_id: str, tag_names: list[str]) -> None:
        conn.execute("DELETE FROM song_tags WHERE song_id = ?", (song_id,))
        seen: set[str] = set()
        for raw in tag_names:
            name = raw.strip()
            if not name or name.lower() in seen:
                continue
            seen.add(name.lower())
            conn.execute("INSERT OR IGNORE INTO tags(name) VALUES (?)", (name,))
            trow = conn.execute(
                "SELECT id FROM tags WHERE name = ? COLLATE NOCASE", (name,)
            ).fetchone()
            if trow:
                conn.execute(
                    "INSERT OR IGNORE INTO song_tags(song_id, tag_id) VALUES (?, ?)",
                    (song_id, int(trow["id"])),
                )

    def list_songs(
        self,
        *,
        q: str | None = None,
        source_type: str | None = None,
        favorites_only: bool = False,
        tag: str | None = None,
        include_deleted: bool = False,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        with _DB_LOCK:
            conn = self._connect()
            try:
                clauses: list[str] = []
                params: list[Any] = []

                if include_deleted:
                    clauses.append("s.deleted_at IS NOT NULL")
                else:
                    clauses.append("s.deleted_at IS NULL")

                if source_type and source_type in ("youtube", "upload", "harmony_export"):
                    clauses.append("s.source_type = ?")
                    params.append(source_type)

                if favorites_only:
                    clauses.append("s.is_favorite = 1")

                joins = ["JOIN song_midi_blobs b ON b.song_id = s.id"]

                if tag and tag.strip():
                    joins.append("JOIN song_tags st ON st.song_id = s.id")
                    joins.append("JOIN tags tg ON tg.id = st.tag_id")
                    clauses.append("tg.name = ? COLLATE NOCASE")
                    params.append(tag.strip())

                if q and q.strip():
                    term = q.strip()
                    like_term = f"%{term}%"
                    # Combine FTS5 prefix match + LIKE fallback so Thai/substring queries ALWAYS hit accurately!
                    fts_tokens = [re.sub(r"[^\w\u0E00-\u0E7F]", "", tok) for tok in term.split()]
                    fts_tokens = [t for t in fts_tokens if t]
                    if fts_tokens:
                        fts_query = " ".join(f'"{t}"*' for t in fts_tokens)
                        clauses.append(
                            "(s.rowid IN (SELECT rowid FROM songs_fts WHERE songs_fts MATCH ?) "
                            "OR s.title LIKE ? OR COALESCE(s.artist, '') LIKE ? OR COALESCE(s.memo, '') LIKE ?)"
                        )
                        params.extend([fts_query, like_term, like_term, like_term])
                    else:
                        clauses.append(
                            "(s.title LIKE ? OR COALESCE(s.artist, '') LIKE ? OR COALESCE(s.memo, '') LIKE ?)"
                        )
                        params.extend([like_term, like_term, like_term])

                where_sql = " AND ".join(clauses)
                join_sql = " ".join(joins)
                order_sql = (
                    "s.deleted_at DESC"
                    if include_deleted
                    else "s.is_favorite DESC, COALESCE(s.last_played_at, s.created_at) DESC, s.created_at DESC"
                )

                rows = conn.execute(
                    f"""
                    SELECT DISTINCT s.*, b.byte_size
                    FROM songs s
                    {join_sql}
                    WHERE {where_sql}
                    ORDER BY {order_sql}
                    LIMIT ?
                    """,
                    (*params, max(1, min(500, limit))),
                ).fetchall()
                return [self._row_to_song_dict(conn, r) for r in rows]
            finally:
                conn.close()

    def get_song(self, song_id: str) -> dict[str, Any] | None:
        with _DB_LOCK:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                return self._row_to_song_dict(conn, row) if row else None
            finally:
                conn.close()

    def get_song_midi(self, song_id: str, touch_play: bool = True) -> tuple[dict[str, Any], bytes] | None:
        with _DB_LOCK:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT s.*, b.byte_size, b.midi_bytes
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                if not row:
                    return None
                midi_bytes = bytes(row["midi_bytes"])
                if touch_play:
                    now = utc_now_iso()
                    conn.execute(
                        "UPDATE songs SET play_count = play_count + 1, last_played_at = ? WHERE id = ?",
                        (now, song_id),
                    )
                    conn.commit()
                meta_row = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                return self._row_to_song_dict(conn, meta_row), midi_bytes
            finally:
                conn.close()

    def update_song(self, song_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        allowed_cols = {
            "title",
            "artist",
            "bpm_override",
            "time_sig_num",
            "time_sig_den",
            "detected_key",
            "key_override",
            "youtube_offset_ms",
            "is_favorite",
            "memo",
        }
        with _DB_LOCK:
            conn = self._connect()
            try:
                exists = conn.execute("SELECT id FROM songs WHERE id = ?", (song_id,)).fetchone()
                if not exists:
                    return None

                set_parts: list[str] = []
                params: list[Any] = []
                for key, val in updates.items():
                    if key not in allowed_cols:
                        continue
                    if key == "is_favorite":
                        val = 1 if val else 0
                    elif key == "title" and isinstance(val, str):
                        val = val.strip()
                        if not val:
                            continue
                    set_parts.append(f"{key} = ?")
                    params.append(val)

                if set_parts:
                    set_parts.append("updated_at = ?")
                    params.append(utc_now_iso())
                    params.append(song_id)
                    conn.execute(
                        f"UPDATE songs SET {', '.join(set_parts)} WHERE id = ?",
                        params,
                    )

                if "tags" in updates and isinstance(updates["tags"], list):
                    self._set_song_tags(conn, song_id, [str(t) for t in updates["tags"]])

                conn.commit()
                row = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                return self._row_to_song_dict(conn, row) if row else None
            finally:
                conn.close()

    def delete_song(self, song_id: str, hard: bool = False) -> bool:
        with _DB_LOCK:
            conn = self._connect()
            try:
                if hard:
                    cur = conn.execute("DELETE FROM songs WHERE id = ?", (song_id,))
                else:
                    cur = conn.execute(
                        "UPDATE songs SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
                        (utc_now_iso(), utc_now_iso(), song_id),
                    )
                conn.commit()
                return cur.rowcount > 0
            finally:
                conn.close()

    def restore_song(self, song_id: str) -> dict[str, Any] | None:
        with _DB_LOCK:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT youtube_video_id, ai_mode FROM songs WHERE id = ? AND deleted_at IS NOT NULL",
                    (song_id,),
                ).fetchone()
                if not row:
                    return None
                # If another active song already owns the same (youtube_video_id, ai_mode), clear yt link on restore to avoid unique conflict
                conflict = False
                if row["youtube_video_id"] and row["ai_mode"]:
                    c = conn.execute(
                        """
                        SELECT id FROM songs
                        WHERE youtube_video_id = ? AND ai_mode = ? AND deleted_at IS NULL AND id != ?
                        """,
                        (row["youtube_video_id"], row["ai_mode"], song_id),
                    ).fetchone()
                    conflict = c is not None
                now = utc_now_iso()
                if conflict:
                    conn.execute(
                        "UPDATE songs SET deleted_at = NULL, youtube_video_id = NULL, updated_at = ? WHERE id = ?",
                        (now, song_id),
                    )
                else:
                    conn.execute(
                        "UPDATE songs SET deleted_at = NULL, updated_at = ? WHERE id = ?",
                        (now, song_id),
                    )
                conn.commit()
                restored = conn.execute(
                    """
                    SELECT s.*, b.byte_size
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    WHERE s.id = ?
                    """,
                    (song_id,),
                ).fetchone()
                return self._row_to_song_dict(conn, restored) if restored else None
            finally:
                conn.close()

    def list_bookmarks(self, song_id: str) -> list[dict[str, Any]]:
        with _DB_LOCK:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT * FROM song_practice_bookmarks
                    WHERE song_id = ?
                    ORDER BY start_measure ASC, created_at ASC
                    """,
                    (song_id,),
                ).fetchall()
                return [dict(r) for r in rows]
            finally:
                conn.close()

    def add_bookmark(
        self,
        song_id: str,
        label: str,
        start_measure: int,
        end_measure: int,
        tempo_pct: int = 100,
    ) -> dict[str, Any]:
        bm_id = uuid.uuid4().hex
        now = utc_now_iso()
        s_bar = max(1, int(start_measure))
        e_bar = max(s_bar, int(end_measure))
        t_pct = max(25, min(200, int(tempo_pct)))
        with _DB_LOCK:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT INTO song_practice_bookmarks(id, song_id, label, start_measure, end_measure, tempo_pct, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (bm_id, song_id, label.strip() or f"ห้อง {s_bar}-{e_bar}", s_bar, e_bar, t_pct, now),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM song_practice_bookmarks WHERE id = ?", (bm_id,)
                ).fetchone()
                return dict(row)
            finally:
                conn.close()

    def delete_bookmark(self, bookmark_id: str) -> bool:
        with _DB_LOCK:
            conn = self._connect()
            try:
                cur = conn.execute("DELETE FROM song_practice_bookmarks WHERE id = ?", (bookmark_id,))
                conn.commit()
                return cur.rowcount > 0
            finally:
                conn.close()

    def list_tags(self) -> list[dict[str, Any]]:
        with _DB_LOCK:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT t.id, t.name, t.color, COUNT(st.song_id) AS song_count
                    FROM tags t
                    LEFT JOIN song_tags st ON st.tag_id = t.id
                    LEFT JOIN songs s ON s.id = st.song_id AND s.deleted_at IS NULL
                    GROUP BY t.id
                    HAVING COUNT(s.id) > 0
                    ORDER BY COUNT(s.id) DESC, t.name COLLATE NOCASE ASC
                    """
                ).fetchall()
                return [dict(r) for r in rows]
            finally:
                conn.close()

    def get_stats(self) -> dict[str, Any]:
        with _DB_LOCK:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT
                        COUNT(CASE WHEN s.deleted_at IS NULL THEN 1 END) AS total_songs,
                        COUNT(CASE WHEN s.deleted_at IS NULL AND s.is_favorite = 1 THEN 1 END) AS favorite_count,
                        COUNT(CASE WHEN s.deleted_at IS NOT NULL THEN 1 END) AS trash_count,
                        COALESCE(SUM(CASE WHEN s.deleted_at IS NULL THEN b.byte_size ELSE 0 END), 0) AS total_bytes
                    FROM songs s
                    JOIN song_midi_blobs b ON b.song_id = s.id
                    """
                ).fetchone()
                return {
                    "total_songs": int(row["total_songs"] or 0),
                    "favorite_count": int(row["favorite_count"] or 0),
                    "trash_count": int(row["trash_count"] or 0),
                    "total_bytes": int(row["total_bytes"] or 0),
                    "db_path": str(self.db_path),
                }
            finally:
                conn.close()


_SINGLETON_DB: SongLibraryDB | None = None


def get_library_db() -> SongLibraryDB:
    global _SINGLETON_DB
    if _SINGLETON_DB is None:
        with _DB_LOCK:
            if _SINGLETON_DB is None:
                _SINGLETON_DB = SongLibraryDB()
    return _SINGLETON_DB
