import { YoutubeTranscribeMode } from './YoutubeTranscriber';

const AI_SERVER_URL = 'http://127.0.0.1:5404';

export interface LibraryTag {
  id: number;
  name: string;
  color: string;
}

export interface LibrarySong {
  id: string;
  title: string;
  artist: string | null;
  source_type: 'youtube' | 'upload' | 'harmony_export';
  youtube_video_id: string | null;
  youtube_url: string | null;
  youtube_offset_ms?: number;
  ai_mode: YoutubeTranscribeMode | null;
  ai_engine_version: string | null;
  bpm: number;
  bpm_override: number | null;
  time_sig_num: number;
  time_sig_den: number;
  detected_key: string | null;
  key_override: string | null;
  duration_ms: number;
  note_count: number;
  midi_sha256: string;
  byte_size: number;
  is_favorite: boolean;
  memo: string | null;
  play_count: number;
  last_played_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  tags: LibraryTag[];
}

export interface LibraryStats {
  total_songs: number;
  favorite_count: number;
  trash_count: number;
  total_bytes: number;
  db_path: string;
}

export interface SongUpdatePayload {
  title?: string;
  artist?: string | null;
  bpm_override?: number | null;
  key_override?: string | null;
  youtube_offset_ms?: number;
  is_favorite?: boolean;
  memo?: string | null;
  tags?: string[];
}

export async function fetchLibrarySongs(params?: {
  q?: string;
  source?: 'youtube' | 'upload' | 'harmony_export';
  favorites?: boolean;
  tag?: string;
  trash?: boolean;
}): Promise<{ songs: LibrarySong[]; stats: LibraryStats }> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  if (params?.source) qs.set('source', params.source);
  if (params?.favorites) qs.set('favorites', 'true');
  if (params?.tag) qs.set('tag', params.tag);
  if (params?.trash) qs.set('trash', 'true');

  const res = await fetch(`${AI_SERVER_URL}/library/songs?${qs.toString()}`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`Unable to load song library (${res.status})`);
  }
  return (await res.json()) as { songs: LibrarySong[]; stats: LibraryStats };
}

export async function uploadMidiToLibrary(
  midiBytes: ArrayBuffer | Uint8Array,
  title: string,
  sourceType: 'upload' | 'harmony_export' = 'upload',
  detectedKey?: string
): Promise<LibrarySong> {
  const form = new FormData();
  const blobPart = midiBytes instanceof Uint8Array ? new Uint8Array(midiBytes) : new Uint8Array(midiBytes);
  const filename = title.toLowerCase().endsWith('.mid') ? title : `${title}.mid`;
  form.append('file', new Blob([blobPart], { type: 'audio/midi' }), filename);
  form.append('title', title);
  form.append('source_type', sourceType);
  if (detectedKey) form.append('detected_key', detectedKey);

  const res = await fetch(`${AI_SERVER_URL}/library/songs/upload`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Failed to save file to library (${res.status})`);
  }
  const data = (await res.json()) as { song: LibrarySong };
  return data.song;
}

export async function fetchLibrarySongMidi(
  songId: string
): Promise<{ title: string; buffer: ArrayBuffer }> {
  const res = await fetch(`${AI_SERVER_URL}/library/songs/${encodeURIComponent(songId)}/midi`);
  if (!res.ok) {
    throw new Error('MIDI file not found in library');
  }
  const rawTitle = res.headers.get('X-Song-Title');
  const title = rawTitle ? decodeURIComponent(rawTitle) : 'Song.mid';
  const buffer = await res.arrayBuffer();
  return { title, buffer };
}

export function getLibraryDownloadUrl(songId: string): string {
  return `${AI_SERVER_URL}/library/songs/${encodeURIComponent(songId)}/midi?download=1`;
}

export async function updateLibrarySong(
  songId: string,
  updates: SongUpdatePayload
): Promise<LibrarySong> {
  const res = await fetch(`${AI_SERVER_URL}/library/songs/${encodeURIComponent(songId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    throw new Error(`Failed to update song details (${res.status})`);
  }
  const data = (await res.json()) as { song: LibrarySong };
  return data.song;
}

export async function deleteLibrarySong(songId: string, hard = false): Promise<void> {
  const res = await fetch(
    `${AI_SERVER_URL}/library/songs/${encodeURIComponent(songId)}?hard=${hard ? 'true' : 'false'}`,
    { method: 'DELETE' }
  );
  if (!res.ok) {
    throw new Error(`Failed to delete song (${res.status})`);
  }
}

export async function restoreLibrarySong(songId: string): Promise<LibrarySong> {
  const res = await fetch(`${AI_SERVER_URL}/library/songs/${encodeURIComponent(songId)}/restore`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(`Failed to restore song (${res.status})`);
  }
  const data = (await res.json()) as { song: LibrarySong };
  return data.song;
}
