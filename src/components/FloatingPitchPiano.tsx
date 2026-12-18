import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot, Root } from 'react-dom/client';
import {
  CaretLeft,
  CaretRight,
  DotsSixVertical,
  X,
} from '@phosphor-icons/react';
import { MidiEngine } from '../engine/MidiEngine';
import { isBlackKey, midiNoteToName } from '../engine/ChordDetector';

interface DocumentPictureInPictureAPI {
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
  window: Window | null;
}

type WindowWithDocumentPiP = Window & {
  documentPictureInPicture?: DocumentPictureInPictureAPI;
};

export type PitchPianoMode = 'closed' | 'os-pip' | 'popup-win' | 'docked';

export interface FloatingPitchPianoState {
  open: boolean;
  mode: PitchPianoMode;
  supportsDocumentPiP: boolean;
}

export interface FloatingPitchPianoHandle {
  /** 1-click toggle: opens true OS Always-on-Top PiP immediately (or closes if already open) */
  toggle: () => Promise<void>;
  /** Open directly into OS Always-on-Top PiP (falls back to popup window / docked if unsupported) */
  openPiP: () => Promise<void>;
  /** Close completely */
  close: () => void;
}

interface FloatingPitchPianoProps {
  midiEngine: MidiEngine;
  onUnlockAudio: () => void;
  onStateChange?: (state: FloatingPitchPianoState) => void;
}

interface KeyDef {
  midi: number;
  name: string;
  isBlack: boolean;
  /** Index among white keys (0..14) for white keys, or preceding white-key index for black keys */
  whiteIndex: number;
}

const STORAGE_POS_KEY = 'piamid_pip_piano_pos_v1';
const STORAGE_OCT_KEY = 'piamid_pip_piano_oct_v1';
const PANEL_W = 560;
const PANEL_H = 196;
const MIN_BASE_OCT = 1; // C1–C3 (MIDI 24..48)
const MAX_BASE_OCT = 6; // C6–C8 (MIDI 84..108)

function midiToFreqHz(midi: number): string {
  const hz = 440 * Math.pow(2, (midi - 69) / 12);
  return hz >= 1000 ? `${Math.round(hz)} Hz` : `${hz.toFixed(1)} Hz`;
}

function loadSavedOctave(): number {
  if (typeof window === 'undefined') return 4;
  try {
    const raw = Number(window.localStorage.getItem(STORAGE_OCT_KEY));
    if (Number.isInteger(raw) && raw >= MIN_BASE_OCT && raw <= MAX_BASE_OCT) {
      return raw;
    }
  } catch {
    // ignore
  }
  return 4; // C4–C6 default (ideal vocal & ear-training range)
}

function loadSavedPosition(): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 24, y: 80 };
  const fallback = {
    x: Math.max(16, window.innerWidth - PANEL_W - 24),
    y: Math.max(72, window.innerHeight - PANEL_H - 28),
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_POS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { x?: number; y?: number };
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      return {
        x: Math.max(12, Math.min(window.innerWidth - PANEL_W - 12, parsed.x)),
        y: Math.max(64, Math.min(window.innerHeight - PANEL_H - 12, parsed.y)),
      };
    }
  } catch {
    // ignore
  }
  return fallback;
}

function checkSupportsDocumentPiP(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDocumentPiP).documentPictureInPicture?.requestWindow === 'function'
  );
}

/**
 * Clones all Tailwind v4 / Vite dev & production stylesheets cleanly into a detached
 * Document PiP or popup window, resolving relative font/CSS URLs via <base>.
 */
