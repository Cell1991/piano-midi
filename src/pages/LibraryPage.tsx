import React, { useState } from 'react';
import {
  ArrowRight,
  CircleNotch,
  FileAudio,
  Funnel,
  MagnifyingGlass,
  MusicNote,
  Play,
  Sparkle,
  UploadSimple,
  X,
  YoutubeLogo,
} from '@phosphor-icons/react';
import { LibrarySong } from '../engine/SongLibraryApi';
import { TranscribeProgress, YoutubeTranscribeMode } from '../engine/YoutubeTranscriber';
import { LibrarySourceFilter, SongLibrarySection } from '../components/SongLibrarySection';
import { ParsedMidiFile } from '../types/midi';

interface LibraryPageProps {
  activeSong: ParsedMidiFile | null;
  activeLibrarySongId: string | null;
  ytUrl: string;
  onYtUrlChange: (val: string) => void;
  isYoutubeUrl: boolean;
  ytMode: YoutubeTranscribeMode;
  onYtModeChange: (mode: YoutubeTranscribeMode) => void;
  ytLoading: boolean;
  ytProgress: TranscribeProgress | null;
  ytError: string | null;
  onClearYtError: () => void;
  humanizeTranscribeStage: (stage: string) => string;
  libraryRefreshKey: number;
  onSubmitYoutube: (e: React.FormEvent) => void;
  onSelectLibrarySong: (song: LibrarySong) => Promise<void>;
  onRetranscribeYoutube: (url: string, mode: YoutubeTranscribeMode) => void;
  onUploadMidiClick: () => void;
  onSwitchFreePlay: () => void;
  onOpenStage: () => void;
}

/**
 * Full-screen 2-column Repertoire & AI Transcription Workspace:
 *  - Left Pane: Import Zone (YouTube AI Transcription + .mid Upload + Active Stage Status)
 *  - Right Pane: Full-height Saved Song Library with Search & Source Filters (All / YouTube / .mid / Harmony)
 */
