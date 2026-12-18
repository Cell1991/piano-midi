import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Accidental,
  Articulation,
  BarlineType,
  Beam,
  Dot,
  Element as VfElement,
  Formatter,
  Fraction,
  GraceNote,
  GraceNoteGroup,
  ModifierPosition,
  Ornament,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  Stroke,
  TextBracket,
  Tremolo,
  Tuplet,
  Voice,
} from 'vexflow';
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
import { ParsedMidiFile } from '../types/midi';
import {
  QuantizedMeasure,
  QuantizedNotationEvent,
  getEffectiveTimeSignature,
  quantizeMidiToMeasures,
} from '../engine/SheetMusicQuantizer';
import { detectSongKey } from '../engine/KeyDetector';
import { chordToRomanNumeral } from '../engine/RomanNumeralAnalyzer';
import {
  LogicalPedalSpan,
  computeSafeDynamicPosition,
  computeSafeOctaveBracketBaselineY,
  drawMeasureSlurs,
  drawNativeAlternatingTremolos,
  drawSafeHairpin,
  drawSmartEngravedTies,
  drawSmuflBreathMark,
  drawSmuflCaesura,
  drawSmuflDynamic,
  drawSmuflPedalBrackets,
  enforceCrossBarTiedAccidentals,
  findMatchingTieIndexes,
  toClassicalAlternatingTremoloConfig,
} from '../engine/SmuflEngraver';
import { downloadMusicXml, printEngravedScorePdf } from '../engine/SheetPrintExporter';

interface SheetMusicPanelProps {
  open: boolean;
  onClose: () => void;
  song: ParsedMidiFile | null;
  currentTimeMs: number;
  getCurrentTimeMs?: () => number;
  onSeek: (ms: number) => void;
  rightOccupied?: boolean;
  // Inline transport controls
  isPlaying?: boolean;
  onPlayPause?: () => void;
  onStop?: () => void;
  onLoopRangeChange?: (startMs: number | null, endMs: number | null) => void;
  metronomeEnabled?: boolean;
  onToggleMetronome?: () => void;
  focusPlayheadKey?: number;
  zenMode?: boolean;
  // Docked YouTube panel & inline toggle button
  hasYoutube?: boolean;
  youtubeOpen?: boolean;
  onToggleYoutube?: () => void;
  // Computer Keyboard piano play toggle
  keyboardPlayEnabled?: boolean;
  keyboardOctaveShift?: number;
  onToggleKeyboardPlay?: () => void;
  leftSlot?: React.ReactNode;
}

interface NoteAnchor {
  timeMs: number;
  x: number;
}

interface GlowNote {
  timeMs: number;
  endTimeMs: number;
  el: SVGElement;
}

interface NoteLabel {
  x: number;
  y: number;
  letter: string;
  accidental: string;
  isAccidental: boolean;
  isTied: boolean;
  compact?: boolean;
}

interface GlissandoLabel {
  x: number;
  y: number;
  angleDeg: number;
}

interface RomanLabel {
  x: number;
  y: number;
  text: string;
}

// Official SMuFL Bravura glyph for engraved glissando wiggle (same glyph used by MuseScore / Dorico)
const SMUFL_WIGGLE_GLISSANDO = '\uEAAF';

interface MeasureGeometry {
  measureIndex: number;
  x: number;
  noteStartX: number;
  width: number;
  startTimeMs: number;
  endTimeMs: number;
  anchors: NoteAnchor[];
  glowNotes: GlowNote[];
  /** Pre-built interpolation points [start, ...anchors, end] to avoid per-frame allocations */
  interpPts?: { t: number; x: number }[];
  nextStartX?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function findMeasureGeoByTime(geos: MeasureGeometry[], timeMs: number): MeasureGeometry {
  let lo = 0;
  let hi = geos.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const g = geos[mid];
    if (timeMs < g.startTimeMs) {
      hi = mid - 1;
    } else if (timeMs > g.endTimeMs) {
      lo = mid + 1;
    } else {
      return g;
    }
  }
  return lo <= 0 ? geos[0] : geos[Math.min(lo, geos.length - 1)];
}

function findMeasureGeoByX(geos: MeasureGeometry[], contentX: number): MeasureGeometry | null {
  let lo = 0;
  let hi = geos.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const g = geos[mid];
    if (contentX < g.x) {
      hi = mid - 1;
    } else if (contentX > g.x + g.width) {
      lo = mid + 1;
    } else {
      return g;
    }
  }
  return geos[Math.max(0, Math.min(geos.length - 1, lo))] ?? null;
}

