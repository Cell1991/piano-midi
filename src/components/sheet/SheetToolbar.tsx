import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  CaretLeft,
  CaretRight,
  CaretUp,
  DownloadSimple,
  FileCode,
  Keyboard,
  Pause,
  Play,
  Printer,
  Repeat,
  Timer,
  YoutubeLogo,
} from '@phosphor-icons/react';
import { DetectedKey } from '../../engine/KeyDetector';
import { QuantizedMeasure } from '../../engine/SheetMusicQuantizer';
import { downloadMusicXml, printEngravedScorePdf } from '../../engine/SheetPrintExporter';
import { ParsedMidiFile } from '../../types/midi';
import { findMeasureIndexByTime } from './useSheetPlayhead';

export interface SheetToolbarProps {
  open: boolean;
  zenMode: boolean;
  song: ParsedMidiFile;
  measures: QuantizedMeasure[];
  detectedKey: DetectedKey | null;
  effectiveTs: { tsNum: number; tsDen: number };
  currentTimeMs: number;
  getCurrentTimeMs?: () => number;
  currentMeasureNum: number;
  isPlaying: boolean;
  metronomeEnabled: boolean;
  showNoteNames: boolean;
  showRomanNumerals: boolean;
  hasYoutube: boolean;
  youtubeOpen: boolean;
  keyboardPlayEnabled: boolean;
  keyboardOctaveShift: number;
  onClose: () => void;
  onSeek: (ms: number) => void;
  onScheduleSeek: (ms: number) => void;
  onFlushPendingSeek: () => void;
  onWarpToPlayhead: (overrideTimeMs?: number) => void;
  onEnableAutoFollow: () => void;
  onPlayPause?: () => void;
  onLoopRangeChange?: (startMs: number | null, endMs: number | null) => void;
  onLoopVisualChange?: (enabled: boolean, startBar: number, endBar: number) => void;
  onToggleMetronome?: () => void;
  onToggleNoteNames: () => void;
  onToggleRomanNumerals: () => void;
  onToggleYoutube?: () => void;
  onToggleKeyboardPlay?: () => void;
}

function formatShortTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function parseTimeInputToMs(raw: string, maxMs: number): number | null {
  const trimmed = raw.trim().replace(/：/g, ':');
  if (!trimmed) return null;
  const dotMatch = trimmed.match(/^(\d+)\.(\d{2})$/);
  const normalized =
    dotMatch && Number(dotMatch[2]) < 60 ? `${dotMatch[1]}:${dotMatch[2]}` : trimmed;

  let totalSec: number | null = null;
  if (normalized.includes(':')) {
    const parts = normalized.split(':');
    if (parts.length === 2) {
      const mins = Number(parts[0]);
      const secs = Number(parts[1]);
      if (Number.isFinite(mins) && Number.isFinite(secs) && mins >= 0 && secs >= 0 && secs < 60) {
        totalSec = mins * 60 + secs;
      }
    } else if (parts.length === 3) {
      const hrs = Number(parts[0]);
      const mins = Number(parts[1]);
      const secs = Number(parts[2]);
      if (
        Number.isFinite(hrs) &&
        Number.isFinite(mins) &&
        Number.isFinite(secs) &&
        hrs >= 0 &&
        mins >= 0 &&
        mins < 60 &&
        secs >= 0 &&
        secs < 60
      ) {
        totalSec = hrs * 3600 + mins * 60 + secs;
      }
    }
  } else {
    const secs = Number(normalized);
    if (Number.isFinite(secs) && secs >= 0) {
      totalSec = secs;
    }
  }
  if (totalSec === null || !Number.isFinite(totalSec)) return null;
  return Math.max(0, Math.min(maxMs, Math.round(totalSec * 1000)));
}