export const LibraryPage: React.FC<LibraryPageProps> = React.memo(
  ({
    activeSong,
    activeLibrarySongId,
    ytUrl,
    onYtUrlChange,
    isYoutubeUrl,
    ytMode,
    onYtModeChange,
    ytLoading,
    ytProgress,
    ytError,
    onClearYtError,
    humanizeTranscribeStage,
    libraryRefreshKey,
    onSubmitYoutube,
    onSelectLibrarySong,
    onRetranscribeYoutube,
    onUploadMidiClick,
    onSwitchFreePlay,
    onOpenStage,
  }) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [sourceFilter, setSourceFilter] = useState<LibrarySourceFilter>('all');

    const sourceTabs: { id: LibrarySourceFilter; label: string; icon?: React.ReactNode }[] = [
      { id: 'all', label: 'All Songs' },
      { id: 'youtube', label: 'YouTube AI', icon: <YoutubeLogo size={14} weight="fill" className="text-[#DC2626]" /> },
      { id: 'upload', label: '.mid File', icon: <FileAudio size={14} weight="regular" className="text-[#52514C]" /> },
      { id: 'harmony_export', label: 'Harmony', icon: <Sparkle size={13} weight="fill" className="text-[#9A5B13]" /> },
    ];

    return (
      <div className="fixed inset-x-0 bottom-0 top-[56px] z-20 flex flex-col overflow-hidden bg-[#F9F8F6] text-[#161614] lg:flex-row">
        {/* ==================== LEFT PANE: IMPORT & AI TRANSCRIPTION ==================== */}
        <aside className="gallery-scroll flex w-full shrink-0 flex-col gap-5 overflow-y-auto border-b border-black/[0.08] bg-[#F4F2EC]/75 p-5 lg:h-full lg:w-[400px] lg:border-b-0 lg:border-r xl:w-[440px] xl:p-6">
          <div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#787670]">
              Repertoire &amp; AI Transcription
            </p>
            <h1 className="font-editorial mt-1 text-[34px] font-normal leading-none text-[#161614]">
              Song Library
            </h1>
            <p className="mt-2 text-[14px] leading-relaxed text-[#52514C]">
              Transcribe songs from YouTube with GPU AI or import a{' '}
              <span className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[12px] text-[#161614]">
                .mid
              </span>{' '}
              file to practice and view sheet music.
            </p>
          </div>

          {/* Active Stage Song Card */}
          {activeSong && (
            <div className="gallery-card rounded-2xl p-4 shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.07),0_1px_3px_rgba(22,22,20,0.04)]">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#9A5B13]/[0.1] text-[#9A5B13]">
                  <MusicNote size={17} weight="fill" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#854D0E]">
                    Loaded on Stage
                  </div>
                  <div className="mt-0.5 truncate text-[14.5px] font-semibold text-[#161614]">
                    {activeSong.name.replace(/\.mid$/i, '')}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onSwitchFreePlay}
                  className="rounded-full px-3 py-1.5 text-[12.5px] font-medium text-[#6B6963] transition hover:bg-black/[0.05] hover:text-[#161614]"
                >
                  Clear (Free Play)
                </button>
                <button
                  type="button"
                  onClick={onOpenStage}
                  className="flex items-center gap-1.5 rounded-full bg-[#161614] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-[#2C2C29]"
                >
                  <Play size={12} weight="fill" />
                  <span>Open Play View</span>
                </button>
              </div>
            </div>
          )}

          {/* Zone 1: YouTube AI Transcription */}
          <div className="gallery-card overflow-hidden rounded-2xl">
            <div className="flex items-center gap-2 border-b border-black/[0.06] bg-[#FAF9F6] px-4 py-3">
              <YoutubeLogo size={17} weight="fill" className="text-[#DC2626]" />
              <span className="text-[13.5px] font-semibold text-[#161614]">
                YouTube to MIDI (GPU AI)
              </span>
            </div>

            <form onSubmit={onSubmitYoutube} className="space-y-3.5 p-4">
              <div className="flex items-center gap-2 rounded-xl border border-black/[0.1] bg-[#F9F8F6] px-3 py-2.5 focus-within:border-[#9A5B13]/60 focus-within:bg-white">
                <input
                  type="text"
                  value={ytUrl}
                  onChange={(e) => {
                    onYtUrlChange(e.target.value);
                    if (ytError) onClearYtError();
                  }}
                  placeholder="Paste YouTube URL here..."
                  disabled={ytLoading}
                  className="min-w-0 flex-1 bg-transparent text-[14px] text-[#161614] placeholder:text-[#918F88] outline-none"
                />
                {!ytLoading && ytUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onYtUrlChange('');
                      onClearYtError();
                    }}
                    className="rounded-full p-1 text-[#85837C] transition hover:bg-black/[0.06] hover:text-[#161614]"
                    title="Clear URL"
                  >
                    <X size={14} weight="regular" />
                  </button>
                )}
              </div>

              <div>
                <div className="mb-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#787670]">
                  AI Audio Isolation Mode
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['piano_vocal', 'Piano + Vocal', 'Remove vocals and keep full 88-key piano'],
                      ['piano_band', 'Full Band', 'Isolate piano stem from full band mix'],
                      ['solo_piano', 'Solo Piano', 'Transcribe directly from solo piano audio'],
                      ['vocal_melody', 'Vocal Melody', 'Isolate singing voice and transcribe lead vocal melody'],
                    ] as const
                  ).map(([id, label, tip]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={ytLoading}
                      onClick={() => onYtModeChange(id)}
                      title={tip}
                      className={`rounded-xl px-3 py-2 text-left text-[12.5px] font-medium transition ${
                        ytMode === id
                          ? 'bg-[#161614] text-white shadow-sm'
                          : 'bg-[#F4F2EC] text-[#52514C] hover:bg-[#EAE7DF] hover:text-[#161614]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={ytLoading || !isYoutubeUrl}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#9A5B13] px-4 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#824B0E] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {ytLoading ? (
                  <CircleNotch size={16} weight="bold" className="animate-spin" />
                ) : (
                  <ArrowRight size={16} weight="bold" />
                )}
                <span>{ytLoading ? 'Transcribing...' : 'Transcribe YouTube'}</span>
              </button>

              {ytLoading && ytProgress && (
                <div className="rounded-xl bg-[#F7F6F2] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
                    <span className="truncate font-medium text-[#2B2A27]">
                      {humanizeTranscribeStage(ytProgress.stage)}
                    </span>
                    <span className="shrink-0 font-mono font-semibold text-[#9A5B13]">
                      {ytProgress.progress}%
                    </span>
                  </div>
                  <div className="h-[4px] w-full overflow-hidden rounded-full bg-black/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#9A5B13] transition-all duration-300"
                      style={{ width: `${ytProgress.progress}%` }}
                    />
                  </div>
                </div>
              )}

              {ytError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800">
                  {ytError}
                </div>
              )}
            </form>
          </div>

          {/* Zone 2: Local .mid File Upload */}
          <button
            type="button"
            onClick={onUploadMidiClick}
            className="group flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-black/[0.16] bg-white/70 px-4 py-5 text-center transition hover:border-[#9A5B13]/60 hover:bg-white"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#9A5B13]/[0.09] text-[#9A5B13] transition group-hover:scale-105">
              <UploadSimple size={19} weight="regular" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-[#161614]">
                Import .mid File
              </div>
              <div className="mt-0.5 text-[12.5px] text-[#787670]">
                Click to browse or drag &amp; drop a .mid file anywhere
              </div>
            </div>
          </button>
        </aside>

        {/* ==================== RIGHT PANE: FILTERABLE SONG COLLECTION ==================== */}
        <main className="flex min-h-0 flex-1 flex-col bg-white">
          {/* Top Search & Source Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] bg-[#FAF9F6] px-6 py-3.5">
            {/* Search Input */}
            <div className="flex min-w-[220px] flex-1 items-center gap-2.5 rounded-xl border border-black/[0.09] bg-white px-3.5 py-2 focus-within:border-[#9A5B13]/60">
              <MagnifyingGlass size={16} weight="regular" className="shrink-0 text-[#85837C]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search songs, artists, or tags..."
                className="min-w-0 flex-1 bg-transparent text-[14px] text-[#161614] placeholder:text-[#918F88] outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-full p-0.5 text-[#85837C] hover:bg-black/[0.05] hover:text-[#161614]"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Source Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 hidden items-center gap-1 font-mono text-[11px] uppercase tracking-[0.06em] text-[#85837C] sm:flex">
                <Funnel size={13} />
                <span>Source:</span>
              </span>
              {sourceTabs.map((tab) => {
                const active = sourceFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSourceFilter(tab.id)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition ${
                      active
                        ? 'bg-[#161614] text-white shadow-sm'
                        : 'bg-white text-[#52514C] ring-1 ring-inset ring-black/[0.08] hover:bg-[#F4F2EC] hover:text-[#161614]'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Full-Height Repertoire Rows */}
          <SongLibrarySection
            fullPage={true}
            activeSongId={activeLibrarySongId}
            hasActiveSong={Boolean(activeSong)}
            searchQuery={searchQuery}
            sourceFilter={sourceFilter}
            refreshKey={libraryRefreshKey}
            disabled={ytLoading}
            onSelectLibrarySong={onSelectLibrarySong}
            onRetranscribeYoutube={onRetranscribeYoutube}
            onUploadMidiClick={onUploadMidiClick}
            onSwitchFreePlay={onSwitchFreePlay}
          />
        </main>
      </div>
    );
  }
);
LibraryPage.displayName = 'LibraryPage';
