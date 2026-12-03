import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  LibrarySong,
  LibraryStats,
  deleteLibrarySong,
  fetchLibrarySongs,
  getLibraryDownloadUrl,
  restoreLibrarySong,
  updateLibrarySong,
} from '../engine/SongLibraryApi';
import { YoutubeTranscribeMode } from '../engine/YoutubeTranscriber';

type LibraryView = 'all' | 'favorites' | 'trash';

interface SongLibrarySectionProps {
  activeSongId: string | null;
  hasActiveSong?: boolean;
  searchQuery: string;
  refreshKey: number;
  disabled?: boolean;
  onSelectLibrarySong: (song: LibrarySong) => Promise<void>;
  onRetranscribeYoutube: (url: string, mode: YoutubeTranscribeMode) => void;
  onUploadMidiClick: () => void;
  onSwitchFreePlay?: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const SongLibrarySection: React.FC<SongLibrarySectionProps> = ({
  activeSongId,
  hasActiveSong = false,
  searchQuery,
  refreshKey,
  disabled = false,
  onSelectLibrarySong,
  onRetranscribeYoutube,
  onUploadMidiClick,
  onSwitchFreePlay,
}) => {
  const [view, setView] = useState<LibraryView>('all');
  const [songs, setSongs] = useState<LibrarySong[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingSongId, setLoadingSongId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editBpm, setEditBpm] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editMemo, setEditMemo] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const trimmedQuery = searchQuery.trim();

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchLibrarySongs({
        q: trimmedQuery,
        favorites: view === 'favorites',
        trash: view === 'trash',
      });
      setSongs(res.songs);
      setStats(res.stats);
    } catch {
      setError('Unable to connect to song library (check AI Server on port 5404)');
    } finally {
      setLoading(false);
    }
  }, [view, trimmedQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLibrary();
    }, trimmedQuery ? 160 : 0);
    return () => window.clearTimeout(timer);
  }, [loadLibrary, refreshKey, trimmedQuery]);

  const startEdit = (song: LibrarySong) => {
    setEditingId(song.id);
    setEditTitle(song.title);
    setEditArtist(song.artist ?? '');
    setEditBpm(song.bpm_override ? String(Math.round(song.bpm_override)) : '');
    setEditTags(song.tags.map((t) => t.name).join(', '));
    setEditMemo(song.memo ?? '');
  };

  const handleSaveEdit = async (songId: string) => {
    if (!editTitle.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const parsedBpm = editBpm.trim() ? Number(editBpm.trim()) : null;
      const validBpm =
        parsedBpm !== null && Number.isFinite(parsedBpm) && parsedBpm >= 30 && parsedBpm <= 300
          ? parsedBpm
          : null;
      const tagList = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await updateLibrarySong(songId, {
        title: editTitle.trim(),
        artist: editArtist.trim() || null,
        bpm_override: validBpm,
        memo: editMemo.trim() || null,
        tags: tagList,
      });
      setSongs((prev) => prev.map((s) => (s.id === songId ? updated : s)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleFavorite = async (song: LibrarySong) => {
    const nextFav = !song.is_favorite;
    setSongs((prev) => prev.map((s) => (s.id === song.id ? { ...s, is_favorite: nextFav } : s)));
    try {
      await updateLibrarySong(song.id, { is_favorite: nextFav });
      if (view === 'favorites' && !nextFav) {
        setSongs((prev) => prev.filter((s) => s.id !== song.id));
      }
      void loadLibrary();
    } catch {
      void loadLibrary();
    }
  };

  const handleDelete = async (song: LibrarySong, hard: boolean) => {
    try {
      await deleteLibrarySong(song.id, hard);
      if (editingId === song.id) setEditingId(null);
      void loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete song');
    }
  };

  const handleRestore = async (song: LibrarySong) => {
    try {
      await restoreLibrarySong(song.id);
      void loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore song');
    }
  };

  const handlePickSong = async (song: LibrarySong) => {
    if (disabled || loadingSongId) return;
    setLoadingSongId(song.id);
    try {
      await onSelectLibrarySong(song);
    } finally {
      setLoadingSongId(null);
    }
  };

  const showFavoritesToggle = (stats?.favorite_count ?? 0) > 0 || view === 'favorites';
  const showTrashToggle = (stats?.trash_count ?? 0) > 0 || view === 'trash';

  return (
    <div>
      {/* Contextual Sub-header ONLY when inside Trash or Favorites view */}
      {view !== 'all' && (
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setView('all');
              setEditingId(null);
            }}
            className="flex items-center gap-1.5 text-[13px] font-medium text-[#B8B5AE] transition hover:text-[#F4F1EA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Library</span>
          </button>
          <span className="text-[13px] font-medium text-[#8A8883]">
            {view === 'trash' ? 'Trash' : 'Favorites'}
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 border-b border-rose-500/20 bg-rose-500/[0.06] px-5 py-2.5 text-[13px] text-rose-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLibrary()}
            className="shrink-0 font-medium text-rose-200 underline underline-offset-2 hover:text-white"
          >
            Retry
          </button>
        </div>
      )}

      {/* Calm, Flush-Left Song List (Zero Empty Indent Gutter) */}
      <div className="minimal-scroll max-h-[340px] overflow-y-auto px-2.5 py-2.5">
        {loading && songs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-[#8A8883]">
            <Loader2 className="h-4 w-4 animate-spin text-[#D8A35D]" />
            <span>Loading song library...</span>
          </div>
        ) : songs.length === 0 ? (
          <div className="px-4 py-10 text-center text-[13.5px] text-[#8A8883]">
            {view === 'trash'
              ? 'Trash is empty'
              : view === 'favorites'
                ? 'No favorite songs yet'
                : trimmedQuery
                  ? `No songs matching "${trimmedQuery}"`
                  : 'No songs yet — paste a YouTube link above or import a .mid file below'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {songs.map((song) => {
              const isActive = activeSongId === song.id;
              const isEditing = editingId === song.id;

              return (
                <div
                  key={song.id}
                  className={`group relative overflow-hidden rounded-xl transition ${
                    isActive
                      ? 'bg-[#212128] shadow-[inset_2px_0_0_0_#D8A35D]'
                      : 'hover:bg-[#1B1B21]'
                  }`}
                >
                  <div className="relative flex items-center justify-between gap-3 px-3.5 py-3">
                    {/* Song Title (Crisp Flush-Left) */}
                    <button
                      type="button"
                      disabled={disabled || view === 'trash' || loadingSongId === song.id}
                      onClick={() => void handlePickSong(song)}
                      className="min-w-0 flex-1 text-left disabled:cursor-default"
                      title={view === 'trash' ? 'Restore first to play' : 'Click to open and play'}
                    >
                      <div className="flex items-center gap-2">
                        {song.is_favorite && view !== 'trash' && (
                          <Star className="h-3.5 w-3.5 shrink-0 fill-[#D8A35D] text-[#D8A35D]" />
                        )}
                        <span
                          className={`truncate text-[14.5px] font-medium leading-snug ${
                            isActive ? 'text-[#FAF8F4]' : 'text-[#EAE7E0] group-hover:text-[#FAF8F4]'
                          }`}
                        >
                          {song.title}
                        </span>
                        {loadingSongId === song.id && (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#D8A35D]" />
                        )}
                      </div>
                      {(song.artist || song.tags.length > 0 || song.memo) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-[#8A8883]">
                          {song.artist && (
                            <span className="max-w-[180px] truncate text-[#A8A59E]">
                              {song.artist}
                            </span>
                          )}
                          {song.tags.map((t) => (
                            <span key={t.id}>#{t.name}</span>
                          ))}
                          {song.memo && <span className="truncate italic">{song.memo}</span>}
                        </div>
                      )}
                    </button>

                    {/* Right Side: Quiet Duration */}
                    <span
                      className={`shrink-0 font-mono text-[13px] tabular-nums text-[#8A8883] transition-opacity duration-150 ${
                        isEditing || view === 'trash'
                          ? 'pointer-events-none opacity-0'
                          : 'group-hover:opacity-0'
                      }`}
                    >
                      {formatDuration(song.duration_ms)}
                    </span>

                    {/* Hover / Trash Action Tray with opaque matching backdrop + smooth left feather mask */}
                    <div
                      className={`absolute inset-y-0 right-0 flex items-center gap-0.5 pl-9 pr-2.5 transition-opacity duration-150 ${
                        isActive
                          ? 'bg-[linear-gradient(to_right,transparent_0%,#212128_32px,#212128_100%)]'
                          : view === 'trash' || isEditing
                            ? 'bg-[linear-gradient(to_right,transparent_0%,#111115_32px,#111115_100%)] group-hover:bg-[linear-gradient(to_right,transparent_0%,#1B1B21_32px,#1B1B21_100%)]'
                            : 'bg-[linear-gradient(to_right,transparent_0%,#1B1B21_32px,#1B1B21_100%)]'
                      } ${
                        isEditing || view === 'trash'
                          ? 'opacity-100'
                          : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100'
                      }`}
                    >
                        {view === 'trash' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleRestore(song)}
                              className="flex items-center gap-1.5 rounded-lg bg-white/[0.10] px-3 py-1.5 text-[13px] font-medium text-[#F4F1EA] transition hover:bg-white/[0.16]"
                              title="Restore to library"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(song, true)}
                              className="rounded-lg p-1.5 text-[#8A8883] transition hover:bg-rose-500/15 hover:text-rose-400"
                              title="Delete permanently"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleFavorite(song)}
                              className={`rounded-lg p-1.5 transition ${
                                song.is_favorite
                                  ? 'text-[#D8A35D] hover:bg-white/[0.08]'
                                  : 'text-[#8A8883] hover:bg-white/[0.08] hover:text-[#D8A35D]'
                              }`}
                              title={song.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
                            >
                              <Star
                                className={`h-4 w-4 ${song.is_favorite ? 'fill-current' : ''}`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => (isEditing ? setEditingId(null) : startEdit(song))}
                              className={`rounded-lg p-1.5 transition ${
                                isEditing
                                  ? 'bg-[#EFECE6] text-[#0D0D0F]'
                                  : 'text-[#8A8883] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
                              }`}
                              title="Edit song details"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            {song.source_type === 'youtube' && song.youtube_url && (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() =>
                                  onRetranscribeYoutube(
                                    song.youtube_url!,
                                    song.ai_mode ?? 'piano_vocal'
                                  )
                                }
                                className="rounded-lg p-1.5 text-[#8A8883] transition hover:bg-white/[0.08] hover:text-[#F4F1EA] disabled:opacity-40"
                                title="Re-transcribe from YouTube"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                            )}
                            <a
                              href={getLibraryDownloadUrl(song.id)}
                              download={`${song.title}.mid`}
                              className="rounded-lg p-1.5 text-[#8A8883] transition hover:bg-white/[0.08] hover:text-[#F4F1EA]"
                              title="Download .mid file"
                            >
                              <Download className="h-4 w-4" />
                            </a>
                            <button
                              type="button"
                              onClick={() => void handleDelete(song, false)}
                              className="rounded-lg p-1.5 text-[#8A8883] transition hover:bg-rose-500/15 hover:text-rose-400"
                              title="Move to trash"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                    </div>
                  </div>

                  {/* Inline Editor */}
                  {isEditing && (
                    <div className="space-y-2 border-t border-white/[0.07] bg-[#0B0B0D]/75 px-3.5 py-3 text-[13px]">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Song title"
                          className="rounded-lg border border-white/[0.10] bg-[#141418] px-2.5 py-1.5 text-[13px] text-[#F4F1EA] outline-none focus:border-[#D8A35D]/50"
                        />
                        <input
                          type="text"
                          value={editArtist}
                          onChange={(e) => setEditArtist(e.target.value)}
                          placeholder="Artist (optional)"
                          className="rounded-lg border border-white/[0.10] bg-[#141418] px-2.5 py-1.5 text-[13px] text-[#F4F1EA] outline-none focus:border-[#D8A35D]/50"
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="number"
                          min={30}
                          max={300}
                          value={editBpm}
                          onChange={(e) => setEditBpm(e.target.value)}
                          placeholder={`BPM (${Math.round(song.bpm)})`}
                          className="rounded-lg border border-white/[0.10] bg-[#141418] px-2.5 py-1.5 font-mono text-[13px] text-[#F4F1EA] outline-none focus:border-[#D8A35D]/50"
                        />
                        <input
                          type="text"
                          value={editTags}
                          onChange={(e) => setEditTags(e.target.value)}
                          placeholder="Tags e.g. Jazz, Practice"
                          className="col-span-2 rounded-lg border border-white/[0.10] bg-[#141418] px-2.5 py-1.5 text-[13px] text-[#F4F1EA] outline-none focus:border-[#D8A35D]/50"
                        />
                      </div>
                      <input
                        type="text"
                        value={editMemo}
                        onChange={(e) => setEditMemo(e.target.value)}
                        placeholder="Practice note (e.g. Tricky run at bar 62)"
                        className="w-full rounded-lg border border-white/[0.10] bg-[#141418] px-2.5 py-1.5 text-[13px] text-[#F4F1EA] outline-none focus:border-[#D8A35D]/50"
                      />
                      <div className="flex justify-end gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg px-3 py-1.5 text-[13px] text-[#9A9892] hover:bg-white/[0.06] hover:text-[#F4F1EA]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit || !editTitle.trim()}
                          onClick={() => void handleSaveEdit(song.id)}
                          className="flex items-center gap-1 rounded-lg bg-[#EFECE6] px-3.5 py-1.5 text-[13px] font-semibold text-[#0D0D0F] hover:bg-white disabled:opacity-40"
                        >
                          {savingEdit ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quiet Single-Line Footer: Import .mid on left, optional Favorites/Trash only when relevant */}
      <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] bg-white/[0.015] px-5 py-3 text-[13px]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onUploadMidiClick}
            className="flex items-center gap-2 font-medium text-[#B8B5AE] transition hover:text-[#F4F1EA]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import .mid</span>
          </button>

          {hasActiveSong && onSwitchFreePlay && (
            <>
              <span className="text-white/15">·</span>
              <button
                type="button"
                onClick={onSwitchFreePlay}
                className="font-medium text-[#8A8883] transition hover:text-[#F4F1EA]"
              >
                Free Play
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          {showFavoritesToggle && (
            <button
              type="button"
              onClick={() => {
                setView((v) => (v === 'favorites' ? 'all' : 'favorites'));
                setEditingId(null);
              }}
              className={`flex items-center gap-1.5 font-medium transition ${
                view === 'favorites'
                  ? 'text-[#E4B676]'
                  : 'text-[#8A8883] hover:text-[#F4F1EA]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${view === 'favorites' ? 'fill-current' : ''}`} />
              <span>Favorites</span>
            </button>
          )}

          {showTrashToggle && (
            <button
              type="button"
              onClick={() => {
                setView((v) => (v === 'trash' ? 'all' : 'trash'));
                setEditingId(null);
              }}
              className={`font-medium transition ${
                view === 'trash'
                  ? 'text-[#F4F1EA]'
                  : 'text-[#7A7873] hover:text-[#D2CFC8]'
              }`}
            >
              Trash ({stats?.trash_count ?? 0})
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