export const SheetToolbar: React.FC<SheetToolbarProps> = React.memo(
  ({
    open,
    zenMode,
    song,
    measures,
    detectedKey,
    effectiveTs,
    currentTimeMs,
    getCurrentTimeMs,
    currentMeasureNum,
    isPlaying,
    metronomeEnabled,
    showNoteNames,
    showRomanNumerals,
    hasYoutube,
    youtubeOpen,
    keyboardPlayEnabled,
    keyboardOctaveShift,
    onClose,
    onSeek,
    onScheduleSeek,
    onFlushPendingSeek,
    onWarpToPlayhead,
    onEnableAutoFollow,
    onPlayPause,
    onLoopRangeChange,
    onLoopVisualChange,
    onToggleMetronome,
    onToggleNoteNames,
    onToggleRomanNumerals,
    onToggleYoutube,
    onToggleKeyboardPlay,
  }) => {
    const timelineRef = useRef<HTMLDivElement | null>(null);
    const hoverBubbleRef = useRef<HTMLDivElement | null>(null);
    const isScrubbingTimelineRef = useRef(false);
    const exportMenuRef = useRef<HTMLDivElement | null>(null);
    const timeInputRef = useRef<HTMLInputElement | null>(null);
    const measureInputRef = useRef<HTMLInputElement | null>(null);
    const onLoopRangeChangeRef = useRef(onLoopRangeChange);
    onLoopRangeChangeRef.current = onLoopRangeChange;
    const onLoopVisualChangeRef = useRef(onLoopVisualChange);
    onLoopVisualChangeRef.current = onLoopVisualChange;

    const [exportMenuOpen, setExportMenuOpen] = useState(false);
    const [loopEnabled, setLoopEnabled] = useState(false);
    const [loopStartBar, setLoopStartBar] = useState(1);
    const [loopEndBar, setLoopEndBar] = useState(1);
    const [loopStartDraft, setLoopStartDraft] = useState('1');
    const [loopEndDraft, setLoopEndDraft] = useState('1');
    const [isEditingTime, setIsEditingTime] = useState(false);
    const [timeDraft, setTimeDraft] = useState('');
    const [isEditingMeasure, setIsEditingMeasure] = useState(false);
    const [measureDraft, setMeasureDraft] = useState('');

    // Reset loop & inline editors whenever song changes
    useEffect(() => {
      setLoopEnabled(false);
      setLoopStartBar(1);
      setLoopEndBar(1);
      setLoopStartDraft('1');
      setLoopEndDraft('1');
      setIsEditingTime(false);
      setTimeDraft('');
      setIsEditingMeasure(false);
      setMeasureDraft('');
      setExportMenuOpen(false);
      onLoopRangeChangeRef.current?.(null, null);
      onLoopVisualChangeRef.current?.(false, 1, 1);
    }, [song]);

    useEffect(() => {
      onLoopVisualChangeRef.current?.(loopEnabled, loopStartBar, loopEndBar);
    }, [loopEnabled, loopStartBar, loopEndBar]);

    // Close export popover when clicking outside or pressing Escape
    useEffect(() => {
      if (!exportMenuOpen) return;
      const onPointerDown = (e: PointerEvent) => {
        if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
          setExportMenuOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setExportMenuOpen(false);
      };
      window.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [exportMenuOpen]);

    const durationMs = song.durationMs || 1;
    const progressPct = Math.max(0, Math.min(100, (currentTimeMs / durationMs) * 100));

    const seekFromTimelineClientX = (clientX: number, immediateSeek = false) => {
      if (!timelineRef.current) return;
      onEnableAutoFollow();
      const rect = timelineRef.current.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const targetMs = ratio * Math.max(1, song.durationMs);
      if (immediateSeek) {
        onSeek(targetMs);
      } else {
        onScheduleSeek(targetMs);
      }
    };

    const openTimeEditor = () => {
      setTimeDraft(formatShortTime(currentTimeMs));
      setIsEditingTime(true);
      requestAnimationFrame(() => {
        timeInputRef.current?.focus();
        timeInputRef.current?.select();
      });
    };

    const commitTimeEditor = () => {
      const parsedMs = parseTimeInputToMs(timeDraft, durationMs);
      setIsEditingTime(false);
      if (parsedMs !== null) {
        onEnableAutoFollow();
        onSeek(parsedMs);
        onWarpToPlayhead(parsedMs);
      }
    };

    const openMeasureEditor = () => {
      setMeasureDraft(String(currentMeasureNum));
      setIsEditingMeasure(true);
      requestAnimationFrame(() => {
        measureInputRef.current?.focus();
        measureInputRef.current?.select();
      });
    };

    const commitMeasureEditor = () => {
      const parsed = parseInt(measureDraft.trim(), 10);
      setIsEditingMeasure(false);
      if (!Number.isNaN(parsed) && measures.length > 0) {
        const targetIdx = Math.max(0, Math.min(measures.length - 1, parsed - 1));
        const targetMs = measures[targetIdx].startTimeMs + 2;
        onEnableAutoFollow();
        onSeek(targetMs);
        onWarpToPlayhead(targetMs);
      }
    };

    const updateHoverBubble = (clientX: number) => {
      const bubble = hoverBubbleRef.current;
      if (!bubble || !timelineRef.current) return;
      const rect = timelineRef.current.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const targetMs = ratio * Math.max(1, song.durationMs);
      const mIdx = findMeasureIndexByTime(measures, targetMs);
      const matchedMeasure = mIdx >= 0 ? measures[mIdx] : measures[measures.length - 1];
      const measureNum = (matchedMeasure?.measureIndex ?? 0) + 1;
      const chord = matchedMeasure?.chordLabel;
      bubble.style.display = 'block';
      bubble.style.left = `${ratio * 100}%`;
      bubble.textContent = `Bar ${measureNum}${chord ? ` · ${chord}` : ''} · ${formatShortTime(targetMs)}`;
    };

    const hideHoverBubble = () => {
      if (hoverBubbleRef.current) {
        hoverBubbleRef.current.style.display = 'none';
      }
    };

    return (
      <div
        className={`relative z-20 flex h-[50px] items-center justify-between gap-3 border-b border-white/[0.07] bg-[#101014]/96 px-5 backdrop-blur-xl ${
          zenMode ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
      >
        {/* Left: Editorial Score Telemetry (Key · BPM/Metronome · Loop · Note Names) */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {measures.length > 0 && detectedKey ? (
            <span
              className="font-editorial shrink-0 text-[21px] italic leading-none text-[#F4F1EA]"
              title={`Detected Key: ${detectedKey.displayName}`}
            >
              {detectedKey.displayName}
            </span>
          ) : (
            <span className="font-editorial shrink-0 text-[20px] italic leading-none text-[#9A9892]">
              Score
            </span>
          )}

          {onToggleMetronome && (
            <>
              <span className="text-[#4A4844]">·</span>
              <button
                type="button"
                onClick={onToggleMetronome}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 font-mono text-[13px] font-medium transition ${
                  metronomeEnabled
                    ? 'bg-[#D8A35D]/18 text-[#E8BC7E] ring-1 ring-inset ring-[#D8A35D]/40'
                    : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                }`}
                title="Toggle Metronome"
              >
                <Timer size={14} weight="regular" />
                <span>
                  {song.bpm ?? 120} BPM · {effectiveTs.tsNum}/{effectiveTs.tsDen}
                </span>
              </button>
            </>
          )}

          {measures.length > 0 && onLoopRangeChange && (
            <div
              className={`hidden items-center rounded-lg transition lg:flex ${
                loopEnabled ? 'border border-[#D8A35D]/35 bg-[#D8A35D]/[0.12] px-1' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  if (loopEnabled) {
                    setLoopEnabled(false);
                    onLoopRangeChange(null, null);
                  } else {
                    const sBar = currentMeasureNum;
                    const eBar = currentMeasureNum;
                    setLoopEnabled(true);
                    setLoopStartBar(sBar);
                    setLoopEndBar(eBar);
                    setLoopStartDraft(String(sBar));
                    setLoopEndDraft(String(eBar));
                    const startM = measures[sBar - 1];
                    const endM = measures[eBar - 1];
                    if (startM && endM) {
                      onLoopRangeChange(startM.startTimeMs, endM.endTimeMs);
                      const curMs = getCurrentTimeMs ? getCurrentTimeMs() : currentTimeMs;
                      if (!isPlaying || curMs < startM.startTimeMs || curMs >= endM.endTimeMs - 160) {
                        onSeek(startM.startTimeMs + 2);
                      }
                    }
                  }
                }}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                  loopEnabled
                    ? 'text-[#E8BC7E]'
                    : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                }`}
                title="Loop selected measures (A-B Loop)"
              >
                <Repeat size={16} weight="regular" />
                {!loopEnabled && <span className="hidden xl:inline">Loop</span>}
              </button>

              {loopEnabled && (
                <div className="flex items-center gap-0.5 pr-1.5 text-[13px] text-[#E8BC7E]">
                  <input
                    type="number"
                    min={1}
                    max={measures.length}
                    value={loopStartDraft}
                    onChange={(e) => {
                      setLoopStartDraft(e.target.value);
                    }}
                    onBlur={() => {
                      const parsed = parseInt(loopStartDraft, 10);
                      const sBar = Number.isNaN(parsed)
                        ? loopStartBar
                        : Math.max(1, Math.min(measures.length, parsed));
                      const eBar = Math.max(sBar, loopEndBar);
                      setLoopStartBar(sBar);
                      setLoopStartDraft(String(sBar));
                      setLoopEndBar(eBar);
                      setLoopEndDraft(String(eBar));
                      const startM = measures[sBar - 1];
                      const endM = measures[eBar - 1];
                      if (startM && endM) {
                        onLoopRangeChange(startM.startTimeMs, endM.endTimeMs);
                        onSeek(startM.startTimeMs + 2);
                      }
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        const delta = e.key === 'ArrowUp' ? 1 : -1;
                        const sBar = Math.max(1, Math.min(measures.length, loopStartBar + delta));
                        const eBar = Math.max(sBar, loopEndBar);
                        setLoopStartBar(sBar);
                        setLoopStartDraft(String(sBar));
                        setLoopEndBar(eBar);
                        setLoopEndDraft(String(eBar));
                        const startM = measures[sBar - 1];
                        const endM = measures[eBar - 1];
                        if (startM && endM) {
                          onLoopRangeChange(startM.startTimeMs, endM.endTimeMs);
                          onSeek(startM.startTimeMs + 2);
                        }
                      }
                    }}
                    className="w-9 rounded bg-transparent py-0.5 text-center font-mono text-[13px] font-medium text-[#F4F1EA] outline-none [appearance:textfield] hover:bg-white/[0.08] focus:bg-white/15 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    title="Loop start measure (Enter or ↑/↓)"
                  />
                  <span className="select-none text-[#8A8883]">–</span>
                  <input
                    type="number"
                    min={loopStartBar}
                    max={measures.length}
                    value={loopEndDraft}
                    onChange={(e) => {
                      setLoopEndDraft(e.target.value);
                    }}
                    onBlur={() => {
                      const parsed = parseInt(loopEndDraft, 10);
                      const eBar = Number.isNaN(parsed)
                        ? loopEndBar
                        : Math.max(loopStartBar, Math.min(measures.length, parsed));
                      setLoopEndBar(eBar);
                      setLoopEndDraft(String(eBar));
                      const startM = measures[loopStartBar - 1];
                      const endM = measures[eBar - 1];
                      if (startM && endM) {
                        onLoopRangeChange(startM.startTimeMs, endM.endTimeMs);
                        const curMs = getCurrentTimeMs ? getCurrentTimeMs() : currentTimeMs;
                        if (curMs < startM.startTimeMs || curMs >= endM.endTimeMs - 120) {
                          onSeek(startM.startTimeMs + 2);
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        const delta = e.key === 'ArrowUp' ? 1 : -1;
                        const eBar = Math.max(
                          loopStartBar,
                          Math.min(measures.length, loopEndBar + delta)
                        );
                        setLoopEndBar(eBar);
                        setLoopEndDraft(String(eBar));
                        const startM = measures[loopStartBar - 1];
                        const endM = measures[eBar - 1];
                        if (startM && endM) {
                          onLoopRangeChange(startM.startTimeMs, endM.endTimeMs);
                        }
                      }
                    }}
                    className="w-9 rounded bg-transparent py-0.5 text-center font-mono text-[13px] font-medium text-[#F4F1EA] outline-none [appearance:textfield] hover:bg-white/[0.08] focus:bg-white/15 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    title="Loop end measure (Enter or ↑/↓)"
                  />
                </div>
              )}
            </div>
          )}

          {measures.length > 0 && (
            <button
              type="button"
              onClick={onToggleNoteNames}
              className={`hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition lg:flex ${
                showNoteNames
                  ? 'bg-[#D8A35D]/18 text-[#E8BC7E] ring-1 ring-inset ring-[#D8A35D]/40'
                  : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
              }`}
              title="Show note names (C D E F G A B) on sheet music"
            >
              <span>Notes</span>
            </button>
          )}

          {measures.length > 0 && detectedKey && (
            <button
              type="button"
              onClick={onToggleRomanNumerals}
              className={`hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition lg:flex ${
                showRomanNumerals
                  ? 'bg-[#D8A35D]/18 text-[#E8BC7E] ring-1 ring-inset ring-[#D8A35D]/40'
                  : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
              }`}
              title="Show Roman Numeral harmonic chord analysis (I, vi, IV, V7)"
            >
              <span>Roman</span>
            </button>
          )}

          {measures.length > 0 && (
            <div ref={exportMenuRef} className="relative hidden lg:block">
              <button
                type="button"
                onClick={() => setExportMenuOpen((v) => !v)}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                  exportMenuOpen
                    ? 'bg-white/[0.11] text-[#F4F1EA]'
                    : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                }`}
                title="Export MusicXML or Print A4 PDF score"
              >
                <DownloadSimple size={14} weight="regular" />
                <span>Export</span>
              </button>

              {exportMenuOpen && (
                <div className="animate-slide-down absolute left-0 top-[38px] z-50 w-60 rounded-xl border border-white/[0.10] bg-[#121216]/98 p-1.5 shadow-[0_20px_56px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      downloadMusicXml(song, measures, detectedKey);
                    }}
                    className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition hover:bg-white/[0.07]"
                  >
                    <FileCode size={16} weight="regular" className="mt-0.5 shrink-0 text-[#D8A35D]" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#F4F1EA]">
                        Export MusicXML (.musicxml)
                      </div>
                      <div className="text-[11.5px] text-[#8A8883]">
                        MuseScore · Dorico · ForScore
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      printEngravedScorePdf(song, measures, detectedKey, { showRomanNumerals });
                    }}
                    className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition hover:bg-white/[0.07]"
                  >
                    <Printer size={16} weight="regular" className="mt-0.5 shrink-0 text-[#C8C5BE]" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#F4F1EA]">
                        Print / Save PDF (A4)
                      </div>
                      <div className="text-[11.5px] text-[#8A8883]">
                        Engraved multi-line sheet score
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}

          {onToggleKeyboardPlay && (
            <button
              type="button"
              onClick={onToggleKeyboardPlay}
              aria-pressed={keyboardPlayEnabled}
              className={`hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition lg:flex ${
                keyboardPlayEnabled
                  ? 'bg-[#D8A35D]/18 text-[#E8BC7E] ring-1 ring-inset ring-[#D8A35D]/40'
                  : 'text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
              }`}
              title={
                keyboardPlayEnabled
                  ? `Computer Keyboard: ON (Z–M, Q–P, Space = Sustain, [ / ] = Octave ${keyboardOctaveShift >= 0 ? `+${keyboardOctaveShift}` : keyboardOctaveShift})`
                  : 'Toggle computer keyboard piano input'
              }
            >
              <Keyboard size={14} weight="regular" />
              <span>Keyboard</span>
            </button>
          )}
        </div>

        {/* Center: Tactile Hardware Transport Deck (YouTube Left of Play/Pause — Zero Dots) */}
        {onPlayPause && (
          <div className="flex shrink-0 items-center gap-2">
            {hasYoutube && onToggleYoutube && (
              <button
                type="button"
                onClick={onToggleYoutube}
                className={`flex h-8 items-center gap-2 rounded-lg border px-3.5 text-[13.5px] font-medium transition ${
                  youtubeOpen
                    ? 'border-[#E5484D]/60 bg-[#E5484D]/22 text-[#FFF2F2]'
                    : 'border-white/[0.11] bg-[#16161B] text-[#CECBC4] hover:border-white/[0.22] hover:text-[#F4F1EA]'
                }`}
                title={youtubeOpen ? 'Hide YouTube video panel' : 'Show synced YouTube video panel'}
              >
                <YoutubeLogo size={16} weight="fill" className="text-[#E5484D]" />
                <span>YouTube</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onWarpToPlayhead();
                onPlayPause();
              }}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#EFECE6] px-4 text-[13.5px] font-semibold text-[#0B0B0D] shadow-[0_1px_10px_rgba(239,236,230,0.16)] transition hover:bg-white"
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? <Pause size={14} weight="fill" /> : <Play size={14} weight="fill" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
          </div>
        )}

        {/* Right: Measure Stepper + Precision Brass Scrub Rail + Time + Collapse */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2.5">
          {measures.length > 0 && (
            <div className="hidden items-center gap-2.5 md:flex">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onWarpToPlayhead();
                    const prevIdx = Math.max(0, currentMeasureNum - 2);
                    onSeek(measures[prevIdx].startTimeMs + 2);
                  }}
                  className="rounded-md p-1 text-[#A8A59E] transition hover:bg-white/[0.06] hover:text-[#F4F1EA]"
                  title="Previous measure"
                >
                  <CaretLeft size={16} weight="regular" />
                </button>

                {isEditingMeasure ? (
                  <div className="flex min-w-[66px] items-center justify-center gap-0.5 font-mono text-[13px] font-medium">
                    <input
                      ref={measureInputRef}
                      type="text"
                      inputMode="numeric"
                      value={measureDraft}
                      onChange={(e) => setMeasureDraft(e.target.value)}
                      onBlur={commitMeasureEditor}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitMeasureEditor();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setIsEditingMeasure(false);
                        }
                      }}
                      aria-label="Enter measure number to jump to"
                      className="h-6 w-11 rounded border border-[#D8A35D]/50 bg-[#141418] px-1 text-center font-mono text-[13px] text-[#F4F1EA] outline-none"
                    />
                    <span className="text-[#7A7873]">/{measures.length}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={openMeasureEditor}
                    title="Click to jump to a measure number (e.g. 71)"
                    className="min-w-[66px] cursor-text rounded px-1.5 py-0.5 text-center font-mono text-[13px] font-medium text-[#E5E2DA] transition hover:bg-white/[0.06] hover:text-[#FAF8F4]"
                  >
                    {currentMeasureNum}
                    <span className="text-[#7A7873]">/{measures.length}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onWarpToPlayhead();
                    const nextIdx = Math.min(measures.length - 1, currentMeasureNum);
                    onSeek(measures[nextIdx].startTimeMs + 2);
                  }}
                  className="rounded-md p-1 text-[#A8A59E] transition hover:bg-white/[0.06] hover:text-[#F4F1EA]"
                  title="Next measure"
                >
                  <CaretRight size={16} weight="regular" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onWarpToPlayhead();
                    const loopStartM = loopEnabled ? measures[loopStartBar - 1] : undefined;
                    if (loopStartM) {
                      onSeek(loopStartM.startTimeMs + 2);
                    } else {
                      onSeek(0);
                    }
                  }}
                  className={`ml-0.5 flex h-7 w-7 items-center justify-center rounded-md transition ${
                    loopEnabled
                      ? 'text-[#E8BC7E] hover:bg-[#D8A35D]/15 hover:text-[#FAF0DF]'
                      : 'text-[#A8A59E] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                  }`}
                  title={
                    loopEnabled
                      ? `Restart to loop start (m. ${loopStartBar})`
                      : 'Restart to beginning (m. 1)'
                  }
                >
                  <ArrowCounterClockwise size={14} weight="regular" />
                </button>
              </div>

              <div
                ref={timelineRef}
                onPointerDown={(e) => {
                  isScrubbingTimelineRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekFromTimelineClientX(e.clientX, true);
                  updateHoverBubble(e.clientX);
                }}
                onPointerMove={(e) => {
                  updateHoverBubble(e.clientX);
                  if (isScrubbingTimelineRef.current) {
                    seekFromTimelineClientX(e.clientX, false);
                  }
                }}
                onPointerLeave={() => {
                  if (!isScrubbingTimelineRef.current) hideHoverBubble();
                }}
                onPointerUp={(e) => {
                  isScrubbingTimelineRef.current = false;
                  onFlushPendingSeek();
                  hideHoverBubble();
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  isScrubbingTimelineRef.current = false;
                  onFlushPendingSeek();
                  hideHoverBubble();
                }}
                className="group relative flex h-6 w-36 cursor-pointer touch-none items-center lg:w-52"
                title="Drag to scrub song timeline"
              >
                {/* Zero-re-render Hover/Drag Detail Bubble */}
                <div
                  ref={hoverBubbleRef}
                  style={{ display: 'none' }}
                  className="pointer-events-none absolute -top-8 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/[0.14] bg-[#141418] px-2.5 py-1 font-mono text-[12.5px] font-medium text-[#F4F1EA] shadow-xl"
                />

                <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/[0.14] transition-all group-hover:h-[4px]">
                  <div className="h-full bg-[#D8A35D]" style={{ width: `${progressPct}%` }} />
                </div>
                <div
                  className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F4F1EA] shadow-[0_1px_5px_rgba(0,0,0,0.65)] transition-transform group-hover:scale-125"
                  style={{ left: `${progressPct}%` }}
                />
              </div>

              <div className="flex items-center gap-0.5 font-mono text-[13px] tabular-nums text-[#9A9892]">
                {isEditingTime ? (
                  <input
                    ref={timeInputRef}
                    type="text"
                    inputMode="numeric"
                    value={timeDraft}
                    onChange={(e) => setTimeDraft(e.target.value)}
                    onBlur={commitTimeEditor}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitTimeEditor();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setIsEditingTime(false);
                      }
                    }}
                    placeholder="m:ss"
                    aria-label="Enter time to jump to (e.g. 2:39, 2.39, or 90)"
                    className="h-6 w-16 rounded border border-[#D8A35D]/50 bg-[#141418] px-1.5 text-center font-mono text-[13px] text-[#F4F1EA] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={openTimeEditor}
                    title="Click to jump to a timestamp (e.g. 2:39, 2.39, or 90 seconds)"
                    className="cursor-text rounded px-1 py-0.5 text-[#E5E2DA] transition hover:bg-white/[0.06] hover:text-[#FAF8F4]"
                  >
                    {formatShortTime(currentTimeMs)}
                  </button>
                )}
                <span className="text-[#5E5C58]">/</span>
                <span>{formatShortTime(durationMs)}</span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-[#C8C5BE] transition hover:bg-white/[0.06] hover:text-[#F4F1EA]"
            title={open ? 'Hide sheet music' : 'Show sheet music'}
          >
            <CaretUp
              size={16}
              weight="regular"
              className={`transition-transform duration-300 ${open ? '' : 'rotate-180'}`}
            />
            <span className="hidden sm:inline">{open ? 'Hide Score' : 'Score'}</span>
          </button>
        </div>
      </div>
    );
  }
);
SheetToolbar.displayName = 'SheetToolbar';