function copyStylesToExternalWindow(targetWin: Window): void {
  const doc = targetWin.document;
  doc.title = 'PiaMid · Pocket Keys';

  // Ensure relative URLs inside cloned styles/links resolve against PiaMid origin
  const base = doc.createElement('base');
  base.href = `${window.location.origin}/`;
  doc.head.appendChild(base);

  // Copy <link rel="stylesheet"> with absolute hrefs and inline <style> blocks verbatim
  // (preserves Tailwind CSS v4 @property, @layer theme, and Vite HMR style blocks)
  const headNodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
  headNodes.forEach((node) => {
    if (node.tagName === 'LINK') {
      const linkEl = node as HTMLLinkElement;
      if (!linkEl.href) return;
      const clonedLink = doc.createElement('link');
      clonedLink.rel = 'stylesheet';
      clonedLink.href = linkEl.href;
      if (linkEl.crossOrigin) clonedLink.crossOrigin = linkEl.crossOrigin;
      doc.head.appendChild(clonedLink);
    } else if (node.tagName === 'STYLE') {
      const styleEl = doc.createElement('style');
      styleEl.textContent = node.textContent ?? '';
      doc.head.appendChild(styleEl);
    }
  });

  // Also copy adoptedStyleSheets if any exist
  const adopted = (document as Document & { adoptedStyleSheets?: CSSStyleSheet[] })
    .adoptedStyleSheets;
  if (adopted && adopted.length > 0) {
    for (const sheet of adopted) {
      try {
        const cssText = Array.from(sheet.cssRules)
          .map((r) => r.cssText)
          .join('\n');
        if (cssText) {
          const styleEl = doc.createElement('style');
          styleEl.textContent = cssText;
          doc.head.appendChild(styleEl);
        }
      } catch {
        // ignore cross-origin adopted sheet
      }
    }
  }

  // Self-contained base guarantees zero white flash and full-bleed resize behavior
  const baseStyle = doc.createElement('style');
  baseStyle.id = 'piamid-pip-base';
  baseStyle.textContent = `
    html, body, #piamid-pip-root {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background: #0E0E12;
      color: #F4F1EA;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
  `;
  doc.head.appendChild(baseStyle);
}

