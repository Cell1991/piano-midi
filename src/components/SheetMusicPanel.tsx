import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accidental,
  BarlineType,
  Beam,
  Element as VfElement,
  Formatter,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  TextBracket,
  Voice,
} from 'vexflow';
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
} from '../engine/SmuflEngraver';
import {
  CueStaveNote,
  attachVexArticulations,
  buildVexStaveNotes,
  buildVexTuplets,
  scaleCueAccidentals,
} from '../engine/VexFlowMeasureBuilder';
import { NoteNamesOverlay } from './sheet/NoteNamesOverlay';
import { SheetToolbar } from './sheet/SheetToolbar';
import {
  GlissandoLabel,
  GlowNote,
  MeasureGeometry,
  NoteAnchor,
  NoteLabel,
  RomanLabel,
  findMeasureIndexByTime,
  useSheetPlayhead,
} from './sheet/useSheetPlayhead';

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

// Official SMuFL Bravura glyph for engraved glissando wiggle (same glyph used by MuseScore / Dorico)
const SMUFL_WIGGLE_GLISSANDO = '\uEAAF';
const SVG_NS = 'http://www.w3.org/2000/svg';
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
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [measureGeos, setMeasureGeos] = useState<MeasureGeometry[]>([]);
  const [noteLabels, setNoteLabels] = useState<NoteLabel[]>([]);
  const [scoreWidth, setScoreWidth] = useState(0);
  const [showNoteNames, setShowNoteNames] = useState(false);
  const [showRomanNumerals, setShowRomanNumerals] = useState(false);
  const showRomanNumeralsRef = useRef(showRomanNumerals);
  showRomanNumeralsRef.current = showRomanNumerals;
  const [isDraggingScore, setIsDraggingScore] = useState(false);
  const [loopVisual, setLoopVisual] = useState<{
    enabled: boolean;
    startBar: number;
    endBar: number;
  }>({ enabled: false, startBar: 1, endBar: 1 });

  const handleLoopVisualChange = useCallback(
    (enabled: boolean, startBar: number, endBar: number) => {
      setLoopVisual({ enabled, startBar, endBar });
    },
    []
  );

  const {
    scrollRef,
    playheadRef,
    highlightRef,
    isScrubbingPaperRef,
    autoFollowRef,
    isProgrammaticScrollRef,
    programmaticScrollUntilRef,
    lastManualScrollIntentRef,
    isDraggingScrollbarRef,
    wheelRafRef,
    wheelTargetScrollRef,
    autoScrollRafRef,
    autoScrollTargetRef,
    warpToPlayhead,
    scheduleSeek,
    flushPendingSeek,
    stopEdgePan,
    seekFromScoreClientX,
    handleScoreWheel,
    guardProgrammaticScroll,
  } = useSheetPlayhead({
    open,
    song,
    measureGeos,
    isPlaying,
    currentTimeMs,
    getCurrentTimeMs,
    onSeek,
    focusPlayheadKey,
    youtubeOpen,
    rightOccupied,
  });

  const handleEnableAutoFollow = useCallback(() => {
    autoFollowRef.current = true;
  }, [autoFollowRef]);

  const handleToggleNoteNames = useCallback(() => setShowNoteNames((v) => !v), []);
  const handleToggleRomanNumerals = useCallback(() => setShowRomanNumerals((v) => !v), []);

  const detectedKey = useMemo(() => (song ? detectSongKey(song) : null), [song]);

  const effectiveTs = useMemo(
    () =>
      song
        ? getEffectiveTimeSignature(song, song.bpm || 120)
        : { tsNum: 4, tsDen: 4, slotsPerMeasure: 32, isCompound: false },
    [song]
  );

  const measures: QuantizedMeasure[] = useMemo(() => {
    if (!song) return [];
    const preferFlats = (detectedKey?.sharpsOrFlats ?? 0) < 0;
    return quantizeMidiToMeasures(song, song.bpm || 120, preferFlats, detectedKey?.vexKeySpec);
  }, [song, detectedKey]);

  const activeMeasureIdx = useMemo(
    () => findMeasureIndexByTime(measures, currentTimeMs),
    [measures, currentTimeMs]
  );

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    // Prevent Chromium scrollLeft clamping during SVG rebuild from falsely turning off autoFollow
    guardProgrammaticScroll(600);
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

      const trebleNotes = buildVexStaveNotes(m.treble, 'treble', {
        mode: 'screen',
        tsNum,
        tsDen,
        forcedStemDirection: hasTrebleV2 ? 1 : undefined,
        showNoteAnchors: true,
        voiceIndex: 1,
      });
      const trebleNotes2 =
        hasTrebleV2 && m.trebleVoice2
          ? buildVexStaveNotes(m.trebleVoice2, 'treble', {
              mode: 'screen',
              tsNum,
              tsDen,
              forcedStemDirection: -1,
              showNoteAnchors: true,
              voiceIndex: 2,
            })
          : [];
      const bassNotes = buildVexStaveNotes(m.bass, bassClef, {
        mode: 'screen',
        tsNum,
        tsDen,
        forcedStemDirection: hasBassV2 ? 1 : undefined,
        showNoteAnchors: true,
        voiceIndex: 1,
      });
      const bassNotes2 =
        hasBassV2 && m.bassVoice2
          ? buildVexStaveNotes(m.bassVoice2, bassClef, {
              mode: 'screen',
              tsNum,
              tsDen,
              forcedStemDirection: -1,
              showNoteAnchors: true,
              voiceIndex: 2,
            })
          : [];

      // Build Triplet Tuplets BEFORE Voice.addTickables & Beam.generateBeams so ticks scale by 2/3 cleanly
      const trebleTuplets = buildVexTuplets(m.treble, trebleNotes);
      const trebleTuplets2 =
        hasTrebleV2 && m.trebleVoice2 ? buildVexTuplets(m.trebleVoice2, trebleNotes2) : [];
      const bassTuplets = buildVexTuplets(m.bass, bassNotes);
      const bassTuplets2 =
        hasBassV2 && m.bassVoice2 ? buildVexTuplets(m.bassVoice2, bassNotes2) : [];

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
      attachVexArticulations(m.treble, trebleNotes, { mode: 'screen' });
      if (m.trebleVoice2 && trebleNotes2.length > 0) {
        attachVexArticulations(m.trebleVoice2, trebleNotes2, { mode: 'screen' });
      }
      attachVexArticulations(m.bass, bassNotes, { mode: 'screen' });
      if (m.bassVoice2 && bassNotes2.length > 0) {
        attachVexArticulations(m.bassVoice2, bassNotes2, { mode: 'screen' });
      }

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
  }, [song, measures, detectedKey, guardProgrammaticScroll]);

  // Toggle Roman Numeral chord analysis SVG group in 0ms without re-rendering VexFlow
  useEffect(() => {
    const romanGroup = containerRef.current?.querySelector('.vf-roman-numerals') as SVGGElement | null;
    if (romanGroup) {
      romanGroup.style.display = showRomanNumerals ? '' : 'none';
    }
  }, [showRomanNumerals]);

  if (!song) return null;

  const topPos = 'top-[56px]';
  const leftPos = 'left-0';
  const rightPos = rightOccupied ? 'right-0 lg:right-[348px]' : 'right-0';
  const currentMeasureNum = Math.max(1, activeMeasureIdx + 1);

  return (
    <section
      className={`fixed ${topPos} ${leftPos} ${rightPos} z-20 pointer-events-none transition-[top,right,opacity,transform] duration-200 ease-out ${
        zenMode ? 'opacity-0 -translate-y-full' : 'opacity-100 translate-y-0'
      }`}
    >
      <SheetToolbar
        open={open}
        zenMode={zenMode}
        song={song}
        measures={measures}
        detectedKey={detectedKey}
        effectiveTs={effectiveTs}
        currentTimeMs={currentTimeMs}
        getCurrentTimeMs={getCurrentTimeMs}
        currentMeasureNum={currentMeasureNum}
        isPlaying={isPlaying}
        metronomeEnabled={metronomeEnabled}
        showNoteNames={showNoteNames}
        showRomanNumerals={showRomanNumerals}
        hasYoutube={hasYoutube}
        youtubeOpen={youtubeOpen}
        keyboardPlayEnabled={keyboardPlayEnabled}
        keyboardOctaveShift={keyboardOctaveShift}
        onClose={onClose}
        onSeek={onSeek}
        onScheduleSeek={scheduleSeek}
        onFlushPendingSeek={flushPendingSeek}
        onWarpToPlayhead={warpToPlayhead}
        onEnableAutoFollow={handleEnableAutoFollow}
        onPlayPause={onPlayPause}
        onLoopRangeChange={onLoopRangeChange}
        onLoopVisualChange={handleLoopVisualChange}
        onToggleMetronome={onToggleMetronome}
        onToggleNoteNames={handleToggleNoteNames}
        onToggleRomanNumerals={handleToggleRomanNumerals}
        onToggleYoutube={onToggleYoutube}
        onToggleKeyboardPlay={onToggleKeyboardPlay}
      />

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
                {loopVisual.enabled &&
                  measureGeos[loopVisual.startBar - 1] &&
                  measureGeos[loopVisual.endBar - 1] && (
                    <div
                      className="pointer-events-none absolute top-2 bottom-2 border-x-2 border-amber-500/45 bg-amber-500/[0.06]"
                      style={{
                        left: `${measureGeos[loopVisual.startBar - 1].x}px`,
                        width: `${
                          measureGeos[loopVisual.endBar - 1].x +
                          measureGeos[loopVisual.endBar - 1].width -
                          measureGeos[loopVisual.startBar - 1].x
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
