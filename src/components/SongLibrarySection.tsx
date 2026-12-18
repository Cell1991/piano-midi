import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowsClockwise,
  Check,
  CircleNotch,
  DownloadSimple,
  FileAudio,
  PencilSimple,
  Star,
  Trash,
  UploadSimple,
  YoutubeLogo,
} from '@phosphor-icons/react';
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
export type LibrarySourceFilter = 'all' | 'youtube' | 'upload' | 'harmony_export';

interface SongLibrarySectionProps {
  activeSongId: string | null;
  hasActiveSong?: boolean;
  searchQuery: string;
  sourceFilter?: LibrarySourceFilter;
  refreshKey: number;
  disabled?: boolean;
  onSelectLibrarySong: (song: LibrarySong) => Promise<void>;
  onRetranscribeYoutube: (url: string, mode: YoutubeTranscribeMode) => void;
  onUploadMidiClick: () => void;
  onSwitchFreePlay?: () => void;
  fullPage?: boolean;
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
  sourceFilter = 'all',
  refreshKey,
  disabled = false,
  onSelectLibrarySong,
  onRetranscribeYoutube,
  onUploadMidiClick,
  onSwitchFreePlay,
  fullPage = false,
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
        source: sourceFilter === 'all' ? undefined : sourceFilter,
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
  }, [view, trimmedQuery, sourceFilter]);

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
    <div className={`bg-white text-[#161614] ${fullPage ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
      {/* Contextual Sub-header ONLY when inside Trash or Favorites view */}
      {view !== 'all' && (
        <div className="flex items-center justify-between border-b border-black/[0.07] bg-[#F7F6F2] px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setView('all');
              setEditingId(null);
            }}
            className="flex items-center gap-1.5 text-[13px] font-medium text-[#52514C] transition hover:text-[#161614]"
          >
            <ArrowLeft size={14} weight="regular" />
            <span>Back to Library</span>
          </button>
          <span className="text-[12.5px] font-semibold uppercase tracking-[0.06em] text-[#787670]">
            {view === 'trash' ? 'Trash' : 'Favorites'}
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-3 text-[13px] text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLibrary()}
            className="shrink-0 font-semibold text-rose-900 underline underline-offset-2 hover:text-rose-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Clean, Airy Repertoire Rows */}
      <div
        className={`gallery-scroll px-3 py-2.5 ${
          fullPage ? 'min-h-0 flex-1 overflow-y-auto' : 'max-h-[340px] overflow-y-auto'
        }`}
      >
        {loading && songs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-[14px] text-[#787670]">
            <CircleNotch size={17} weight="bold" className="animate-spin text-[#9A5B13]" />
            <span>Loading song library...</span>
          </div>
        ) : songs.length === 0 ? (
          <div className="px-4 py-12 text-center text-[14px] text-[#787670]">
            {view === 'trash'
              ? 'Trash is empty'
              : view === 'favorites'
                ? 'No favorite songs yet'
                : trimmedQuery
                  ? `No songs matching "${trimmedQuery}"`
                  : 'No songs yet — paste a YouTube link above or import a .mid file below'}
          </div>
        ) : (
          <div className="divide-y divide-black/[0.045]">
            {songs.map((song) => {
              const isActive = activeSongId === song.id;
              const isEditing = editingId === song.id;

              return (
                <div
                  key={song.id}
                  className={`group relative overflow-hidden rounded-xl transition-colors ${
                    isActive
                      ? 'bg-[#F4F2EC] shadow-[inset_3px_0_0_0_#9A5B13]'
                      : 'hover:bg-[#F7F6F2]'
                  }`}
                >
                  <div className="relative flex items-center justify-between gap-3 px-4 py-3.5">
                    {/* Song Title (Crisp Flush-Left, Full Thai + Latin Legibility) */}
                    <button
                      type="button"
                      disabled={disabled || view === 'trash' || loadingSongId === song.id}
                      onClick={() => void handlePickSong(song)}
                      className="min-w-0 flex-1 text-left disabled:cursor-default"
                      title={view === 'trash' ? 'Restore first to play' : 'Click to open and play'}
                    >
                      <div className="flex items-center gap-2">
                        {song.is_favorite && view !== 'trash' && (
                          <Star size={14} weight="fill" className="shrink-0 text-[#9A5B13]" />
                        )}
                        <span
                          className={`truncate text-[15px] leading-[1.5] ${
                            isActive
                              ? 'font-semibold text-[#161614]'
                              : 'font-medium text-[#242320] group-hover:text-[#161614]'
                          }`}
                        >
                          {song.title}
                        </span>
                        {loadingSongId === song.id && (
                          <CircleNotch size={15} weight="bold" className="shrink-0 animate-spin text-[#9A5B13]" />
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#787670]">
                        {song.source_type === 'youtube' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-inset ring-rose-200/70">
                            <YoutubeLogo size={11} weight="fill" />
                            <span>YouTube</span>
                          </span>
                        ) : song.source_type === 'harmony_export' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-[#854D0E] ring-1 ring-inset ring-amber-200/80">
                            <span>Harmony</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.045] px-2 py-0.5 text-[11px] font-medium text-[#52514C]">
                            <FileAudio size={11} weight="regular" />
                            <span>.mid</span>
                          </span>
                        )}
                        {song.artist && (
                          <span className="max-w-[200px] truncate font-medium text-[#5A5853]">
                            {song.artist}
                          </span>
                        )}
                        {song.tags.map((t) => (
                          <span key={t.id} className="rounded bg-black/[0.04] px-1.5 py-0.5 text-[11.5px]">
                            #{t.name}
                          </span>
                        ))}
                        {song.memo && <span className="truncate italic">{song.memo}</span>}
                      </div>
                    </button>

                    {/* Right Side: Quiet Tabular Duration */}
                    <span
                      className={`shrink-0 font-mono text-[13px] tabular-nums text-[#787670] transition-opacity duration-150 ${
                        isEditing || view === 'trash'
                          ? 'pointer-events-none opacity-0'
                          : 'group-hover:opacity-0'
                      }`}
                    >
                      {formatDuration(song.duration_ms)}
                    </span>

                    {/* Hover / Trash Action Tray with Matching Light Feather Mask */}
                    <div
                      className={`absolute inset-y-0 right-0 flex items-center gap-0.5 pl-10 pr-3 transition-opacity duration-150 ${
                        isActive
                          ? 'bg-[linear-gradient(to_right,transparent_0%,#F4F2EC_32px,#F4F2EC_100%)]'
                          : view === 'trash' || isEditing
                            ? 'bg-[linear-gradient(to_right,transparent_0%,#FFFFFF_32px,#FFFFFF_100%)] group-hover:bg-[linear-gradient(to_right,transparent_0%,#F7F6F2_32px,#F7F6F2_100%)]'
                            : 'bg-[linear-gradient(to_right,transparent_0%,#F7F6F2_32px,#F7F6F2_100%)]'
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
                            className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)] ring-1 ring-inset ring-black/[0.08] transition hover:bg-[#FAF9F6]"
                            title="Restore to library"
                          >
                            <ArrowCounterClockwise size={14} weight="regular" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(song, true)}
                            className="rounded-full p-2 text-[#787670] transition hover:bg-rose-100 hover:text-rose-700"
                            title="Delete permanently"
                          >
                            <Trash size={15} weight="regular" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleFavorite(song)}
                            className={`rounded-full p-2 transition ${
                              song.is_favorite
                                ? 'text-[#9A5B13] hover:bg-black/[0.05]'
                                : 'text-[#787670] hover:bg-black/[0.05] hover:text-[#9A5B13]'
                            }`}
                            title={song.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
                          >
                            <Star size={16} weight={song.is_favorite ? 'fill' : 'regular'} />
                          </button>
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(song))}
                            className={`rounded-full p-2 transition ${
                              isEditing
                                ? 'bg-[#161614] text-white'
                                : 'text-[#787670] hover:bg-black/[0.05] hover:text-[#161614]'
                            }`}
                            title="Edit song details"
                          >
                            <PencilSimple size={16} weight="regular" />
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
                              className="rounded-full p-2 text-[#787670] transition hover:bg-black/[0.05] hover:text-[#161614] disabled:opacity-40"
                              title="Re-transcribe from YouTube"
                            >
                              <ArrowsClockwise size={16} weight="regular" />
                            </button>
                          )}
                          <a
                            href={getLibraryDownloadUrl(song.id)}
                            download={`${song.title}.mid`}
                            className="rounded-full p-2 text-[#787670] transition hover:bg-black/[0.05] hover:text-[#161614]"
                            title="Download .mid file"
                          >
                            <DownloadSimple size={16} weight="regular" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleDelete(song, false)}
                            className="rounded-full p-2 text-[#787670] transition hover:bg-rose-100 hover:text-rose-700"
                            title="Move to trash"
                          >
                            <Trash size={16} weight="regular" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Editor */}
                  {isEditing && (
                    <div className="space-y-2.5 border-t border-black/[0.07] bg-[#F7F6F2] px-4 py-3.5 text-[13px]">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Song title"
                          className="rounded-lg bg-white px-3 py-2 text-[13.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] outline-none focus:ring-[#161614]/40"
                        />
                        <input
                          type="text"
                          value={editArtist}
                          onChange={(e) => setEditArtist(e.target.value)}
                          placeholder="Artist (optional)"
                          className="rounded-lg bg-white px-3 py-2 text-[13.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] outline-none focus:ring-[#161614]/40"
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
                          className="rounded-lg bg-white px-3 py-2 font-mono text-[13.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] outline-none focus:ring-[#161614]/40"
                        />
                        <input
                          type="text"
                          value={editTags}
                          onChange={(e) => setEditTags(e.target.value)}
                          placeholder="Tags e.g. Jazz, Practice"
                          className="col-span-2 rounded-lg bg-white px-3 py-2 text-[13.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] outline-none focus:ring-[#161614]/40"
                        />
                      </div>
                      <input
                        type="text"
                        value={editMemo}
                        onChange={(e) => setEditMemo(e.target.value)}
                        placeholder="Practice note (e.g. Tricky run at bar 62)"
                        className="w-full rounded-lg bg-white px-3 py-2 text-[13.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] outline-none focus:ring-[#161614]/40"
                      />
                      <div className="flex justify-end gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[#6B6963] hover:bg-black/[0.05] hover:text-[#161614]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit || !editTitle.trim()}
                          onClick={() => void handleSaveEdit(song.id)}
                          className="flex items-center gap-1.5 rounded-full bg-[#161614] px-4 py-1.5 text-[13px] font-medium text-white hover:bg-[#2C2C29] disabled:opacity-40"
                        >
                          {savingEdit ? (
                            <CircleNotch size={14} weight="bold" className="animate-spin" />
                          ) : (
                            <Check size={14} weight="bold" />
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

      {/* Quiet Single-Line Footer */}
      <div className="flex items-center justify-between gap-3 border-t border-black/[0.07] bg-[#FAF9F6] px-5 py-3 text-[13px]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onUploadMidiClick}
            className="flex items-center gap-2 font-medium text-[#52514C] transition hover:text-[#161614]"
          >
            <UploadSimple size={15} weight="regular" />
            <span>Import .mid</span>
          </button>

          {hasActiveSong && onSwitchFreePlay && (
            <>
              <span className="text-black/15">·</span>
              <button
                type="button"
                onClick={onSwitchFreePlay}
                className="font-medium text-[#787670] transition hover:text-[#161614]"
              >
                Free Play
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-4">
          {showFavoritesToggle && (
            <button
              type="button"
              onClick={() => {
                setView((v) => (v === 'favorites' ? 'all' : 'favorites'));
                setEditingId(null);
              }}
              className={`flex items-center gap-1.5 font-medium transition ${
                view === 'favorites'
                  ? 'text-[#9A5B13]'
                  : 'text-[#6B6963] hover:text-[#161614]'
              }`}
            >
              <Star size={14} weight={view === 'favorites' ? 'fill' : 'regular'} />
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
                  ? 'text-[#161614] underline underline-offset-4'
                  : 'text-[#787670] hover:text-[#161614]'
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