interface PitchPianoSurfaceProps {
  mode: Exclude<PitchPianoMode, 'closed'>;
  hostWindow: Window;
  midiEngine: MidiEngine;
  onUnlockAudio: () => void;
  onClose: () => void;
  /** Optional drag handler when rendered docked inside PiaMid */
  dragging?: boolean;
  onStartDrag?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

/**
 * Self-contained 2-Octave Pitch Piano UI.
 * Runs inside its own dedicated React root when in OS Document PiP / popup window so
 * every pointer event, button click, and keyboard shortcut executes natively inside the
 * visible OS window — immune to background-tab throttling even when Chrome is minimized!
 */
const PitchPianoSurface: React.FC<PitchPianoSurfaceProps> = ({
  mode,
  hostWindow,
  midiEngine,
  onUnlockAudio,
  onClose,
  dragging = false,
  onStartDrag,
}) => {
  const [baseOctave, setBaseOctave] = useState<number>(loadSavedOctave);
  const [holdMode, setHoldMode] = useState<boolean>(false);

  const [activeNotes, setActiveNotes] = useState<Set<number>>(() => new Set());
  const [heldNotes, setHeldNotes] = useState<Set<number>>(() => new Set());
  const [lastPitchMidi, setLastPitchMidi] = useState<number | null>(null);

  const pointerDownRef = useRef(false);
  const activePointerNoteRef = useRef<number | null>(null);
  const heldNotesRef = useRef<Set<number>>(heldNotes);
  heldNotesRef.current = heldNotes;
  const holdModeRef = useRef(holdMode);
  holdModeRef.current = holdMode;

  const isExternalWindow = mode === 'os-pip' || mode === 'popup-win';

  // Exact 2-octave layout: 25 keys (C[base]..C[base+2]) = 15 white + 10 black
  const { whiteKeys, blackKeys } = useMemo(() => {
    const startMidi = (baseOctave + 1) * 12; // C4 = 60
    const endMidi = startMidi + 24; // C6 = 84
    const whites: KeyDef[] = [];
    const blacks: KeyDef[] = [];
    let wIdx = 0;

    for (let m = startMidi; m <= endMidi; m++) {
      if (isBlackKey(m)) {
        blacks.push({
          midi: m,
          name: midiNoteToName(m),
          isBlack: true,
          whiteIndex: Math.max(0, wIdx - 1),
        });
      } else {
        whites.push({
          midi: m,
          name: midiNoteToName(m),
          isBlack: false,
          whiteIndex: wIdx,
        });
        wIdx++;
      }
    }
    return { whiteKeys: whites, blackKeys: blacks };
  }, [baseOctave]);

  // Persist base octave across sessions & dock/PiP transitions
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_OCT_KEY, String(baseOctave));
    } catch {
      // ignore
    }
  }, [baseOctave]);

  const releaseAllHeldNotes = useCallback(() => {
    const now = performance.now();
    const current = heldNotesRef.current;
    if (current.size === 0) return;
    for (const n of current) {
      midiEngine.triggerNoteOff(n, now, 'pointer');
    }
    heldNotesRef.current = new Set();
    setHeldNotes(new Set());
  }, [midiEngine]);

  const releaseActivePointerNote = useCallback(() => {
    pointerDownRef.current = false;
    if (activePointerNoteRef.current !== null && !holdModeRef.current) {
      midiEngine.triggerNoteOff(activePointerNoteRef.current, performance.now(), 'pointer');
    }
    activePointerNoteRef.current = null;
  }, [midiEngine]);

  // Always release any sounded notes cleanly on unmount (e.g. PiP window closed via OS X)
  useEffect(() => {
    return () => {
      releaseActivePointerNote();
      releaseAllHeldNotes();
    };
  }, [releaseActivePointerNote, releaseAllHeldNotes]);

  // Subscribe to MidiEngine for live key illumination (works across pointer, MIDI, playback)
  useEffect(() => {
    const unsubOn = midiEngine.onNoteOn((note) => {
      setActiveNotes((prev) => {
        if (prev.has(note)) return prev;
        const next = new Set(prev);
        next.add(note);
        return next;
      });
      setLastPitchMidi(note);
    });
    const unsubOff = midiEngine.onNoteOff((note) => {
      setActiveNotes((prev) => {
        if (!prev.has(note)) return prev;
        const next = new Set(prev);
        next.delete(note);
        return next;
      });
    });
    return () => {
      unsubOn();
      unsubOff();
    };
  }, [midiEngine]);

  // Global release listeners on hostWindow (guarantees zero stuck notes when dragging out of window)
  useEffect(() => {
    const handleUp = () => {
      if (!pointerDownRef.current) return;
      releaseActivePointerNote();
    };

    hostWindow.addEventListener('pointerup', handleUp);
    hostWindow.addEventListener('pointercancel', handleUp);
    hostWindow.addEventListener('blur', handleUp);
    if (hostWindow !== window) {
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleUp);
    }

    return () => {
      hostWindow.removeEventListener('pointerup', handleUp);
      hostWindow.removeEventListener('pointercancel', handleUp);
      hostWindow.removeEventListener('blur', handleUp);
      if (hostWindow !== window) {
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleUp);
      }
    };
  }, [hostWindow, releaseActivePointerNote]);

  // Quick shortcuts when the external PiP window is focused
  useEffect(() => {
    if (!isExternalWindow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '[' || e.key === 'ArrowLeft' || e.key === '-') {
        e.preventDefault();
        releaseAllHeldNotes();
        setBaseOctave((o) => Math.max(MIN_BASE_OCT, o - 1));
      } else if (e.key === ']' || e.key === 'ArrowRight' || e.key === '=' || e.key === '+') {
        e.preventDefault();
        releaseAllHeldNotes();
        setBaseOctave((o) => Math.min(MAX_BASE_OCT, o + 1));
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setHoldMode((prev) => {
          const next = !prev;
          if (!next) releaseAllHeldNotes();
          return next;
        });
      } else if (e.key === 'Escape') {
        releaseAllHeldNotes();
      }
    };
    hostWindow.addEventListener('keydown', onKeyDown);
    return () => hostWindow.removeEventListener('keydown', onKeyDown);
  }, [isExternalWindow, hostWindow, releaseAllHeldNotes]);

  const handleKeyPointerDown = useCallback(
    (midi: number, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onUnlockAudio();
      const now = performance.now();

      if (holdModeRef.current) {
        if (heldNotesRef.current.has(midi)) {
          midiEngine.triggerNoteOff(midi, now, 'pointer');
          setHeldNotes((prev) => {
            const next = new Set(prev);
            next.delete(midi);
            return next;
          });
        } else {
          midiEngine.triggerNoteOn(midi, 94, now, 'pointer');
          setLastPitchMidi(midi);
          setHeldNotes((prev) => {
            const next = new Set(prev);
            next.add(midi);
            return next;
          });
        }
        return;
      }

      pointerDownRef.current = true;
      if (activePointerNoteRef.current !== null && activePointerNoteRef.current !== midi) {
        midiEngine.triggerNoteOff(activePointerNoteRef.current, now, 'pointer');
      }
      activePointerNoteRef.current = midi;
      setLastPitchMidi(midi);
      midiEngine.triggerNoteOn(midi, 96, now, 'pointer');
    },
    [midiEngine, onUnlockAudio]
  );

  const handleKeyPointerEnter = useCallback(
    (midi: number) => {
      if (!pointerDownRef.current || holdModeRef.current) return;
      if (activePointerNoteRef.current === midi) return;
      const now = performance.now();
      if (activePointerNoteRef.current !== null) {
        midiEngine.triggerNoteOff(activePointerNoteRef.current, now, 'pointer');
      }
      activePointerNoteRef.current = midi;
      setLastPitchMidi(midi);
      midiEngine.triggerNoteOn(midi, 92, now, 'pointer');
    },
    [midiEngine]
  );

  const handleToggleHold = () => {
    setHoldMode((prev) => {
      const next = !prev;
      if (!next) {
        releaseAllHeldNotes();
      }
      return next;
    });
  };

  const handleShiftOctave = (delta: number) => {
    releaseAllHeldNotes();
    setBaseOctave((o) => Math.max(MIN_BASE_OCT, Math.min(MAX_BASE_OCT, o + delta)));
  };

  const rangeLabel = `C${baseOctave}–C${baseOctave + 2}`;

  return (
    <div
      className={`flex select-none flex-col overflow-hidden bg-[#0E0E12] text-[#F4F1EA] ${
        isExternalWindow
          ? 'h-full w-full'
          : 'rounded-2xl border border-white/[0.12] shadow-[0_24px_72px_rgba(0,0,0,0.68),0_0_0_1px_rgba(255,255,255,0.04)] backdrop-blur-2xl'
      }`}
      style={
        isExternalWindow
          ? undefined
          : {
              width: `${PANEL_W}px`,
              maxWidth: 'calc(100vw - 24px)',
              height: `${PANEL_H}px`,
            }
      }
    >
      {/* Minimal Floating Control Bar */}
      <div
        onPointerDown={onStartDrag}
        className={`flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#14141A] px-2.5 ${
          isExternalWindow ? '' : dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {/* Left: Drag Handle (when docked) + Live Pitch & Hz Readout */}
        <div className="flex min-w-0 items-center gap-1.5">
          {!isExternalWindow && (
            <DotsSixVertical size={14} weight="bold" className="shrink-0 text-[#6F6D67]" />
          )}
          <div className="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11.5px]">
            {lastPitchMidi !== null ? (
              <>
                <span className="font-semibold text-[#E8BC7E]">
                  {midiNoteToName(lastPitchMidi)}
                </span>
                <span className="text-[#6F6D67]">·</span>
                <span className="tabular-nums text-[#C8C5BE]">{midiToFreqHz(lastPitchMidi)}</span>
              </>
            ) : (
              <span className="text-[#9A9892]">Pitch · {rangeLabel}</span>
            )}
          </div>
        </div>

        {/* Center: Clean 2-Octave Shifter */}
        <div className="flex items-center gap-0.5 rounded-lg bg-white/[0.05] p-0.5 ring-1 ring-inset ring-white/[0.06]">
          <button
            type="button"
            onClick={() => handleShiftOctave(-1)}
            disabled={baseOctave <= MIN_BASE_OCT}
            title="Octave Down ([ or ←)"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[#C8C5BE] transition hover:bg-white/[0.1] hover:text-white disabled:opacity-30"
          >
            <CaretLeft size={13} weight="bold" />
          </button>
          <span className="min-w-[54px] text-center font-mono text-[11px] font-semibold tracking-[0.03em] text-[#F4F1EA]">
            {rangeLabel}
          </span>
          <button
            type="button"
            onClick={() => handleShiftOctave(1)}
            disabled={baseOctave >= MAX_BASE_OCT}
            title="Octave Up (] or →)"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[#C8C5BE] transition hover:bg-white/[0.1] hover:text-white disabled:opacity-30"
          >
            <CaretRight size={13} weight="bold" />
          </button>
        </div>

        {/* Right: Hold (and Close only in docked fallback) */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleToggleHold}
            title={
              holdMode
                ? 'Hold ON (H): Click keys to latch/unlatch drone note · Esc to release all'
                : 'Toggle Hold / Pitch Drone mode (H)'
            }
            className={`h-6 rounded-md px-2 font-mono text-[11px] font-medium transition ${
              holdMode
                ? 'bg-[#D8A35D]/22 text-[#F3D19C] ring-1 ring-inset ring-[#D8A35D]/45'
                : 'text-[#9A9892] hover:bg-white/[0.07] hover:text-[#F4F1EA]'
            }`}
          >
            Hold{heldNotes.size > 0 ? ` (${heldNotes.size})` : ''}
          </button>

          {!isExternalWindow && (
            <button
              type="button"
              onClick={onClose}
              title="Close Pocket Keys"
              className="flex h-6 w-6 items-center justify-center rounded-md text-[#8A8883] transition hover:bg-white/[0.08] hover:text-white"
            >
              <X size={13} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {/* Tactile 2-Octave Keyboard (15 White Keys + 10 Black Keys) */}
      <div className="relative flex-1 touch-none bg-[#0A0A0D] px-1.5 pb-1.5 pt-1">
        <div className="relative flex h-full w-full overflow-hidden rounded-b-xl rounded-t-sm">
          {/* 15 White Keys */}
          {whiteKeys.map((k) => {
            const isPressed = activeNotes.has(k.midi);
            const isHeld = heldNotes.has(k.midi);
            const lit = isPressed || isHeld;
            const isC = k.midi % 12 === 0;
            return (
              <button
                key={k.midi}
                type="button"
                onPointerDown={(e) => handleKeyPointerDown(k.midi, e)}
                onPointerEnter={() => handleKeyPointerEnter(k.midi)}
                className={`relative flex h-full flex-1 flex-col items-center justify-end border-r border-black/25 pb-2 transition-transform duration-75 last:border-r-0 ${
                  lit
                    ? 'translate-y-[1.5px] bg-gradient-to-b from-[#F5E0BD] to-[#E5B776] shadow-[inset_0_2px_6px_rgba(120,53,15,0.28)]'
                    : 'bg-gradient-to-b from-[#FAF8F4] to-[#ECEAE4] hover:from-[#FFFFFF] hover:to-[#F3F1EB]'
                }`}
              >
                {isC && (
                  <span
                    className={`pointer-events-none font-mono text-[10.5px] font-bold leading-none ${
                      lit ? 'text-[#5C2D0C]' : 'text-[#9A5B13]'
                    }`}
                  >
                    {k.name}
                  </span>
                )}
                {isHeld && (
                  <span className="pointer-events-none absolute top-1.5 h-1.5 w-1.5 rounded-full bg-[#9A5B13]" />
                )}
              </button>
            );
          })}

          {/* 10 Black Keys with authentic acoustic spacing */}
          {blackKeys.map((k) => {
            const isPressed = activeNotes.has(k.midi);
            const isHeld = heldNotes.has(k.midi);
            const lit = isPressed || isHeld;
            const pc = k.midi % 12;
            const acousticOffset =
              pc === 1 ? -0.05 : pc === 3 ? 0.05 : pc === 6 ? -0.06 : pc === 10 ? 0.06 : 0;
            const leftPct = ((k.whiteIndex + 1 + acousticOffset) / whiteKeys.length) * 100;
            const widthPct = (0.64 / whiteKeys.length) * 100;

            return (
              <button
                key={k.midi}
                type="button"
                onPointerDown={(e) => handleKeyPointerDown(k.midi, e)}
                onPointerEnter={() => handleKeyPointerEnter(k.midi)}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  transform: `translateX(-50%)${lit ? ' translateY(1.5px)' : ''}`,
                }}
                className={`absolute top-0 z-10 flex h-[62%] flex-col items-center justify-end rounded-b-[5px] pb-1.5 transition-colors duration-75 ${
                  lit
                    ? 'bg-gradient-to-b from-[#D8A35D] to-[#9A5B13] shadow-[0_2px_8px_rgba(216,163,93,0.45)] ring-1 ring-[#F3D19C]/50'
                    : 'bg-gradient-to-b from-[#2A2A32] via-[#17171C] to-[#0D0D11] shadow-[0_4px_8px_rgba(0,0,0,0.55),inset_0_-2px_2px_rgba(255,255,255,0.08)] hover:from-[#34343E] hover:to-[#15151B]'
                }`}
              >
                {isHeld && (
                  <span className="pointer-events-none h-1.5 w-1.5 rounded-full bg-[#FFF7ED]" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/**
 * Floating 2-Octave Picture-in-Picture Pitch Piano Controller:
 *  - 1-click launches a true OS-level Always-on-Top Document Picture-in-Picture window
 *    (Chrome / Edge) that stays floating above other browser tabs, other desktop apps,
 *    and even when the main Chrome window is minimized!
 *  - Renders into an isolated React 19 root inside the PiP window so pointer events,
 *    hover states, and keyboard shortcuts work natively at 0ms latency.
 *  - Supports docking back inside PiaMid as a draggable overlay, or standalone popup window
 *    fallback on browsers without Document PiP support.
 */
export const FloatingPitchPiano = forwardRef<FloatingPitchPianoHandle, FloatingPitchPianoProps>(
  ({ midiEngine, onUnlockAudio, onStateChange }, ref) => {
    const supportsDocumentPiP = useMemo(() => checkSupportsDocumentPiP(), []);
    const [mode, setMode] = useState<PitchPianoMode>('closed');
    const [pos, setPos] = useState<{ x: number; y: number }>(loadSavedPosition);
    const [dragging, setDragging] = useState(false);

    const modeRef = useRef<PitchPianoMode>('closed');
    modeRef.current = mode;
    const extWinRef = useRef<Window | null>(null);
    const extRootRef = useRef<Root | null>(null);
    const dockingRef = useRef(false);
    const onUnlockAudioRef = useRef(onUnlockAudio);
    onUnlockAudioRef.current = onUnlockAudio;

    useEffect(() => {
      onStateChange?.({
        open: mode !== 'closed',
        mode,
        supportsDocumentPiP,
      });
    }, [mode, supportsDocumentPiP, onStateChange]);

    // Clamp docked position on main viewport resize
    useEffect(() => {
      const onResize = () => {
        setPos((prev) => ({
          x: Math.max(12, Math.min(window.innerWidth - PANEL_W - 12, prev.x)),
          y: Math.max(64, Math.min(window.innerHeight - PANEL_H - 12, prev.y)),
        }));
      };
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }, []);

    const teardownExternalWindow = useCallback((closeWindow: boolean) => {
      const root = extRootRef.current;
      const win = extWinRef.current;
      extRootRef.current = null;
      extWinRef.current = null;

      if (root) {
        // Defer unmount slightly so clicking Close/Dock inside the PiP React tree never warns
        window.setTimeout(() => {
          try {
            root.unmount();
          } catch {
            // ignore
          }
        }, 0);
      }
      if (closeWindow && win && !win.closed) {
        try {
          win.close();
        } catch {
          // ignore
        }
      }
    }, []);

    const closeAll = useCallback(() => {
      dockingRef.current = false;
      teardownExternalWindow(true);
      setMode('closed');
    }, [teardownExternalWindow]);

    const mountIntoExternalWindow = useCallback(
      (win: Window, targetMode: 'os-pip' | 'popup-win') => {
        copyStylesToExternalWindow(win);
        const host = win.document.createElement('div');
        host.id = 'piamid-pip-root';
        win.document.body.appendChild(host);

        const root = createRoot(host);
        extWinRef.current = win;
        extRootRef.current = root;
        dockingRef.current = false;

        const handleWinClosed = () => {
          if (extWinRef.current !== win) return;
          const wasDocking = dockingRef.current;
          dockingRef.current = false;
          teardownExternalWindow(false);
          setMode(wasDocking ? 'docked' : 'closed');
        };

        win.addEventListener('pagehide', handleWinClosed, { once: true });
        win.addEventListener('beforeunload', handleWinClosed, { once: true });

        root.render(
          <PitchPianoSurface
            mode={targetMode}
            hostWindow={win}
            midiEngine={midiEngine}
            onUnlockAudio={() => onUnlockAudioRef.current()}
            onClose={closeAll}
          />
        );

        setMode(targetMode);
      },
      [midiEngine, closeAll, teardownExternalWindow]
    );

    const openPiP = useCallback(async () => {
      onUnlockAudioRef.current();

      // If an external window is already open, bring it to focus
      if (extWinRef.current && !extWinRef.current.closed) {
        try {
          extWinRef.current.focus();
        } catch {
          // ignore
        }
        return;
      }

      // 1) Primary: True OS-level Always-on-Top Document Picture-in-Picture (Chrome / Edge)
      const api = (window as WindowWithDocumentPiP).documentPictureInPicture;
      if (api && typeof api.requestWindow === 'function') {
        try {
          const pipWin = await api.requestWindow({
            width: PANEL_W,
            height: PANEL_H,
            disallowReturnToOpener: false,
          });
          mountIntoExternalWindow(pipWin, 'os-pip');
          return;
        } catch {
          // Fall through to popup window / docked mode if user dismissed or browser disallowed
        }
      }

      // 2) Secondary fallback for non-Document-PiP browsers (e.g. Firefox / Safari):
      //    Try a compact detached popup window so minimizing the main browser keeps it alive
      try {
        const left = Math.max(40, window.screenX + window.outerWidth - PANEL_W - 40);
        const top = Math.max(60, window.screenY + window.outerHeight - PANEL_H - 60);
        const popWin = window.open(
          '',
          'piamid_pitch_piano',
          `popup=yes,width=${PANEL_W},height=${PANEL_H},left=${left},top=${top},resizable=yes`
        );
        if (popWin) {
          popWin.document.open();
          popWin.document.write('<!doctype html><html><head></head><body></body></html>');
          popWin.document.close();
          mountIntoExternalWindow(popWin, 'popup-win');
          return;
        }
      } catch {
        // Popup blocked — fall back smoothly to docked in-app floating mode
      }

      setMode('docked');
    }, [mountIntoExternalWindow]);

    const toggle = useCallback(async () => {
      if (modeRef.current !== 'closed') {
        closeAll();
        return;
      }
      await openPiP();
    }, [closeAll, openPiP]);

    useImperativeHandle(
      ref,
      () => ({
        toggle,
        openPiP,
        close: closeAll,
      }),
      [toggle, openPiP, closeAll]
    );

    // Clean up external window if App unmounts or parent tab closes
    useEffect(() => {
      const onParentUnload = () => {
        if (extWinRef.current && !extWinRef.current.closed) {
          try {
            extWinRef.current.close();
          } catch {
            // ignore
          }
        }
      };
      window.addEventListener('beforeunload', onParentUnload);
      return () => {
        window.removeEventListener('beforeunload', onParentUnload);
        teardownExternalWindow(true);
      };
    }, [teardownExternalWindow]);

    const handleStartDrag = (e: React.PointerEvent<HTMLDivElement>) => {
      if (mode !== 'docked') return;
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      setDragging(true);
      const startX = e.clientX;
      const startY = e.clientY;
      const originX = pos.x;
      const originY = pos.y;
      let latestPos = { x: originX, y: originY };

      const onMove = (ev: PointerEvent) => {
        const nx = Math.max(
          12,
          Math.min(window.innerWidth - PANEL_W - 12, originX + (ev.clientX - startX))
        );
        const ny = Math.max(
          64,
          Math.min(window.innerHeight - PANEL_H - 12, originY + (ev.clientY - startY))
        );
        latestPos = { x: nx, y: ny };
        setPos(latestPos);
      };

      const onUp = () => {
        setDragging(false);
        try {
          window.localStorage.setItem(STORAGE_POS_KEY, JSON.stringify(latestPos));
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    // Only render the in-page fixed container when docked; os-pip / popup-win live in their own React root
    if (mode !== 'docked') return null;

    return (
      <div
        className="fixed z-50"
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
        }}
      >
        <PitchPianoSurface
          mode="docked"
          hostWindow={window}
          midiEngine={midiEngine}
          onUnlockAudio={onUnlockAudio}
          onClose={closeAll}
          dragging={dragging}
          onStartDrag={handleStartDrag}
        />
      </div>
    );
  }
);

FloatingPitchPiano.displayName = 'FloatingPitchPiano';