function findMeasureIndexByTime(measures: QuantizedMeasure[], timeMs: number): number {
  if (measures.length === 0) return -1;
  let lo = 0;
  let hi = measures.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const m = measures[mid];
    if (timeMs < m.startTimeMs) {
      hi = mid - 1;
    } else if (timeMs >= m.endTimeMs) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

const NoteNamesOverlay = React.memo<{ scoreWidth: number; noteLabels: NoteLabel[] }>(
  ({ scoreWidth, noteLabels }) => {
    if (scoreWidth <= 0 || noteLabels.length === 0) return null;
    return (
      <svg
        className="pointer-events-none absolute left-0 top-0"
        width={scoreWidth}
        height={SYSTEM_HEIGHT}
        aria-hidden="true"
      >
        {noteLabels.map((nl, idx) => {
          const hasAcc = nl.isAccidental;
          const isDouble = nl.accidental.length >= 2;
          const h = nl.compact ? 13 : 14.5;
          const w = isDouble
            ? nl.compact
              ? 24
              : 26
            : hasAcc
              ? nl.compact
                ? 20
                : 22.5
              : nl.compact
                ? 15
                : 17;
          const rx = h / 2;
          return (
            <g
              key={idx}
              transform={`translate(${nl.x.toFixed(1)}, ${nl.y.toFixed(1)})`}
              opacity={nl.isTied ? 0.44 : 1}
            >
              <rect
                x={-w / 2}
                y={-h / 2}
                width={w}
                height={h}
                rx={rx}
                fill={hasAcc ? '#B45D18' : '#18181D'}
                stroke="#faf8f5"
                strokeWidth={1.6}
              />
              <text
                x={0}
                y={0.4}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={hasAcc ? (nl.compact ? 9 : 9.8) : nl.compact ? 9.8 : 10.5}
                fontWeight={700}
                fontFamily="Inter, 'Segoe UI', system-ui, sans-serif"
                fill="#FFFFFF"
                letterSpacing={hasAcc ? '-0.02em' : '0'}
              >
                {nl.letter}
                {hasAcc && (
                  <tspan fontSize={nl.compact ? 7.8 : 8.5} dx="0.3" dy="-0.5">
                    {nl.accidental}
                  </tspan>
                )}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }
);
NoteNamesOverlay.displayName = 'NoteNamesOverlay';

const SCALE = 1;
const SYSTEM_HEIGHT = 384;

function parseNoteLabelParts(vexKey: string): {
  letter: string;
  accidental: string;
  isAccidental: boolean;
} {
  const raw = vexKey.split('/')[0] ?? '';
  if (!raw) return { letter: '', accidental: '', isAccidental: false };
  const letter = raw[0].toUpperCase();
  const accRaw = raw.slice(1).toLowerCase();
  let accidental = '';
  if (accRaw === '##') accidental = '♯♯';
  else if (accRaw === 'bb') accidental = '♭♭';
  else if (accRaw === '#') accidental = '♯';
  else if (accRaw === 'b') accidental = '♭';
  return { letter, accidental, isAccidental: accidental.length > 0 };
}

let chordMeasureCtx: CanvasRenderingContext2D | null = null;
function measureChordLabelWidth(label: string): number {
  if (typeof document !== 'undefined') {
    if (!chordMeasureCtx) {
      const c = document.createElement('canvas');
      chordMeasureCtx = c.getContext('2d');
    }
    if (chordMeasureCtx) {
      chordMeasureCtx.font = '600 15px Georgia, "Times New Roman", serif';
      const w = chordMeasureCtx.measureText(label).width;
      if (w > 0) return w;
    }
  }
  return label.length * 9.2 + 6;
}

function countDurationDots(dur: QuantizedNotationEvent['duration']): number {
  if (dur.endsWith('dd')) return 2;
  if (dur.endsWith('d')) return 1;
  return 0;
}

function toVexNumericDuration(dur: QuantizedNotationEvent['duration'], isRest: boolean): string {
  // Use canonical numeric VexFlow durations ('1', '2', '4', '8', '16', '32') with 'd'/'dd' dots
  // so VexFlow's Beam.generateBeams (`parseInt(note.getDuration(), 10) < 8`) works in all meters!
  const dotCount = countDurationDots(dur);
  const dotSuffix = dotCount === 2 ? 'dd' : dotCount === 1 ? 'd' : '';
  const base = dotCount > 0 ? dur.slice(0, -dotCount) : dur;
  const numBase = base === 'w' ? '1' : base === 'h' ? '2' : base === 'q' ? '4' : base;
  if (isRest) return `${numBase}${dotSuffix}r`;
  return `${numBase}${dotSuffix}`;
}

const CUE_NOTE_SCALE = 0.72; // Behind Bars p. 574: standard cue-size noteheads = 70-75%

/**
 * Authentic 72% cue-size StaveNote for whisper-soft ornamental fills & ghost accompaniment notes.
 * Scales noteheads, flags, dots, ledger lines, and stems cleanly while preserving full rhythmic meter.
 */
class CueStaveNote extends StaveNote {
  readonly isCueNote = true;

  constructor(noteStruct: ConstructorParameters<typeof StaveNote>[0]) {
    super({ strokePx: 2, ...noteStruct });
    this.fontScale = CUE_NOTE_SCALE;
    const basePt = this.fontSizeInPoints || 30;
    this.setFontSize(basePt * CUE_NOTE_SCALE);
    this.reset();
    if (this.hasFlag()) {
      this.buildFlag();
    }
  }

  getStemExtension(): number {
    const ext = super.getStemExtension();
    if (this.beam) return ext;
    return Math.max(-10, ext - 7);
  }
}

function scaleCueAccidentals(notes: StaveNote[]): void {
  for (const sn of notes) {
    if (!(sn instanceof CueStaveNote)) continue;
    for (const mod of sn.getModifiers()) {
      if (mod.getCategory() === Accidental.CATEGORY) {
        const basePt = mod.fontSizeInPoints || 30;
        mod.setFontSize(basePt * CUE_NOTE_SCALE);
      }
    }
  }
}

function toVexNotes(
  events: QuantizedNotationEvent[],
  clef: 'treble' | 'bass',
  tsNum: number,
  tsDen: number,
  forcedStemDirection?: 1 | -1
): StaveNote[] {
  return events.map((ev, evIdx) => {
    const dotCount = countDurationDots(ev.duration);
    if (ev.isRest) {
      if (ev.isWholeBarRest) {
        // Behind Bars p. 160: whole-bar rest hangs from 4th line, centered in measure,
        // with exact meter durationOverride so Formatter aligns voices cleanly in 3/4, 6/8, etc.
        const wholeRestKey = clef === 'treble' ? 'd/5' : 'f/3';
        return new StaveNote({
          clef,
          keys: [wholeRestKey],
          duration: '1r',
          alignCenter: true,
          durationOverride: new Fraction(tsNum, tsDen),
        });
      }
      const baseDur = dotCount > 0 ? ev.duration.slice(0, -dotCount) : ev.duration;
      // Behind Bars p. 51: Separate rest vertical heights cleanly in 2-voice bars (V1 high, V2 low)
      const restKey =
        forcedStemDirection === 1
          ? clef === 'treble'
            ? 'e/5'
            : 'g/3'
          : forcedStemDirection === -1
            ? clef === 'treble'
              ? 'g/4'
              : 'b/2'
            : baseDur === 'w'
              ? clef === 'treble'
                ? 'd/5'
                : 'f/3'
              : clef === 'treble'
                ? 'b/4'
                : 'd/3';
      const restNote = new StaveNote({
        clef,
        keys: [restKey],
        duration: toVexNumericDuration(ev.duration, true),
      });
      for (let d = 0; d < dotCount; d++) {
        Dot.buildAndAttach([restNote], { all: true });
      }
      return restNote;
    }

    const prevEv = evIdx > 0 ? events[evIdx - 1] : undefined;
    const nextEv = evIdx + 1 < events.length ? events[evIdx + 1] : undefined;
    const isPairedStart =
      ev.tremolo !== undefined &&
      ev.tremoloPairId !== undefined &&
      ev.tremoloPairRole === 'start' &&
      nextEv?.tremoloPairId === ev.tremoloPairId &&
      nextEv?.tremoloPairRole === 'end';
    const isPairedEnd =
      ev.tremolo !== undefined &&
      ev.tremoloPairId !== undefined &&
      ev.tremoloPairRole === 'end' &&
      prevEv?.tremoloPairId === ev.tremoloPairId &&
      prevEv?.tremoloPairRole === 'start';

    // Behind Bars p. 229: Both halves of a 2-note fingered tremolo MUST share the same stem direction
    // (computed from the pair's average staff position so stems stay parallel for the floating bars).
    let effectiveStemDir = forcedStemDirection;
    if (!effectiveStemDir && (isPairedStart || isPairedEnd)) {
      const partner = isPairedStart ? nextEv! : prevEv!;
      const rankOf = (k: string): number => {
        const m = /^([a-g])[#b]?\/(\d+)$/i.exec(k);
        if (!m) return 34;
        return Number(m[2]) * 7 + Math.max(0, 'cdefgab'.indexOf(m[1].toLowerCase()));
      };
      const allKeys = [...ev.keys, ...partner.keys];
      const avgRank = allKeys.reduce((acc, k) => acc + rankOf(k), 0) / Math.max(1, allKeys.length);
      const midLineRank = clef === 'treble' ? 34 : 22; // B4 treble / D3 bass
      effectiveStemDir = avgRank >= midLineRank ? -1 : 1;
    }

    const baseNoteCfg = effectiveStemDir
      ? {
          clef,
          keys: ev.keys,
          duration: toVexNumericDuration(ev.duration, false),
          stemDirection: effectiveStemDir,
          autoStem: false,
        }
      : {
          clef,
          keys: ev.keys,
          duration: toVexNumericDuration(ev.duration, false),
          autoStem: true,
        };
    // Behind Bars p. 227: Upgrade paired alternating tremolos to authentic classical hollow-head durations
    // (`q <-> q` for 1 beat, `h <-> h` for 2 beats, `w <-> w` for 4 beats) via VexFlow 5 native `AlternatingTremolo.endpoint`!
    const altTremCfg =
      (isPairedStart || isPairedEnd) && ev.tremolo && !ev.isCue
        ? toClassicalAlternatingTremoloConfig(baseNoteCfg, ev.duration, ev.tremolo)
        : null;
    const noteCfg = altTremCfg ?? baseNoteCfg;
    const staveNote = ev.isCue ? new CueStaveNote(noteCfg) : new StaveNote(noteCfg);
    for (let d = 0; d < dotCount; d++) {
      Dot.buildAndAttach([staveNote], { all: true });
    }
    if (ev.arpeggio && ev.keys.length >= 2) {
      // Behind Bars p. 129: standard bottom-to-top piano rolled chords use the clean directionless wavy line (𝆃);
      // downward rolls (top->bottom) use the downward arrow (Stroke.Type.ROLL_UP places arrowheadBlackDown at bottom).
      staveNote.addModifier(
        new Stroke(
          ev.arpeggio === 'down'
            ? Stroke.Type.ROLL_UP
            : Stroke.Type.ARPEGGIO_DIRECTIONLESS
        )
      );
    }
    if (ev.ornament) {
      const orn = new Ornament(ev.ornament);
      if (ev.ornamentAccidental) {
        orn.setUpperAccidental(ev.ornamentAccidental);
      }
      staveNote.addModifier(orn);
    }
    if (ev.tremolo && !isPairedStart && !isPairedEnd) {
      staveNote.addModifier(new Tremolo(ev.tremolo));
    }
    if (ev.graceNotes && ev.graceNotes.length > 0) {
      // Behind Bars p. 125-127:
      // - Single acciaccatura = slashed 8th grace note + delicate slur to principal note
      // - Multi-note grace group (2-3 notes) = unslashed beamed 16th grace notes + delicate slur
      const isSingle = ev.graceNotes.length === 1;
      const graceObjs = ev.graceNotes.map(
        (gn) =>
          new GraceNote({
            clef,
            keys: gn.keys,
            duration: isSingle ? '8' : '16',
            slash: isSingle,
          })
      );
      const graceGroup = new GraceNoteGroup(graceObjs, true);
      if (!isSingle) {
        graceGroup.beamNotes();
      }
      staveNote.addModifier(graceGroup);
    }
    return staveNote;
  });
}

/**
 * Builds VexFlow Tuplet brackets ('3') BEFORE Voice.addTickables & Beam.generateBeams
 * so VexFlow automatically scales triplet ticks (2/3) and beams eighth-note triplets cleanly.
 */
function buildTuplets(
  events: QuantizedNotationEvent[],
  notes: StaveNote[]
): Tuplet[] {
  const tuplets: Tuplet[] = [];
  let i = 0;
  while (i < events.length) {
    const tInfo = events[i].tuplet;
    if (!tInfo) {
      i++;
      continue;
    }
    const groupNotes: StaveNote[] = [];
    const groupId = tInfo.groupId;
    while (i < events.length && events[i].tuplet?.groupId === groupId) {
      if (notes[i]) groupNotes.push(notes[i]);
      i++;
    }
    if (groupNotes.length >= 2) {
      tuplets.push(
        new Tuplet(groupNotes, {
          numNotes: tInfo.numNotes,
          notesOccupied: tInfo.notesOccupied,
          bracketed: true,
          location: Tuplet.LOCATION_BOTTOM,
        })
      );
    }
  }
  return tuplets;
}

/**
 * Attaches Staccato (a.), Tenuto (a-), and Accent (a>) AFTER Beam.generateBeams has finalized every
 * note's stem direction, so articulations ALWAYS sit cleanly on the notehead side (Behind Bars p. 116).
 */
function attachFinalArticulations(
  events: QuantizedNotationEvent[],
  notes: StaveNote[]
): void {
  events.forEach((ev, i) => {
    if (
      ev.isRest ||
      (!ev.staccato && !ev.staccatissimo && !ev.tenuto && !ev.accent && !ev.marcato && !ev.fermata)
    ) {
      return;
    }
    const sn = notes[i];
    if (!sn) return;
    const artPos =
      sn.getStemDirection() === 1 ? ModifierPosition.BELOW : ModifierPosition.ABOVE;
    if (ev.staccatissimo) {
      sn.addModifier(new Articulation('av').setPosition(artPos));
    } else if (ev.staccato) {
      sn.addModifier(new Articulation('a.').setPosition(artPos));
    }
    if (ev.tenuto) {
      sn.addModifier(new Articulation('a-').setPosition(artPos));
    }
    if (ev.marcato) {
      sn.addModifier(new Articulation('a^').setPosition(ModifierPosition.ABOVE));
    } else if (ev.accent) {
      sn.addModifier(new Articulation('a>').setPosition(artPos));
    }
    if (ev.fermata) {
      // Behind Bars p. 122: Fermata always sits cleanly above the staff
      sn.addModifier(new Articulation('a@a').setPosition(ModifierPosition.ABOVE));
    }
  });
}

export const SheetMusicPanel: React.FC<SheetMusicPanelProps> = React.memo(({
  open,
  onClose,
  song,
  currentTimeMs,
  getCurrentTimeMs,
  onSeek,
  rightOccupied = false,
  isPlaying = false,
  onPlayPause,
  onLoopRangeChange,
  metronomeEnabled = false,
  onToggleMetronome,
  focusPlayheadKey = 0,
  zenMode = false,
  hasYoutube = false,
  youtubeOpen = false,
  onToggleYoutube,
  keyboardPlayEnabled = false,
  keyboardOctaveShift = 0,
  onToggleKeyboardPlay,
  leftSlot,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const hoverBubbleRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingPaperRef = useRef(false);
  const isScrubbingTimelineRef = useRef(false);
  const pendingSeekMsRef = useRef<number | null>(null);
  const seekRafRef = useRef<number>(0);
  const edgePanVelRef = useRef<number>(0);
  const edgePanRafRef = useRef<number>(0);
  const lastDragClientXRef = useRef<number>(0);
  const wheelTargetScrollRef = useRef<number | null>(null);
  const wheelRafRef = useRef<number>(0);
  const autoScrollTargetRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number>(0);
  const autoFollowRef = useRef<boolean>(true);
  const isProgrammaticScrollRef = useRef<boolean>(false);
  const programmaticScrollUntilRef = useRef<number>(0);
  const lastManualScrollIntentRef = useRef<number>(0);
  const isDraggingScrollbarRef = useRef<boolean>(false);
  const lastHighlightXRef = useRef<number>(-1);

  const [measureGeos, setMeasureGeos] = useState<MeasureGeometry[]>([]);
  const [noteLabels, setNoteLabels] = useState<NoteLabel[]>([]);
  const [scoreWidth, setScoreWidth] = useState(0);
  const [showNoteNames, setShowNoteNames] = useState(false);
  const [showRomanNumerals, setShowRomanNumerals] = useState(false);
  const showRomanNumeralsRef = useRef(showRomanNumerals);
  showRomanNumeralsRef.current = showRomanNumerals;
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [isDraggingScore, setIsDraggingScore] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopStartBar, setLoopStartBar] = useState(1);
  const [loopEndBar, setLoopEndBar] = useState(1);
  const [loopStartDraft, setLoopStartDraft] = useState('1');
  const [loopEndDraft, setLoopEndDraft] = useState('1');
  const [isEditingTime, setIsEditingTime] = useState(false);
  const [timeDraft, setTimeDraft] = useState('');
  const timeInputRef = useRef<HTMLInputElement | null>(null);
  const [isEditingMeasure, setIsEditingMeasure] = useState(false);
  const [measureDraft, setMeasureDraft] = useState('');
  const measureInputRef = useRef<HTMLInputElement | null>(null);
  const onLoopRangeChangeRef = useRef(onLoopRangeChange);
  onLoopRangeChangeRef.current = onLoopRangeChange;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const detectedKey = useMemo(() => (song ? detectSongKey(song) : null), [song]);

  const effectiveTs = useMemo(
    () => (song ? getEffectiveTimeSignature(song, song.bpm || 120) : { tsNum: 4, tsDen: 4, slotsPerMeasure: 32, isCompound: false }),
    [song]
  );

  const measures: QuantizedMeasure[] = useMemo(() => {
    if (!song) return [];
    const preferFlats = (detectedKey?.sharpsOrFlats ?? 0) < 0;
    return quantizeMidiToMeasures(song, song.bpm || 120, preferFlats, detectedKey?.vexKeySpec);
  }, [song, detectedKey]);

  // Reset loop, scroll animations & re-enable auto-follow cleanly whenever song changes
  useEffect(() => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
    if (wheelRafRef.current) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = 0;
    }
    autoScrollTargetRef.current = null;
    wheelTargetScrollRef.current = null;
    autoFollowRef.current = true;
    lastHighlightXRef.current = -1;
    programmaticScrollUntilRef.current = performance.now() + 800;
    if (scrollRef.current) {
      isProgrammaticScrollRef.current = true;
      scrollRef.current.scrollLeft = 0;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    }
    setLoopEnabled(false);
    setLoopStartBar(1);
    setLoopEndBar(1);
    setLoopStartDraft('1');
    setLoopEndDraft('1');
    setIsEditingTime(false);
    setTimeDraft('');
    setIsEditingMeasure(false);
    setMeasureDraft('');
    onLoopRangeChangeRef.current?.(null, null);
  }, [song]);

  // Guard browser scroll-clamp events during YouTube / Studio panel width transitions (300ms)
  useEffect(() => {
    programmaticScrollUntilRef.current = Math.max(
      programmaticScrollUntilRef.current,
      performance.now() + 500
    );
  }, [youtubeOpen, rightOccupied, open]);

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

  // Cleanup any active rAF loops on unmount
  useEffect(() => {
    return () => {
      if (seekRafRef.current) cancelAnimationFrame(seekRafRef.current);
      if (edgePanRafRef.current) cancelAnimationFrame(edgePanRafRef.current);
      if (wheelRafRef.current) cancelAnimationFrame(wheelRafRef.current);
      if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
    };
  }, []);

  const activeMeasureIdx = useMemo(
    () => findMeasureIndexByTime(measures, currentTimeMs),
    [measures, currentTimeMs]
  );

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    // Prevent Chromium scrollLeft clamping during SVG rebuild from falsely turning off autoFollow
    programmaticScrollUntilRef.current = Math.max(
      programmaticScrollUntilRef.current,
      performance.now() + 600
    );
    el.innerHTML = '';

    if (!song || measures.length === 0) {
      setMeasureGeos([]);
      setNoteLabels([]);
      setScoreWidth(0);
      return;
    }

    // Pre-build voices, accidentals, beams & final-stem articulations BEFORE Formatter width pass
    const { tsNum, tsDen } = getEffectiveTimeSignature(song, song.bpm || 120);
    const vexKeySpec = detectedKey?.vexKeySpec ?? 'C';
    const keySigPad = Math.abs(detectedKey?.sharpsOrFlats ?? 0) * 14;
    const beamGroups = Beam.getDefaultBeamGroups(`${tsNum}/${tsDen}`);
    const prepared = measures.map((m, idx) => {
      const isFirst = idx === 0;
      const prevMeasure = idx > 0 ? measures[idx - 1] : undefined;
      const nextMeasure = idx + 1 < measures.length ? measures[idx + 1] : undefined;
      const bassClef = m.bassClef ?? 'bass';
      const nextBassClef = nextMeasure?.bassClef ?? bassClef;
      const hasEndClefChange = nextMeasure !== undefined && nextBassClef !== bassClef;

      const hasTrebleV2 = Boolean(m.trebleVoice2 && m.trebleVoice2.length > 0);
      const hasBassV2 = Boolean(m.bassVoice2 && m.bassVoice2.length > 0);

      const trebleNotes = toVexNotes(m.treble, 'treble', tsNum, tsDen, hasTrebleV2 ? 1 : undefined);
      const trebleNotes2 =
        hasTrebleV2 && m.trebleVoice2
          ? toVexNotes(m.trebleVoice2, 'treble', tsNum, tsDen, -1)
          : [];
      const bassNotes = toVexNotes(m.bass, bassClef, tsNum, tsDen, hasBassV2 ? 1 : undefined);
      const bassNotes2 =
        hasBassV2 && m.bassVoice2
          ? toVexNotes(m.bassVoice2, bassClef, tsNum, tsDen, -1)
          : [];

      // Build Triplet Tuplets BEFORE Voice.addTickables & Beam.generateBeams so ticks scale by 2/3 cleanly
      const trebleTuplets = buildTuplets(m.treble, trebleNotes);
      const trebleTuplets2 =
        hasTrebleV2 && m.trebleVoice2 ? buildTuplets(m.trebleVoice2, trebleNotes2) : [];
      const bassTuplets = buildTuplets(m.bass, bassNotes);
      const bassTuplets2 =
        hasBassV2 && m.bassVoice2 ? buildTuplets(m.bassVoice2, bassNotes2) : [];

      const trebleVoice = new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false);
      const trebleVoice2 = hasTrebleV2
        ? new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false)
        : null;
      const bassVoice = new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false);
      const bassVoice2 = hasBassV2
        ? new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false)
        : null;
      trebleVoice.addTickables(trebleNotes);
      if (trebleVoice2) trebleVoice2.addTickables(trebleNotes2);
      bassVoice.addTickables(bassNotes);
      if (bassVoice2) bassVoice2.addTickables(bassNotes2);

      const trebleVoices = trebleVoice2 ? [trebleVoice, trebleVoice2] : [trebleVoice];
      const bassVoices = bassVoice2 ? [bassVoice, bassVoice2] : [bassVoice];

      // Apply accidentals jointly across Voice 1 + Voice 2 on each staff (Gardner Read Ch. 9 Ex. 9-14/9-15/9-17!)
      Accidental.applyAccidentals(trebleVoices, vexKeySpec);
      Accidental.applyAccidentals(bassVoices, vexKeySpec);
      const trebleShiftChanged = (prevMeasure?.trebleOctaveShift ?? 0) !== (m.trebleOctaveShift ?? 0);
      const bassShiftChanged = (prevMeasure?.bassOctaveShift ?? 0) !== (m.bassOctaveShift ?? 0);
      enforceCrossBarTiedAccidentals(prevMeasure?.treble, m.treble, trebleNotes, {
        octaveShiftChanged: trebleShiftChanged,
      });
      if (m.trebleVoice2 && trebleNotes2.length > 0) {
        enforceCrossBarTiedAccidentals(prevMeasure?.trebleVoice2, m.trebleVoice2, trebleNotes2, {
          octaveShiftChanged: trebleShiftChanged,
        });
      }
      enforceCrossBarTiedAccidentals(prevMeasure?.bass, m.bass, bassNotes, {
        octaveShiftChanged: bassShiftChanged,
      });
      if (m.bassVoice2 && bassNotes2.length > 0) {
        enforceCrossBarTiedAccidentals(prevMeasure?.bassVoice2, m.bassVoice2, bassNotes2, {
          octaveShiftChanged: bassShiftChanged,
        });
      }
      scaleCueAccidentals(trebleNotes);
      if (trebleNotes2.length > 0) scaleCueAccidentals(trebleNotes2);
      scaleCueAccidentals(bassNotes);
      if (bassNotes2.length > 0) scaleCueAccidentals(bassNotes2);

      // Meter-exact beaming BEFORE attaching articulations & formatting so stem directions are final
      const trebleBeams = Beam.generateBeams(trebleNotes, {
        groups: beamGroups,
        beamRests: false,
        maintainStemDirections: hasTrebleV2,
        stemDirection: hasTrebleV2 ? 1 : undefined,
      });
      const trebleBeams2 =
        trebleNotes2.length > 0
          ? Beam.generateBeams(trebleNotes2, {
              groups: beamGroups,
              beamRests: false,
              maintainStemDirections: true,
              stemDirection: -1,
            })
          : [];
      const bassBeams = Beam.generateBeams(bassNotes, {
        groups: beamGroups,
        beamRests: false,
        maintainStemDirections: hasBassV2,
        stemDirection: hasBassV2 ? 1 : undefined,
      });
      const bassBeams2 =
        bassNotes2.length > 0
          ? Beam.generateBeams(bassNotes2, {
              groups: beamGroups,
              beamRests: false,
              maintainStemDirections: true,
              stemDirection: -1,
            })
          : [];
      // Behind Bars p. 25: On 32nd-note beams, break secondary/tertiary beams at each 8th note (4+4)
      for (const b of [...trebleBeams, ...trebleBeams2]) {
        if (b.getBeamCount() >= 3) b.renderOptions.secondaryBreakTicks = 2048;
        if (b.getNotes().every((bn) => bn instanceof CueStaveNote)) {
          b.renderOptions.beamWidth = 3.5;
        }
      }
      for (const b of [...bassBeams, ...bassBeams2]) {
        if (b.getBeamCount() >= 3) b.renderOptions.secondaryBreakTicks = 2048;
        if (b.getNotes().every((bn) => bn instanceof CueStaveNote)) {
          b.renderOptions.beamWidth = 3.5;
        }
      }

      // Attach staccato, tenuto & accent opposite the FINAL stem direction (never collides with beams/stems)
      attachFinalArticulations(m.treble, trebleNotes);
      if (m.trebleVoice2 && trebleNotes2.length > 0) attachFinalArticulations(m.trebleVoice2, trebleNotes2);
      attachFinalArticulations(m.bass, bassNotes);
      if (m.bassVoice2 && bassNotes2.length > 0) attachFinalArticulations(m.bassVoice2, bassNotes2);

      const formatter = new Formatter().joinVoices(trebleVoices).joinVoices(bassVoices);
      const minNoteW = formatter.preCalculateMinTotalWidth([...trebleVoices, ...bassVoices]);
      const measureChords = m.chords ?? (m.chordLabel ? [{ fraction: 0, label: m.chordLabel }] : []);
      let minChordW = 0;
      if (measureChords.length === 1) {
        const ch = measureChords[0];
        const w = measureChordLabelWidth(ch.label);
        minChordW = ch.fraction > 0 ? (w + 22) / Math.max(0.25, 1 - ch.fraction) : w + 24;
      } else if (measureChords.length >= 2) {
        const w0 = measureChordLabelWidth(measureChords[0].label);
        const w1 = measureChordLabelWidth(measureChords[1].label);
        const frac1 = Math.max(0.25, measureChords[1].fraction || 0.5);
        minChordW = Math.max((w0 + 18) / frac1, (w1 + 22) / Math.max(0.25, 1 - frac1));
      }
      const graceCount =
        m.treble.reduce((s, e) => s + (e.graceNotes?.length ?? 0), 0) +
        m.bass.reduce((s, e) => s + (e.graceNotes?.length ?? 0), 0);
      const gracePad = graceCount * 22;
      const formatW = Math.max(220, minNoteW + 44 + gracePad, Math.ceil(minChordW));
      const endClefPad = hasEndClefChange ? 28 : 0;
      const staveW = formatW + (isFirst ? 104 + keySigPad : 30) + endClefPad;

      return {
        m,
        isFirst,
        bassClef,
        nextBassClef,
        hasEndClefChange,
        trebleNotes,
        trebleNotes2,
        bassNotes,
        bassNotes2,
        trebleBeams,
        trebleBeams2,
        bassBeams,
        bassBeams2,
        trebleTuplets,
        trebleTuplets2,
        bassTuplets,
        bassTuplets2,
        trebleVoices,
        bassVoices,
        formatter,
        formatW,
        staveW,
      };
    });

    const totalLogicalWidth = prepared.reduce((sum, p) => sum + p.staveW, 0) + 40;
    const scaledWidth = Math.ceil(totalLogicalWidth * SCALE);

    const renderer = new Renderer(el, Renderer.Backends.SVG);
    renderer.resize(scaledWidth, SYSTEM_HEIGHT);
    const context = renderer.getContext();
    context.scale(SCALE, SCALE);

    const geos: MeasureGeometry[] = [];
    const collectedLabels: NoteLabel[] = [];
    interface GlissEndpoint {
      measureIdx: number;
      staff: 'treble' | 'bass';
      eventIdx: number;
      cx: number;
      cy: number;
      hasDot: boolean;
      hasAcc: boolean;
    }
    const glissMap = new Map<number, { start?: GlissEndpoint; end?: GlissEndpoint }>();
    let x = 20;
    let lastChordRightX = -Infinity;
    const collectedRomans: RomanLabel[] = [];
    const renderedStaves: { treble: Stave; bass: Stave | null }[] = [];
    // Render a clean, vertically centered Single-Staff Lead Sheet when Bass is empty across the whole piece (e.g. Vocal Melody)
    const isMelodyOnlyScore =
      prepared.length > 0 &&
      prepared.every(
        (p) =>
          p.m.bass.every((e) => e.isRest) &&
          (!p.m.bassVoice2 || p.m.bassVoice2.every((e) => e.isRest))
      );

    prepared.forEach((p, idx) => {
      const {
        m,
        isFirst,
        bassClef,
        nextBassClef,
        hasEndClefChange,
        trebleNotes,
        trebleNotes2,
        bassNotes,
        bassNotes2,
        trebleBeams,
        trebleBeams2,
        bassBeams,
        bassBeams2,
        trebleTuplets,
        trebleTuplets2,
        bassTuplets,
        bassTuplets2,
        trebleVoices,
        bassVoices,
        formatter,
        formatW,
        staveW,
      } = p;
      const isLast = idx === prepared.length - 1;

      // Behind Bars p. 308 concert-piano 2-voice Grand Staff gap: 84px (8.4 staff spaces)
      // Treble lines 114..154, Bass lines 238..278 -> spacious center corridor for Voice-2 stems/ties/dynamics,
      // plus generous headroom for 8va (top) & 8vb + Ped. (bottom) inside SYSTEM_HEIGHT=384!
      const trebleStave = new Stave(x, isMelodyOnlyScore ? 144 : 74, staveW);
      const bassStave = isMelodyOnlyScore ? null : new Stave(x, 198, staveW);
      renderedStaves.push({ treble: trebleStave, bass: bassStave });
      trebleStave.setMeasure(m.measureIndex + 1);

      if (isFirst) {
        if (m.trebleClef === 'treble_8vb') {
          trebleStave.addClef('treble', undefined, '8vb').addKeySignature(vexKeySpec).addTimeSignature(`${tsNum}/${tsDen}`);
        } else {
          trebleStave.addClef('treble').addKeySignature(vexKeySpec).addTimeSignature(`${tsNum}/${tsDen}`);
        }
        bassStave?.addClef(bassClef).addKeySignature(vexKeySpec).addTimeSignature(`${tsNum}/${tsDen}`);
      }
      if (!isMelodyOnlyScore && hasEndClefChange && !isLast && bassStave) {
        bassStave.addEndClef(nextBassClef, 'small');
      }
      if (isLast) {
        trebleStave.setEndBarType(BarlineType.END);
        bassStave?.setEndBarType(BarlineType.END);
      } else if (m.sectionBarline === 'double') {
        trebleStave.setEndBarType(BarlineType.DOUBLE);
        bassStave?.setEndBarType(BarlineType.DOUBLE);
      }

      trebleStave.setContext(context).draw();
      bassStave?.setContext(context).draw();

      // Classical Tempo Marking (♩ = BPM) cleanly above Bar 1 Treble clef (clear of chords & 8va)
      if (isFirst && song.bpm) {
        context.save();
        context.setFont('Georgia, "Times New Roman", serif', 14, 'bold');
        context.setFillStyle('#18181b');
        context.fillText(`♩ = ${Math.round(song.bpm)}`, x + 36, isMelodyOnlyScore ? 130 : 54);
        context.restore();
      }

      if (isLast && bassStave) {
        new StaveConnector(trebleStave, bassStave)
          .setType('boldDoubleRight')
          .setContext(context)
          .draw();
      } else if (m.sectionBarline === 'double' && bassStave) {
        new StaveConnector(trebleStave, bassStave)
          .setType('thinDouble')
          .setContext(context)
          .draw();
      }

      const actualNoteStartX = trebleStave.getNoteStartX() * SCALE;
      const geo: MeasureGeometry = {
        measureIndex: m.measureIndex,
        x: x * SCALE,
        noteStartX: actualNoteStartX,
        width: staveW * SCALE,
        startTimeMs: m.startTimeMs,
        endTimeMs: m.endTimeMs,
        anchors: [],
        glowNotes: [],
      };
      geos.push(geo);

      if (bassStave) {
        if (isFirst) {
          new StaveConnector(trebleStave, bassStave)
            .setType('brace')
            .setContext(context)
            .draw();
          new StaveConnector(trebleStave, bassStave)
            .setType('singleLeft')
            .setContext(context)
            .draw();
        } else {
          new StaveConnector(trebleStave, bassStave)
            .setType('singleLeft')
            .setContext(context)
            .draw();
        }
      }

      try {
        if (isMelodyOnlyScore || !bassStave) {
          formatter.format(trebleVoices, formatW);
          trebleVoices.forEach((v) => v.draw(context, trebleStave));
        } else {
          formatter.format([...trebleVoices, ...bassVoices], formatW);
          trebleVoices.forEach((v) => v.draw(context, trebleStave));
          bassVoices.forEach((v) => v.draw(context, bassStave));
        }

        // Authentic Bravura SMuFL Dynamic Markings (ppp..fff / fp / sfz) placed AFTER note formatting
        // so they strictly clear left barlines, double barlines, low Treble ledger lines, and high Bass stems!
        const prevMeasure = idx > 0 ? prepared[idx - 1].m : undefined;
        const dynPlacement = m.dynamic
          ? computeSafeDynamicPosition({
              dynamicMark: m.dynamic,
              measureX: x,
              measureWidth: staveW,
              trebleStave,
              bassStave,
              trebleEvents: m.treble,
              trebleEvents2: m.trebleVoice2,
              trebleNotes,
              trebleNotes2,
              bassEvents: m.bass,
              bassEvents2: m.bassVoice2,
              bassNotes,
              bassNotes2,
              isMelodyOnly: isMelodyOnlyScore,
              hasDoubleBarAtStart: prevMeasure?.sectionBarline === 'double',
            })
          : null;
        if (m.dynamic && dynPlacement) {
          drawSmuflDynamic(context, m.dynamic, dynPlacement.x, dynPlacement.y);
        }

        // Draw Chord Symbols above measure (Beat 1 and Beat 3 / half-bar changes) with collision guard
        const measureChords = m.chords ?? (m.chordLabel ? [{ fraction: 0, label: m.chordLabel }] : []);
        if (measureChords.length > 0) {
          const totalSlots = Math.max(
            1,
            m.treble.reduce((sum, ev) => sum + ev.slotCount, 0) || m.bass.reduce((sum, ev) => sum + ev.slotCount, 0)
          );
          const noteStartX = trebleStave.getNoteStartX();
          const noteEndX = trebleStave.getNoteEndX();
          context.save();
          context.setFont('Georgia, "Times New Roman", serif', 15, '600');
          context.setFillStyle('#18181b');
          for (const ch of measureChords) {
            const textW = Math.max(
              context.measureText(ch.label).width || 0,
              measureChordLabelWidth(ch.label)
            );
            let chordX = noteStartX;
            if (ch.fraction > 0) {
              const targetSlot = Math.round(totalSlots * ch.fraction);
              const bassIdx = m.bass.findIndex((ev) => ev.startSlot >= targetSlot);
              const trebleIdx = m.treble.findIndex((ev) => ev.startSlot >= targetSlot);
              const absX =
                bassIdx >= 0 && bassNotes[bassIdx]
                  ? bassNotes[bassIdx].getAbsoluteX()
                  : trebleIdx >= 0 && trebleNotes[trebleIdx]
                    ? trebleNotes[trebleIdx].getAbsoluteX()
                    : noteStartX + (noteEndX - noteStartX) * ch.fraction;
              const maxRightX = Math.max(noteStartX + 24, noteEndX - textW - 6);
              chordX = Math.max(noteStartX + 24, Math.min(maxRightX, absX));
            }
            // Guarantee at least 14px horizontal breathing room from any previous chord (even across barlines)
            chordX = Math.max(chordX, lastChordRightX + 14);
            const chordY = isMelodyOnlyScore ? 102 : 20;
            context.fillText(ch.label, chordX, chordY);
            const roman = chordToRomanNumeral(ch.label, detectedKey);
            if (roman) {
              collectedRomans.push({
                x: chordX * SCALE,
                y: (chordY + 23) * SCALE,
                text: roman,
              });
            }
            lastChordRightX = chordX + textW;
          }
          context.restore();
        }

        trebleBeams.forEach((b) => b.setContext(context).draw());
        trebleBeams2.forEach((b) => b.setContext(context).draw());
        if (!isMelodyOnlyScore) {
          bassBeams.forEach((b) => b.setContext(context).draw());
          bassBeams2.forEach((b) => b.setContext(context).draw());
        }
        trebleTuplets.forEach((t) => t.setContext(context).draw());
        trebleTuplets2.forEach((t) => t.setContext(context).draw());
        if (!isMelodyOnlyScore) {
          bassTuplets.forEach((t) => t.setContext(context).draw());
          bassTuplets2.forEach((t) => t.setContext(context).draw());
        }

        // Authentic VexFlow 5 Native Alternating Tremolos (`q <-> q`, `h <-> h`, `w <-> w`)
        drawNativeAlternatingTremolos(context, m.treble, trebleNotes);
        if (!isMelodyOnlyScore) {
          drawNativeAlternatingTremolos(context, m.bass, bassNotes);
        }

        // Authentic Legato Phrase Slurs (VexFlow 5 native Curve; arches ABOVE when 2 voices share staff!)
        drawMeasureSlurs(context, m.treble, trebleNotes, Boolean(m.trebleVoice2 && trebleNotes2.length > 0));

        // Authentic Bravura SMuFL Breath Marks (`,`, U+E4CE) at melodic phrase releases
        m.treble.forEach((ev, eIdx) => {
          if (ev.breathMark && trebleNotes[eIdx]) {
            const bx = Math.min(
              trebleStave.getX() + trebleStave.getWidth() - 10,
              trebleNotes[eIdx].getNoteHeadEndX() + 9
            );
            drawSmuflBreathMark(context, bx, trebleStave.getYForLine(0));
          }
        });

        // Authentic Bravura SMuFL Caesura (`//`, U+E4D1) on dramatic full-ensemble pauses
        if (m.caesuraAtEnd) {
          const cx = trebleStave.getX() + trebleStave.getWidth() - 14;
          drawSmuflCaesura(context, cx, trebleStave.getYForLine(0));
          if (bassStave) {
            drawSmuflCaesura(context, cx, bassStave.getYForLine(0));
          }
        }

        // Crescendo (<) and Decrescendo (>) Hairpins strictly collision-checked against BOTH staves & dynamics
        if (m.hairpin) {
          const hpNotes = m.hairpin.staff === 'treble' ? trebleNotes : bassNotes;
          const firstHp = hpNotes[m.hairpin.startEventIdx];
          const lastHp = hpNotes[m.hairpin.endEventIdx];
          if (firstHp && lastHp && firstHp !== lastHp) {
            drawSafeHairpin(context, m.hairpin.type, {
              firstNote: firstHp,
              lastNote: lastHp,
              trebleStave,
              bassStave,
              allTrebleNotes: [...trebleNotes, ...trebleNotes2],
              allBassNotes: [...bassNotes, ...bassNotes2],
              dynamicBox: dynPlacement,
              isMelodyOnly: isMelodyOnlyScore,
            });
          }
        }

        // Collect exact notehead X positions & SVG elements for dead-on playhead sync + notehead glow
        const totalSlots = Math.max(
          1,
          m.treble.reduce((sum, ev) => sum + ev.slotCount, 0) ||
            m.bass.reduce((sum, ev) => sum + ev.slotCount, 0)
        );
        const mDur = Math.max(1, m.endTimeMs - m.startTimeMs);
        const slotMap = new Map<number, NoteAnchor>();
        const glowList: GlowNote[] = [];

        const registerNotes = (
          events: QuantizedNotationEvent[],
          vexNotes: StaveNote[],
          staff: 'treble' | 'bass'
        ) => {
          events.forEach((ev, i) => {
            if (ev.isRest) return;
            const sn = vexNotes[i];
            if (!sn) return;
            const tStart = m.startTimeMs + (ev.startSlot / totalSlots) * mDur;
            const tEnd = m.startTimeMs + ((ev.startSlot + ev.slotCount) / totalSlots) * mDur;
            const noteCenterX = (sn.getNoteHeadBeginX() + sn.getNoteHeadEndX()) * 0.5;
            const noteX = noteCenterX * SCALE;
            const svgEl = sn.getSVGElement();
            if (svgEl) {
              glowList.push({ timeMs: tStart, endTimeMs: tEnd, el: svgEl });
            }
            const ys = sn.getYs();
            if (ev.glissStartId) {
              const kIdx = ev.glissStartKey ? Math.max(0, ev.keys.indexOf(ev.glissStartKey)) : 0;
              const startY = ys[kIdx] ?? ys[0];
              if (typeof startY === 'number') {
                const entry = glissMap.get(ev.glissStartId) ?? {};
                entry.start = {
                  measureIdx: idx,
                  staff,
                  eventIdx: i,
                  cx: noteCenterX,
                  cy: startY,
                  hasDot: ev.duration.endsWith('d'),
                  hasAcc: false,
                };
                glissMap.set(ev.glissStartId, entry);
              }
            }
            if (ev.glissEndId) {
              const kIdx = ev.glissEndKey ? Math.max(0, ev.keys.indexOf(ev.glissEndKey)) : 0;
              const endY = ys[kIdx] ?? ys[0];
              if (typeof endY === 'number') {
                const hasAcc = sn
                  .getModifiers()
                  .some((mod) => mod.getCategory() === Accidental.CATEGORY);
                const entry = glissMap.get(ev.glissEndId) ?? {};
                entry.end = {
                  measureIdx: idx,
                  staff,
                  eventIdx: i,
                  cx: noteCenterX,
                  cy: endY,
                  hasDot: false,
                  hasAcc,
                };
                glissMap.set(ev.glissEndId, entry);
              }
            }
            const chordEntries: { y: number; letter: string; accidental: string; isAccidental: boolean }[] = [];
            ev.keys.forEach((k, kIdx) => {
              const y = ys[kIdx];
              if (typeof y === 'number') {
                const parts = parseNoteLabelParts(k);
                if (parts.letter) {
                  chordEntries.push({ y: y * SCALE, ...parts });
                }
              }
            });
            // Sort top-to-bottom and horizontally stagger tightly stacked 2nd/3rd chord intervals
            chordEntries.sort((a, b) => a.y - b.y);
            let staggerSide = 0;
            for (let ci = 0; ci < chordEntries.length; ci++) {
              const entry = chordEntries[ci];
              const prevEntry = ci > 0 ? chordEntries[ci - 1] : null;
              let offsetX = 0;
              if (prevEntry && entry.y - prevEntry.y < 14.5) {
                staggerSide = staggerSide <= 0 ? 1 : -1;
                offsetX = staggerSide * (entry.isAccidental ? 10 : 8.5);
              } else {
                staggerSide = 0;
              }
              const lx = noteX + offsetX;
              // Compact pill width automatically when rapid 32nd-note neighbors sit < 19px apart at same height
              const prevLabel = collectedLabels[collectedLabels.length - 1];
              const tightHoriz =
                prevLabel !== undefined &&
                Math.abs(lx - prevLabel.x) < 19 &&
                Math.abs(entry.y - prevLabel.y) < 13;
              if (tightHoriz) {
                prevLabel.compact = true;
              }
              collectedLabels.push({
                x: lx,
                y: entry.y,
                letter: entry.letter,
                accidental: entry.accidental,
                isAccidental: entry.isAccidental,
                isTied: Boolean(ev.tieFromPrev),
                compact: tightHoriz,
              });
            }
            if (!slotMap.has(ev.startSlot)) {
              slotMap.set(ev.startSlot, {
                timeMs: tStart,
                x: noteX,
              });
            }
          });
        };
        registerNotes(m.treble, trebleNotes, 'treble');
        if (m.trebleVoice2 && trebleNotes2.length > 0) {
          registerNotes(m.trebleVoice2, trebleNotes2, 'treble');
        }
        registerNotes(m.bass, bassNotes, 'bass');
        if (m.bassVoice2 && bassNotes2.length > 0) {
          registerNotes(m.bassVoice2, bassNotes2, 'bass');
        }
        geo.anchors = Array.from(slotMap.values()).sort((a, b) => a.timeMs - b.timeMs);
        geo.glowNotes = glowList;

        // Pitch-matched within-measure ties (Gardner Read Ex. 8-4 whole-note & Ex. 18-19 2-voice tie directions)
        const hasTV2 = Boolean(m.trebleVoice2 && trebleNotes2.length > 0);
        const hasBV2 = Boolean(m.bassVoice2 && bassNotes2.length > 0);
        m.treble.forEach((ev, i) => {
          if (ev.tieToNext && i + 1 < trebleNotes.length && !m.treble[i + 1].isRest) {
            const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.treble[i + 1]);
            drawSmartEngravedTies(
              context,
              trebleNotes[i],
              trebleNotes[i + 1],
              firstIndexes,
              lastIndexes,
              hasTV2 ? -1 : undefined
            );
          }
        });
        if (m.trebleVoice2 && trebleNotes2.length > 0) {
          m.trebleVoice2.forEach((ev, i) => {
            if (ev.tieToNext && i + 1 < trebleNotes2.length && !m.trebleVoice2![i + 1].isRest) {
              const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.trebleVoice2![i + 1]);
              drawSmartEngravedTies(
                context,
                trebleNotes2[i],
                trebleNotes2[i + 1],
                firstIndexes,
                lastIndexes,
                1
              );
            }
          });
        }
        m.bass.forEach((ev, i) => {
          if (ev.tieToNext && i + 1 < bassNotes.length && !m.bass[i + 1].isRest) {
            const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.bass[i + 1]);
            drawSmartEngravedTies(
              context,
              bassNotes[i],
              bassNotes[i + 1],
              firstIndexes,
              lastIndexes,
              hasBV2 ? -1 : undefined
            );
          }
        });
        if (m.bassVoice2 && bassNotes2.length > 0) {
          m.bassVoice2.forEach((ev, i) => {
            if (ev.tieToNext && i + 1 < bassNotes2.length && !m.bassVoice2![i + 1].isRest) {
              const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.bassVoice2![i + 1]);
              drawSmartEngravedTies(
                context,
                bassNotes2[i],
                bassNotes2[i + 1],
                firstIndexes,
                lastIndexes,
                1
              );
            }
          });
        }
      } catch {
        // Fallback if a measure has unusual note density
      }

      x += staveW;
    });

    // Pass 2: Draw cross-barline ties for BOTH Treble & Bass after all staves have final X/Y coordinates
    for (let idx = 0; idx < prepared.length - 1; idx++) {
      const cur = prepared[idx];
      const next = prepared[idx + 1];
      try {
        const lastT = cur.m.treble[cur.m.treble.length - 1];
        const firstT = next.m.treble[0];
        if (lastT?.tieToNext && firstT?.tieFromPrev && !firstT.isRest) {
          const { firstIndexes, lastIndexes } = findMatchingTieIndexes(lastT, firstT);
          const hasV2 = cur.trebleNotes2.length > 0 || next.trebleNotes2.length > 0;
          drawSmartEngravedTies(
            context,
            cur.trebleNotes[cur.trebleNotes.length - 1],
            next.trebleNotes[0],
            firstIndexes,
            lastIndexes,
            hasV2 ? -1 : undefined
          );
        }
        const lastB = cur.m.bass[cur.m.bass.length - 1];
        const firstB = next.m.bass[0];
        if (lastB?.tieToNext && firstB?.tieFromPrev && !firstB.isRest) {
          const { firstIndexes, lastIndexes } = findMatchingTieIndexes(lastB, firstB);
          const hasV2 = cur.bassNotes2.length > 0 || next.bassNotes2.length > 0;
          drawSmartEngravedTies(
            context,
            cur.bassNotes[cur.bassNotes.length - 1],
            next.bassNotes[0],
            firstIndexes,
            lastIndexes,
            hasV2 ? -1 : undefined
          );
        }
      } catch {
        // Ignore cross-bar tie failure on malformed bar
      }
    }

    // Pass 3: Render authentic engraved Bravura SMuFL glissando wiggles (\uEAAF) directly in VexFlow,
    // strictly forbidding any glissando that would cross over an intervening notehead on the same staff!
    const hasInterveningNoteOnStaff = (start: GlissEndpoint, end: GlissEndpoint): boolean => {
      if (start.staff !== end.staff) return false;
      for (let mIdx = start.measureIdx; mIdx <= end.measureIdx; mIdx++) {
        const evs = prepared[mIdx]?.m[start.staff];
        if (!evs) continue;
        const fromIdx = mIdx === start.measureIdx ? start.eventIdx + 1 : 0;
        const toIdx = mIdx === end.measureIdx ? end.eventIdx - 1 : evs.length - 1;
        for (let ei = fromIdx; ei <= toIdx; ei++) {
          if (!evs[ei].isRest) return true;
        }
      }
      return false;
    };

    const collectedGlissLabels: GlissandoLabel[] = [];

    // Continuous 8va (Treble) and 8vb (Bass) octave-shift TextBrackets across consecutive bars,
    // dynamically lifted above highest stem/articulation (8va) or dropped below lowest note/stem (8vb)!
    const drawOctaveBrackets = (staff: 'treble' | 'bass') => {
      let runStartNote: StaveNote | null = null;
      let runEndNote: StaveNote | null = null;
      let runStave: Stave | null = null;
      let runNotes: StaveNote[] = [];

      const flushBracket = () => {
        if (!runStartNote || !runEndNote || !runStave) return;
        try {
          const bracket = new TextBracket({
            start: runStartNote,
            stop: runEndNote,
            text: '8',
            superscript: staff === 'treble' ? 'va' : 'vb',
            position:
              staff === 'treble' ? TextBracket.Position.TOP : TextBracket.Position.BOTTOM,
          });
          bracket.setDashed(true, [4, 4]);
          const safeY = computeSafeOctaveBracketBaselineY(
            runNotes,
            runStave,
            staff === 'treble' ? 'top' : 'bottom',
            staff === 'treble'
              ? { minY: isMelodyOnlyScore ? 138 : 48, maxY: isMelodyOnlyScore ? 168 : 96 }
              : { minY: 302, maxY: 332 }
          );
          bracket.setLayoutBaseline(safeY);
          bracket.setContext(context).draw();
        } catch {
          // Ignore bracket edge case
        }
        runStartNote = null;
        runEndNote = null;
        runStave = null;
        runNotes = [];
      };

      for (let i = 0; i < prepared.length; i++) {
        const p = prepared[i];
        const st = renderedStaves[i];
        const active =
          staff === 'treble'
            ? p.m.trebleOctaveShift === 1
            : !isMelodyOnlyScore && p.m.bassOctaveShift === -1;
        if (active && st) {
          const notes = staff === 'treble' ? p.trebleNotes : p.bassNotes;
          const notes2 = staff === 'treble' ? p.trebleNotes2 : p.bassNotes2;
          const evs = staff === 'treble' ? p.m.treble : p.m.bass;
          const staveObj = staff === 'treble' ? st.treble : st.bass;
          const firstNonRestIdx = evs.findIndex((e) => !e.isRest);
          let lastNonRestIdx = -1;
          for (let k = evs.length - 1; k >= 0; k--) {
            if (!evs[k].isRest) {
              lastNonRestIdx = k;
              break;
            }
          }
          if (firstNonRestIdx >= 0 && lastNonRestIdx >= 0 && staveObj) {
            if (!runStartNote) {
              runStartNote = notes[firstNonRestIdx];
              runStave = staveObj;
            }
            runEndNote = notes[lastNonRestIdx];
            runNotes.push(...notes, ...notes2);
          }
        } else {
          flushBracket();
        }
      }
      flushBracket();
    };
    drawOctaveBrackets('treble');
    drawOctaveBrackets('bass');
    for (const pair of glissMap.values()) {
      const { start, end } = pair;
      if (!start || !end) continue;
      if (hasInterveningNoteOnStaff(start, end)) continue;

      const dx = end.cx - start.cx;
      const dy = end.cy - start.cy;
      const rawDist = Math.hypot(dx, dy);
      if (dx < 16 || rawDist < 34) continue;

      const ux = dx / rawDist;
      const uy = dy / rawDist;
      // Clear both noteheads cleanly along the exact diagonal vector (dots/accidentals respected)
      const startMargin = start.hasDot ? 16 : 11;
      const endMargin = end.hasAcc ? 19 : 11;
      const p1x = start.cx + ux * startMargin;
      const p1y = start.cy + uy * startMargin;
      const p2x = end.cx - ux * endMargin;
      const p2y = end.cy - uy * endMargin;
      const usableDist = Math.hypot(p2x - p1x, p2y - p1y);
      if (usableDist < 22) continue;

      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      try {
        const wave = new VfElement().setText(SMUFL_WIGGLE_GLISSANDO);
        const singleW = wave.getWidth();
        if (singleW > 0) {
          const count = Math.max(2, Math.floor(usableDist / singleW));
          wave.setText(SMUFL_WIGGLE_GLISSANDO.repeat(count));
          const drawnW = wave.getWidth();
          const leadOffset = Math.max(0, (usableDist - drawnW) * 0.5);
          const gx = p1x + ux * leadOffset;
          const gy = p1y + uy * leadOffset;
          const baseline = wave.getHeight() / 2 - wave.getTextMetrics().actualBoundingBoxDescent;

          context.save();
          context.setFillStyle('#18181b');
          context.openRotation(angleDeg, gx, gy);
          wave.renderText(context, gx, gy + baseline);
          context.closeRotation();
          context.restore();
        }
      } catch {
        // Fallback: skip malformed glyph draw
      }

      // Crisp italic "gliss." centered perpendicular to the Bravura wiggle, dodging measure numbers
      if (usableDist >= 34 && Math.abs(angleDeg) <= 82) {
        const midX = (p1x + p2x) * 0.5;
        const midY = (p1y + p2y) * 0.5;
        // Normal pointing upward relative to left-to-right reading direction
        const nx = uy;
        const ny = -ux;
        const topX = midX + nx * 9.5;
        const topY = midY + ny * 9.5;
        const nearBarNumber = geos.some(
          (g) => Math.abs(topX - (g.x + 8)) < 26 && topY >= 90 && topY <= 122
        );
        const side = nearBarNumber ? -1 : 1;
        collectedGlissLabels.push({
          x: (midX + nx * side * 9.5) * SCALE,
          y: (midY + ny * side * 9.5) * SCALE,
          angleDeg,
        });
      }
    }

    // Map real MIDI CC64 sustain pedal events into VexFlow logical X spans for authentic Bravura Ped. + Mixed Bracket engraving
    const logicalPedals: LogicalPedalSpan[] = [];
    if (!isMelodyOnlyScore && song.pedalEvents && song.pedalEvents.length > 0 && geos.length > 0) {
      const timeToLogicalX = (tMs: number): number | null => {
        for (let i = 0; i < geos.length; i++) {
          const g = geos[i];
          if (tMs >= g.startTimeMs && tMs <= g.endTimeMs) {
            const nextStart =
              i + 1 < geos.length ? geos[i + 1].noteStartX : g.x + g.width - 14;
            const ratio = (tMs - g.startTimeMs) / Math.max(1, g.endTimeMs - g.startTimeMs);
            return (g.noteStartX + ratio * Math.max(16, nextStart - g.noteStartX)) / SCALE;
          }
        }
        return null;
      };
      let lastPressX = -999;
      for (const pe of song.pedalEvents) {
        if (pe.endTimeMs - pe.startTimeMs < 240) continue;
        const px = timeToLogicalX(pe.startTimeMs);
        const rx = timeToLogicalX(pe.endTimeMs);
        if (px !== null && rx !== null && rx - px >= 24 && px - lastPressX >= 28) {
          logicalPedals.push({ pressX: px, releaseX: rx });
          lastPressX = px;
        }
      }
      if (logicalPedals.length > 0) {
        // Seated cleanly at y=358 inside SYSTEM_HEIGHT=384 (26px clear bottom margin, 26px below 8vb max=332!)
        drawSmuflPedalBrackets(context, logicalPedals, 358);
      }
    }

    // Pre-compute nextStartX and interpolation points once per song (zero per-frame array allocations!)
    for (let i = 0; i < geos.length; i++) {
      const g = geos[i];
      const nextStart = i + 1 < geos.length ? geos[i + 1].noteStartX : g.x + g.width - 8;
      g.nextStartX = nextStart;
      if (g.anchors.length > 0) {
        const pts: { t: number; x: number }[] = [{ t: g.startTimeMs, x: g.noteStartX }];
        for (let a = 0; a < g.anchors.length; a++) {
          pts.push({ t: g.anchors[a].timeMs, x: g.anchors[a].x });
        }
        pts.push({ t: g.endTimeMs, x: nextStart });
        g.interpPts = pts;
      }
    }

    // Inject gliss. labels & instant-toggleable Roman Numeral annotations directly into VexFlow's single <svg>
    const mainSvg = el.querySelector('svg');
    if (mainSvg) {
      if (collectedGlissLabels.length > 0) {
        const glissGroup = document.createElementNS(SVG_NS, 'g');
        glissGroup.setAttribute('class', 'vf-gliss-labels');
        for (const gl of collectedGlissLabels) {
          const t = document.createElementNS(SVG_NS, 'text');
          t.setAttribute('x', gl.x.toFixed(1));
          t.setAttribute('y', gl.y.toFixed(1));
          t.setAttribute('text-anchor', 'middle');
          t.setAttribute('dominant-baseline', 'central');
          t.setAttribute('font-size', '10.5');
          t.setAttribute('font-style', 'italic');
          t.setAttribute('font-family', 'Georgia, "Times New Roman", serif');
          t.setAttribute('fill', '#18181b');
          t.setAttribute('stroke', '#faf8f5');
          t.setAttribute('stroke-width', '3.8');
          t.setAttribute('stroke-linejoin', 'round');
          t.setAttribute('paint-order', 'stroke');
          t.setAttribute(
            'transform',
            `rotate(${gl.angleDeg.toFixed(1)}, ${gl.x.toFixed(1)}, ${gl.y.toFixed(1)})`
          );
          t.textContent = 'gliss.';
          glissGroup.appendChild(t);
        }
        mainSvg.appendChild(glissGroup);
      }

      if (collectedRomans.length > 0) {
        const romanGroup = document.createElementNS(SVG_NS, 'g');
        romanGroup.setAttribute('class', 'vf-roman-numerals');
        romanGroup.setAttribute('style', showRomanNumeralsRef.current ? '' : 'display:none');

        const fontSizeMain = 14.5 * SCALE;
        const fontSizeExt = 11.5 * SCALE;
        const pillH = 22 * SCALE;
        const padX = 8 * SCALE;
        let lastRomanRightX = -Infinity;

        const measureTextW = (txt: string, font: string) => {
          if (!txt) return 0;
          if (chordMeasureCtx) {
            chordMeasureCtx.font = font;
            return chordMeasureCtx.measureText(txt).width;
          }
          return txt.length * (8.5 * SCALE);
        };

        for (const rm of collectedRomans) {
          // Split e.g. "♭VIImaj9/II" or "IV6/4" into base numeral + extension + slash bass
          const parts = /^([♯♭]?[ivIV]+)(.*)$/.exec(rm.text);
          const basePart = parts ? parts[1] : rm.text;
          const restPart = parts ? parts[2] : '';
          const slashIdx = restPart.indexOf('/');
          const isSixFour = restPart === '6/4';
          const extPart = isSixFour
            ? restPart
            : slashIdx >= 0
              ? restPart.slice(0, slashIdx)
              : restPart;
          const bassPart = !isSixFour && slashIdx >= 0 ? restPart.slice(slashIdx) : '';

          const baseW = measureTextW(
            basePart,
            `700 ${fontSizeMain.toFixed(1)}px Georgia, "Times New Roman", serif`
          );
          const extW = measureTextW(
            extPart,
            `600 ${fontSizeExt.toFixed(1)}px Inter, system-ui, sans-serif`
          );
          const bassW = measureTextW(
            bassPart,
            `600 ${fontSizeExt.toFixed(1)}px Georgia, "Times New Roman", serif`
          );
          const gapExt = extPart ? 1.5 * SCALE : 0;
          const gapBass = bassPart ? 1.5 * SCALE : 0;
          const estW = Math.ceil(baseW + extW + bassW + gapExt + gapBass + padX * 2);

          const pillX = Math.max(rm.x - 2 * SCALE, lastRomanRightX + 8 * SCALE);
          const pillY = rm.y - 16 * SCALE;
          lastRomanRightX = pillX + estW;

          const rect = document.createElementNS(SVG_NS, 'rect');
          rect.setAttribute('x', pillX.toFixed(1));
          rect.setAttribute('y', pillY.toFixed(1));
          rect.setAttribute('width', estW.toFixed(1));
          rect.setAttribute('height', pillH.toFixed(1));
          rect.setAttribute('rx', (5 * SCALE).toFixed(1));
          rect.setAttribute('fill', '#FDF7ED');
          rect.setAttribute('stroke', '#E2C9A6');
          rect.setAttribute('stroke-width', '1');
          romanGroup.appendChild(rect);

          const t = document.createElementNS(SVG_NS, 'text');
          t.setAttribute('x', (pillX + padX).toFixed(1));
          t.setAttribute('y', (pillY + 15.5 * SCALE).toFixed(1));
          t.setAttribute('font-size', fontSizeMain.toFixed(1));
          t.setAttribute('font-weight', '700');
          t.setAttribute('font-family', 'Georgia, "Times New Roman", serif');
          t.setAttribute('fill', '#78350F');

          const spanBase = document.createElementNS(SVG_NS, 'tspan');
          spanBase.textContent = basePart;
          t.appendChild(spanBase);

          if (extPart) {
            const spanExt = document.createElementNS(SVG_NS, 'tspan');
            spanExt.setAttribute('font-family', 'Inter, system-ui, sans-serif');
            spanExt.setAttribute('font-size', fontSizeExt.toFixed(1));
            spanExt.setAttribute('font-weight', '600');
            spanExt.setAttribute('dx', (1.2 * SCALE).toFixed(1));
            spanExt.setAttribute('dy', (-2.2 * SCALE).toFixed(1));
            spanExt.setAttribute('fill', '#9A5B13');
            spanExt.textContent = extPart;
            t.appendChild(spanExt);
          }

          if (bassPart) {
            const spanBass = document.createElementNS(SVG_NS, 'tspan');
            spanBass.setAttribute('font-family', 'Georgia, "Times New Roman", serif');
            spanBass.setAttribute('font-size', fontSizeExt.toFixed(1));
            spanBass.setAttribute('font-weight', '600');
            spanBass.setAttribute('dx', (1.2 * SCALE).toFixed(1));
            if (extPart) {
              spanBass.setAttribute('dy', (2.2 * SCALE).toFixed(1));
            }
            spanBass.setAttribute('fill', '#57534E');
            spanBass.textContent = bassPart;
            t.appendChild(spanBass);
          }

          romanGroup.appendChild(t);
        }
        mainSvg.appendChild(romanGroup);
      }
    }

    setMeasureGeos(geos);
    setNoteLabels(collectedLabels);
    setScoreWidth(scaledWidth);
  }, [song, measures, detectedKey]);

  // Toggle Roman Numeral chord analysis SVG group in 0ms without re-rendering VexFlow
  useEffect(() => {
    const romanGroup = containerRef.current?.querySelector('.vf-roman-numerals') as SVGGElement | null;
    if (romanGroup) {
      romanGroup.style.display = showRomanNumerals ? '' : 'none';
    }
  }, [showRomanNumerals]);

  const currentTimeRef = useRef(currentTimeMs);
  currentTimeRef.current = currentTimeMs;
  const activeNoteElsRef = useRef<Set<SVGElement>>(new Set());

  // High-FPS (60-240Hz) rAF loop driving Playhead GPU transform, active measure highlight,
  // glowing active noteheads, and smooth page-turn scroll directly via DOM refs with ZERO React re-renders.
  // NOTE: While isPlaying is true, this effect does NOT depend on currentTimeMs — eliminating
  // teardown churn and preventing any zombie/leaked rAF loops across ticks or song switches.
  const pausedSyncTimeMs = isPlaying ? null : currentTimeMs;

  useEffect(() => {
    if (!open || measureGeos.length === 0) return;

    // Reset cached highlight X whenever measures/song change
    lastHighlightXRef.current = -1;

    let cancelled = false;
    let rafId = 0;
    const setScrollSafe = (el: HTMLDivElement, left: number) => {
      isProgrammaticScrollRef.current = true;
      programmaticScrollUntilRef.current = performance.now() + 260;
      el.scrollLeft = left;
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    };

    const smoothScrollTo = (scroller: HTMLDivElement, targetLeft: number) => {
      const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      const clamped = Math.max(0, Math.min(maxScroll, Math.round(targetLeft)));
      if (Math.abs(scroller.scrollLeft - clamped) <= 2) {
        setScrollSafe(scroller, clamped);
        autoScrollTargetRef.current = null;
        return;
      }
      if (autoScrollTargetRef.current === clamped && autoScrollRafRef.current) {
        return;
      }
      if (autoScrollRafRef.current) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = 0;
      }

      autoScrollTargetRef.current = clamped;
      const startLeft = scroller.scrollLeft;
      const startTime = performance.now();
      const durationMs = 220;

      const step = (now: number) => {
        const el = scrollRef.current;
        if (
          !el ||
          !autoFollowRef.current ||
          isScrubbingPaperRef.current ||
          wheelRafRef.current
        ) {
          autoScrollTargetRef.current = null;
          autoScrollRafRef.current = 0;
          return;
        }
        const t = Math.min(1, (now - startTime) / durationMs);
        // Cubic ease-out: guarantees completion in exactly 220ms regardless of DPI scaling
        const eased = 1 - (1 - t) * (1 - t) * (1 - t);
        setScrollSafe(el, startLeft + (clamped - startLeft) * eased);
        if (t >= 1) {
          setScrollSafe(el, clamped);
          autoScrollTargetRef.current = null;
          autoScrollRafRef.current = 0;
          return;
        }
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    };

    const updatePosition = () => {
      if (cancelled) return;
      const timeMs = getCurrentTimeMs ? getCurrentTimeMs() : currentTimeRef.current;
      const first = measureGeos[0];
      let targetX = first.noteStartX;
      let activeGeo = first;

      if (timeMs > first.startTimeMs) {
        const last = measureGeos[measureGeos.length - 1];
        if (timeMs > last.endTimeMs) {
          targetX = last.x + last.width - 8;
          activeGeo = last;
        } else {
          const g = findMeasureGeoByTime(measureGeos, timeMs);
          activeGeo = g;
          const nextStart = g.nextStartX ?? g.x + g.width - 8;
          const pts = g.interpPts;
          if (pts && pts.length >= 2) {
            let segFound = false;
            for (let p = 0; p < pts.length - 1; p++) {
              const a = pts[p];
              const b = pts[p + 1];
              if (timeMs >= a.t && timeMs <= b.t) {
                const ratio = (timeMs - a.t) / Math.max(1, b.t - a.t);
                targetX = a.x + ratio * (b.x - a.x);
                segFound = true;
                break;
              }
            }
            if (!segFound) targetX = nextStart;
          } else {
            const progress =
              (timeMs - g.startTimeMs) / Math.max(1, g.endTimeMs - g.startTimeMs);
            targetX = g.noteStartX + progress * Math.max(20, nextStart - g.noteStartX);
          }
        }
      }

      // Highlight active notehead(s) at current time using each note's own duration
      const nextActiveEls = new Set<SVGElement>();
      const glowNotes = activeGeo.glowNotes;
      for (let i = 0; i < glowNotes.length; i++) {
        const gn = glowNotes[i];
        const activeEnd = Math.max(gn.timeMs + 45, gn.endTimeMs - 15);
        if (timeMs >= gn.timeMs - 20 && timeMs < activeEnd) {
          nextActiveEls.add(gn.el);
        }
      }
      if (activeNoteElsRef.current.size > 0 || nextActiveEls.size > 0) {
        for (const prevEl of activeNoteElsRef.current) {
          if (!nextActiveEls.has(prevEl)) {
            prevEl.classList.remove('sheet-note-active');
          }
        }
        for (const nextEl of nextActiveEls) {
          if (!activeNoteElsRef.current.has(nextEl)) {
            nextEl.classList.add('sheet-note-active');
          }
        }
        activeNoteElsRef.current = nextActiveEls;
      }

      if (!isScrubbingPaperRef.current) {
        if (playheadRef.current) {
          playheadRef.current.style.transform = `translate3d(${targetX}px, 0, 0)`;
        }
        if (highlightRef.current && lastHighlightXRef.current !== activeGeo.x) {
          lastHighlightXRef.current = activeGeo.x;
          highlightRef.current.style.transform = `translate3d(${activeGeo.x}px, 0, 0)`;
          highlightRef.current.style.width = `${activeGeo.width}px`;
        }

        const scroller = scrollRef.current;
        if (
          scroller &&
          autoFollowRef.current &&
          !wheelRafRef.current
        ) {
          // Smooth Page-turn style: keep sheet music still while reading,
          // and smoothly glide to the next page when playhead reaches the right margin
          // (only while autoFollow is active; user manual scroll stays 100% free).
          const effectiveLeft = autoScrollTargetRef.current ?? scroller.scrollLeft;
          const effectiveRight = effectiveLeft + scroller.clientWidth;
          if (targetX > effectiveRight - 64 || targetX < effectiveLeft) {
            smoothScrollTo(scroller, Math.max(0, activeGeo.x - 36));
          }
        }
      }

      if (isPlaying && !cancelled) {
        rafId = requestAnimationFrame(updatePosition);
      }
    };

    updatePosition();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [open, measureGeos, isPlaying, getCurrentTimeMs, pausedSyncTimeMs]);

  const warpToPlayhead = (overrideTimeMs?: number) => {
    const scroller = scrollRef.current;
    if (!scroller || measureGeos.length === 0) return;

    if (wheelRafRef.current) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = 0;
    }
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
    wheelTargetScrollRef.current = null;
    autoScrollTargetRef.current = null;
    autoFollowRef.current = true;

    const timeMs =
      overrideTimeMs !== undefined
        ? overrideTimeMs
        : getCurrentTimeMs
          ? getCurrentTimeMs()
          : currentTimeRef.current;
    const first = measureGeos[0];
    let activeGeo = first;
    let targetX = first.noteStartX;

    if (timeMs > first.startTimeMs) {
      const last = measureGeos[measureGeos.length - 1];
      if (timeMs > last.endTimeMs) {
        activeGeo = last;
        targetX = last.x + last.width - 8;
      } else {
        activeGeo = findMeasureGeoByTime(measureGeos, timeMs);
        const nextStart = activeGeo.nextStartX ?? activeGeo.x + activeGeo.width - 8;
        const progress =
          (timeMs - activeGeo.startTimeMs) /
          Math.max(1, activeGeo.endTimeMs - activeGeo.startTimeMs);
        targetX =
          activeGeo.noteStartX + progress * Math.max(20, nextStart - activeGeo.noteStartX);
      }
    }

    if (playheadRef.current) {
      playheadRef.current.style.transform = `translate3d(${targetX}px, 0, 0)`;
    }
    if (highlightRef.current && lastHighlightXRef.current !== activeGeo.x) {
      lastHighlightXRef.current = activeGeo.x;
      highlightRef.current.style.transform = `translate3d(${activeGeo.x}px, 0, 0)`;
      highlightRef.current.style.width = `${activeGeo.width}px`;
    }

    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth;
    if (targetX < viewLeft + 16 || targetX > viewRight - 64) {
      isProgrammaticScrollRef.current = true;
      programmaticScrollUntilRef.current = performance.now() + 260;
      const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      scroller.scrollLeft = Math.max(0, Math.min(maxScroll, Math.round(activeGeo.x - 40)));
      requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    }
  };

  // Warp sheet scroll immediately back to the orange playhead when triggered via Space / Arrow keys
  useEffect(() => {
    if (!focusPlayheadKey || !open || measureGeos.length === 0) return;
    warpToPlayhead();
  }, [focusPlayheadKey, open, measureGeos, getCurrentTimeMs]);

  if (!song) return null;

  const topPos = 'top-[56px]';
  const leftPos = 'left-0';
  const rightPos = rightOccupied ? 'right-0 lg:right-[348px]' : 'right-0';

  const scheduleSeek = (targetMs: number) => {
    pendingSeekMsRef.current = targetMs;
    if (!seekRafRef.current) {
      seekRafRef.current = requestAnimationFrame(() => {
        seekRafRef.current = 0;
        const ms = pendingSeekMsRef.current;
        pendingSeekMsRef.current = null;
        if (ms !== null) {
          onSeekRef.current(ms);
        }
      });
    }
  };

  const flushPendingSeek = () => {
    if (seekRafRef.current) {
      cancelAnimationFrame(seekRafRef.current);
      seekRafRef.current = 0;
    }
    const ms = pendingSeekMsRef.current;
    pendingSeekMsRef.current = null;
    if (ms !== null) {
      onSeekRef.current(ms);
    }
  };

  const stopEdgePan = () => {
    edgePanVelRef.current = 0;
    if (edgePanRafRef.current) {
      cancelAnimationFrame(edgePanRafRef.current);
      edgePanRafRef.current = 0;
    }
  };

  const seekFromScoreClientX = (clientX: number, immediateSeek = false) => {
    if (!scrollRef.current || measureGeos.length === 0) return;
    const scroller = scrollRef.current;
    const rect = scroller.getBoundingClientRect();
    lastDragClientXRef.current = clientX;

    // Smooth rAF edge-pan when dragging near left/right edge
    const edgeZone = 52;
    const localX = clientX - rect.left;
    if (isScrubbingPaperRef.current) {
      if (localX > rect.width - edgeZone) {
        edgePanVelRef.current = Math.min(26, (localX - (rect.width - edgeZone)) * 0.42);
      } else if (localX < edgeZone) {
        edgePanVelRef.current = -Math.min(26, (edgeZone - localX) * 0.42);
      } else {
        edgePanVelRef.current = 0;
      }

      if (edgePanVelRef.current !== 0 && !edgePanRafRef.current) {
        const stepPan = () => {
          if (!isScrubbingPaperRef.current || edgePanVelRef.current === 0 || !scrollRef.current) {
            edgePanRafRef.current = 0;
            return;
          }
          scrollRef.current.scrollLeft += edgePanVelRef.current;
          seekFromScoreClientX(lastDragClientXRef.current, false);
          edgePanRafRef.current = requestAnimationFrame(stepPan);
        };
        edgePanRafRef.current = requestAnimationFrame(stepPan);
      }
    }

    const lastGeo = measureGeos[measureGeos.length - 1];
    const contentX = Math.max(
      measureGeos[0].noteStartX,
      Math.min(lastGeo.x + lastGeo.width - 8, localX + scroller.scrollLeft)
    );

    const g = findMeasureGeoByX(measureGeos, contentX);
    if (!g) return;
    const nextStart = g.nextStartX ?? g.x + g.width - 8;
    const span = Math.max(20, nextStart - g.noteStartX);
    const ratio = Math.max(0, Math.min(1, (contentX - g.noteStartX) / span));
    const targetMs = g.startTimeMs + ratio * (g.endTimeMs - g.startTimeMs);

    // Instant 0ms GPU visual feedback on playhead & measure highlight
    if (playheadRef.current) {
      playheadRef.current.style.transform = `translate3d(${contentX}px, 0, 0)`;
    }
    if (highlightRef.current && lastHighlightXRef.current !== g.x) {
      lastHighlightXRef.current = g.x;
      highlightRef.current.style.transform = `translate3d(${g.x}px, 0, 0)`;
      highlightRef.current.style.width = `${g.width}px`;
    }

    if (immediateSeek) {
      pendingSeekMsRef.current = null;
      onSeekRef.current(targetMs);
    } else {
      scheduleSeek(targetMs);
    }
  };

  const seekFromTimelineClientX = (clientX: number, immediateSeek = false) => {
    if (!timelineRef.current || !song) return;
    autoFollowRef.current = true;
    const rect = timelineRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetMs = ratio * Math.max(1, song.durationMs);
    if (immediateSeek) {
      pendingSeekMsRef.current = null;
      onSeekRef.current(targetMs);
    } else {
      scheduleSeek(targetMs);
    }
  };

  const formatShortTime = (ms: number) => {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const parseTimeInputToMs = (raw: string, maxMs: number): number | null => {
    const trimmed = raw.trim().replace(/：/g, ':');
    if (!trimmed) return null;
    // Support both "2:39" and "2.39" (common numpad shorthand for m:ss when decimal part is 2 digits < 60)
    const dotMatch = trimmed.match(/^(\d+)\.(\d{2})$/);
    const normalized = dotMatch && Number(dotMatch[2]) < 60
      ? `${dotMatch[1]}:${dotMatch[2]}`
      : trimmed;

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
      autoFollowRef.current = true;
      onSeekRef.current(parsedMs);
      warpToPlayhead(parsedMs);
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
      autoFollowRef.current = true;
      onSeekRef.current(targetMs);
      warpToPlayhead(targetMs);
    }
  };

  // Zero-re-render DOM update for timeline hover/drag preview bubble
  const updateHoverBubble = (clientX: number) => {
    const bubble = hoverBubbleRef.current;
    if (!bubble || !timelineRef.current || !song) return;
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

  const handleScoreWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
      if (Math.abs(e.deltaX) > 0) {
        autoFollowRef.current = false;
        if (autoScrollRafRef.current) {
          cancelAnimationFrame(autoScrollRafRef.current);
          autoScrollRafRef.current = 0;
        }
        autoScrollTargetRef.current = null;
      }
      return;
    }
    autoFollowRef.current = false;
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
    autoScrollTargetRef.current = null;
    const scroller = e.currentTarget;
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const base = wheelTargetScrollRef.current ?? scroller.scrollLeft;
    wheelTargetScrollRef.current = Math.max(0, Math.min(maxScroll, base + e.deltaY * 1.35));

    if (!wheelRafRef.current) {
      let floatScroll = scroller.scrollLeft;
      const animateWheel = () => {
        const el = scrollRef.current;
        const target = wheelTargetScrollRef.current;
        if (!el || target === null || isScrubbingPaperRef.current) {
          wheelTargetScrollRef.current = null;
          wheelRafRef.current = 0;
          return;
        }
        const diff = target - floatScroll;
        if (Math.abs(diff) < 1) {
          isProgrammaticScrollRef.current = true;
          el.scrollLeft = target;
          requestAnimationFrame(() => {
            isProgrammaticScrollRef.current = false;
          });
          wheelTargetScrollRef.current = null;
          wheelRafRef.current = 0;
          return;
        }
        floatScroll += diff * 0.3;
        isProgrammaticScrollRef.current = true;
        el.scrollLeft = floatScroll;
        requestAnimationFrame(() => {
          isProgrammaticScrollRef.current = false;
        });
        wheelRafRef.current = requestAnimationFrame(animateWheel);
      };
      wheelRafRef.current = requestAnimationFrame(animateWheel);
    }
  };

  const durationMs = song?.durationMs || 1;
  const progressPct = Math.max(0, Math.min(100, (currentTimeMs / durationMs) * 100));
  const currentMeasureNum = Math.max(1, activeMeasureIdx + 1);

  return (
    <section
      className={`fixed ${topPos} ${leftPos} ${rightPos} z-20 pointer-events-none transition-[top,right,opacity,transform] duration-200 ease-out ${
        zenMode ? 'opacity-0 -translate-y-full' : 'opacity-100 translate-y-0'
      }`}
    >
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

          {song && onToggleMetronome && (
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
                  {song?.bpm ?? 120} BPM · {effectiveTs.tsNum}/{effectiveTs.tsDen}
                </span>
              </button>
            </>
          )}

          {song && measures.length > 0 && onLoopRangeChange && (
            <div
              className={`hidden items-center rounded-lg transition lg:flex ${
                loopEnabled
                  ? 'border border-[#D8A35D]/35 bg-[#D8A35D]/[0.12] px-1'
                  : ''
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
                        const eBar = Math.max(loopStartBar, Math.min(measures.length, loopEndBar + delta));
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

          {song && measures.length > 0 && (
            <button
              type="button"
              onClick={() => setShowNoteNames((v) => !v)}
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

          {song && measures.length > 0 && detectedKey && (
            <button
              type="button"
              onClick={() => setShowRomanNumerals((v) => !v)}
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

          {song && measures.length > 0 && (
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
        {song && onPlayPause && (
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
                title={
                  youtubeOpen
                    ? 'Hide YouTube video panel'
                    : 'Show synced YouTube video panel'
                }
              >
                <YoutubeLogo size={16} weight="fill" className="text-[#E5484D]" />
                <span>YouTube</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                warpToPlayhead();
                onPlayPause();
              }}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#EFECE6] px-4 text-[13.5px] font-semibold text-[#0B0B0D] shadow-[0_1px_10px_rgba(239,236,230,0.16)] transition hover:bg-white"
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? (
                <Pause size={14} weight="fill" />
              ) : (
                <Play size={14} weight="fill" />
              )}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>
          </div>
        )}

        {/* Right: Measure Stepper + Precision Brass Scrub Rail + Time + Collapse */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2.5">
          {song && measures.length > 0 && (
            <div className="hidden items-center gap-2.5 md:flex">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    warpToPlayhead();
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
                    warpToPlayhead();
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
                    warpToPlayhead();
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
                  flushPendingSeek();
                  hideHoverBubble();
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  isScrubbingTimelineRef.current = false;
                  flushPendingSeek();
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
                  <div
                    className="h-full bg-[#D8A35D]"
                    style={{ width: `${progressPct}%` }}
                  />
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
              className={`transition-transform duration-300 ${
                open ? '' : 'rotate-180'
              }`}
            />
            <span className="hidden sm:inline">{open ? 'Hide Score' : 'Score'}</span>
          </button>
        </div>
      </div>

      <div className={`overflow-hidden ${open ? 'pointer-events-auto' : 'pointer-events-none'}`}>
        <div
          className={`transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open ? 'translate-y-0' : '-translate-y-full'
          }`}
        >
        <div className="flex w-full items-stretch bg-[#0b0b0f] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          {leftSlot}
          <div
            className={`relative min-w-0 flex-1 overflow-hidden bg-[#faf8f5] transition-[border-radius] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              youtubeOpen
                ? 'rounded-l-xl ring-1 ring-inset ring-black/[0.08]'
                : ''
            }`}
          >
            {/* Soft left-edge dissolve + recessed book-spine shadow so scrolling notes glide out smoothly */}
            <div
              className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-7 transition-opacity duration-300 ${
                youtubeOpen ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                background:
                  'linear-gradient(to right, rgba(250,248,245,0.96) 0%, rgba(250,248,245,0.52) 42%, rgba(250,248,245,0) 100%)',
                boxShadow: 'inset 10px 0 14px -8px rgba(9,9,11,0.28)',
              }}
            />
            <div
              ref={scrollRef}
              onTouchStart={() => {
                lastManualScrollIntentRef.current = performance.now();
              }}
              onTouchMove={() => {
                lastManualScrollIntentRef.current = performance.now();
              }}
              onScroll={() => {
                const now = performance.now();
                const isExplicitManualScroll =
                  isDraggingScrollbarRef.current || now - lastManualScrollIntentRef.current < 450;
                if (
                  isExplicitManualScroll &&
                  !isProgrammaticScrollRef.current &&
                  now >= programmaticScrollUntilRef.current &&
                  !isScrubbingPaperRef.current &&
                  !wheelRafRef.current
                ) {
                  autoFollowRef.current = false;
                  if (autoScrollRafRef.current) {
                    cancelAnimationFrame(autoScrollRafRef.current);
                    autoScrollRafRef.current = 0;
                  }
                  autoScrollTargetRef.current = null;
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                // Clicking on the bottom native horizontal scrollbar should scroll freely, not scrub playhead
                if (e.clientY > rect.top + e.currentTarget.clientHeight) {
                  isDraggingScrollbarRef.current = true;
                  lastManualScrollIntentRef.current = performance.now();
                  autoFollowRef.current = false;
                  if (autoScrollRafRef.current) {
                    cancelAnimationFrame(autoScrollRafRef.current);
                    autoScrollRafRef.current = 0;
                  }
                  autoScrollTargetRef.current = null;
                  const releaseScrollbar = () => {
                    isDraggingScrollbarRef.current = false;
                    lastManualScrollIntentRef.current = performance.now();
                    window.removeEventListener('pointerup', releaseScrollbar);
                    window.removeEventListener('pointercancel', releaseScrollbar);
                  };
                  window.addEventListener('pointerup', releaseScrollbar);
                  window.addEventListener('pointercancel', releaseScrollbar);
                  return;
                }
                wheelTargetScrollRef.current = null;
                autoScrollTargetRef.current = null;
                autoFollowRef.current = true;
                isScrubbingPaperRef.current = true;
                setIsDraggingScore(true);
                e.currentTarget.setPointerCapture(e.pointerId);
                seekFromScoreClientX(e.clientX, true);
              }}
              onPointerMove={(e) => {
                if (isScrubbingPaperRef.current) {
                  seekFromScoreClientX(e.clientX, false);
                }
              }}
              onPointerUp={(e) => {
                isScrubbingPaperRef.current = false;
                stopEdgePan();
                flushPendingSeek();
                setIsDraggingScore(false);
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                isScrubbingPaperRef.current = false;
                stopEdgePan();
                flushPendingSeek();
                setIsDraggingScore(false);
              }}
              onWheel={handleScoreWheel}
              className={`minimal-scroll relative w-full select-none overflow-x-auto overflow-y-hidden bg-[#faf8f5] py-1 touch-pan-y ${
                isDraggingScore ? 'cursor-sheet-active' : 'cursor-sheet'
              }`}
            >
              <div
                className="relative h-[384px] min-h-[384px]"
                style={{ width: scoreWidth > 0 ? `${scoreWidth}px` : undefined }}
              >
                {/* Looped Measure Range Subtle Band */}
                {loopEnabled &&
                  measureGeos[loopStartBar - 1] &&
                  measureGeos[loopEndBar - 1] && (
                    <div
                      className="pointer-events-none absolute top-2 bottom-2 border-x-2 border-amber-500/45 bg-amber-500/[0.06]"
                      style={{
                        left: `${measureGeos[loopStartBar - 1].x}px`,
                        width: `${
                          measureGeos[loopEndBar - 1].x +
                          measureGeos[loopEndBar - 1].width -
                          measureGeos[loopStartBar - 1].x
                        }px`,
                      }}
                    />
                  )}

                {/* Active Measure Subtle Highlight */}
                <div
                  ref={highlightRef}
                  className="pointer-events-none absolute left-0 top-3 bottom-3 rounded bg-amber-500/10 will-change-transform"
                />

                {/* Single Unified VexFlow SVG (includes gliss. labels and Ped./✻ marks) */}
                <div ref={containerRef} className="sheet-svg-smooth" />

                {/* Optional Note Letter Overlay (C D E F G A B) — Memoized so it never diffs on time ticks */}
                {showNoteNames && (
                  <NoteNamesOverlay scoreWidth={scoreWidth} noteLabels={noteLabels} />
                )}

                {/* Live Moving Playhead Line */}
                <div
                  ref={playheadRef}
                  className="pointer-events-none absolute left-0 top-2 bottom-2 w-[2px] bg-amber-600 shadow-[0_0_8px_rgba(217,119,6,0.75)] will-change-transform"
                >
                  <div className="absolute -top-1 -left-[3px] h-2 w-2 rounded-full bg-amber-600" />
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
});
SheetMusicPanel.displayName = 'SheetMusicPanel';
