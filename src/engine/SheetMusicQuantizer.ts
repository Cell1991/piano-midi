import { ParsedMidiFile, ParsedMidiNote, ParsedPedalEvent, ParsedTempoEvent } from '../types/midi';
import { detectChord } from './ChordDetector';
import {
  SongVelocityStats,
  calibrateSongVelocity,
  computeSongVelocityStats,
  velocityToDynamicMark,
} from './DynamicsEngine';

export type QuantizedDuration =
  | 'w'
  | 'hdd'
  | 'hd'
  | 'h'
  | 'qdd'
  | 'qd'
  | 'q'
  | '8d'
  | '8'
  | '16d'
  | '16'
  | '32d'
  | '32'
  | '64';

export interface QuantizedGraceNote {
  keys: string[];
  accidentals: (string | null)[];
}

export interface QuantizedTupletInfo {
  groupId: number;
  numNotes: number;
  notesOccupied: number;
}

export type QuantizedOrnamentType =
  | 'tr'
  | 'mordent'
  | 'mordentInverted'
  | 'turn'
  | 'turnInverted';

export interface MeasureHairpin {
  type: 'cresc' | 'decresc';
  staff: 'treble' | 'bass';
  startEventIdx: number;
  endEventIdx: number;
}

export interface QuantizedNotationEvent {
  keys: string[];
  accidentals: (string | null)[];
  duration: QuantizedDuration;
  isRest: boolean;
  isWholeBarRest?: boolean;
  isCue?: boolean; // Behind Bars p. 574: 72% cue-size notehead for whisper-soft ornamental fills / ghost notes
  startSlot: number; // 0..slotsPerMeasure-1 in 32nd-note grid (32 slots = 4/4, 24 slots = 3/4 & 6/8)
  slotCount: number; // 1 (32nd), 2 (16th), 3 (16d), 4 (8th), 6 (8d), 8 (q), 12 (qd), 14 (qdd), 16 (h), 24 (hd), 28 (hdd), 32 (w)
  tieToNext?: boolean;
  tieFromPrev?: boolean;
  staccato?: boolean;
  staccatissimo?: boolean;
  tenuto?: boolean;
  accent?: boolean;
  marcato?: boolean;
  fermata?: boolean;
  ornament?: QuantizedOrnamentType;
  ornamentAccidental?: '#' | 'b' | 'n';
  tremolo?: 1 | 2 | 3;
  tremoloPairId?: number;
  tremoloPairRole?: 'start' | 'end';
  arpeggio?: 'up' | 'down';
  graceNotes?: QuantizedGraceNote[];
  tuplet?: QuantizedTupletInfo;
  glissStartId?: number;
  glissStartKey?: string;
  glissEndId?: number;
  glissEndKey?: string;
  slurStartId?: number;
  slurEndId?: number;
  breathMark?: boolean; // SMuFL breathMarkComma (U+E4CE) at phrase release (especially Vocal Melody)
}

export interface MeasureChord {
  fraction: number; // 0 = beat 1, 0.5 = beat 3 (half-bar)
  label: string;
}

export interface QuantizedMeasure {
  measureIndex: number;
  startTimeMs: number;
  endTimeMs: number;
  treble: QuantizedNotationEvent[];
  trebleVoice2?: QuantizedNotationEvent[]; // Optional Voice 2 (stem-down inner accompaniment under sustained melody)
  bass: QuantizedNotationEvent[];
  bassVoice2?: QuantizedNotationEvent[]; // Optional Voice 2 (stem-down sustained bass anchor under moving tenor)
  trebleClef?: 'treble' | 'treble_8vb'; // Tenor G-clef 8vb (U+E052) for male vocal melody lead sheets
  bassClef?: 'bass' | 'treble';
  trebleOctaveShift?: 1 | 0; // 1 = 8va (displayed 1 octave lower)
  bassOctaveShift?: -1 | 0; // -1 = 8vb (displayed 1 octave higher)
  hairpin?: MeasureHairpin;
  chordLabel?: string;
  chords?: MeasureChord[];
  dynamic?: string;
  caesuraAtEnd?: boolean; // SMuFL caesura `//` (U+E4D1) on dramatic full-ensemble pause before entrance
  sectionBarline?: 'double'; // SMuFL barlineDouble `‖` (U+E031) on major structural section transition
}

const VEX_SHARP_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const VEX_FLAT_NAMES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];

/**
 * True music-theory enharmonic spelling tables for all 24 Major & Minor keys.
 * Preserves exact diatonic spellings AND conventional chromatic alterations
 * (e.g. raised leading tone C# in D minor, F# in G minor, D# in E minor, E# in F# major).
 */
const KEY_SPELLING_TABLES: Record<string, string[]> = {
  // Major keys
  C:   ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'],
  G:   ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'bb', 'b'],
  D:   ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'bb', 'b'],
  A:   ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  E:   ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  B:   ['c', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'F#': ['b#', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'C#': ['b#', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  F:   ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'],
  Bb:  ['c', 'db', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'],
  Eb:  ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'],
  Ab:  ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'],
  Db:  ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'cb'],
  Gb:  ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'cb'],
  Cb:  ['c', 'db', 'd', 'eb', 'fb', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'cb'],
  // Minor keys (harmonic/melodic leading tones spelled with sharps, never flats!)
  Am:  ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'bb', 'b'],
  Em:  ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'bb', 'b'],
  Bm:  ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'F#m': ['c', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'C#m': ['b#', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'G#m': ['b#', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'f##', 'g#', 'a', 'a#', 'b'],
  'D#m': ['b#', 'c#', 'c##', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  'A#m': ['b#', 'c#', 'd', 'd#', 'e', 'e#', 'f#', 'g', 'g#', 'g##', 'a#', 'b'],
  Dm:  ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'g#', 'a', 'bb', 'b'],
  Gm:  ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'],
  Cm:  ['c', 'db', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'],
  Fm:  ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'],
  Bbm: ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'],
  Ebm: ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'cb'],
  Abm: ['c', 'db', 'd', 'eb', 'fb', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'cb'],
  Dbm: ['c', 'db', 'd', 'eb', 'fb', 'f', 'gb', 'g', 'ab', 'bbb', 'bb', 'cb'],
  Gbm: ['c', 'db', 'ebb', 'eb', 'fb', 'f', 'gb', 'g', 'ab', 'bbb', 'bb', 'cb'],
};

export function midiToVexKey(
  midiNote: number,
  preferFlats = false,
  keySpec?: string
): { key: string; accidental: string | null } {
  const pc = ((midiNote % 12) + 12) % 12;
  const table =
    (keySpec && KEY_SPELLING_TABLES[keySpec]) ||
    (preferFlats ? VEX_FLAT_NAMES : VEX_SHARP_NAMES);
  const name = table[pc];

  // Adjust octave cleanly for enharmonic B#/B## (sounds in next octave) and Cb/Cbb (sounds in prev octave)
  let octave = Math.floor(midiNote / 12) - 1;
  if (name === 'b#' && pc === 0) octave -= 1;
  if (name === 'b##' && pc === 1) octave -= 1;
  if (name === 'cb' && pc === 11) octave += 1;
  if (name === 'cbb' && pc === 10) octave += 1;

  const accidental = name.length > 1 ? name.slice(1) : null;
  return {
    key: `${name}/${octave}`,
    accidental,
  };
}

function velocityToDynamic(vel: number): string {
  return velocityToDynamicMark(vel);
}

const CHORD_PC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CHORD_PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const CHORD_DETECTOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

function spellChordPitchClass(pc: number, preferFlats: boolean, keySpec?: string): string {
  const normPc = ((pc % 12) + 12) % 12;
  const table = keySpec ? KEY_SPELLING_TABLES[keySpec] : undefined;
  if (table) {
    const raw = table[normPc];
    // Standard Berklee/Hal Leonard lead-sheet chord symbols avoid B#/E#/Cb/Fb/double-sharps
    if (raw === 'b#') return 'C';
    if (raw === 'e#') return 'F';
    if (raw === 'cb') return 'B';
    if (raw === 'fb') return 'E';
    if (raw.includes('##') || raw.includes('bb')) {
      return (preferFlats ? CHORD_PC_FLAT : CHORD_PC_SHARP)[normPc];
    }
    return raw[0].toUpperCase() + raw.slice(1);
  }
  return (preferFlats ? CHORD_PC_FLAT : CHORD_PC_SHARP)[normPc];
}

function toCleanLeadSheetChord(
  notes: number[],
  preferFlats = false,
  keySpec?: string
): string | null {
  if (notes.length < 3) return null;
  const detected = detectChord(notes);
  if (!detected) return null;
  let name = detected.name;
  // Reject analytical/non-chord labels like Octave, Cluster, Interval, or 5th power chords
  if (
    name.includes('Cluster') ||
    name.includes('Interval') ||
    name.includes('Octave') ||
    /^[A-G][#b]?5(\/|$)/.test(name)
  ) {
    return null;
  }
  name = name.replace(/\(no5\)/g, '');
  name = name.replace(/13(\/[A-G][#b]?)?$/, '$1');

  // Re-spell root & slash bass enharmonically to match the song's key (e.g. Badd9/D#, C#9sus4/D#, G#m11/D# in B Major)
  const rootPc = CHORD_DETECTOR_NAMES.indexOf(detected.root);
  if (rootPc >= 0 && name.startsWith(detected.root)) {
    const spelledRoot = spellChordPitchClass(rootPc, preferFlats, keySpec);
    name = spelledRoot + name.slice(detected.root.length);
  }
  const slashIdx = name.lastIndexOf('/');
  if (slashIdx > 0) {
    const bassStr = name.slice(slashIdx + 1);
    const bassPc = CHORD_DETECTOR_NAMES.indexOf(bassStr);
    if (bassPc >= 0) {
      name = `${name.slice(0, slashIdx + 1)}${spellChordPitchClass(bassPc, preferFlats, keySpec)}`;
    }
  }
  return name;
}

interface WindowChordAnalysis {
  measureIndex: number;
  fraction: number;
  label: string | null;
  rootPc: number | null;
  downbeatBassPc: number | null;
  pitchMask: number;
  distinctCount: number;
}

function analyzeWindowChord(
  windowNotes: ParsedMidiNote[],
  sixteenthMs: number,
  measureIndex: number,
  fraction: number,
  preferFlats = false,
  keySpec?: string
): WindowChordAnalysis {
  if (windowNotes.length === 0) {
    return {
      measureIndex,
      fraction,
      label: null,
      rootPc: null,
      downbeatBassPc: null,
      pitchMask: 0,
      distinctCount: 0,
    };
  }

  let earliestStart = Infinity;
  for (const n of windowNotes) {
    if (n.startTimeMs < earliestStart) earliestStart = n.startTimeMs;
  }

  let downbeatBass = Infinity;
  for (const n of windowNotes) {
    if (n.startTimeMs < earliestStart + sixteenthMs * 0.6 && n.note < downbeatBass) {
      downbeatBass = n.note;
    }
  }
  if (!Number.isFinite(downbeatBass)) {
    downbeatBass = Math.min(...windowNotes.map((n) => n.note));
  }

  const normalized = windowNotes.map((n) =>
    n.note < downbeatBass ? n.note + 12 * Math.ceil((downbeatBass - n.note) / 12) : n.note
  );

  let pitchMask = 0;
  for (const n of normalized) {
    pitchMask |= 1 << (n % 12);
  }
  let distinctCount = 0;
  for (let pc = 0; pc < 12; pc++) {
    if (pitchMask & (1 << pc)) distinctCount++;
  }

  const rawDetected = distinctCount >= 3 ? detectChord(normalized) : null;
  const label = distinctCount >= 3 ? toCleanLeadSheetChord(normalized, preferFlats, keySpec) : null;
  const rootPc =
    label && rawDetected && rawDetected.root.length > 0
      ? CHORD_DETECTOR_NAMES.indexOf(rawDetected.root)
      : null;

  return {
    measureIndex,
    fraction,
    label,
    rootPc: rootPc !== null && rootPc >= 0 ? rootPc : null,
    downbeatBassPc: downbeatBass % 12,
    pitchMask,
    distinctCount,
  };
}

/**
 * Strict Behind Bars / Classical Music Engraving rhythmic spelling engine (32nd-note grid!).
 * 1 slot = 1/32 note (เขบ็ตสามชั้น):
 * - Simple Meters: 4/4 (32 slots, beat=8, halfBar=16), 3/4 (24 slots), 2/4 (16 slots)
 * - Compound Meters: 6/8 (24 slots, beat=12), 9/8 (36 slots), 12/8 (48 slots, halfBar=24)
 * Enforces:
 * - Invisible barline at the middle of 4/4 (slot 16) and 12/8 (slot 24)
 * - No cross-beat or cross-eighth rests
 * - No half rests in 3/4 (always two quarter rests)
 * - Clean standard syncopations (8-q-8, q-h-q, 16-8-16, 16d-32, 32-16-32)
 * - Full 32nd-note (เขบ็ตสามชั้น) & dotted-16th (16d) precision without cluttering slow passages
 */
function pickDurationForSpan(
  idx: number,
  span: number,
  slotsPerMeasure: number,
  isRest: boolean,
  isCompound: boolean,
  isTiedContinuation = false,
  followedByRest = false
): { dur: QuantizedDuration; step: number } {
  const posInEighth = idx % 4;
  const distToNextEighth = 4 - posInEighth;

  if (isCompound) {
    // Compound meter: 6/8 (24), 9/8 (36), 12/8 (48). Compound beat = 12 thirty-seconds (dotted quarter).
    const beatSize = 12;
    const posInBeat = idx % beatSize;
    const distToNextBeat = beatSize - posInBeat;
    const halfBar = slotsPerMeasure === 48 ? 24 : slotsPerMeasure;
    const distToHalf = idx < halfBar ? halfBar - idx : slotsPerMeasure - idx;

    if (isRest) {
      if (idx % 24 === 0 && span >= 24 && slotsPerMeasure >= 48 && Math.min(span, distToHalf) >= 24) {
        return { dur: 'hd', step: 24 };
      }
      if (posInBeat === 0 && span >= 12) {
        return { dur: 'qd', step: 12 };
      }
      // In compound meter, a quarter rest (8) is ONLY valid on the first 2 eighths of a beat (posInBeat === 0)
      if (posInBeat === 0 && span >= 8) {
        return { dur: 'q', step: 8 };
      }
      if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
        return { dur: '8', step: 4 };
      }
      if (idx % 2 === 0 && Math.min(span, distToNextEighth) >= 2) {
        return { dur: '16', step: 2 };
      }
      return { dur: '32', step: 1 };
    }

    // Compound Notes
    if (idx % 24 === 0 && Math.min(span, distToHalf) >= 24) {
      return { dur: 'hd', step: 24 };
    }
    if (posInBeat === 0 && span >= 12) {
      return { dur: 'qd', step: 12 };
    }
    const maxInBeat = Math.min(span, distToNextBeat);
    if ((posInBeat === 0 || posInBeat === 4) && maxInBeat >= 8) {
      return { dur: 'q', step: 8 };
    }
    if (posInEighth === 0 && maxInBeat >= 6) {
      return { dur: '8d', step: 6 };
    }
    if (posInEighth === 0 && maxInBeat >= 4) {
      return { dur: '8', step: 4 };
    }
    if (posInBeat % 4 === 2 && maxInBeat === 4) {
      return { dur: '8', step: 4 };
    }
    const maxInEighth = Math.min(span, distToNextEighth);
    if (posInEighth === 0 && maxInEighth >= 3) {
      return { dur: '16d', step: 3 };
    }
    if (idx % 2 === 0 && maxInEighth >= 2) {
      return { dur: '16', step: 2 };
    }
    if (posInEighth === 1 && maxInEighth === 2) {
      return { dur: '16', step: 2 };
    }
    return { dur: '32', step: 1 };
  }

  // Simple meter: 4/4 (32), 3/4 (24), 2/4 (16). Beat = 8 thirty-seconds (quarter).
  const is44 = slotsPerMeasure === 32;
  const is34 = slotsPerMeasure === 24;
  const posInBeat = idx % 8;
  const distToNextBeat = 8 - posInBeat;
  const halfBar = is44 ? 16 : slotsPerMeasure;
  const maxBeforeHalf = idx < halfBar ? Math.min(span, halfBar - idx) : span;

  if (isRest) {
    // Half rest ONLY at beat 1 (slot 0) or beat 3 (slot 16) in 4/4 (NEVER beat 2, NEVER in 3/4!)
    if (is44 && (idx === 0 || idx === 16) && maxBeforeHalf >= 16) {
      return { dur: 'h', step: 16 };
    }
    // Quarter rest ONLY starting on a beat (posInBeat === 0)
    if (posInBeat === 0 && span >= 8) {
      return { dur: 'q', step: 8 };
    }
    // Eighth rest ONLY on an eighth boundary (posInEighth === 0) inside a beat
    if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
      return { dur: '8', step: 4 };
    }
    // Sixteenth rest ONLY on a 16th boundary (idx % 2 === 0) inside an eighth
    if (idx % 2 === 0 && Math.min(span, distToNextEighth) >= 2) {
      return { dur: '16', step: 2 };
    }
    return { dur: '32', step: 1 };
  }

  // Simple Notes (strict Behind Bars p. 154-158 invisible barline, double-dot, & beat clarity)
  if (idx === 0 && span >= 32 && is44) {
    return { dur: 'w', step: 32 };
  }
  // Behind Bars p. 154: Double-dotted half (28 slots = 3.5 beats) ONLY on clean untied attacks
  // paired with complementary 8th (hdd + 8 note, or 8r + hdd) — NEVER tied from a previous note!
  if (
    !isTiedContinuation &&
    is44 &&
    span === 28 &&
    ((idx === 0 && !followedByRest) || idx === 4)
  ) {
    return { dur: 'hdd', step: 28 };
  }
  // Dotted half ONLY from beat 1 (idx === 0); beats 2-3-4 in 4/4 tie q ~ h across beat 3!
  if (idx === 0 && span >= 24 && slotsPerMeasure >= 24) {
    return { dur: 'hd', step: 24 };
  }
  // Half note: beat 1 (0), beat 3 (16), exact q-h-q syncopation on beat 2 in 4/4 (span === 16), or beats 2-3 in 3/4
  if (
    (idx === 0 || idx === 16 || (idx === 8 && ((is44 && span === 16) || (is34 && span >= 16)))) &&
    span >= 16 &&
    slotsPerMeasure >= 16
  ) {
    return { dur: 'h', step: 16 };
  }
  // Behind Bars p. 154: Double-dotted quarter (14 slots = 1.75 beats) ONLY on clean untied attacks
  // followed directly by complementary 16th note (qdd + 16 or 16r + qdd) — NEVER on tieFromPrev (no 8 ~ qdd!)
  if (
    !isTiedContinuation &&
    !followedByRest &&
    maxBeforeHalf === 14 &&
    (idx === 0 || idx === 16 || idx === 2 || (is44 && idx === 18))
  ) {
    return { dur: 'qdd', step: 14 };
  }
  // Tied 14-slot half-bar continuation (e.g. 8 ~ [14 slots] + 16): spell cleanly as q ~ 8d (shows Beat 3 & Beat 4!)
  // instead of illegal 8 ~ qdd or awkward qd ~ 16!
  if (
    (isTiedContinuation || followedByRest) &&
    (idx === 0 || idx === 16) &&
    maxBeforeHalf === 14
  ) {
    return { dur: 'q', step: 8 };
  }
  // Dotted quarter: on a beat (posInBeat === 0) OR finishing a half-bar cleanly (8-qd, zero redundant tie!)
  if (posInBeat === 0 && maxBeforeHalf >= 12) {
    return { dur: 'qd', step: 12 };
  }
  if ((idx === 4 || (is44 && idx === 20)) && maxBeforeHalf === 12) {
    return { dur: 'qd', step: 12 };
  }
  // Quarter note: on a beat (posInBeat === 0) OR exact 8-q-8 syncopation inside half-bar (maxBeforeHalf === 8)
  if (posInBeat === 0 && maxBeforeHalf >= 8) {
    return { dur: 'q', step: 8 };
  }
  if (posInBeat === 4 && maxBeforeHalf === 8) {
    return { dur: 'q', step: 8 };
  }
  // Dotted eighth: on a beat (8d + 16) OR Lombardic finish of a beat (16 + 8d, zero redundant 16~8 tie!)
  if (posInBeat === 0 && Math.min(span, distToNextBeat) >= 6) {
    return { dur: '8d', step: 6 };
  }
  if (posInBeat === 2 && Math.min(span, distToNextBeat) === 6) {
    return { dur: '8d', step: 6 };
  }
  // Eighth note: on any eighth boundary (posInEighth === 0) OR intra-beat 16-8-16 syncopation (posInBeat === 2 && span === 4)
  if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
    return { dur: '8', step: 4 };
  }
  if (posInBeat === 2 && Math.min(span, distToNextBeat) === 4) {
    return { dur: '8', step: 4 };
  }
  // Dotted sixteenth: on an eighth boundary (16d + 32) OR finishing an eighth cleanly (32 + 16d, zero redundant tie!)
  const maxInEighth = Math.min(span, distToNextEighth);
  if (posInEighth === 0 && maxInEighth >= 3) {
    return { dur: '16d', step: 3 };
  }
  if (posInEighth === 1 && maxInEighth === 3) {
    return { dur: '16d', step: 3 };
  }
  // Sixteenth note: on any 16th boundary (idx % 2 === 0) OR intra-eighth 32-16-32 syncopation
  if (idx % 2 === 0 && maxInEighth >= 2) {
    return { dur: '16', step: 2 };
  }
  if (posInEighth === 1 && maxInEighth === 2) {
    return { dur: '16', step: 2 };
  }
  return { dur: '32', step: 1 };
}

interface AnnotatedMidiNote extends ParsedMidiNote {
  arpeggio?: 'up' | 'down';
  ornament?: QuantizedOrnamentType;
  ornamentAccidental?: '#' | 'b' | 'n';
  tremolo?: 1 | 2 | 3;
  tremoloPairId?: number;
  tremoloPairRole?: 'start' | 'end';
  graceNotes?: number[];
  glissStartId?: number;
  glissEndId?: number;
}

const KEY_DIATONIC_PCS: Record<string, Set<number>> = {
  C: new Set([0, 2, 4, 5, 7, 9, 11]),
  G: new Set([7, 9, 11, 0, 2, 4, 6]),
  D: new Set([2, 4, 6, 7, 9, 11, 1]),
  A: new Set([9, 11, 1, 2, 4, 6, 8]),
  E: new Set([4, 6, 8, 9, 11, 1, 3]),
  B: new Set([11, 1, 3, 4, 6, 8, 10]),
  'F#': new Set([6, 8, 10, 11, 1, 3, 5]),
  'C#': new Set([1, 3, 5, 6, 8, 10, 0]),
  F: new Set([5, 7, 9, 10, 0, 2, 4]),
  Bb: new Set([10, 0, 2, 3, 5, 7, 9]),
  Eb: new Set([3, 5, 7, 8, 10, 0, 2]),
  Ab: new Set([8, 10, 0, 1, 3, 5, 7]),
  Db: new Set([1, 3, 5, 6, 8, 10, 0]),
  Gb: new Set([6, 8, 10, 11, 1, 3, 5]),
  Cb: new Set([11, 1, 3, 4, 6, 8, 10]),
  Am: new Set([9, 11, 0, 2, 4, 5, 7]),
  Em: new Set([4, 6, 7, 9, 11, 0, 2]),
  Bm: new Set([11, 1, 2, 4, 6, 7, 9]),
  'F#m': new Set([6, 8, 9, 11, 1, 2, 4]),
  'C#m': new Set([1, 3, 4, 6, 8, 9, 11]),
  'G#m': new Set([8, 10, 11, 1, 3, 4, 6]),
  'D#m': new Set([3, 5, 6, 8, 10, 11, 1]),
  'A#m': new Set([10, 0, 1, 3, 5, 6, 8]),
  Dm: new Set([2, 4, 5, 7, 9, 10, 0]),
  Gm: new Set([7, 9, 10, 0, 2, 3, 5]),
  Cm: new Set([0, 2, 3, 5, 7, 8, 10]),
  Fm: new Set([5, 7, 8, 10, 0, 1, 3]),
  Bbm: new Set([10, 0, 1, 3, 5, 6, 8]),
  Ebm: new Set([3, 5, 6, 8, 10, 11, 1]),
  Abm: new Set([8, 10, 11, 1, 3, 4, 6]),
};

function getTrillUpperAccidental(
  upperMidi: number,
  preferFlats: boolean,
  keySpec?: string
): '#' | 'b' | 'n' | undefined {
  const pc = ((upperMidi % 12) + 12) % 12;
  const diatonic = keySpec ? KEY_DIATONIC_PCS[keySpec] : undefined;
  if (diatonic && diatonic.has(pc)) return undefined;
  const spelled = midiToVexKey(upperMidi, preferFlats, keySpec);
  if (spelled.accidental === '#') return '#';
  if (spelled.accidental === 'b') return 'b';
  if (diatonic && !diatonic.has(pc)) return 'n';
  return undefined;
}

/**
 * Pre-processes raw MIDI notes using strict music-engraving rules (Behind Bars / MuseScore):
 * 1) True Glissando runs (>= 8 rapid monotonic scale steps <= 70ms apart, span >= 12 semitones / 1 octave):
 *    merges adjacent same-direction fragments into ONE unbroken glissando and suppresses intermediate clusters.
 * 2) True Rolled / Arpeggiated Chords vs. 32nd-note (เขบ็ด 3 ชั้น) passages:
 *    - Tempo-aware & Sustain-Pedal-aware (CC64) acoustic overlap check
 *    - Micro-slice grouping (<= 14ms) so dyads inside a rolled chord never fracture the roll
 *    - Harmonic chord-tone check (distinct PCs <= 5, chordal spacing, rejects scalar 32nd runs)
 *    - Roll-and-Land termination check (must land & hold after the top note, never steals from continuous 32nd runs!)
 *    - Smart on-beat / before-the-beat anchor snapping
 * 3) True Grace Notes / Acciaccatura (1-3 short stepwise pickup notes leading into a held landing note).
 */
function preprocessOrnaments(
  rawNotes: ParsedMidiNote[],
  quarterMs = 500,
  pedalEvents?: ParsedPedalEvent[],
  preferFlats = false,
  keySpec?: string,
  isTrebleHand?: (n: ParsedMidiNote) => boolean,
  beatsPerMeasure = 4
): AnnotatedMidiNote[] {
  if (rawNotes.length === 0) return [];
  const sorted = [...rawNotes].sort((a, b) => a.startTimeMs - b.startTimeMs || a.note - b.note);
  const handOf = (n: ParsedMidiNote): 'rh' | 'lh' =>
    isTrebleHand ? (isTrebleHand(n) ? 'rh' : 'lh') : n.note >= 57 ? 'rh' : 'lh';
  const hasPedalAt = (timeMs: number): boolean => {
    if (!pedalEvents || pedalEvents.length === 0) return false;
    for (const p of pedalEvents) {
      if (p.startTimeMs > timeMs + 20) break;
      if (p.startTimeMs <= timeMs + 20 && p.endTimeMs >= timeMs + 60) return true;
    }
    return false;
  };
  const suppressed = new Set<number>();
  const glissStarts = new Map<number, number>();
  const glissEnds = new Map<number, number>();
  const glissStartDurationMs = new Map<number, number>();
  const ornamentAt = new Map<
    number,
    {
      ornament?: QuantizedOrnamentType;
      ornamentAccidental?: '#' | 'b' | 'n';
      tremolo?: 1 | 2 | 3;
      tremoloPairId?: number;
      tremoloPairRole?: 'start' | 'end';
      pitchOverride?: number;
      startOverrideMs?: number;
      startBeatOverride?: number;
      durationOverrideMs: number;
      durationBeatOverride?: number;
    }
  >();

  const getAcousticEndMs = (n: ParsedMidiNote): number => {
    let end = n.startTimeMs + n.durationMs;
    if (pedalEvents && pedalEvents.length > 0) {
      for (const p of pedalEvents) {
        if (p.startTimeMs > end + 20) break;
        if (p.startTimeMs <= end + 20 && p.endTimeMs > end) {
          end = Math.max(end, p.endTimeMs);
        }
      }
    }
    return end;
  };

  // Helper: collect nearby same-hand, same-register sequence starting at `startIdx`, skipping accompaniment hands!
  const collectLocalVoice = (startIdx: number, maxPitchDelta: number, maxStepMs: number, maxLen: number): number[] => {
    const base = sorted[startIdx];
    const baseHand = handOf(base);
    const seq = [startIdx];
    let last = base;
    for (let j = startIdx + 1; j < sorted.length && seq.length < maxLen; j++) {
      if (suppressed.has(j) || ornamentAt.has(j)) continue;
      const cur = sorted[j];
      const dt = cur.startTimeMs - last.startTimeMs;
      if (dt > maxStepMs) break;
      if (handOf(cur) !== baseHand) continue;
      if (Math.abs(cur.note - base.note) > maxPitchDelta) continue;
      if (dt < 10) continue; // ignore simultaneous chord partner
      seq.push(j);
      last = cur;
    }
    return seq;
  };

  const findPrevSameHand = (idx: number): number => {
    const base = sorted[idx];
    const baseHand = handOf(base);
    for (let j = idx - 1; j >= 0; j--) {
      if (suppressed.has(j)) continue;
      const cur = sorted[j];
      if (handOf(cur) !== baseHand) continue;
      if (base.startTimeMs - cur.startTimeMs < 14) continue;
      return j;
    }
    return -1;
  };

  const findNextSameHand = (idx: number): number => {
    const base = sorted[idx];
    const baseHand = handOf(base);
    for (let j = idx + 1; j < sorted.length; j++) {
      if (suppressed.has(j)) continue;
      const cur = sorted[j];
      if (handOf(cur) !== baseHand) continue;
      if (cur.startTimeMs - base.startTimeMs < 14) continue;
      return j;
    }
    return -1;
  };

  // Pass 0A: Detect True Trills (`tr` — >= 5 rapid strict alternations between P and P+1/P+2, even with LH accompaniment!)
  const claimedOrnament = new Set<number>();
  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i)) continue;
    const seq = collectLocalVoice(i, 2, 105, 48);
    if (seq.length < 5) continue;

    // Determine the two alternating pitches from seq[0] and seq[1]
    const p0 = sorted[seq[0]].note;
    const p1 = sorted[seq[1]].note;
    const diff = Math.abs(p1 - p0);
    if (diff !== 1 && diff !== 2) continue;

    const mainPitch = Math.min(p0, p1);
    const upperPitch = Math.max(p0, p1);
    const trillIndices = [seq[0], seq[1]];
    let expected = p0;
    for (let k = 2; k < seq.length; k++) {
      const idx = seq[k];
      if (claimedOrnament.has(idx)) break;
      const curNote = sorted[idx].note;
      if (curNote === expected) {
        trillIndices.push(idx);
        expected = expected === p0 ? p1 : p0;
      } else {
        break;
      }
    }

    if (trillIndices.length >= 5) {
      const first = sorted[trillIndices[0]];
      const last = sorted[trillIndices[trillIndices.length - 1]];
      const totalSpanMs = last.startTimeMs - first.startTimeMs;
      const avgDt = totalSpanMs / (trillIndices.length - 1);
      if (avgDt <= 88 && totalSpanMs >= 160) {
        const fullEndMs = Math.max(
          ...trillIndices.map((ti) => sorted[ti].startTimeMs + sorted[ti].durationMs)
        );
        const fullDurMs = Math.max(200, fullEndMs - first.startTimeMs);
        ornamentAt.set(trillIndices[0], {
          ornament: 'tr',
          ornamentAccidental: getTrillUpperAccidental(upperPitch, preferFlats, keySpec),
          pitchOverride: mainPitch,
          startOverrideMs: first.startTimeMs,
          startBeatOverride: first.startBeat,
          durationOverrideMs: fullDurMs,
          durationBeatOverride: first.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
        });
        claimedOrnament.add(trillIndices[0]);
        for (let k = 1; k < trillIndices.length; k++) {
          suppressed.add(trillIndices[k]);
          claimedOrnament.add(trillIndices[k]);
        }
      }
    }
  }

  // Pass 0B: Detect Turns / Gruppetti (`turn`: U-P-L-P or P-U-P-L-P; `turnInverted`: L-P-U-P or P-L-P-U-P)
  const isQuickOrnStep = (cur: ParsedMidiNote, next: ParsedMidiNote): boolean =>
    cur.durationMs <= 115 || (hasPedalAt(cur.startTimeMs) && next.startTimeMs - cur.startTimeMs <= 82);

  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i) || suppressed.has(i)) continue;
    const seq = collectLocalVoice(i, 4, 95, 6);
    if (seq.length < 4) continue;

    // Check 5-note [P, A, P, B, P] first, then 4-note [A, P, B, P]
    let matchedIdxs: number[] | null = null;
    let principal = 0;
    let turnKind: 'turn' | 'turnInverted' | null = null;

    if (seq.length >= 5) {
      const [n0, n1, n2, n3, n4] = seq.map((idx) => sorted[idx]);
      if (
        n0.note === n2.note &&
        n2.note === n4.note &&
        isQuickOrnStep(n0, n1) &&
        isQuickOrnStep(n1, n2) &&
        isQuickOrnStep(n2, n3) &&
        isQuickOrnStep(n3, n4) &&
        Math.max(n4.durationMs, getAcousticEndMs(n4) - n4.startTimeMs) >= 170
      ) {
        const d1 = n1.note - n0.note;
        const d3 = n3.note - n0.note;
        if (d1 >= 1 && d1 <= 2 && d3 <= -1 && d3 >= -2) {
          matchedIdxs = seq.slice(0, 5);
          principal = n0.note;
          turnKind = 'turn';
        } else if (d1 <= -1 && d1 >= -2 && d3 >= 1 && d3 <= 2) {
          matchedIdxs = seq.slice(0, 5);
          principal = n0.note;
          turnKind = 'turnInverted';
        }
      }
    }

    if (!matchedIdxs && seq.length >= 4) {
      const [n0, n1, n2, n3] = seq.map((idx) => sorted[idx]);
      if (
        n1.note === n3.note &&
        isQuickOrnStep(n0, n1) &&
        isQuickOrnStep(n1, n2) &&
        isQuickOrnStep(n2, n3) &&
        Math.max(n3.durationMs, getAcousticEndMs(n3) - n3.startTimeMs) >= 170
      ) {
        const d0 = n0.note - n1.note;
        const d2 = n2.note - n1.note;
        if (d0 >= 1 && d0 <= 2 && d2 <= -1 && d2 >= -2) {
          matchedIdxs = seq.slice(0, 4);
          principal = n1.note;
          turnKind = 'turn';
        } else if (d0 <= -1 && d0 >= -2 && d2 >= 1 && d2 <= 2) {
          matchedIdxs = seq.slice(0, 4);
          principal = n1.note;
          turnKind = 'turnInverted';
        }
      }
    }

    if (matchedIdxs && turnKind) {
      const first = sorted[matchedIdxs[0]];
      const lastIdx = matchedIdxs[matchedIdxs.length - 1];
      const last = sorted[lastIdx];
      // Ensure turn genuinely lands and holds (never triggers mid-stream inside a 16th/32nd run under sustain pedal!)
      const nextSameIdx = findNextSameHand(lastIdx);
      if (
        nextSameIdx !== -1 &&
        sorted[nextSameIdx].startTimeMs - last.startTimeMs < Math.max(165, quarterMs * 0.3)
      ) {
        continue;
      }
      const fullDurMs = Math.max(200, last.startTimeMs + last.durationMs - first.startTimeMs);
      ornamentAt.set(matchedIdxs[0], {
        ornament: turnKind,
        pitchOverride: principal,
        startOverrideMs: first.startTimeMs,
        startBeatOverride: first.startBeat,
        durationOverrideMs: fullDurMs,
        durationBeatOverride: first.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
      });
      claimedOrnament.add(matchedIdxs[0]);
      for (let k = 1; k < matchedIdxs.length; k++) {
        suppressed.add(matchedIdxs[k]);
        claimedOrnament.add(matchedIdxs[k]);
      }
    }
  }

  // Pass 0C: Detect Mordents (exact 3-note rapid P -> X -> P landing on held P, |X-P| in {1,2})
  // Strict Behind Bars guards:
  // - Never fires inside a continuous rapid same-pitch repetition (prev same-pitch <= 165ms)
  // - Never swallows a barline downbeat from the next measure (leaves a fake 16th rest on Beat 1!)
  // - Auxiliary X must be intentionally articulated (never whisper-soft sustained sympathetic bleed!)
  // - Must truly land & breathe on n2 (next same-hand attack >= 175ms / 0.34 beat away, not a 16th-note stream!)
  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i) || suppressed.has(i)) continue;
    const seq = collectLocalVoice(i, 2, 92, 4);
    if (seq.length < 3) continue;
    const [n0, n1, n2] = [sorted[seq[0]], sorted[seq[1]], sorted[seq[2]]];
    const d1 = n1.note - n0.note;
    if (
      n0.note === n2.note &&
      (Math.abs(d1) === 1 || Math.abs(d1) === 2) &&
      isQuickOrnStep(n0, n1) &&
      isQuickOrnStep(n1, n2) &&
      Math.max(n2.durationMs, getAcousticEndMs(n2) - n2.startTimeMs) >=
        Math.max(180, (n2.startTimeMs - n0.startTimeMs) * 1.35)
    ) {
      // 1) Auxiliary must be clearly articulated (reject whisper-soft/sustained bleed note brushed mid-run)
      if (n1.velocity < 60 && (n1.velocity < Math.min(n0.velocity, n2.velocity) * 0.72 || n1.durationMs > 300)) {
        continue;
      }
      // 2) Never cross a measure boundary (prevents swallowing Beat 1 of the next bar into a fake downbeat rest!)
      if (n0.startBeat !== undefined && n2.startBeat !== undefined && beatsPerMeasure > 0) {
        const bar0 = Math.floor((n0.startBeat + 0.085) / beatsPerMeasure);
        const bar2 = Math.floor((n2.startBeat + 0.085) / beatsPerMeasure);
        if (bar0 !== bar2) continue;
      }
      // 3) Never trigger mid-stream inside a rapid same-pitch repetition
      const prevSameIdx = findPrevSameHand(seq[0]);
      if (
        prevSameIdx !== -1 &&
        sorted[prevSameIdx].note === n0.note &&
        n0.startTimeMs - sorted[prevSameIdx].startTimeMs <= Math.max(165, quarterMs * 0.32)
      ) {
        continue;
      }
      // 4) Must genuinely land on n2 (next same-hand attack must wait at least ~an 8th note, never a 16th-note stream!)
      const nextSameIdx = findNextSameHand(seq[2]);
      if (
        nextSameIdx !== -1 &&
        sorted[nextSameIdx].startTimeMs - n2.startTimeMs < Math.max(175, quarterMs * 0.34)
      ) {
        continue;
      }
      const fullDurMs = Math.max(200, n2.startTimeMs + n2.durationMs - n0.startTimeMs);
      ornamentAt.set(seq[0], {
        ornament: d1 > 0 ? 'mordent' : 'mordentInverted',
        pitchOverride: n0.note,
        startOverrideMs: n0.startTimeMs,
        startBeatOverride: n0.startBeat,
        durationOverrideMs: fullDurMs,
        durationBeatOverride: n0.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
      });
      claimedOrnament.add(seq[0]);
      suppressed.add(seq[1]);
      suppressed.add(seq[2]);
      claimedOrnament.add(seq[1]);
      claimedOrnament.add(seq[2]);
    }
  }

  // Build same-hand attack slices (grouping simultaneous chord notes <= 36ms) for accurate Tremolo detection
  // so repeated chords/octaves AND alternating 2-note/chord fingered tremolos are recognized cleanly
  // WITHOUT ever swallowing moving ostinato/alberti lines into fake single-note tremolos!
  interface TremSlice {
    noteIdxs: number[];
    pitches: number[];
    startMs: number;
    endMs: number;
    startBeat: number;
    hasBeatGrid: boolean;
    maxVel: number;
  }

  const buildHandTremSlices = (hand: 'rh' | 'lh'): TremSlice[] => {
    const slices: TremSlice[] = [];
    for (let i = 0; i < sorted.length; i++) {
      if (claimedOrnament.has(i) || suppressed.has(i)) continue;
      const n = sorted[i];
      if (handOf(n) !== hand) continue;
      const nBeat = n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
      const nEnd = n.startTimeMs + Math.min(n.durationMs, quarterMs * 0.5);
      const prev = slices[slices.length - 1];
      if (prev && n.startTimeMs - prev.startMs <= 36) {
        prev.noteIdxs.push(i);
        if (!prev.pitches.includes(n.note)) {
          prev.pitches.push(n.note);
          prev.pitches.sort((a, b) => a - b);
        }
        if (nEnd > prev.endMs) prev.endMs = nEnd;
        if (n.velocity > prev.maxVel) prev.maxVel = n.velocity;
      } else {
        slices.push({
          noteIdxs: [i],
          pitches: [n.note],
          startMs: n.startTimeMs,
          endMs: nEnd,
          startBeat: nBeat,
          hasBeatGrid: n.startBeat !== undefined,
          maxVel: n.velocity,
        });
      }
    }
    return slices;
  };

  const slicePitchesMatch = (a: number[], b: number[]): boolean => {
    if (a.length === 1 && b.length === 1) return a[0] === b[0];
    const setB = new Set(b);
    let shared = 0;
    for (const p of a) if (setB.has(p)) shared++;
    const union = a.length + b.length - shared;
    if (shared === union) return true;
    // Live piano/AI tolerance: allow 1 dropped inner tone on a rapid 3+ note repeated chord/octave
    return union >= 2 && shared >= union - 1 && shared / union >= 0.66;
  };

  const snapTremoloBeatSpan = (
    rawStartB: number,
    rawEndB: number,
    prevNeighborBeat: number,
    nextNeighborBeat: number
  ): { startB: number; endB: number } => {
    // Snap cleanly to 8th-note (0.5 beat) boundaries when safe so pairs & stem tremolos align to real beats
    let startB = Math.round(rawStartB * 2) / 2;
    let endB = Math.round(rawEndB * 2) / 2;
    if (startB <= prevNeighborBeat + 0.08) {
      startB = Math.ceil((prevNeighborBeat + 0.125) * 2) / 2;
    }
    if (endB >= nextNeighborBeat - 0.08) {
      endB = Math.floor((nextNeighborBeat - 0.125) * 2) / 2;
    }
    if (endB <= startB) {
      startB = Math.round(rawStartB * 4) / 4;
      endB = Math.round(rawEndB * 4) / 4;
    }
    return { startB, endB };
  };

  const partitionByMeasure = (
    startB: number,
    endB: number
  ): { barStart: number; segStart: number; segEnd: number }[] => {
    const out: { barStart: number; segStart: number; segEnd: number }[] = [];
    const barLen = Math.max(1, beatsPerMeasure);
    let cur = startB;
    while (cur < endB - 1e-4) {
      const barIdx = Math.floor((cur + 1e-4) / barLen);
      const barStart = barIdx * barLen;
      const barEnd = (barIdx + 1) * barLen;
      const segEnd = Math.min(endB, barEnd);
      if (segEnd - cur > 1e-4) {
        out.push({ barStart, segStart: cur, segEnd });
      }
      cur = segEnd;
    }
    return out;
  };

  // Pass 0D-Alt: Detect Two-Note / Octave / Chord Alternating Fingered Tremolos (`//` 16th & `///` 32nd/unmeasured)
  // Measure-aligned emission guarantees every (start, end) pair stays strictly inside the same bar with clean durations
  // (`h + h`, `q + q`, or `8 + 8` for 1-beat `///`) — zero broken barlines and zero illegal 16th-note tremolo slashes!
  let nextTremoloPairId = 1;
  const maxAltGapMs = Math.min(185, quarterMs * 0.35);
  const fastAltAvgLimit = Math.min(102, quarterMs / 4.7);
  const measuredAltAvgLimit = Math.min(168, quarterMs * 0.31);

  for (const hand of ['rh', 'lh'] as const) {
    const slices = buildHandTremSlices(hand);
    const usedSlice = new Set<number>();

    for (let s = 0; s + 1 < slices.length; s++) {
      if (usedSlice.has(s) || usedSlice.has(s + 1)) continue;
      const sA = slices[s];
      const sB = slices[s + 1];
      const dt0 = sB.startMs - sA.startMs;
      if (dt0 > maxAltGapMs || dt0 < 20) continue;
      if (slicePitchesMatch(sA.pitches, sB.pitches)) continue;

      const loDiff = Math.abs(sA.pitches[0] - sB.pitches[0]);
      const hiDiff = Math.abs(
        sA.pitches[sA.pitches.length - 1] - sB.pitches[sB.pitches.length - 1]
      );
      const spanInterval = Math.max(loDiff, hiDiff);
      // 1-2 semitones is a Trill (handled by Pass 0A); fingered tremolo covers 3rds through 10ths+ (3..19st)
      if (spanInterval < 3 || spanInterval > 19) continue;

      let canonA = [...sA.pitches];
      let canonB = [...sB.pitches];
      const runSlices: number[] = [s, s + 1];
      const ghostSlices: number[] = [];
      const altDts: number[] = [dt0];
      let lastSIdx = s + 1;
      let expectA = true;
      let velSum = sA.maxVel + sB.maxVel;

      for (let j = s + 2; j < slices.length && runSlices.length < 64; j++) {
        if (usedSlice.has(j)) break;
        const cur = slices[j];
        const dt = cur.startMs - slices[lastSIdx].startMs;
        if (dt > maxAltGapMs) break;
        if (dt < 18) continue;
        const target = expectA ? canonA : canonB;
        if (slicePitchesMatch(target, cur.pitches)) {
          runSlices.push(j);
          altDts.push(dt);
          velSum += cur.maxVel;
          if (cur.pitches.length > target.length) {
            if (expectA) canonA = [...cur.pitches];
            else canonB = [...cur.pitches];
          }
          lastSIdx = j;
          expectA = !expectA;
        } else {
          // Tolerate at most 1 isolated soft crosstalk ghost if the immediately following slice resumes alternation
          const avgVel = velSum / runSlices.length;
          const nextS = slices[j + 1];
          if (
            cur.pitches.length === 1 &&
            cur.maxVel <= avgVel - 16 &&
            nextS &&
            !usedSlice.has(j + 1) &&
            nextS.startMs - slices[lastSIdx].startMs <= maxAltGapMs * 1.35 &&
            slicePitchesMatch(target, nextS.pitches)
          ) {
            ghostSlices.push(j);
            continue;
          }
          break;
        }
      }

      if (runSlices.length < 6) continue;
      const firstSl = slices[runSlices[0]];
      const lastSl = slices[runSlices[runSlices.length - 1]];
      const totalSpanMs = lastSl.startMs - firstSl.startMs;
      const avgDt = altDts.reduce((a, b) => a + b, 0) / altDts.length;
      const variance =
        altDts.reduce((acc, d) => acc + (d - avgDt) * (d - avgDt), 0) / Math.max(1, altDts.length);
      const cv = Math.sqrt(variance) / Math.max(1, avgDt);

      let slashes: 2 | 3 | null = null;
      if (runSlices.length >= 6 && avgDt <= fastAltAvgLimit && totalSpanMs >= 240) {
        slashes = 3;
      } else if (
        runSlices.length >= 8 &&
        avgDt <= measuredAltAvgLimit &&
        totalSpanMs >= quarterMs * 1.4 &&
        cv <= 0.28
      ) {
        slashes = 2;
      }
      if (!slashes) continue;

      const rawStartB = firstSl.startBeat;
      const rawEndB = lastSl.startBeat + avgDt / quarterMs;
      const prevNeighborBeat = runSlices[0] > 0 ? slices[runSlices[0] - 1].startBeat : -Infinity;
      const nextAfterIdx = runSlices[runSlices.length - 1] + 1;
      const nextNeighborBeat =
        nextAfterIdx < slices.length ? slices[nextAfterIdx].startBeat : Infinity;
      const { startB, endB } = snapTremoloBeatSpan(
        rawStartB,
        rawEndB,
        prevNeighborBeat,
        nextNeighborBeat
      );

      const minPairBeats = slashes === 3 ? 1.0 : 2.0;
      const measureSegs = partitionByMeasure(startB, endB);

      // Build clean symmetric pairs strictly within each measure (never crossing barlines or invisible half-bar)
      interface PlannedPair {
        pairStartB: number;
        halfDurB: number;
      }
      const plannedPairs: PlannedPair[] = [];
      for (const seg of measureSegs) {
        let curB = seg.segStart;
        const barLen = Math.max(1, beatsPerMeasure);
        const halfBarB = seg.barStart + barLen / 2;
        while (seg.segEnd - curB >= minPairBeats - 1e-4) {
          const rem = seg.segEnd - curB;
          const relInBar = curB - seg.barStart;
          if (Math.abs(relInBar) < 1e-3 && rem >= barLen - 1e-3 && barLen >= 3.9 && barLen <= 4.1) {
            // Iconic full-bar 4/4 fingered tremolo: h <-> h
            plannedPairs.push({ pairStartB: curB, halfDurB: 2.0 });
            curB += 4.0;
          } else if (rem >= 2.0 - 1e-3) {
            // Clean 2-beat fingered tremolo pair: q <-> q
            // If starting on an odd half-beat (e.g. 0.5 or 2.5) with room, still keep clean 1.0+1.0 or trim 0.5
            const crossesHalf =
              curB < halfBarB - 1e-3 && curB + 2.0 > halfBarB + 1e-3 && Math.abs(curB + 1.0 - halfBarB) > 1e-3;
            if (crossesHalf && slashes === 3 && halfBarB - curB >= 1.0 - 1e-3) {
              plannedPairs.push({ pairStartB: curB, halfDurB: 0.5 });
              curB += 1.0;
            } else {
              plannedPairs.push({ pairStartB: curB, halfDurB: 1.0 });
              curB += 2.0;
            }
          } else if (slashes === 3 && rem >= 1.0 - 1e-3) {
            // Clean 1-beat 32nd-note fingered tremolo pair: 8 <-> 8
            plannedPairs.push({ pairStartB: curB, halfDurB: 0.5 });
            curB += 1.0;
          } else {
            break;
          }
        }
      }

      if (plannedPairs.length === 0) continue;

      // Only suppress strokes actually covered by emitted pairs (never erase an uncovered downbeat in an adjacent bar!)
      const coveredBars = new Set<number>(
        plannedPairs.map((p) => Math.floor((p.pairStartB + 1e-4) / Math.max(1, beatsPerMeasure)))
      );
      const emittedMinB = plannedPairs[0].pairStartB;
      const lastPair = plannedPairs[plannedPairs.length - 1];
      const emittedMaxB = lastPair.pairStartB + lastPair.halfDurB * 2;
      const isSliceCovered = (sl: TremSlice): boolean => {
        const slBar = Math.floor((sl.startBeat + 0.04) / Math.max(1, beatsPerMeasure));
        return (
          coveredBars.has(slBar) &&
          sl.startBeat >= emittedMinB - 0.28 &&
          sl.startBeat < emittedMaxB + 0.12
        );
      };

      // Pool all covered note indices so every planned pair reuses existing MIDI note slots cleanly
      const poolIdxs: number[] = [];
      for (const si of runSlices) {
        if (!isSliceCovered(slices[si])) continue;
        usedSlice.add(si);
        for (const nIdx of slices[si].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
          poolIdxs.push(nIdx);
        }
      }
      for (const gi of ghostSlices) {
        if (!isSliceCovered(slices[gi])) continue;
        usedSlice.add(gi);
        for (const nIdx of slices[gi].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
        }
      }

      let poolCursor = 0;
      const useBeatGrid = firstSl.hasBeatGrid;
      const beatToMsLocal = (b: number): number =>
        useBeatGrid ? firstSl.startMs + (b - rawStartB) * quarterMs : b * quarterMs;

      for (const pair of plannedPairs) {
        if (poolCursor + canonA.length + canonB.length > poolIdxs.length) break;
        const pairId = nextTremoloPairId++;
        const startMsA = Math.max(0, beatToMsLocal(pair.pairStartB));
        const halfMs = pair.halfDurB * quarterMs;
        const startBeatB = pair.pairStartB + pair.halfDurB;
        const startMsB = Math.max(0, beatToMsLocal(startBeatB));

        for (const pitch of canonA) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            tremoloPairId: pairId,
            tremoloPairRole: 'start',
            pitchOverride: pitch,
            startOverrideMs: startMsA,
            startBeatOverride: useBeatGrid ? pair.pairStartB : undefined,
            durationOverrideMs: halfMs,
            durationBeatOverride: useBeatGrid ? pair.halfDurB : undefined,
          });
        }
        for (const pitch of canonB) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            tremoloPairId: pairId,
            tremoloPairRole: 'end',
            pitchOverride: pitch,
            startOverrideMs: startMsB,
            startBeatOverride: useBeatGrid ? startBeatB : undefined,
            durationOverrideMs: halfMs,
            durationBeatOverride: useBeatGrid ? pair.halfDurB : undefined,
          });
        }
      }
    }
  }

  // Pass 0D: Slice-Based Single-Note & Repeated-Chord/Octave Stem Tremolos (`//` 16th & `///` 32nd/unmeasured)
  // Operates strictly on uninterrupted same-hand chord/note repetitions so moving ostinatos NEVER turn into fake 16th tremolos!
  const maxSameGapMs = Math.min(188, quarterMs * 0.35);
  const fastSameAvgLimit = Math.min(102, quarterMs / 4.8);
  const measuredSameAvgLimit = Math.min(172, quarterMs * 0.315);

  for (const hand of ['rh', 'lh'] as const) {
    const slices = buildHandTremSlices(hand);
    const usedSlice = new Set<number>();

    for (let s = 0; s < slices.length; s++) {
      if (usedSlice.has(s)) continue;
      let anchor = [...slices[s].pitches];
      const runSlices: number[] = [s];
      const ghostSlices: number[] = [];
      const tremDts: number[] = [];
      let lastSIdx = s;
      let velSum = slices[s].maxVel;

      for (let j = s + 1; j < slices.length && runSlices.length < 48; j++) {
        if (usedSlice.has(j)) break;
        const cur = slices[j];
        const dt = cur.startMs - slices[lastSIdx].startMs;
        if (dt > maxSameGapMs) break;
        if (dt < 18) continue;
        if (slicePitchesMatch(anchor, cur.pitches)) {
          runSlices.push(j);
          tremDts.push(dt);
          velSum += cur.maxVel;
          if (cur.pitches.length > anchor.length) anchor = [...cur.pitches];
          lastSIdx = j;
        } else {
          // Allow bridging an isolated soft crosstalk ghost inside a strong repeated-note tremolo
          // (e.g. faint harmonic bleed while hammering high A6 in live piano recordings)
          const avgVel = velSum / runSlices.length;
          const nextS = slices[j + 1];
          if (
            cur.pitches.length === 1 &&
            cur.maxVel <= avgVel - 12 &&
            nextS &&
            !usedSlice.has(j + 1) &&
            nextS.startMs - slices[lastSIdx].startMs <= maxSameGapMs * 1.45 &&
            slicePitchesMatch(anchor, nextS.pitches)
          ) {
            ghostSlices.push(j);
            continue;
          }
          break;
        }
      }

      if (runSlices.length < 4) continue;
      const firstSl = slices[runSlices[0]];
      const lastSl = slices[runSlices[runSlices.length - 1]];
      const totalSpanMs = lastSl.startMs - firstSl.startMs;
      const avgDt = tremDts.reduce((a, b) => a + b, 0) / tremDts.length;
      const variance =
        tremDts.reduce((acc, d) => acc + (d - avgDt) * (d - avgDt), 0) / Math.max(1, tremDts.length);
      const cv = Math.sqrt(variance) / Math.max(1, avgDt);

      let slashes: 2 | 3 | null = null;
      if (runSlices.length >= 4 && avgDt <= fastSameAvgLimit && totalSpanMs >= 165) {
        slashes = 3;
      } else if (avgDt <= measuredSameAvgLimit && cv <= 0.28) {
        const isChordOrOctave = anchor.length >= 2;
        if (
          (isChordOrOctave && runSlices.length >= 5 && totalSpanMs >= quarterMs * 0.85) ||
          (!isChordOrOctave && runSlices.length >= 6 && totalSpanMs >= quarterMs * 1.05)
        ) {
          slashes = 2;
        }
      }
      if (!slashes) continue;

      const rawStartB = firstSl.startBeat;
      const rawEndB = lastSl.startBeat + avgDt / quarterMs;
      const prevNeighborBeat = runSlices[0] > 0 ? slices[runSlices[0] - 1].startBeat : -Infinity;
      const nextAfterIdx = runSlices[runSlices.length - 1] + 1;
      const nextNeighborBeat =
        nextAfterIdx < slices.length ? slices[nextAfterIdx].startBeat : Infinity;
      const { startB, endB } = snapTremoloBeatSpan(
        rawStartB,
        rawEndB,
        prevNeighborBeat,
        nextNeighborBeat
      );

      // Behind Bars p. 224: `//` (16th stem tremolo) requires >= 1 beat (`q` or longer);
      // `///` (32nd stem tremolo) requires >= 0.5 beat (`8` or longer).
      const minStemBeats = slashes === 2 ? 1.0 : 0.5;
      const measureSegs = partitionByMeasure(startB, endB).filter(
        (seg) => seg.segEnd - seg.segStart >= minStemBeats - 1e-4
      );
      if (measureSegs.length === 0) continue;

      // Only suppress strokes actually covered by emitted segments (never erase an uncovered downbeat in the next bar!)
      const isSegCovered = (sl: TremSlice): boolean =>
        measureSegs.some((seg) => {
          const segBar = Math.floor((seg.barStart + 1e-4) / Math.max(1, beatsPerMeasure));
          const slBar = Math.floor((sl.startBeat + 0.04) / Math.max(1, beatsPerMeasure));
          return (
            slBar === segBar &&
            sl.startBeat >= seg.segStart - 0.28 &&
            sl.startBeat < seg.segEnd + 0.08
          );
        });

      const poolIdxs: number[] = [];
      for (const si of runSlices) {
        if (!isSegCovered(slices[si])) continue;
        usedSlice.add(si);
        for (const nIdx of slices[si].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
          poolIdxs.push(nIdx);
        }
      }
      for (const gi of ghostSlices) {
        if (!isSegCovered(slices[gi])) continue;
        usedSlice.add(gi);
        for (const nIdx of slices[gi].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
        }
      }

      let poolCursor = 0;
      const useBeatGrid = firstSl.hasBeatGrid;
      const beatToMsLocal = (b: number): number =>
        useBeatGrid ? firstSl.startMs + (b - rawStartB) * quarterMs : b * quarterMs;

      for (const seg of measureSegs) {
        if (poolCursor + anchor.length > poolIdxs.length) break;
        const durB = seg.segEnd - seg.segStart;
        const durMs = durB * quarterMs;
        const startMs = Math.max(0, beatToMsLocal(seg.segStart));
        for (const pitch of anchor) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            pitchOverride: pitch,
            startOverrideMs: startMs,
            startBeatOverride: useBeatGrid ? seg.segStart : undefined,
            durationOverrideMs: durMs,
            durationBeatOverride: useBeatGrid ? durB : undefined,
          });
        }
      }
    }
  }

  interface GlissCandidate {
    startIdx: number;
    endIdx: number;
    dir: 1 | -1;
    indices: number[];
  }
  const candidates: GlissCandidate[] = [];
  const claimed = new Set<number>();

  for (let i = 0; i < sorted.length; i++) {
    if (claimed.has(i) || claimedOrnament.has(i) || suppressed.has(i)) continue;
    const iHand = handOf(sorted[i]);

    let bestRun: number[] = [];
    let bestDir: 1 | -1 = 1;
    for (const dir of [1, -1] as const) {
      const run = [i];
      let lastIdx = i;
      for (let j = i + 1; j < sorted.length; j++) {
        if (claimed.has(j) || handOf(sorted[j]) !== iHand) continue;
        const dt = sorted[j].startTimeMs - sorted[lastIdx].startTimeMs;
        // Allow brief finger-skim / AI-missed-key gaps up to 78-88ms (a 35ms/key gliss skipping 1 soft key = ~70ms),
        // while still strictly enforcing fast avgDt across the entire sweep below!
        const maxGap = run.length >= 3 ? 88 : 78;
        if (dt > maxGap) break;
        if (dt < 3) continue;
        const diff = sorted[j].note - sorted[lastIdx].note;
        const maxStep = run.length >= 3 ? 4 : 3;
        if (dir > 0 ? diff >= 1 && diff <= maxStep : diff <= -1 && diff >= -maxStep) {
          run.push(j);
          lastIdx = j;
        }
      }
      if (run.length > bestRun.length) {
        bestRun = run;
        bestDir = dir;
      }
    }

    if (bestRun.length >= 5) {
      const span = Math.abs(sorted[bestRun[bestRun.length - 1]].note - sorted[bestRun[0]].note);
      if (span >= 7) {
        candidates.push({
          startIdx: bestRun[0],
          endIdx: bestRun[bestRun.length - 1],
          dir: bestDir,
          indices: bestRun,
        });
        for (const idx of bestRun) claimed.add(idx);
      }
    }
  }

  // Merge consecutive same-direction glissando fragments on the same hand separated by <= 140ms
  const mergedGliss: GlissCandidate[] = [];
  for (const cand of candidates) {
    const prev = mergedGliss[mergedGliss.length - 1];
    if (
      prev &&
      prev.dir === cand.dir &&
      handOf(sorted[prev.startIdx]) === handOf(sorted[cand.startIdx]) &&
      sorted[cand.startIdx].startTimeMs - sorted[prev.endIdx].startTimeMs <= 140 &&
      (cand.dir > 0
        ? sorted[cand.startIdx].note >= sorted[prev.endIdx].note - 2
        : sorted[cand.startIdx].note <= sorted[prev.endIdx].note + 2)
    ) {
      prev.endIdx = cand.endIdx;
      prev.indices = [...prev.indices, ...cand.indices];
    } else {
      mergedGliss.push({ ...cand, indices: [...cand.indices] });
    }
  }

  // Absorb short trailing tail sweep notes (e.g. D5->C5->B4 within 95ms of F5) that broke off due to a skipped key
  for (const g of mergedGliss) {
    const gHand = handOf(sorted[g.startIdx]);
    let lastIdx = g.endIdx;
    for (let j = g.endIdx + 1; j < sorted.length; j++) {
      if (claimed.has(j) || handOf(sorted[j]) !== gHand) continue;
      const dt = sorted[j].startTimeMs - sorted[lastIdx].startTimeMs;
      if (dt > 95) break;
      const diff = sorted[j].note - sorted[lastIdx].note;
      if (g.dir > 0 ? diff >= 1 && diff <= 3 : diff <= -1 && diff >= -3) {
        g.indices.push(j);
        g.endIdx = j;
        lastIdx = j;
        claimed.add(j);
      }
    }
  }

  const WHITE_KEY_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
  const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

  let nextGlissId = 1;
  for (const g of mergedGliss) {
    const startNote = sorted[g.startIdx];
    const endNote = sorted[g.endIdx];
    const gHand = handOf(startNote);
    const totalSpan = Math.abs(endNote.note - startNote.note);
    const totalMs = endNote.startTimeMs - startNote.startTimeMs;
    const stepCount = Math.max(1, g.indices.length - 1);
    const avgDt = totalMs / stepCount;

    // Strict real-glissando verification:
    // 1) Dense chromatic/diatonic sweep (scalewise >= 72%, avgDt <= 46ms), OR
    // 2) Pure white-key or black-key piano glissando where AI skipped 2-3 softly brushed keys
    //    (requires >= 5 distinct white-key PCs / >= 4 black-key PCs & small avg pitch step,
    //    strictly rejecting 3-4 pitch-class broken-chord arpeggios!).
    let scalewiseSteps = 0;
    let allWhite = true;
    let allBlack = true;
    const glissPcs = new Set<number>();
    for (let k = 0; k < g.indices.length; k++) {
      const p = sorted[g.indices[k]].note;
      const pc = ((p % 12) + 12) % 12;
      glissPcs.add(pc);
      if (!WHITE_KEY_PCS.has(pc)) allWhite = false;
      if (!BLACK_KEY_PCS.has(pc)) allBlack = false;
      if (k > 0) {
        const stepDiff = Math.abs(p - sorted[g.indices[k - 1]].note);
        if (stepDiff >= 1 && stepDiff <= 2) scalewiseSteps++;
      }
    }
    const scalewiseRatio = scalewiseSteps / stepCount;
    const avgStepSemitones = totalSpan / stepCount;
    const isDenseScaleGliss = avgDt <= 46 && scalewiseRatio >= 0.72;
    const isKeyColorGliss =
      (allWhite &&
        glissPcs.size >= 5 &&
        scalewiseRatio >= 0.45 &&
        avgStepSemitones <= 2.65 &&
        avgDt <= 52) ||
      (allBlack &&
        glissPcs.size >= 4 &&
        avgStepSemitones <= 3.1 &&
        avgDt <= 48);

    if (
      g.indices.length >= 8 &&
      totalSpan >= 12 &&
      totalMs >= 90 &&
      (isDenseScaleGliss || isKeyColorGliss)
    ) {
      const gid = nextGlissId++;
      glissStarts.set(g.startIdx, gid);
      glissEnds.set(g.endIdx, gid);
      // Extend start note cleanly to bridge across the sweep up to endNote (no awkward rests/16th beams)
      glissStartDurationMs.set(g.startIdx, Math.max(startNote.durationMs, totalMs));

      for (let k = 1; k < g.indices.length - 1; k++) {
        suppressed.add(g.indices[k]);
      }
      // Suppress ALL intermediate same-hand sweep notes in the glissando pitch corridor (even when Sustain Pedal extends durationMs!)
      const loPitch = Math.min(startNote.note, endNote.note);
      const hiPitch = Math.max(startNote.note, endNote.note);
      for (let m = g.startIdx + 1; m < g.endIdx; m++) {
        if (m === g.startIdx || m === g.endIdx) continue;
        const mn = sorted[m];
        if (
          handOf(mn) === gHand &&
          mn.startTimeMs > startNote.startTimeMs + 10 &&
          mn.startTimeMs < endNote.startTimeMs - 10 &&
          mn.note >= loPitch - 2 &&
          mn.note <= hiPitch + 2
        ) {
          suppressed.add(m);
        }
      }
    }
  }

  const annotated: AnnotatedMidiNote[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (suppressed.has(i)) continue;
    const orn = ornamentAt.get(i);
    const glissDurMs = glissStartDurationMs.get(i);
    const durOverride = orn?.durationOverrideMs ?? glissDurMs;
    const glissDurBeats =
      glissDurMs !== undefined && sorted[i].durationBeats !== undefined
        ? Math.max(sorted[i].durationBeats!, glissDurMs / quarterMs)
        : undefined;
    annotated.push({
      ...sorted[i],
      note: orn?.pitchOverride ?? sorted[i].note,
      startTimeMs: orn?.startOverrideMs ?? sorted[i].startTimeMs,
      startBeat: orn?.startBeatOverride ?? sorted[i].startBeat,
      durationMs: durOverride !== undefined ? durOverride : sorted[i].durationMs,
      durationBeats: orn?.durationBeatOverride ?? glissDurBeats ?? sorted[i].durationBeats,
      ornament: orn?.ornament,
      ornamentAccidental: orn?.ornamentAccidental,
      tremolo: orn?.tremolo,
      tremoloPairId: orn?.tremoloPairId,
      tremoloPairRole: orn?.tremoloPairRole,
      glissStartId: glissStarts.get(i),
      glissEndId: glissEnds.get(i),
    });
  }

  // Pass 2: Discriminate True Rolled / Arpeggiated Chords (𝆃) from Genuine 32nd-Note (เขบ็ด 3 ชั้น) Runs!
  // Step 2A: Group near-simultaneous same-hand attacks (<= 14ms) into micro-slices so dyads inside a rolled chord stay intact.
  interface RollSlice {
    indices: number[];
    hand: 'rh' | 'lh';
    startTimeMs: number;
    startBeat?: number;
    minNote: number;
    maxNote: number;
    maxEndMs: number;
    maxAcousticEndMs: number;
    minAcousticEndMs: number;
    hasGliss: boolean;
  }
  const rollSlices: RollSlice[] = [];
  for (let i = 0; i < annotated.length; i++) {
    const n = annotated[i];
    const hand = handOf(n);
    const acEnd = getAcousticEndMs(n);
    const rawEnd = n.startTimeMs + n.durationMs;
    const isGliss = Boolean(n.glissStartId || n.glissEndId || n.ornament || n.tremolo);
    const prev = rollSlices[rollSlices.length - 1];
    if (
      prev &&
      prev.hand === hand &&
      !prev.hasGliss &&
      !isGliss &&
      n.startTimeMs - prev.startTimeMs <= 14
    ) {
      prev.indices.push(i);
      if (n.note < prev.minNote) prev.minNote = n.note;
      if (n.note > prev.maxNote) prev.maxNote = n.note;
      if (rawEnd > prev.maxEndMs) prev.maxEndMs = rawEnd;
      if (acEnd > prev.maxAcousticEndMs) prev.maxAcousticEndMs = acEnd;
      if (acEnd < prev.minAcousticEndMs) prev.minAcousticEndMs = acEnd;
    } else {
      rollSlices.push({
        indices: [i],
        hand,
        startTimeMs: n.startTimeMs,
        startBeat: n.startBeat,
        minNote: n.note,
        maxNote: n.note,
        maxEndMs: rawEnd,
        maxAcousticEndMs: acEnd,
        minAcousticEndMs: acEnd,
        hasGliss: isGliss,
      });
    }
  }

  const thirtySecondMs = quarterMs / 8;
  const maxStepMs = Math.min(92, Math.max(46, thirtySecondMs * 1.12));
  const maxTotalRollMs = Math.min(285, quarterMs * 0.48);

  const usedSliceIdx = new Set<number>();
  const usedInArp = new Set<number>();

  for (let s = 0; s < rollSlices.length; s++) {
    if (usedSliceIdx.has(s) || rollSlices[s].hasGliss) continue;
    const curHand = rollSlices[s].hand;

    // Guard: Do NOT steal the tail end of an already-streaming rapid 32nd-note passage OR a stepwise grace pickup!
    const prevSameSlices: number[] = [];
    for (let k = s - 1; k >= 0 && prevSameSlices.length < 2; k--) {
      if (rollSlices[k].hand === curHand) prevSameSlices.push(k);
    }
    if (
      prevSameSlices.length === 2 &&
      !usedSliceIdx.has(prevSameSlices[0]) &&
      rollSlices[s].startTimeMs - rollSlices[prevSameSlices[0]].startTimeMs <= maxStepMs * 1.15 &&
      rollSlices[prevSameSlices[0]].startTimeMs - rollSlices[prevSameSlices[1]].startTimeMs <= maxStepMs * 1.15
    ) {
      continue;
    }
    // Never steal the 2nd note of a stepwise ornamental pickup (e.g. E4 -> F#4 -> [G#4, D#5])!
    if (
      prevSameSlices.length >= 1 &&
      !usedSliceIdx.has(prevSameSlices[0]) &&
      rollSlices[prevSameSlices[0]].indices.length === 1 &&
      rollSlices[s].indices.length === 1 &&
      rollSlices[s].startTimeMs - rollSlices[prevSameSlices[0]].startTimeMs <= maxStepMs * 1.15 &&
      Math.abs(rollSlices[s].minNote - rollSlices[prevSameSlices[0]].minNote) >= 1 &&
      Math.abs(rollSlices[s].minNote - rollSlices[prevSameSlices[0]].minNote) <= 2
    ) {
      continue;
    }

    for (const dir of [1, -1] as const) {
      const sliceGroup = [s];
      let lastS = s;
      let totalNoteCount = rollSlices[s].indices.length;

      for (let j = s + 1; j < rollSlices.length && sliceGroup.length < 6; j++) {
        if (rollSlices[j].hand !== curHand) continue;
        if (usedSliceIdx.has(j) || rollSlices[j].hasGliss) break;
        const dt = rollSlices[j].startTimeMs - rollSlices[lastS].startTimeMs;
        if (dt > maxStepMs) break;
        if (rollSlices[j].startTimeMs - rollSlices[s].startTimeMs > maxTotalRollMs) break;
        if (totalNoteCount + rollSlices[j].indices.length > 7) break;

        const prevSlice = rollSlices[lastS];
        const curSlice = rollSlices[j];
        const monotonicOk =
          dir > 0
            ? curSlice.minNote >= prevSlice.minNote + 1 &&
              curSlice.maxNote >= prevSlice.maxNote + 1 &&
              curSlice.minNote - prevSlice.maxNote <= 14
            : curSlice.maxNote <= prevSlice.maxNote - 1 &&
              curSlice.minNote <= prevSlice.minNote - 1 &&
              prevSlice.minNote - curSlice.maxNote <= 14;

        if (!monotonicOk) break;

        sliceGroup.push(j);
        totalNoteCount += curSlice.indices.length;
        lastS = j;
      }

      if (sliceGroup.length >= 2 && totalNoteCount >= 3) {
        const firstSlice = rollSlices[sliceGroup[0]];
        const lastSlice = rollSlices[sliceGroup[sliceGroup.length - 1]];
        const totalRollMs = lastSlice.startTimeMs - firstSlice.startTimeMs;
        const avgStepMs = totalRollMs / Math.max(1, sliceGroup.length - 1);

        // 1) Intentional roll spread:
        //    - Upward rolls (𝆃): 2-slice roll needs >= 42ms AND must NOT be a single stepwise grace note into a chord!
        //    - Behind Bars p. 129: Downward arpeggio arrow (↓) is rare and ONLY used for unmistakable
        //      deliberate 3+ slice top-to-bottom rolls (>= 65ms, avgStep >= 22ms) — NEVER 2-slice uneven hand landings!
        if (dir < 0) {
          if (sliceGroup.length < 3 || totalRollMs < 65 || avgStepMs < 22) continue;
        } else {
          if (totalRollMs < (sliceGroup.length === 2 ? 42 : 30) || avgStepMs < 14) continue;
          if (
            sliceGroup.length === 2 &&
            firstSlice.indices.length === 1 &&
            lastSlice.minNote - firstSlice.maxNote <= 2
          ) {
            continue;
          }
        }

        // Gather all note pitches & acoustic durations
        const allIndices = sliceGroup.flatMap((si) => rollSlices[si].indices);
        const uniquePitches = Array.from(new Set(allIndices.map((idx) => annotated[idx].note))).sort(
          (a, b) => a - b
        );
        if (uniquePitches.length < 3 || uniquePitches.length > 7) continue;

        const pitchSpan = uniquePitches[uniquePitches.length - 1] - uniquePitches[0];
        if (pitchSpan < (dir < 0 ? 10 : 7) || pitchSpan > 28) continue;

        // 2) Harmonic chord cohesion (rejects 32nd-note scale runs!)
        const pcSet = new Set(uniquePitches.map((p) => ((p % 12) + 12) % 12));
        if (pcSet.size > 5) continue;

        let chordSkipSteps = 0;
        let totalAdjacentSteps = 0;
        let consecStepwise = 0;
        let hasScalarChain = false;
        for (let k = 1; k < uniquePitches.length; k++) {
          const step = uniquePitches[k] - uniquePitches[k - 1];
          totalAdjacentSteps++;
          if (step >= 3) {
            chordSkipSteps++;
            consecStepwise = 0;
          } else {
            consecStepwise++;
            if (consecStepwise >= 2) hasScalarChain = true;
          }
        }
        const avgAdjInterval = pitchSpan / Math.max(1, totalAdjacentSteps);
        const isChordal =
          !hasScalarChain &&
          chordSkipSteps >= 1 &&
          (avgAdjInterval >= 2.6 || chordSkipSteps / Math.max(1, totalAdjacentSteps) >= 0.6);
        if (!isChordal) continue;

        // 3) Sustain overlap (pedal-aware!): all chord tones must ring together past the top-note arrival
        const minOverlapAfterLast = Math.max(115, thirtySecondMs * 1.45);
        const allRingTogether = sliceGroup.every(
          (si) => rollSlices[si].minAcousticEndMs >= lastSlice.startTimeMs + minOverlapAfterLast
        );
        const topNoteRings =
          lastSlice.maxAcousticEndMs - lastSlice.startTimeMs >= Math.max(180, thirtySecondMs * 2.1);
        if (!allRingTogether || !topNoteRings) continue;

        // 4) Roll-and-Land termination: roll MUST arrive and hold (NOT continue into an ongoing 32nd run!)
        let nextSlice: RollSlice | undefined;
        for (let k = sliceGroup[sliceGroup.length - 1] + 1; k < rollSlices.length; k++) {
          if (rollSlices[k].hand === curHand) {
            nextSlice = rollSlices[k];
            break;
          }
        }
        const holdAfterMs = nextSlice ? nextSlice.startTimeMs - lastSlice.startTimeMs : Infinity;
        const requiredHoldMs = Math.max(115, avgStepMs * 1.85, thirtySecondMs * 1.55);
        if (holdAfterMs < requiredHoldMs) continue;

        // 5) Metrical 32nd-note arpeggio guard: 5-6 strictly singleton notes locked metronomically to 32nd grid
        const allSingletons = sliceGroup.every((si) => rollSlices[si].indices.length === 1);
        if (sliceGroup.length >= 5 && allSingletons && avgStepMs >= thirtySecondMs * 0.85) {
          let minStep = Infinity;
          let maxStep = 0;
          for (let k = 1; k < sliceGroup.length; k++) {
            const st = rollSlices[sliceGroup[k]].startTimeMs - rollSlices[sliceGroup[k - 1]].startTimeMs;
            if (st < minStep) minStep = st;
            if (st > maxStep) maxStep = st;
          }
          if (maxStep - minStep <= 10) continue;
        }

        // 6) Smart Beat-Snapped Alignment (on-the-beat vs before-the-beat piano roll!)
        let anchorStartMs = firstSlice.startTimeMs;
        let anchorStartBeat = firstSlice.startBeat;
        const firstBeat =
          firstSlice.startBeat !== undefined ? firstSlice.startBeat : firstSlice.startTimeMs / quarterMs;
        const lastBeat =
          lastSlice.startBeat !== undefined ? lastSlice.startBeat : lastSlice.startTimeMs / quarterMs;
        const errFirstToEighth = Math.abs(firstBeat - Math.round(firstBeat * 2) / 2);
        const errLastToEighth = Math.abs(lastBeat - Math.round(lastBeat * 2) / 2);
        if (errLastToEighth <= 0.12 && errFirstToEighth > errLastToEighth + 0.08) {
          anchorStartMs = lastSlice.startTimeMs;
          anchorStartBeat = lastSlice.startBeat;
        }

        // Preserve musical chord hold duration (avoid truncating early-lifted lower fingers when pedaled!)
        const chordVisualEndMs = Math.max(
          lastSlice.maxEndMs,
          nextSlice
            ? Math.min(lastSlice.maxAcousticEndMs, nextSlice.startTimeMs)
            : lastSlice.maxAcousticEndMs
        );
        const chordDurMs = Math.max(180, chordVisualEndMs - anchorStartMs);
        const arpDir: 'up' | 'down' = dir > 0 ? 'up' : 'down';

        for (const si of sliceGroup) {
          usedSliceIdx.add(si);
        }
        for (const idx of allIndices) {
          usedInArp.add(idx);
          const cur = annotated[idx];
          cur.startTimeMs = anchorStartMs;
          if (anchorStartBeat !== undefined) {
            cur.startBeat = anchorStartBeat;
          }
          cur.durationMs = Math.max(cur.durationMs, chordDurMs);
          if (cur.durationBeats !== undefined) {
            cur.durationBeats = Math.max(cur.durationBeats, chordDurMs / quarterMs);
          }
          cur.arpeggio = arpDir;
        }
        break;
      }
    }
  }

  // Pass 3: Per-Hand, Sustain-Pedal-Aware Grace Notes (Single Acciaccatura & 2-3 Note Beamed Ornamental Pickups)
  // Handles:
  // - Dry & pedaled crushed acciaccaturas (e.g. C6 -> D6 held under Ped., never turns into 32 ~ q!)
  // - Landing on single notes OR multi-note chords (micro-clustered <= 14ms per hand)
  // - Multi-note ornamental pickups (stepwise & broken-chord up to 7st, while strictly protecting 16th triplets & 5+ note 32nd runs)
  // - Smart beat-snap on the landing note so slightly rushed grace-flick landings align cleanly to beats (zero 32 ~ q ties!)
  const graceSuppressed = new Set<number>();
  const graceMaxStepMs = Math.min(112, Math.max(60, thirtySecondMs * 1.48));
  const graceMaxSpanMs = Math.min(220, quarterMs * 0.38);
  const graceMinPrevGapMs = Math.max(115, thirtySecondMs * 1.55);
  const graceMinAfterGapMs = Math.max(155, thirtySecondMs * 2.15);
  const graceDryMaxDurMs = Math.max(105, thirtySecondMs * 1.55);
  const graceLandingMinDurMs = Math.max(150, thirtySecondMs * 2.2);

  interface HandSlice {
    indices: number[];
    startTimeMs: number;
    startBeat?: number;
    minNote: number;
    maxNote: number;
    maxVelocity: number;
    maxAcousticEndMs: number;
    maxRawDurMs: number;
    blocked: boolean;
  }

  for (const targetHand of ['rh', 'lh'] as const) {
    const handSlices: HandSlice[] = [];
    for (let i = 0; i < annotated.length; i++) {
      const n = annotated[i];
      if (handOf(n) !== targetHand) continue;
      const acEnd = getAcousticEndMs(n);
      const blocked = Boolean(
        usedInArp.has(i) || n.glissStartId || n.glissEndId || n.ornament || n.tremolo
      );
      const prev = handSlices[handSlices.length - 1];
      if (prev && !prev.blocked && !blocked && n.startTimeMs - prev.startTimeMs <= 14) {
        prev.indices.push(i);
        if (n.note < prev.minNote) prev.minNote = n.note;
        if (n.note > prev.maxNote) prev.maxNote = n.note;
        if (n.velocity > prev.maxVelocity) prev.maxVelocity = n.velocity;
        if (acEnd > prev.maxAcousticEndMs) prev.maxAcousticEndMs = acEnd;
        if (n.durationMs > prev.maxRawDurMs) prev.maxRawDurMs = n.durationMs;
      } else {
        handSlices.push({
          indices: [i],
          startTimeMs: n.startTimeMs,
          startBeat: n.startBeat,
          minNote: n.note,
          maxNote: n.note,
          maxVelocity: n.velocity,
          maxAcousticEndMs: acEnd,
          maxRawDurMs: n.durationMs,
          blocked,
        });
      }
    }

    const usedHandSlice = new Set<number>();
    for (let s = 0; s < handSlices.length - 1; s++) {
      if (usedHandSlice.has(s)) continue;
      const s0 = handSlices[s];
      // Grace notes must be clean monophonic ornamental flicks, not chords/gliss/trills
      if (s0.blocked || s0.indices.length !== 1) continue;
      // Preceding isolation guard: NEVER chop the middle of a fast 32nd-note scale/arpeggio run!
      if (s > 0 && s0.startTimeMs - handSlices[s - 1].startTimeMs <= graceMinPrevGapMs) continue;

      const chainSlices = [s];
      let dir = 0;
      let landingSliceIdx = -1;

      for (let j = s + 1; j < handSlices.length && chainSlices.length <= 3; j++) {
        const prevSlice = handSlices[chainSlices[chainSlices.length - 1]];
        const curSlice = handSlices[j];
        if (usedHandSlice.has(j) || curSlice.blocked) break;

        const dt = curSlice.startTimeMs - prevSlice.startTimeMs;
        if (dt < 14 || dt > graceMaxStepMs) break;
        if (curSlice.startTimeMs - s0.startTimeMs > graceMaxSpanMs) break;

        const prevPitch = annotated[prevSlice.indices[0]].note;
        // For a chord landing, match against the chord tone closest in melodic motion (or top melody tone)
        let targetPitch = curSlice.minNote;
        if (curSlice.indices.length > 1) {
          let bestDist = Infinity;
          for (const idx of curSlice.indices) {
            const p = annotated[idx].note;
            const d = Math.abs(p - prevPitch);
            if (d > 0 && d < bestDist && (dir === 0 || Math.sign(p - prevPitch) === dir)) {
              bestDist = d;
              targetPitch = p;
            }
          }
          if (!Number.isFinite(bestDist)) {
            targetPitch = curSlice.maxNote;
          }
        }
        const diff = targetPitch - prevPitch;
        const absDiff = Math.abs(diff);
        if (absDiff < 1 || absDiff > 12) break;

        // Check if `curSlice` is a strong held landing slice (NOT continuing into a rapid 32nd run!)
        const afterCur = handSlices[j + 1];
        const continuesRun =
          afterCur !== undefined && afterCur.startTimeMs - curSlice.startTimeMs <= graceMinAfterGapMs;
        const curAcousticDur = Math.max(
          curSlice.maxRawDurMs,
          curSlice.maxAcousticEndMs - curSlice.startTimeMs
        );
        // Never attach grace notes onto a landing slice that has < 0.40 beats before the next attack
        // (such notes quantize to <= 16th and later have graceNotes stripped, which would vanish the pickup notes!).
        const curBeatGap =
          curSlice.startBeat !== undefined && afterCur?.startBeat !== undefined
            ? afterCur.startBeat - curSlice.startBeat
            : Infinity;
        const isLandingCandidate =
          curAcousticDur >= graceLandingMinDurMs && !continuesRun && curBeatGap >= 0.4;

        if (isLandingCandidate) {
          // On LH/Bass, a single slightly early key before a multi-note chord is an uneven chord attack/roll,
          // NOT a grace note colliding with stacked bass chord accidentals!
          if (targetHand === 'lh' && curSlice.indices.length >= 2) break;
          const isSingleGrace = chainSlices.length === 1;
          if (isSingleGrace) {
            const gNote = annotated[s0.indices[0]];
            const isDry = gNote.durationMs <= graceDryMaxDurMs;
            // Guard against uneven simultaneous human chord strikes (e.g. Bb3 + F4 struck 15ms apart
            // and both held 1.5s together in a quiet `p` ballad) being swallowed as fake grace notes!
            const chordStrikeWindowMs = Math.min(38, Math.max(24, thirtySecondMs * 0.44));
            const gEndMs = gNote.startTimeMs + gNote.durationMs;
            const landEndMs = curSlice.startTimeMs + curSlice.maxRawDurMs;
            const overlapMs = Math.max(0, Math.min(gEndMs, landEndMs) - curSlice.startTimeMs);
            const isSustainedTogether =
              !isDry &&
              curSlice.maxRawDurMs >= 160 &&
              overlapMs >= Math.min(gNote.durationMs, curSlice.maxRawDurMs) * 0.65;
            const isSimultaneousChordSpread = dt <= chordStrikeWindowMs && isSustainedTogether;
            const isTightOrnament =
              !isSimultaneousChordSpread &&
              (absDiff <= 2 || (absDiff <= 4 && gNote.velocity <= curSlice.maxVelocity - 4));
            const isSoftOrnament =
              !isSimultaneousChordSpread &&
              absDiff <= 7 &&
              gNote.velocity <= curSlice.maxVelocity - 8 &&
              (hasPedalAt(gNote.startTimeMs) || !isSustainedTogether);
            if (isDry || isTightOrnament || isSoftOrnament) {
              landingSliceIdx = j;
              break;
            }
            break;
          } else {
            // Multi-note grace group (2-3 notes): check melodic direction & protect 16th triplets!
            if (absDiff > 7) break;
            if (dir !== 0 && Math.sign(diff) !== dir) {
              // Allow classic 2-note tight stepwise turn-in (e.g. upper/lower neighbor <= 3st),
              // EXCEPT never disguise a repeated-note P -> X -> P passage as a 2-note grace group!
              const g0Pitch = annotated[handSlices[chainSlices[0]].indices[0]].note;
              if (chainSlices.length > 2 || absDiff > 3 || g0Pitch === targetPitch) break;
            }
            // Protect metronomic 3-note 16th triplets starting squarely on an 8th boundary
            if (chainSlices.length === 3) {
              const b0 = s0.startBeat !== undefined ? s0.startBeat : s0.startTimeMs / quarterMs;
              const bLand =
                curSlice.startBeat !== undefined
                  ? curSlice.startBeat
                  : curSlice.startTimeMs / quarterMs;
              const startsOnEighth = Math.abs(b0 - Math.round(b0 * 2) / 2) <= 0.045;
              if (startsOnEighth && Math.abs(bLand - b0 - 0.5) <= 0.07) {
                break;
              }
            }
            // Verify all grace notes in multi-note pickup are genuinely ornamental (dry, pedaled, or brisk)
            const avgStep = (curSlice.startTimeMs - s0.startTimeMs) / chainSlices.length;
            const allGraceValid = chainSlices.every((si) => {
              const gn = annotated[handSlices[si].indices[0]];
              return (
                gn.durationMs <= Math.max(115, graceDryMaxDurMs) ||
                hasPedalAt(gn.startTimeMs) ||
                (avgStep <= Math.min(98, thirtySecondMs * 1.28) &&
                  (gn.velocity <= curSlice.maxVelocity - 6 || gn.velocity <= 78))
              );
            });
            if (allGraceValid) {
              landingSliceIdx = j;
            }
            break;
          }
        }

        // Not landing yet -> can `curSlice` extend the monophonic grace chain?
        if (curSlice.indices.length === 1 && chainSlices.length < 3 && absDiff <= 7) {
          if (dir !== 0 && Math.sign(diff) !== dir) break;
          const curNote = annotated[curSlice.indices[0]];
          const canExtend =
            curNote.durationMs <= Math.max(115, graceDryMaxDurMs) ||
            hasPedalAt(curNote.startTimeMs) ||
            dt <= Math.min(98, thirtySecondMs * 1.28);
          if (!canExtend) break;
          dir = Math.sign(diff);
          chainSlices.push(j);
        } else {
          break;
        }
      }

      if (landingSliceIdx > s && chainSlices.length >= 1 && chainSlices.length <= 3) {
        const landingSlice = handSlices[landingSliceIdx];
        const primaryLanding = annotated[landingSlice.indices[0]];
        if (!primaryLanding.graceNotes) {
          primaryLanding.graceNotes = chainSlices.map(
            (si) => annotated[handSlices[si].indices[0]].note
          );

          // Smart Beat-Snap on landing slice: prevents rushed grace-flick landings from creating `32 ~ q`!
          const landBeat =
            landingSlice.startBeat !== undefined
              ? landingSlice.startBeat
              : landingSlice.startTimeMs / quarterMs;
          const snapBeat = Math.round(landBeat * 2) / 2;
          const deltaBeat = snapBeat - landBeat;
          const prevBeforeChain = s > 0 ? handSlices[s - 1] : undefined;
          const nextAfterLand = handSlices[landingSliceIdx + 1];
          const prevBeat = prevBeforeChain
            ? prevBeforeChain.startBeat !== undefined
              ? prevBeforeChain.startBeat
              : prevBeforeChain.startTimeMs / quarterMs
            : -Infinity;
          const nextBeat = nextAfterLand
            ? nextAfterLand.startBeat !== undefined
              ? nextAfterLand.startBeat
              : nextAfterLand.startTimeMs / quarterMs
            : Infinity;
          const landEndBeat =
            landBeat +
            Math.max(
              primaryLanding.durationBeats !== undefined
                ? primaryLanding.durationBeats
                : primaryLanding.durationMs / quarterMs,
              (landingSlice.maxAcousticEndMs - landingSlice.startTimeMs) / quarterMs
            );

          const shouldSnapForward =
            deltaBeat > 0.015 &&
            deltaBeat <= 0.17 &&
            landEndBeat - snapBeat >= 0.35 &&
            nextBeat - snapBeat >= 0.18;
          const shouldSnapBackward =
            deltaBeat < -0.015 &&
            deltaBeat >= -0.14 &&
            snapBeat - prevBeat >= 0.18;

          if (shouldSnapForward || shouldSnapBackward) {
            const deltaMs = deltaBeat * quarterMs;
            for (const li of landingSlice.indices) {
              const ln = annotated[li];
              ln.startTimeMs = Math.max(0, ln.startTimeMs + deltaMs);
              if (ln.startBeat !== undefined) {
                ln.startBeat = Math.max(0, snapBeat);
              }
              ln.durationMs = Math.max(150, ln.durationMs - deltaMs);
              if (ln.durationBeats !== undefined) {
                ln.durationBeats = Math.max(0.25, ln.durationBeats - deltaBeat);
              }
            }
          }

          for (const si of chainSlices) {
            usedHandSlice.add(si);
            for (const ci of handSlices[si].indices) {
              graceSuppressed.add(ci);
            }
          }
          usedHandSlice.add(landingSliceIdx);
        }
      }
    }
  }

  return graceSuppressed.size > 0
    ? annotated.filter((_, idx) => !graceSuppressed.has(idx))
    : annotated;
}

interface SlotItem {
  notes: number[];
  durationSlots: number;
  rawDurationMs: number;
  maxVelocity: number;
  isPedaled?: boolean;
  isTieContinuation?: boolean;
  arpeggio?: 'up' | 'down';
  ornament?: QuantizedOrnamentType;
  ornamentAccidental?: '#' | 'b' | 'n';
  tremolo?: 1 | 2 | 3;
  tremoloPairId?: number;
  tremoloPairRole?: 'start' | 'end';
  graceNotes?: number[];
  glissStartId?: number;
  glissStartNote?: number;
  glissEndId?: number;
  glissEndNote?: number;
}

function beatToTimeMs(
  beat: number,
  tempoChanges: ParsedTempoEvent[] | undefined,
  fallbackBpm: number
): number {
  const defaultQuarterMs = 60000 / Math.max(30, Math.min(300, fallbackBpm));
  if (!tempoChanges || tempoChanges.length === 0) {
    return beat * defaultQuarterMs;
  }
  let seg = tempoChanges[0];
  for (let i = 1; i < tempoChanges.length; i++) {
    if (tempoChanges[i].beat <= beat + 1e-6) {
      seg = tempoChanges[i];
    } else {
      break;
    }
  }
  const segQuarterMs = 60000 / Math.max(30, Math.min(300, seg.bpm));
  return seg.timeMs + (beat - seg.beat) * segQuarterMs;
}

function buildStaffEventsForMeasure(
  notesInMeasure: AnnotatedMidiNote[],
  carryOverNotes: number[],
  carryOverSlots: number,
  measureStartBeat: number,
  quarterMs: number,
  slotsPerMeasure: number,
  preferFlats: boolean,
  isCompound: boolean,
  measureAvgVel: number,
  keySpec?: string,
  octaveDisplayShift = 0,
  tempoFermata = false,
  isFinalMeasure = false,
  detectLegatoSlurs = false,
  isVocalMelody = false,
  pedalEvents: ParsedPedalEvent[] = [],
  isBassStaff = false
): {
  events: QuantizedNotationEvent[];
  nextCarryNotes: number[];
  nextCarrySlots: number;
  eventVelocities: (number | null)[];
} {
  const sixteenthMs = quarterMs / 4;
  const thirtySecondMs = quarterMs / 8;
  const beatsPerMeasureLocal = slotsPerMeasure / 8;
  const slots: (SlotItem | null)[] = Array.from({ length: slotsPerMeasure }, () => null);

  // Sustain-pedal acoustic tail lookup (supports syncopated catch-pedaling within 85ms of release)
  const getPedalHoldEndMs = (n: AnnotatedMidiNote): number | null => {
    if (pedalEvents.length === 0) return null;
    const noteEndMs = n.startTimeMs + n.durationMs;
    for (let i = 0; i < pedalEvents.length; i++) {
      const p = pedalEvents[i];
      if (p.startTimeMs > noteEndMs + 85) break;
      if (p.endTimeMs >= noteEndMs + 110 && p.startTimeMs <= noteEndMs + 85) {
        return p.endTimeMs;
      }
    }
    return null;
  };

  if (carryOverNotes.length > 0 && carryOverSlots > 0) {
    slots[0] = {
      notes: [...carryOverNotes],
      durationSlots: Math.min(slotsPerMeasure, carryOverSlots),
      rawDurationMs: carryOverSlots * thirtySecondMs,
      maxVelocity: 0,
      isTieContinuation: true,
    };
  }

  const getNoteBeat = (n: AnnotatedMidiNote): number =>
    n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
  const getNoteDurBeats = (n: AnnotatedMidiNote): number =>
    n.durationBeats !== undefined ? n.durationBeats : n.durationMs / quarterMs;
  const getMusicalDurBeats = (n: AnnotatedMidiNote): { durBeats: number; isPedaled: boolean } => {
    const rawDurBeats = getNoteDurBeats(n);
    const pedalEndMs = getPedalHoldEndMs(n);
    if (pedalEndMs === null) {
      return { durBeats: rawDurBeats, isPedaled: false };
    }
    const relBeat = Math.max(0, getNoteBeat(n) - measureStartBeat);
    const maxInBarBeats = Math.max(rawDurBeats, beatsPerMeasureLocal - relBeat);
    const pedalTotalBeats = Math.max(rawDurBeats, (pedalEndMs - n.startTimeMs) / quarterMs);
    if (isBassStaff) {
      // Behind Bars p. 338: pedaled bass leaps & chord foundations ring cleanly to the next bass event / pedal lift
      // instead of fragmenting into 3-flag 32nd blips or fake staccato 16ths!
      return { durBeats: Math.min(pedalTotalBeats, maxInBarBeats), isPedaled: true };
    }
    // On Treble, preserve clean melodic phrasing under Ped. without forcing cross-bar ties from pedal alone
    const trebleCap = Math.min(pedalTotalBeats, maxInBarBeats, Math.max(rawDurBeats * 2.0, 1.0));
    return { durBeats: Math.max(rawDurBeats, trebleCap), isPedaled: true };
  };

  // Step 1: Cluster true simultaneous chord attacks (<= 22ms unconditionally, or 22..44ms ONLY when
  // genuinely held together as a harmonic chord) so fast 32nd/64th runs NEVER collapse into fake chords!
  const sortedInBar = [...notesInMeasure].sort(
    (a, b) => getNoteBeat(a) - getNoteBeat(b) || a.note - b.note
  );
  const chordWindowMs = Math.min(44, thirtySecondMs * 0.48);
  const tightChordMs = Math.min(22, chordWindowMs);
  const chordWindowBeats = chordWindowMs / quarterMs;
  interface AttackCluster {
    onsetBeat: number; // relative to measureStartBeat (clamped >= 0)
    rawOnsetBeat: number; // unclamped relative beat so barline pre-beats never artificially merge with post-beats!
    onsetMs: number;
    notes: AnnotatedMidiNote[];
  }
  const clusters: AttackCluster[] = [];
  for (const n of sortedInBar) {
    const rawRelBeat = getNoteBeat(n) - measureStartBeat;
    const relBeat = Math.max(0, rawRelBeat);
    const prev = clusters[clusters.length - 1];
    let shouldMergeIntoPrev = false;
    if (prev && rawRelBeat - prev.rawOnsetBeat <= chordWindowBeats) {
      const dtMs = n.startTimeMs - prev.onsetMs;
      if (dtMs <= chordWindowMs) {
        if (dtMs <= tightChordMs) {
          shouldMergeIntoPrev = dtMs <= 14 || prev.notes.every((pn) => pn.note !== n.note);
        } else {
          const isNewPitch = prev.notes.every((pn) => pn.note !== n.note);
          const minInterval = Math.min(...prev.notes.map((pn) => Math.abs(pn.note - n.note)));
          const prevMaxDurMs = Math.max(...prev.notes.map((pn) => pn.durationMs));
          const prevMaxEndMs = Math.max(...prev.notes.map((pn) => pn.startTimeMs + pn.durationMs));
          const nEndMs = n.startTimeMs + n.durationMs;
          const overlapMs = Math.max(0, Math.min(prevMaxEndMs, nEndMs) - n.startTimeMs);
          const shorterDurMs = Math.min(n.durationMs, prevMaxDurMs);
          const hasStrongChordOverlap = shorterDurMs >= 160 && overlapMs >= shorterDurMs * 0.58;
          shouldMergeIntoPrev =
            isNewPitch &&
            hasStrongChordOverlap &&
            (minInterval >= 3 || (shorterDurMs >= 200 && overlapMs >= shorterDurMs * 0.72));
        }
      }
    }
    if (shouldMergeIntoPrev && prev) {
      prev.notes.push(n);
    } else {
      clusters.push({ onsetBeat: relBeat, rawOnsetBeat: rawRelBeat, onsetMs: n.startTimeMs, notes: [n] });
    }
  }

  // Step 1B: Detect True Musical Triplets (Quarter-Note Triplets in 2 beats & Eighth-Note Triplets in 1 beat)
  // strictly in Simple Meters (!isCompound) ONLY when timing is unmistakably ternary vs binary!
  interface TripletRegion {
    startSlot: number;
    totalSlots: number;
    events: QuantizedNotationEvent[];
  }
  const tripletRegions = new Map<number, TripletRegion>();
  const claimedClusterIndices = new Set<number>();
  const claimedSlots = new Set<number>();
  let nextTupletGroupId = 1;

  const tryDetectTripletWindow = (
    winStartSlot: number,
    winBeats: number,
    dur: QuantizedDuration,
    slotSplit: [number, number, number],
    maxErrBeats: number
  ) => {
    const totalSlots = slotSplit[0] + slotSplit[1] + slotSplit[2];
    if (winStartSlot + totalSlots > slotsPerMeasure) return;
    if (winStartSlot === 0 && slots[0]?.isTieContinuation) return;
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      if (claimedSlots.has(s)) return;
    }

    const winStartBeat = winStartSlot / 8;
    const winEndBeat = winStartBeat + winBeats;
    const tolEdge = winBeats * 0.045;
    const winClusterIdxs: number[] = [];
    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const ob = clusters[c].onsetBeat;
      if (ob >= winStartBeat - tolEdge && ob < winEndBeat - tolEdge) {
        // NEVER swallow glissando endpoints or tremolos into a triplet (preserves gliss/tremolo pairs cleanly!)
        if (
          clusters[c].notes.some(
            (n) => n.glissStartId !== undefined || n.glissEndId !== undefined || n.tremolo !== undefined
          )
        ) {
          return;
        }
        winClusterIdxs.push(c);
      }
    }
    // 16th-note triplets require all 3 attacks present (prevents false partial 16r-16-16 triplets in rubato playing!)
    const minClusters = dur === '16' ? 3 : 2;
    if (winClusterIdxs.length < minClusters || winClusterIdxs.length > 3) return;

    const stepBeat = winBeats / 3;
    const assigned = new Map<number, number>(); // triplet slot 0|1|2 -> cluster index
    let sumTripletErr = 0;
    let sumBinaryErr = 0;
    let hasOffBinaryTriplet = false;

    for (const cIdx of winClusterIdxs) {
      const localBeat = clusters[cIdx].onsetBeat - winStartBeat;
      const k = Math.max(0, Math.min(2, Math.round(localBeat / stepBeat)));
      if (assigned.has(k)) return; // two clusters mapped to same triplet slot -> not a clean triplet
      const tripTarget = k * stepBeat;
      const tripErr = Math.abs(localBeat - tripTarget);
      if (tripErr > maxErrBeats) return;
      // Compare against binary 16th-note grid (0.25-beat steps)
      const binErr = Math.abs(localBeat - Math.round(localBeat * 4) / 4);
      sumTripletErr += tripErr;
      sumBinaryErr += binErr;
      if (k === 1 || k === 2) hasOffBinaryTriplet = true;
      assigned.set(k, cIdx);
    }

    // Require genuine ternary advantage (binary rhythms have sumBinaryErr ≈ 0 so they NEVER false-trigger!)
    if (!hasOffBinaryTriplet || sumBinaryErr < 0.05 || sumTripletErr >= sumBinaryErr * 0.52) {
      return;
    }

    const groupId = nextTupletGroupId++;
    const regionEvents: QuantizedNotationEvent[] = [];
    let cursor = winStartSlot;
    for (let k = 0; k < 3; k++) {
      const cIdx = assigned.get(k);
      const sc = slotSplit[k];
      if (cIdx === undefined) {
        regionEvents.push({
          keys: ['b/4'],
          accidentals: [null],
          duration: dur,
          isRest: true,
          startSlot: cursor,
          slotCount: sc,
          tuplet: { groupId, numNotes: 3, notesOccupied: 2 },
        });
      } else {
        const cl = clusters[cIdx];
        const sortedNotes = Array.from(new Set(cl.notes.map((n) => n.note)))
          .sort((a, b) => a - b)
          .slice(0, 5);
        const mapped = sortedNotes.map((p) =>
          midiToVexKey(p + octaveDisplayShift, preferFlats, keySpec)
        );
        const maxVel = Math.max(...cl.notes.map((n) => n.velocity));
        const maxDurMs = Math.max(...cl.notes.map((n) => n.durationMs));
        const idealMs = stepBeat * quarterMs;
        const firstGrace = cl.notes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;
        const firstArp = cl.notes.find((n) => n.arpeggio)?.arpeggio;
        const firstOrn = cl.notes.find((n) => n.ornament);
        const firstTrem = cl.notes.find((n) => n.tremolo)?.tremolo;
        const isMarc =
          maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);
        regionEvents.push({
          keys: mapped.map((m) => m.key),
          accidentals: mapped.map((m) => m.accidental),
          duration: dur,
          isRest: false,
          startSlot: cursor,
          slotCount: sc,
          staccato: maxDurMs <= idealMs * 0.52,
          accent: !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20,
          marcato: isMarc,
          ornament: firstOrn?.ornament,
          ornamentAccidental: firstOrn?.ornamentAccidental,
          tremolo: firstTrem,
          arpeggio: firstArp,
          graceNotes: firstGrace
            ? firstGrace.map((gp) => {
                const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
                return { keys: [gm.key], accidentals: [gm.accidental] };
              })
            : undefined,
          tuplet: { groupId, numNotes: 3, notesOccupied: 2 },
        });
        claimedClusterIndices.add(cIdx);
      }
      cursor += sc;
    }

    tripletRegions.set(winStartSlot, { startSlot: winStartSlot, totalSlots, events: regionEvents });
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      claimedSlots.add(s);
    }
  };

  // Detect authentic Quintuplets (5:4) & Sextuplets (6:4) in Simple Meters (Behind Bars p. 204-209):
  // Requires ALL 5 or 6 attacks present, strict 1-to-1 subdivision fit clearly superior to binary 16th/32nd grid,
  // and zero glissando/tremolo endpoints inside so normal rapid runs never turn into false tuplets!
  const tryDetectHigherTupletWindow = (
    winStartSlot: number,
    winBeats: number,
    numNotes: 5 | 6,
    dur: QuantizedDuration,
    slotSplit: number[],
    maxErrBeats: number
  ) => {
    const totalSlots = slotSplit.reduce((a, b) => a + b, 0);
    if (winStartSlot + totalSlots > slotsPerMeasure) return;
    if (winStartSlot === 0 && slots[0]?.isTieContinuation) return;
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      if (claimedSlots.has(s)) return;
    }

    const winStartBeat = winStartSlot / 8;
    const winEndBeat = winStartBeat + winBeats;
    const tolEdge = winBeats * 0.032;
    const winClusterIdxs: number[] = [];
    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const ob = clusters[c].onsetBeat;
      if (ob >= winStartBeat - tolEdge && ob < winEndBeat - tolEdge) {
        if (
          clusters[c].notes.some(
            (n) => n.glissStartId !== undefined || n.glissEndId !== undefined || n.tremolo !== undefined
          )
        ) {
          return;
        }
        winClusterIdxs.push(c);
      }
    }
    // Strict: ALL 5 or 6 attacks must be present (no partial rest-filled quintuplets/sextuplets)
    if (winClusterIdxs.length !== numNotes) return;

    const stepBeat = winBeats / numNotes;
    const binaryDiv = dur === '16' ? 4 : 2; // 16th grid for 1-beat 5/6-tuplets; 8th grid for 2-beat 5/6-tuplets
    const assigned = new Map<number, number>();
    let sumTupletErr = 0;
    let sumBinaryErr = 0;
    let offBinaryCount = 0;

    for (const cIdx of winClusterIdxs) {
      const relB = clusters[cIdx].onsetBeat - winStartBeat;
      const slotK = Math.round(relB / stepBeat);
      if (slotK < 0 || slotK >= numNotes || assigned.has(slotK)) return;
      const tErr = Math.abs(relB - slotK * stepBeat);
      if (tErr > maxErrBeats) return;
      const binErr = Math.abs(relB - Math.round(relB * binaryDiv) / binaryDiv);
      if (binErr >= (dur === '16' ? 0.038 : 0.065)) offBinaryCount++;
      sumTupletErr += tErr;
      sumBinaryErr += binErr;
      assigned.set(slotK, cIdx);
    }

    if (assigned.size !== numNotes) return;
    if (offBinaryCount < 3) return;
    if (sumTupletErr >= sumBinaryErr * 0.48) return;

    // Verify uniform inter-onset rhythm (reject uneven rubato bursts masquerading as 5/6-tuplets)
    const stepDts: number[] = [];
    for (let k = 1; k < numNotes; k++) {
      const a = clusters[assigned.get(k - 1)!].onsetBeat;
      const b = clusters[assigned.get(k)!].onsetBeat;
      stepDts.push(b - a);
    }
    const avgDt = stepDts.reduce((a, b) => a + b, 0) / stepDts.length;
    for (const dt of stepDts) {
      if (Math.abs(dt - avgDt) > stepBeat * 0.34) return;
    }

    const groupId = nextTupletGroupId++;
    const regionEvents: QuantizedNotationEvent[] = [];
    const idealMs = stepBeat * quarterMs;
    let cursor = winStartSlot;

    for (let k = 0; k < numNotes; k++) {
      const sc = slotSplit[k];
      const cIdx = assigned.get(k)!;
      const cl = clusters[cIdx];
      const allSorted = Array.from(new Set(cl.notes.map((n) => n.note))).sort((a, b) => a - b);
      const sortedNotes =
        allSorted.length <= 4 ? allSorted : [allSorted[0], ...allSorted.slice(-3)];
      const mapped = sortedNotes.map((n) =>
        midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
      );
      const maxVel = Math.max(...cl.notes.map((n) => n.velocity));
      const maxDurMs = Math.max(...cl.notes.map((n) => n.durationMs));
      const firstArp = cl.notes.find((n) => n.arpeggio)?.arpeggio;
      const firstGrace = cl.notes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;
      const firstOrn = cl.notes.find((n) => n.ornament);
      const isMarc = maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);

      regionEvents.push({
        keys: mapped.map((m) => m.key),
        accidentals: mapped.map((m) => m.accidental),
        duration: dur,
        isRest: false,
        startSlot: cursor,
        slotCount: sc,
        staccato: maxDurMs <= idealMs * 0.48,
        accent: !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20,
        marcato: isMarc,
        ornament: firstOrn?.ornament,
        ornamentAccidental: firstOrn?.ornamentAccidental,
        arpeggio: firstArp,
        graceNotes: firstGrace
          ? firstGrace.map((gp) => {
              const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
              return { keys: [gm.key], accidentals: [gm.accidental] };
            })
          : undefined,
        tuplet: { groupId, numNotes, notesOccupied: 4 },
      });
      claimedClusterIndices.add(cIdx);
      cursor += sc;
    }

    tripletRegions.set(winStartSlot, { startSlot: winStartSlot, totalSlots, events: regionEvents });
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      claimedSlots.add(s);
    }
  };

  if (!isCompound && clusters.length >= 2) {
    // 1) Quarter-note triplets (3 quarters in 2 beats: e.g. Beat 1-2 or Beat 3-4 in 4/4)
    for (let s = 0; s + 16 <= slotsPerMeasure; s += 16) {
      tryDetectTripletWindow(s, 2.0, 'q', [5, 6, 5], 0.11);
    }
    // 2) Eighth-note triplets (3 eighths in 1 beat: Beat 1, 2, 3, 4)
    for (let s = 0; s + 8 <= slotsPerMeasure; s += 8) {
      tryDetectTripletWindow(s, 1.0, '8', [3, 2, 3], 0.085);
    }
    // 3) Eighth-note Sextuplets (6:4 in 2 beats) & Quintuplets (5:4 in 2 beats)
    for (let s = 0; s + 16 <= slotsPerMeasure; s += 16) {
      tryDetectHigherTupletWindow(s, 2.0, 6, '8', [3, 3, 2, 3, 3, 2], 0.055);
      tryDetectHigherTupletWindow(s, 2.0, 5, '8', [3, 3, 4, 3, 3], 0.055);
    }
    // 4) Sixteenth-note Sextuplets (6:4 in 1 beat) & Quintuplets (5:4 in 1 beat) BEFORE split 16th triplets
    for (let s = 0; s + 8 <= slotsPerMeasure; s += 8) {
      tryDetectHigherTupletWindow(s, 1.0, 6, '16', [2, 1, 1, 2, 1, 1], 0.038);
      tryDetectHigherTupletWindow(s, 1.0, 5, '16', [2, 2, 1, 2, 1], 0.038);
    }
    // 5) Sixteenth-note triplets (3 sixteenths in 1 eighth = 0.5 beat, strict tolerance)
    for (let s = 0; s + 4 <= slotsPerMeasure; s += 4) {
      tryDetectTripletWindow(s, 0.5, '16', [1, 2, 1], 0.048);
    }
  }

  // Step 1C: 64th-Note Dense Run Detector & Monotonic Anti-Collision Builder (Behind Bars / Dorico):
  // Slow rubato cadenzas & rapid arpeggio/scale runs (> 4 sequential attacks per 8th-note bin, or
  // sub-32nd sequential steps < 0.095 beats that would overflow/collide on the 32nd-note grid) MUST
  // upgrade to a 64th-note sub-grid (8 sub-slots per 8th bin) with monotonic non-colliding placement
  // so sequential melodic notes NEVER smash into fake dissonant minor-2nd chords!
  {
    const numEighthBins = Math.floor(slotsPerMeasure / 4);
    const binClusters64: number[][] = Array.from({ length: numEighthBins }, () => []);
    const binBlocked64: boolean[] = Array.from({ length: numEighthBins }, (_, b) => {
      if (b === 0 && slots[0]?.isTieContinuation) return true;
      for (let s = b * 4; s < b * 4 + 4; s++) {
        if (claimedSlots.has(s)) return true;
      }
      return false;
    });

    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const rawSub = Math.max(0, Math.min(slotsPerMeasure * 2 - 1, Math.round(clusters[c].onsetBeat * 16)));
      const b = Math.floor(rawSub / 8);
      if (b < 0 || b >= numEighthBins) continue;
      if (
        clusters[c].notes.some(
          (n) =>
            n.glissStartId !== undefined ||
            n.glissEndId !== undefined ||
            n.tremolo !== undefined ||
            n.ornament !== undefined
        )
      ) {
        binBlocked64[b] = true;
      }
      binClusters64[b].push(c);
    }

    const active64Bins = new Set<number>();
    for (let b = 0; b < numEighthBins; b++) {
      if (binBlocked64[b]) continue;
      const idxs = binClusters64[b];
      if (idxs.length >= 5) {
        // Pigeonhole guarantee: >= 5 distinct sequential attacks cannot fit in 4 thirty-second slots!
        active64Bins.add(b);
        continue;
      }
      if (idxs.length >= 3) {
        let hasSub32NewPitchStep = false;
        let has32Collision = false;
        const seen32 = new Set<number>();
        for (let k = 0; k < idxs.length; k++) {
          const cur = clusters[idxs[k]];
          const s32 = Math.round(cur.onsetBeat * 8);
          if (seen32.has(s32)) has32Collision = true;
          seen32.add(s32);
          if (k > 0) {
            const prev = clusters[idxs[k - 1]];
            const dtB = cur.onsetBeat - prev.onsetBeat;
            const hasDiffPitch = cur.notes.some((n) => !prev.notes.some((pn) => pn.note === n.note));
            if (dtB < 0.095 && hasDiffPitch) {
              hasSub32NewPitchStep = true;
            }
          }
        }
        if (hasSub32NewPitchStep && (idxs.length >= 4 || has32Collision)) {
          active64Bins.add(b);
        }
      }
    }

    // Helper: split a span inside a 64th sub-grid cleanly along 8th (8), 16th (4), 32nd (2) boundaries
    const pick64Duration = (
      subIdx: number,
      spanSubs: number,
      isRest: boolean
    ): { dur: QuantizedDuration; subs: number } => {
      const posInEighth = subIdx % 8;
      const availInEighth = Math.min(spanSubs, 8 - posInEighth);
      if (posInEighth === 0) {
        if (availInEighth === 8) return { dur: '8', subs: 8 };
        if (availInEighth >= 6) return { dur: '16d', subs: 6 };
        if (availInEighth >= 4) return { dur: '16', subs: 4 };
        if (availInEighth === 3 && !isRest) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      if (posInEighth === 4) {
        if (availInEighth === 4) return { dur: '16', subs: 4 };
        if (availInEighth === 3 && !isRest) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      if (posInEighth % 2 === 0) {
        const capped = Math.min(availInEighth, 4 - (posInEighth % 4));
        if (capped >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      // Clean syncopated `64 + 32d` / `64 + 32 + 64` inside a 16th group instead of awkward `64 ~ 64` micro-ties!
      if (!isRest && (posInEighth === 1 || posInEighth === 5)) {
        if (availInEighth === 3) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
      }
      return { dur: '64', subs: 1 };
    };

    // Group adjacent active64Bins into contiguous regions so rapid runs flow smoothly across 8th boundaries
    let b = 0;
    while (b < numEighthBins) {
      if (!active64Bins.has(b)) {
        b++;
        continue;
      }
      const runStartBin = b;
      while (b + 1 < numEighthBins && active64Bins.has(b + 1)) {
        b++;
      }
      const runEndBin = b;
      b++;

      const runStartSlot = runStartBin * 4;
      const runTotalSlots = (runEndBin - runStartBin + 1) * 4;
      const totalSubSlots = runTotalSlots * 2;
      const runStartBeat = runStartSlot / 8;

      const runClusterIdxs: number[] = [];
      for (let rb = runStartBin; rb <= runEndBin; rb++) {
        runClusterIdxs.push(...binClusters64[rb]);
      }
      runClusterIdxs.sort((a, cIdx) => clusters[a].onsetBeat - clusters[cIdx].onsetBeat);

      // Monotonic non-colliding placement with back-shift compaction -> 0 fake chords!
      const subClusters: (number[] | null)[] = Array.from({ length: totalSubSlots }, () => null);
      let lastSub = -1;
      for (const cIdx of runClusterIdxs) {
        const rawSub = (clusters[cIdx].onsetBeat - runStartBeat) * 16;
        let target = Math.max(0, Math.min(totalSubSlots - 1, Math.round(rawSub)));
        if (target <= lastSub) {
          if (lastSub + 1 < totalSubSlots) {
            target = lastSub + 1;
          } else {
            // Back-shift compaction: pull the packed suffix left by 1 into the nearest free gap
            let freeIdx = -1;
            for (let k = totalSubSlots - 1; k >= 0; k--) {
              if (subClusters[k] === null) {
                freeIdx = k;
                break;
              }
            }
            if (freeIdx >= 0) {
              for (let k = freeIdx; k < totalSubSlots - 1; k++) {
                subClusters[k] = subClusters[k + 1];
              }
              subClusters[totalSubSlots - 1] = null;
              target = totalSubSlots - 1;
            } else {
              // Extreme > 16 notes/beat burst: fallback to last sub-slot
              target = totalSubSlots - 1;
            }
          }
        }
        if (subClusters[target] === null) {
          subClusters[target] = [cIdx];
          lastSub = target;
        } else {
          subClusters[target]!.push(cIdx);
        }
      }

      // Snap slightly late 8th-boundary 64th entries (`8*k + 1` with empty `8*k`, rawOffset <= 1.35 subs)
      // cleanly onto `8*k` so arpeggios start squarely on the 8th beat without leading `64r` or `~ 64` overhang ties!
      for (let edge = 0; edge < totalSubSlots; edge += 8) {
        if (
          subClusters[edge] === null &&
          edge + 1 < totalSubSlots &&
          subClusters[edge + 1] !== null &&
          (edge === 0 || subClusters[edge - 1] === null)
        ) {
          const edgeC = clusters[subClusters[edge + 1]![0]];
          const edgeRawSub = (edgeC.onsetBeat - (runStartBeat + (edge / 8) * 0.5)) * 16;
          if (edgeRawSub <= 1.35) {
            subClusters[edge] = subClusters[edge + 1];
            subClusters[edge + 1] = null;
          }
        }
      }

      const regionEvents: QuantizedNotationEvent[] = [];
      let subIdx = 0;
      const sixtyFourthMs = thirtySecondMs * 0.5;
      while (subIdx < totalSubSlots) {
        const bucket = subClusters[subIdx];
        if (!bucket || bucket.length === 0) {
          let emptySubs = 0;
          while (subIdx + emptySubs < totalSubSlots && !subClusters[subIdx + emptySubs]) {
            emptySubs++;
          }
          const { dur, subs } = pick64Duration(subIdx, emptySubs, true);
          regionEvents.push({
            keys: ['b/4'],
            accidentals: [null],
            duration: dur,
            isRest: true,
            startSlot: runStartSlot + subIdx / 2,
            slotCount: subs / 2,
          });
          subIdx += subs;
        } else {
          let freeSubUntil = 1;
          while (subIdx + freeSubUntil < totalSubSlots && !subClusters[subIdx + freeSubUntil]) {
            freeSubUntil++;
          }

          const bucketNotes = bucket.flatMap((cIdx) => clusters[cIdx].notes);
          const allSorted = Array.from(new Set(bucketNotes.map((n) => n.note))).sort((a, z) => a - z);
          const sortedNotes =
            allSorted.length <= 5 ? allSorted : [allSorted[0], ...allSorted.slice(-4)];
          const mapped = sortedNotes.map((n) =>
            midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
          );
          const maxVel = Math.max(...bucketNotes.map((n) => n.velocity));
          const maxRawDurMs = Math.max(...bucketNotes.map((n) => n.durationMs));
          const anyPedaled = bucketNotes.some((n) => getPedalHoldEndMs(n) !== null);
          const firstArp = bucketNotes.find((n) => n.arpeggio)?.arpeggio;
          const firstGrace = bucketNotes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;

          // Keep flowing cadenza/run legato without ugly `64r`/`32r` micro-rests between consecutive notes!
          let remainingSubs = freeSubUntil;
          if (
            freeSubUntil >= 4 &&
            !anyPedaled &&
            maxRawDurMs < freeSubUntil * sixtyFourthMs * 0.45
          ) {
            const rawSubs = Math.max(1, Math.round(maxRawDurMs / Math.max(1, sixtyFourthMs)));
            remainingSubs = Math.min(freeSubUntil, Math.max(2, rawSubs));
          }

          const isMarc = maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);
          const isAcc = !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20;
          const mappedGraces = firstGrace
            ? firstGrace.map((gp) => {
                const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
                return { keys: [gm.key], accidentals: [gm.accidental] };
              })
            : undefined;

          let isFirstChunk = true;
          while (remainingSubs > 0 && subIdx < totalSubSlots) {
            const { dur, subs } = pick64Duration(subIdx, remainingSubs, false);
            const leftover = remainingSubs - subs;
            regionEvents.push({
              keys: mapped.map((m) => m.key),
              accidentals: mapped.map((m) => m.accidental),
              duration: dur,
              isRest: false,
              startSlot: runStartSlot + subIdx / 2,
              slotCount: subs / 2,
              tieToNext: leftover > 0,
              tieFromPrev: !isFirstChunk,
              accent: isFirstChunk && isAcc ? true : undefined,
              marcato: isFirstChunk && isMarc ? true : undefined,
              arpeggio: isFirstChunk ? firstArp : undefined,
              graceNotes: isFirstChunk ? mappedGraces : undefined,
            });
            subIdx += subs;
            remainingSubs -= subs;
            isFirstChunk = false;
          }
        }
      }

      for (const cIdx of runClusterIdxs) {
        claimedClusterIndices.add(cIdx);
      }
      tripletRegions.set(runStartSlot, {
        startSlot: runStartSlot,
        totalSlots: runTotalSlots,
        events: regionEvents,
      });
      for (let s = runStartSlot; s < runStartSlot + runTotalSlots; s++) {
        claimedSlots.add(s);
      }
    }
  }

  const remainingClusters = clusters.filter((_, idx) => !claimedClusterIndices.has(idx));

  // Step 2: Strict Adaptive Per-Eighth-Note 32nd-Note Detection (Behind Bars / Dorico style):
  // Normal passages snap cleanly to the 16th grid (even 32nd slots);
  // 32nd-note (เขบ็ดสามชั้น) resolution ONLY unlocks for genuine 32nd passages — NEVER for a single rushed pair!
  // Criteria:
  //   A) >= 3 distinct attacks inside one 8th-note bin (unmistakable 32nd burst), OR
  //   B) >= 4 consecutive rapid attacks (>= 3 consecutive steps < 0.185 beats) spanning adjacent bins, OR
  //   C) Crisp dotted-16th + 32nd (16d + 32) figure cleanly framed by 8th boundaries with short 32nd duration.
  const active32Bins = new Set<number>();
  const binClusterIdxs = new Map<number, number[]>();
  const clusterBins: number[] = [];
  for (let c = 0; c < remainingClusters.length; c++) {
    const raw32 = remainingClusters[c].onsetBeat * 8;
    const bin = Math.floor(Math.max(0, Math.round(raw32)) / 4);
    clusterBins.push(bin);
    const list = binClusterIdxs.get(bin);
    if (list) list.push(c);
    else binClusterIdxs.set(bin, [c]);
  }
  for (const [bin, idxs] of binClusterIdxs.entries()) {
    if (idxs.length >= 3) {
      // Require at least ONE genuine 32nd-speed step (< 0.178 beats = 71% of a 16th) inside the bin
      // so three slightly rushed 16th notes (0.19-0.23 beats apart) NEVER shatter into `32 + 32r + 32 + 32`!
      let hasFast32Step = false;
      for (let k = 1; k < idxs.length; k++) {
        const dtBeats =
          remainingClusters[idxs[k]].onsetBeat - remainingClusters[idxs[k - 1]].onsetBeat;
        if (dtBeats < 0.25 * 0.71) {
          hasFast32Step = true;
          break;
        }
      }
      if (hasFast32Step) {
        active32Bins.add(bin);
      }
    }
  }

  // B) Continuous rapid 32nd run (>= 4 attacks in a row with dtBeats < 0.185)
  let runStart = 0;
  for (let c = 1; c <= remainingClusters.length; c++) {
    const isRapidStep =
      c < remainingClusters.length &&
      remainingClusters[c].onsetBeat - remainingClusters[c - 1].onsetBeat < 0.25 * 0.74;
    if (!isRapidStep) {
      const runLen = c - runStart;
      if (runLen >= 4) {
        for (let k = runStart; k < c; k++) {
          active32Bins.add(clusterBins[k]);
        }
      }
      runStart = c;
    }
  }

  // C) Crisp 16d + 32 figure: slot 0 -> slot 3 (short 32nd <= 0.22 beat) -> next 8th slot 4
  for (let c = 1; c < remainingClusters.length - 1; c++) {
    const raw32 = remainingClusters[c].onsetBeat * 8;
    const bin = clusterBins[c];
    const targetSlot = bin * 4 + 3;
    if (Math.abs(raw32 - targetSlot) <= 0.13) {
      const prevRaw32 = remainingClusters[c - 1].onsetBeat * 8;
      const nextRaw32 = remainingClusters[c + 1].onsetBeat * 8;
      const maxClusterDurBeats = Math.max(...remainingClusters[c].notes.map(getNoteDurBeats));
      if (
        Math.abs(prevRaw32 - bin * 4) <= 0.18 &&
        Math.abs(nextRaw32 - (bin + 1) * 4) <= 0.18 &&
        maxClusterDurBeats <= 0.22
      ) {
        active32Bins.add(bin);
      }
    }
  }

  const placeIntoSlot = (
    slot: number,
    n: AnnotatedMidiNote,
    durSlots: number,
    isPedaled = false
  ) => {
    if (claimedSlots.has(slot)) return;
    const existing = slots[slot];
    if (!existing || existing.isTieContinuation) {
      slots[slot] = {
        notes: [n.note],
        durationSlots: durSlots,
        rawDurationMs: n.durationMs,
        maxVelocity: n.velocity,
        isPedaled,
        isTieContinuation: false,
        arpeggio: n.arpeggio,
        ornament: n.ornament,
        ornamentAccidental: n.ornamentAccidental,
        tremolo: n.tremolo,
        tremoloPairId: n.tremoloPairId,
        tremoloPairRole: n.tremoloPairRole,
        graceNotes: n.graceNotes,
        glissStartId: n.glissStartId,
        glissStartNote: n.glissStartId ? n.note : undefined,
        glissEndId: n.glissEndId,
        glissEndNote: n.glissEndId ? n.note : undefined,
      };
    } else if (!existing.notes.includes(n.note)) {
      existing.notes.push(n.note);
      existing.durationSlots = Math.max(existing.durationSlots, durSlots);
      existing.rawDurationMs = Math.max(existing.rawDurationMs, n.durationMs);
      existing.maxVelocity = Math.max(existing.maxVelocity, n.velocity);
      if (isPedaled) existing.isPedaled = true;
      if (n.arpeggio && !existing.arpeggio) existing.arpeggio = n.arpeggio;
      if (n.ornament && !existing.ornament) {
        existing.ornament = n.ornament;
        existing.ornamentAccidental = n.ornamentAccidental;
      }
      if (n.tremolo && !existing.tremolo) existing.tremolo = n.tremolo;
      if (n.tremoloPairId && !existing.tremoloPairId) {
        existing.tremoloPairId = n.tremoloPairId;
        existing.tremoloPairRole = n.tremoloPairRole;
      }
      if (n.graceNotes && !existing.graceNotes) existing.graceNotes = n.graceNotes;
      if (n.glissStartId && !existing.glissStartId) {
        existing.glissStartId = n.glissStartId;
        existing.glissStartNote = n.note;
      }
      if (n.glissEndId && !existing.glissEndId) {
        existing.glissEndId = n.glissEndId;
        existing.glissEndNote = n.note;
      }
    }
  };

  const slotOriginOnsetMs: (number | null)[] = Array.from({ length: slotsPerMeasure }, () => null);
  const slotOriginBeat: (number | null)[] = Array.from({ length: slotsPerMeasure }, () => null);
  for (let ci = 0; ci < remainingClusters.length; ci++) {
    const cluster = remainingClusters[ci];
    const raw32 = cluster.onsetBeat * 8;
    const bin = Math.floor(Math.max(0, Math.round(raw32)) / 4);
    const use32 = active32Bins.has(bin);

    let slot: number;
    let placedAs32 = use32;
    let forceSingle32Slot = false;
    if (use32) {
      slot = Math.min(slotsPerMeasure - 1, Math.max(0, Math.round(raw32)));
      // Clamp away from claimed 64th/tuplet regions so boundary notes (e.g. A5 right before a 64th cascade) never drop!
      if (claimedSlots.has(slot)) {
        if (slot - 1 >= 0 && !claimedSlots.has(slot - 1)) {
          slot = slot - 1;
        } else if (slot + 1 < slotsPerMeasure && !claimedSlots.has(slot + 1)) {
          slot = slot + 1;
        }
      }
      // Preserve sequential 32nd-note attacks in fast rubato runs (never smash onto an already occupied 32nd slot)
      if (slots[slot] && !slots[slot]!.isTieContinuation) {
        if (
          slot + 1 < slotsPerMeasure &&
          !claimedSlots.has(slot + 1) &&
          (!slots[slot + 1] || slots[slot + 1]!.isTieContinuation)
        ) {
          slot = slot + 1;
        } else if (
          slot - 1 >= 0 &&
          !claimedSlots.has(slot - 1) &&
          (!slots[slot - 1] || slots[slot - 1]!.isTieContinuation)
        ) {
          // Shift the earlier occupied slot back by 1 into the free 32nd slot to preserve strict sequential order!
          slots[slot - 1] = slots[slot];
          slotOriginOnsetMs[slot - 1] = slotOriginOnsetMs[slot];
          slotOriginBeat[slot - 1] = slotOriginBeat[slot];
          slots[slot] = null;
          slotOriginOnsetMs[slot] = null;
          slotOriginBeat[slot] = null;
        }
      }
    } else {
      slot = Math.min(slotsPerMeasure - 2, Math.max(0, Math.round(cluster.onsetBeat * 4) * 2));
      if (claimedSlots.has(slot)) {
        if (slot - 1 >= 0 && !claimedSlots.has(slot - 1)) {
          slot = slot - 1;
          placedAs32 = true;
          active32Bins.add(Math.floor(slot / 4));
        } else if (slot + 2 < slotsPerMeasure && !claimedSlots.has(slot + 2)) {
          slot = slot + 2;
        }
      }
      const existingAt16 = slots[slot];
      if (existingAt16 && !existingAt16.isTieContinuation) {
        const hasNewPitch = cluster.notes.some((n) => !existingAt16.notes.includes(n.note));
        const prevOnsetMs = slotOriginOnsetMs[slot];
        const prevBeat = slotOriginBeat[slot];
        const dtBeats = prevBeat !== null ? cluster.onsetBeat - prevBeat : 0;
        const isSequentialGap =
          prevOnsetMs !== null &&
          cluster.onsetMs - prevOnsetMs >= Math.min(55, thirtySecondMs * 0.6);

        let resolvedOn16Grid = false;
        // Priority 1: For 16th-scale sequential gaps (dtBeats >= 0.14, e.g. G3 -> F#3 bass walkdown),
        // resolve onto an adjacent free 16th slot (slot-2 or slot+2) instead of inventing fake 32nd beams!
        if (hasNewPitch && isSequentialGap && dtBeats >= 0.14 && slot % 2 === 0) {
          if (
            slot >= 2 &&
            !claimedSlots.has(slot - 2) &&
            (!slots[slot - 2] || slots[slot - 2]!.isTieContinuation) &&
            prevBeat !== null &&
            prevBeat * 4 < slot / 2
          ) {
            slots[slot - 2] = existingAt16;
            slotOriginOnsetMs[slot - 2] = prevOnsetMs;
            slotOriginBeat[slot - 2] = prevBeat;
            slots[slot] = null;
            slotOriginOnsetMs[slot] = null;
            slotOriginBeat[slot] = null;
            resolvedOn16Grid = true;
          } else if (
            slot + 2 < slotsPerMeasure &&
            !claimedSlots.has(slot + 2) &&
            (!slots[slot + 2] || slots[slot + 2]!.isTieContinuation) &&
            cluster.onsetBeat * 4 > slot / 2
          ) {
            slot = slot + 2;
            resolvedOn16Grid = true;
          }
        }

        // Priority 2: For genuine 32nd-scale pickup pairs (e.g. A3 -> Bb3, 86ms apart),
        // place cleanly at slot + 1 (`32 + 32`) so they NEVER smash into a fake minor-2nd chord!
        if (
          !resolvedOn16Grid &&
          slot + 1 < slotsPerMeasure &&
          !claimedSlots.has(slot + 1) &&
          (!slots[slot + 1] || slots[slot + 1]!.isTieContinuation)
        ) {
          const clusterMaxDurMs = Math.max(...cluster.notes.map((n) => n.durationMs));
          const clusterMaxDurBeats = Math.max(...cluster.notes.map(getNoteDurBeats));
          const isShortSequential =
            existingAt16.rawDurationMs <= sixteenthMs * 1.25 ||
            clusterMaxDurMs <= sixteenthMs * 1.25;
          const nextCluster = remainingClusters[ci + 1];
          const nextClusterSlot16 = nextCluster
            ? Math.min(slotsPerMeasure - 2, Math.max(0, Math.round(nextCluster.onsetBeat * 4) * 2))
            : slotsPerMeasure;
          const endsCleanlyOnOddSlot =
            clusterMaxDurBeats <= 0.22 ||
            slot + 2 >= slotsPerMeasure ||
            nextClusterSlot16 <= slot + 2;

          if (hasNewPitch && isSequentialGap && isShortSequential && endsCleanlyOnOddSlot) {
            slot = slot + 1;
            placedAs32 = true;
            forceSingle32Slot = true;
            active32Bins.add(Math.floor((slot - 1) / 4));
          }
        }
      }
    }

    if (slotOriginOnsetMs[slot] === null) {
      slotOriginOnsetMs[slot] = cluster.onsetMs;
      slotOriginBeat[slot] = cluster.onsetBeat;
    }
    for (const n of cluster.notes) {
      const { durBeats, isPedaled } = getMusicalDurBeats(n);
      const durSlots = forceSingle32Slot
        ? 1
        : placedAs32
          ? Math.max(1, Math.round(durBeats * 8))
          : Math.max(2, Math.round(durBeats * 4) * 2);
      placeIntoSlot(slot, n, durSlots, isPedaled);
    }
  }

  // Rule (Behind Bars p. 160): Completely empty bar in ANY time signature -> single centered Whole-Bar Rest!
  const hasAnyNote =
    tripletRegions.size > 0 || slots.some((s) => s !== null && s.notes.length > 0);
  if (!hasAnyNote) {
    return {
      events: [
        {
          keys: ['b/4'],
          accidentals: [null],
          duration: 'w',
          isRest: true,
          isWholeBarRest: true,
          startSlot: 0,
          slotCount: slotsPerMeasure,
        },
      ],
      nextCarryNotes: [],
      nextCarrySlots: 0,
      eventVelocities: [null],
    };
  }

  const events: QuantizedNotationEvent[] = [];
  const eventVelocities: (number | null)[] = [];
  const eventMeta: ({ topMidi: number; rawDurMs: number; keyCount: number } | null)[] = [];
  let idx = 0;
  let nextCarryNotes: number[] = [];
  let nextCarrySlots = 0;
  const beatSize = isCompound ? 12 : 8;

  while (idx < slotsPerMeasure) {
    // Emit pre-built Triplet / Quintuplet / Sextuplet region cleanly when cursor reaches it
    const tripRegion = tripletRegions.get(idx);
    if (tripRegion) {
      events.push(...tripRegion.events);
      for (const te of tripRegion.events) {
        eventVelocities.push(te.isRest ? null : measureAvgVel);
        eventMeta.push(null);
      }
      idx += tripRegion.totalSlots;
      continue;
    }

    const group = slots[idx];

    if (!group || group.notes.length === 0) {
      let emptyLen = 0;
      while (
        idx + emptyLen < slotsPerMeasure &&
        !claimedSlots.has(idx + emptyLen) &&
        (!slots[idx + emptyLen] || slots[idx + emptyLen]!.notes.length === 0)
      ) {
        emptyLen++;
      }

      // Snap partial rests strictly to beat boundaries (never obscure beat starts)
      const nextBeat = Math.min(slotsPerMeasure, Math.floor(idx / beatSize) * beatSize + beatSize);
      const restSpan = idx % beatSize === 0 ? emptyLen : Math.min(emptyLen, nextBeat - idx);
      const { dur, step } = pickDurationForSpan(idx, restSpan, slotsPerMeasure, true, isCompound);

      events.push({
        keys: ['b/4'],
        accidentals: [null],
        duration: dur,
        isRest: true,
        startSlot: idx,
        slotCount: step,
      });
      eventVelocities.push(null);
      eventMeta.push(null);
      idx += step;
    } else {
      let freeUntil = 1;
      while (
        idx + freeUntil < slotsPerMeasure &&
        !claimedSlots.has(idx + freeUntil) &&
        (!slots[idx + freeUntil] || slots[idx + freeUntil]!.notes.length === 0)
      ) {
        freeUntil++;
      }

      const allSorted = [...group.notes].sort((a, b) => a - b);
      const maxChordNotes = group.arpeggio ? 6 : 5;
      // Preserve BOTH lowest bass tone and highest melody tone when pruning dense chords
      const sortedNotes =
        allSorted.length <= maxChordNotes
          ? allSorted
          : [allSorted[0], ...allSorted.slice(-(maxChordNotes - 1))];
      const mapped = sortedNotes.map((n) =>
        midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
      );
      const in32Bin = active32Bins.has(Math.floor(idx / 4));

      // Staccato / Staccatissimo Eighth-Note Promotion (Behind Bars — ONLY in non-32nd, UNPEDALED passages
      // with physically short acoustic duration <= 220ms; never mark 350-500ms slow-rubato notes staccato!)
      let effDurationSlots = group.durationSlots;
      let isStaccato = false;
      let isStaccatissimo = false;
      const canMarkStaccato =
        !in32Bin &&
        !group.isTieContinuation &&
        !group.isPedaled &&
        !group.ornament &&
        !group.tremolo &&
        group.rawDurationMs <= 220;
      if (
        canMarkStaccato &&
        idx % 4 === 0 &&
        freeUntil >= 4 &&
        effDurationSlots === 2 &&
        group.rawDurationMs <= sixteenthMs * 1.35
      ) {
        effDurationSlots = 4;
        if (group.rawDurationMs <= 55 && group.maxVelocity >= 72) {
          isStaccatissimo = true;
        } else {
          isStaccato = true;
        }
      } else if (
        canMarkStaccato &&
        effDurationSlots >= 4 &&
        effDurationSlots <= 8 &&
        group.rawDurationMs <= effDurationSlots * thirtySecondMs * 0.52
      ) {
        if (
          group.rawDurationMs <= 55 &&
          group.rawDurationMs <= effDurationSlots * thirtySecondMs * 0.28 &&
          group.maxVelocity >= 72
        ) {
          isStaccatissimo = true;
        } else {
          isStaccato = true;
        }
      }

      const isMarcato =
        !group.isTieContinuation &&
        group.maxVelocity >= 114 &&
        (group.maxVelocity >= measureAvgVel + 22 || group.maxVelocity >= 118);
      const isAccent =
        !isMarcato &&
        !group.isTieContinuation &&
        group.maxVelocity >= 96 &&
        group.maxVelocity >= measureAvgVel + 20;

      const groupStartIdx = idx;
      const reachesBarEnd = groupStartIdx + freeUntil === slotsPerMeasure;
      let remaining = Math.min(freeUntil, effDurationSlots);

      // Behind Bars Engraving Cleanup: Eliminate phantom micro-ties caused by warm human finger-lift / pedal tail!
      if (!in32Bin && remaining < freeUntil) {
        const endSlot = groupStartIdx + remaining;
        const overhangPastBeat = endSlot % beatSize;
        if (overhangPastBeat > 0 && overhangPastBeat <= 2 && remaining > overhangPastBeat) {
          remaining -= overhangPastBeat;
          effDurationSlots = remaining;
        } else if (
          overhangPastBeat === beatSize - 2 &&
          remaining >= beatSize + 4 &&
          remaining + 2 <= freeUntil
        ) {
          remaining += 2;
          effDurationSlots = remaining;
        }
      }
      // Close microscopic 1-slot (32nd) legato/re-strike gap before the next note (e.g. `32 + 32 + [32 + 32r] -> 32 + 32 + 16`)
      // when the note actually holds >= 60% of the full gap (piano key re-strike release time, NOT a real rest!).
      if (
        in32Bin &&
        !group.isTieContinuation &&
        freeUntil >= 2 &&
        freeUntil <= 4 &&
        remaining === freeUntil - 1 &&
        group.rawDurationMs >= freeUntil * thirtySecondMs * 0.6
      ) {
        remaining = freeUntil;
        effDurationSlots = Math.max(effDurationSlots, freeUntil);
      }
      // Universal Zero-32nd-Overhang Rule: NEVER split a chord/note into a microscopic `16 ~ 32`, `8 ~ 32`, or `q ~ 32`
      // tail crossing an 8th-note boundary by just 1 thirty-second slot!
      // Guard: never chop a genuinely sustained 2-slot singing note (e.g. 600ms F#6) down to `32 + 32r`!
      {
        const endSlotAfterClean = groupStartIdx + remaining;
        const crossesEighth =
          Math.floor(groupStartIdx / 4) < Math.floor((endSlotAfterClean - 1) / 4);
        const wouldChopLongNoteTo32 =
          remaining === 2 &&
          (group.isPedaled || group.rawDurationMs >= thirtySecondMs * 1.6);
        if (
          crossesEighth &&
          endSlotAfterClean % 4 === 1 &&
          remaining >= 2 &&
          !wouldChopLongNoteTo32
        ) {
          remaining -= 1;
          effDurationSlots = remaining;
        }
      }

      // Expressive Tenuto (—): genuinely leaned-into isolated warm weight clearly emphasized above bar average
      const isTenuto =
        !isStaccato &&
        !isStaccatissimo &&
        !isAccent &&
        !isMarcato &&
        !in32Bin &&
        !group.isTieContinuation &&
        !group.ornament &&
        !group.tremolo &&
        remaining >= 4 &&
        remaining <= 8 &&
        sortedNotes.length >= 2 &&
        group.maxVelocity >= 90 &&
        group.maxVelocity >= measureAvgVel + 10 &&
        group.rawDurationMs >= remaining * thirtySecondMs * 0.88 &&
        group.rawDurationMs <= remaining * thirtySecondMs * 1.15;

      const mappedGraces = group.graceNotes
        ? group.graceNotes.map((gp) => {
            const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
            return { keys: [gm.key], accidentals: [gm.accidental] };
          })
        : undefined;

      let isFirstChunk = true;
      const endsBeforeNextNote = groupStartIdx + remaining < groupStartIdx + freeUntil;

      // Split cleanly across beats / invisible barline / barlines with explicit ties ONLY where musically required
      while (remaining > 0 && idx < slotsPerMeasure) {
        const isTiedChunk = isFirstChunk ? Boolean(group.isTieContinuation) : true;
        // Behind Bars p. 226: Split whole-bar stem tremolos into two tied half notes so `//` / `///` always sit crisply on stems!
        const chunkCap =
          group.tremolo && !group.tremoloPairId && remaining >= 32 && idx === 0 ? 16 : remaining;
        const { dur, step } = pickDurationForSpan(
          idx,
          chunkCap,
          slotsPerMeasure,
          false,
          isCompound,
          isTiedChunk,
          endsBeforeNextNote
        );
        const leftoverInMeasure = remaining - step;
        const carryOverAmt = effDurationSlots - freeUntil;
        const crossesBar =
          !isFinalMeasure &&
          !group.tremoloPairId &&
          idx + step >= slotsPerMeasure &&
          reachesBarEnd &&
          carryOverAmt >= 4;

        // Cue-Size Ornamental / Ghost Fill Note (Behind Bars p. 574):
        // Whisper-soft rapid ornamental 16th/32nd fill clearly softer than the measure's main voice.
        // Never randomly shrink a single bounce hit inside a continuous same-pitch repeated-note ostinato!
        const topPitch = sortedNotes[sortedNotes.length - 1];
        let isRepeatedSamePitch = false;
        if (step <= 2 && group.maxVelocity > 44) {
          for (let s = Math.max(0, groupStartIdx - 4); s < groupStartIdx; s++) {
            const prevS = slots[s];
            if (prevS && prevS.notes.length > 0 && prevS.notes.includes(topPitch)) {
              isRepeatedSamePitch = true;
              break;
            }
          }
          if (!isRepeatedSamePitch) {
            for (let s = groupStartIdx + 1; s <= Math.min(slotsPerMeasure - 1, groupStartIdx + 4); s++) {
              const nextS = slots[s];
              if (nextS && nextS.notes.length > 0 && nextS.notes.includes(topPitch)) {
                isRepeatedSamePitch = true;
                break;
              }
            }
          }
        }
        const isCueNote =
          isFirstChunk &&
          !group.isTieContinuation &&
          !isRepeatedSamePitch &&
          !isAccent &&
          !isMarcato &&
          !group.ornament &&
          !group.tremolo &&
          !group.arpeggio &&
          !mappedGraces &&
          leftoverInMeasure === 0 &&
          !crossesBar &&
          step <= 2 &&
          group.maxVelocity > 0 &&
          group.maxVelocity <= 62 &&
          group.maxVelocity <= measureAvgVel - 14;

        const isFinalBarFermata =
          isFinalMeasure &&
          reachesBarEnd &&
          leftoverInMeasure === 0 &&
          !crossesBar &&
          step >= 8 &&
          group.rawDurationMs >= step * thirtySecondMs * 1.35;
        const isTempoDipFermata =
          tempoFermata &&
          isFirstChunk &&
          !group.isTieContinuation &&
          remaining >= 8 &&
          group.rawDurationMs >= remaining * thirtySecondMs * 0.9;

        events.push({
          keys: mapped.map((m) => m.key),
          accidentals: mapped.map((m) => m.accidental),
          duration: dur,
          isRest: false,
          isCue: isCueNote || undefined,
          startSlot: idx,
          slotCount: step,
          tieFromPrev: isFirstChunk ? group.isTieContinuation : true,
          tieToNext: leftoverInMeasure > 0 || crossesBar,
          staccato:
            isFirstChunk &&
            isStaccato &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar &&
            step <= 8,
          staccatissimo:
            isFirstChunk &&
            isStaccatissimo &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar &&
            step <= 8,
          tenuto:
            isFirstChunk &&
            isTenuto &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar,
          accent: isFirstChunk && isAccent && !group.isTieContinuation,
          marcato: isFirstChunk && isMarcato && !group.isTieContinuation,
          fermata: isFinalBarFermata || isTempoDipFermata,
          ornament: isFirstChunk ? group.ornament : undefined,
          ornamentAccidental: isFirstChunk ? group.ornamentAccidental : undefined,
          tremolo: group.tremolo,
          tremoloPairId: isFirstChunk ? group.tremoloPairId : undefined,
          tremoloPairRole: isFirstChunk ? group.tremoloPairRole : undefined,
          arpeggio: isFirstChunk ? group.arpeggio : undefined,
          graceNotes: isFirstChunk ? mappedGraces : undefined,
          glissStartId: leftoverInMeasure === 0 ? group.glissStartId : undefined,
          glissStartKey:
            leftoverInMeasure === 0 && group.glissStartNote !== undefined
              ? midiToVexKey(group.glissStartNote + octaveDisplayShift, preferFlats, keySpec).key
              : undefined,
          glissEndId: isFirstChunk ? group.glissEndId : undefined,
          glissEndKey:
            isFirstChunk && group.glissEndNote !== undefined
              ? midiToVexKey(group.glissEndNote + octaveDisplayShift, preferFlats, keySpec).key
              : undefined,
        });
        eventVelocities.push(isFirstChunk && !group.isTieContinuation ? group.maxVelocity : null);
        eventMeta.push(
          isFirstChunk && !group.isTieContinuation
            ? {
                topMidi: sortedNotes[sortedNotes.length - 1],
                rawDurMs: group.rawDurationMs,
                keyCount: sortedNotes.length,
              }
            : null
        );

        if (crossesBar) {
          nextCarryNotes = sortedNotes;
          const cleanCarry = Math.max(4, Math.round(carryOverAmt / 4) * 4);
          nextCarrySlots = Math.min(slotsPerMeasure, cleanCarry);
        }

        idx += step;
        remaining -= step;
        isFirstChunk = false;
      }
    }
  }

  // Behind Bars p. 224-228 Engraving Invariants for Tremolos:
  // 1) `//` (16th-note tremolo) MUST sit on quarter note or longer (`slotCount >= 8`, never 8th/16th/32nd).
  // 2) `///` (32nd-note tremolo) MUST sit on eighth note or longer (`slotCount >= 4`, never 16th/32nd).
  // 3) Paired 2-note fingered tremolos (`start` + `end`) MUST be adjacent within the same measure;
  //    any orphaned half cleanly strips its broken pair metadata.
  for (const ev of events) {
    if (!ev.tremolo) continue;
    const minSlots = ev.tremolo === 2 ? 8 : 4;
    if (ev.isRest || ev.slotCount < minSlots) {
      delete ev.tremolo;
      delete ev.tremoloPairId;
      delete ev.tremoloPairRole;
    }
  }

  // Behind Bars Engraving Invariants for Grace Notes & Tenuto:
  // 1) Never wedge a grace note inside a 16th/32nd note OR on a mid-beam note (prevents grace-inside-beam crashes),
  //    nor onto a dense heavily-accidentalized chord where it would collide with stacked accidentals.
  // 2) Keep at most one emphasized Tenuto (`—`) per measure per staff so loud passages never spam `-` on every beat.
  let bestTenutoIdx = -1;
  let bestTenutoVel = -1;
  let tenutoCount = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.graceNotes && ev.graceNotes.length > 0) {
      const prev = i > 0 ? events[i - 1] : undefined;
      const isMidBeam =
        ev.slotCount <= 6 &&
        prev !== undefined &&
        !prev.isRest &&
        prev.slotCount <= 6 &&
        Math.floor(prev.startSlot / beatSize) === Math.floor(ev.startSlot / beatSize);
      const denseAccidentalChord =
        ev.keys.length >= 3 && ev.accidentals.filter((a) => a !== null).length >= 2;
      if (ev.isRest || ev.slotCount < 4 || isMidBeam || denseAccidentalChord) {
        delete ev.graceNotes;
      }
    }
    if (ev.tenuto) {
      tenutoCount++;
      const v = eventVelocities[i] ?? 0;
      if (v > bestTenutoVel) {
        bestTenutoVel = v;
        bestTenutoIdx = i;
      }
    }
  }
  if (tenutoCount > 1) {
    for (let i = 0; i < events.length; i++) {
      if (i !== bestTenutoIdx && events[i].tenuto) {
        events[i].tenuto = false;
      }
    }
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.tremoloPairId === undefined) continue;
    if (ev.tremoloPairRole === 'start') {
      const next = events[i + 1];
      const validPair =
        next !== undefined &&
        !next.isRest &&
        next.tremoloPairId === ev.tremoloPairId &&
        next.tremoloPairRole === 'end' &&
        next.tremolo === ev.tremolo;
      if (!validPair) {
        delete ev.tremoloPairId;
        delete ev.tremoloPairRole;
        if (ev.slotCount < 8) delete ev.tremolo;
      }
    } else if (ev.tremoloPairRole === 'end') {
      const prev = events[i - 1];
      const validPair =
        prev !== undefined &&
        !prev.isRest &&
        prev.tremoloPairId === ev.tremoloPairId &&
        prev.tremoloPairRole === 'start' &&
        prev.tremolo === ev.tremolo;
      if (!validPair) {
        delete ev.tremoloPairId;
        delete ev.tremoloPairRole;
        if (ev.slotCount < 8) delete ev.tremolo;
      }
    }
  }

  // Behind Bars p. 110-115: Detect Genuine Legato Phrase Slurs (distinct from same-pitch Ties!)
  // Strictly on Treble melody / Vocal Lead Sheets when consecutive different-pitch notes overlap smoothly.
  if (detectLegatoSlurs && events.length >= 2) {
    const isSlurEligible = (k: number): boolean => {
      const ev = events[k];
      const meta = eventMeta[k];
      if (!ev || !meta || ev.isRest) return false;
      if (
        ev.staccato ||
        ev.staccatissimo ||
        ev.marcato ||
        ev.tremolo ||
        ev.glissStartId !== undefined ||
        ev.glissEndId !== undefined ||
        ev.isCue ||
        ev.tieFromPrev ||
        ev.tieToNext ||
        ev.ornament ||
        (ev.graceNotes && ev.graceNotes.length > 0)
      ) {
        return false;
      }
      return meta.keyCount <= (isVocalMelody ? 1 : 2);
    };

    let nextSlurId = 1;
    let i = 0;
    while (i < events.length - 1) {
      if (!isSlurEligible(i)) {
        i++;
        continue;
      }
      let endIdx = i;
      while (endIdx + 1 < events.length && endIdx - i < 5) {
        if (!isSlurEligible(endIdx + 1)) break;
        const mCur = eventMeta[endIdx]!;
        const mNext = eventMeta[endIdx + 1]!;
        const pitchDiff = Math.abs(mNext.topMidi - mCur.topMidi);
        // Must connect DIFFERENT pitches smoothly (1..9 semitones; same pitch = repeated articulation/tie, not slur!)
        if (pitchDiff < 1 || pitchDiff > 9) break;
        const gapSlots = events[endIdx + 1].startSlot - events[endIdx].startSlot;
        const gapMs = gapSlots * thirtySecondMs;
        // True legato overlap/connection (94%+ on piano; 86%+ on vocal syllables)
        const minRatio = isVocalMelody ? 0.86 : 0.94;
        if (mCur.rawDurMs < gapMs * minRatio) break;
        endIdx++;
      }

      const noteCount = endIdx - i + 1;
      const totalSpanSlots =
        events[endIdx].startSlot + events[endIdx].slotCount - events[i].startSlot;
      if (noteCount >= (isVocalMelody ? 2 : 3) && totalSpanSlots >= 8) {
        const sid = nextSlurId++;
        events[i].slurStartId = sid;
        events[endIdx].slurEndId = sid;
        i = endIdx + 1;
      } else {
        i++;
      }
    }
  }

  // Breath Mark (SMuFL comma U+E4CE): mark clean phrase-end breath pauses on Vocal Melody lead sheets
  // (and conservative cantabile monophonic pauses) right before a short breath rest followed by a new phrase.
  if (isVocalMelody && events.length >= 3) {
    let phraseNotes = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.isRest) {
        phraseNotes++;
        const next = events[i + 1];
        const afterNext = events[i + 2];
        if (
          phraseNotes >= 2 &&
          !ev.tieToNext &&
          next?.isRest &&
          next.slotCount >= 4 &&
          next.slotCount <= 12 &&
          afterNext &&
          !afterNext.isRest
        ) {
          ev.breathMark = true;
          phraseNotes = 0;
        }
      } else {
        phraseNotes = 0;
      }
    }
  }

  return { events, nextCarryNotes, nextCarrySlots, eventVelocities };
}

function detectMeasureHairpin(
  trebleVels: (number | null)[],
  bassVels: (number | null)[],
  velStats?: SongVelocityStats | null
): MeasureHairpin | undefined {
  const analyzeStaff = (
    vels: (number | null)[],
    staff: 'treble' | 'bass'
  ): MeasureHairpin | undefined => {
    const pts: { idx: number; vel: number }[] = [];
    for (let i = 0; i < vels.length; i++) {
      const v = vels[i];
      if (v !== null && v > 0) {
        pts.push({ idx: i, vel: calibrateSongVelocity(v, velStats) });
      }
    }
    if (pts.length < 3) return undefined;

    const firstAvg = pts.length >= 4 ? (pts[0].vel + pts[1].vel) * 0.5 : pts[0].vel;
    const lastAvg =
      pts.length >= 4
        ? (pts[pts.length - 2].vel + pts[pts.length - 1].vel) * 0.5
        : pts[pts.length - 1].vel;
    const delta = lastAvg - firstAvg;
    if (Math.abs(delta) < 18) return undefined;

    // Pearson correlation between ordinal attack index and velocity (guards against random spikes)
    const n = pts.length;
    const meanX = (n - 1) / 2;
    const meanY = pts.reduce((s, p) => s + p.vel, 0) / n;
    let num = 0;
    let denX = 0;
    let denY = 0;
    for (let i = 0; i < n; i++) {
      const dx = i - meanX;
      const dy = pts[i].vel - meanY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    const r = denX > 0 && denY > 0 ? num / Math.sqrt(denX * denY) : 0;
    if (delta >= 18 && r >= 0.72) {
      return {
        type: 'cresc',
        staff,
        startEventIdx: pts[0].idx,
        endEventIdx: pts[pts.length - 1].idx,
      };
    }
    if (delta <= -18 && r <= -0.72) {
      return {
        type: 'decresc',
        staff,
        startEventIdx: pts[0].idx,
        endEventIdx: pts[pts.length - 1].idx,
      };
    }
    return undefined;
  };

  return analyzeStaff(trebleVels, 'treble') ?? analyzeStaff(bassVels, 'bass');
}

export function getEffectiveTimeSignature(
  song: Pick<ParsedMidiFile, 'timeSignature' | 'bpm'>,
  bpmOverride?: number
): { tsNum: number; tsDen: number; slotsPerMeasure: number; isCompound: boolean } {
  const [rawNum, rawDen] = song.timeSignature ?? [4, 4];
  const bpm = bpmOverride ?? song.bpm ?? 120;
  let tsNum = rawNum;
  let tsDen = rawDen;
  // 32nd-note internal grid: 4/4 = 32 slots, 3/4 = 24 slots, 2/4 = 16 slots, 6/8 = 24 slots, 12/8 = 48 slots
  let slotsPerMeasure = Math.max(8, Math.min(48, Math.round(tsNum * (32 / tsDen))));
  if (slotsPerMeasure <= 12 && bpm >= 130) {
    // Fast 3/8 or 2/8 notation reads cleanly as compound 6/8 (24 thirty-second slots)
    tsNum = 6;
    tsDen = 8;
    slotsPerMeasure = 24;
  }
  const isCompound = tsDen === 8 && tsNum >= 6 && tsNum % 3 === 0;
  return { tsNum, tsDen, slotsPerMeasure, isCompound };
}

/**
 * Published-Score Multi-Voice Polyphonic Splitter (Behind Bars p. 49-53):
 * Detects genuine contrapuntal texture inside a single hand/measure — e.g. a sustained top melody
 * note ringing OVER shorter inner accompaniment notes (Treble), or a sustained deep bass anchor
 * ringing UNDER moving upper tenor chords (Bass).
 *
 * Returns `{ voice1, voice2 }` ONLY when unmistakable sustained-vs-moving polyphony with ZERO
 * voice crossings exists; returns `null` for normal block chords, arpeggios, runs, or ornaments!
 */
function splitStaffIntoPolyphonicVoices(
  notes: AnnotatedMidiNote[],
  measureStartBeat: number,
  localQuarterMs: number,
  staff: 'treble' | 'bass',
  getBeat: (n: ParsedMidiNote) => number
): { voice1: AnnotatedMidiNote[]; voice2: AnnotatedMidiNote[] } | null {
  if (notes.length < 3 || localQuarterMs <= 0) return null;
  for (const n of notes) {
    if (
      n.glissStartId !== undefined ||
      n.glissEndId !== undefined ||
      n.arpeggio !== undefined ||
      n.ornament !== undefined ||
      n.tremolo !== undefined ||
      (n.graceNotes && n.graceNotes.length > 0)
    ) {
      return null;
    }
  }

  const items = notes.map((n) => {
    const startB = Math.max(0, getBeat(n) - measureStartBeat);
    const durB =
      n.durationBeats !== undefined
        ? Math.max(0.08, n.durationBeats)
        : Math.max(0.08, n.durationMs / localQuarterMs);
    return { n, startB, durB, endB: startB + durB };
  });

  const minAnchorDur = staff === 'treble' ? 1.45 : 1.5;
  const minPitchSep = staff === 'treble' ? 3 : 4;

  const anchorSet = new Set<number>();
  const underOrOverSet = new Set<number>();

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (a.durB < minAnchorDur) continue;
    let coveredCount = 0;
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const b = items[j];
      const startsStrictlyAfter = b.startB >= a.startB + 0.35;
      const insideAnchorHold = b.startB < a.endB - 0.18;
      const clearlyShorter = a.durB >= b.durB * 1.55;
      const pitchMatchesRole =
        staff === 'treble' ? a.n.note >= b.n.note + minPitchSep : b.n.note >= a.n.note + minPitchSep;
      if (startsStrictlyAfter && insideAnchorHold && clearlyShorter && pitchMatchesRole) {
        coveredCount++;
        underOrOverSet.add(j);
      }
    }
    if (coveredCount >= 1) {
      anchorSet.add(i);
    }
  }

  if (anchorSet.size === 0 || underOrOverSet.size === 0) return null;

  const voice1Indices = new Set<number>();
  const voice2Indices = new Set<number>();

  if (staff === 'treble') {
    for (const idx of anchorSet) voice1Indices.add(idx);
    for (const idx of underOrOverSet) {
      if (!voice1Indices.has(idx)) voice2Indices.add(idx);
    }
  } else {
    for (const idx of anchorSet) voice2Indices.add(idx);
    for (const idx of underOrOverSet) {
      if (!voice2Indices.has(idx)) voice1Indices.add(idx);
    }
  }

  const v1Pitches = Array.from(voice1Indices).map((idx) => items[idx].n.note);
  const v2Pitches = Array.from(voice2Indices).map((idx) => items[idx].n.note);
  const v1Min = Math.min(...v1Pitches);
  const v2Max = Math.max(...v2Pitches);
  const splitPitch = (v1Min + v2Max) * 0.5;

  for (let i = 0; i < items.length; i++) {
    if (voice1Indices.has(i) || voice2Indices.has(i)) continue;
    const it = items[i];
    let pairedWithAnchor = false;
    for (const aIdx of anchorSet) {
      const a = items[aIdx];
      if (Math.abs(it.startB - a.startB) <= 0.14) {
        if (staff === 'treble') {
          if (it.n.note <= a.n.note - minPitchSep && a.durB >= it.durB * 1.45) {
            voice2Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
          if (it.n.note >= a.n.note - 12 && Math.abs(it.durB - a.durB) <= 0.35 && it.n.note > v2Max + 1) {
            voice1Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
        } else {
          if (it.n.note >= a.n.note + minPitchSep && a.durB >= it.durB * 1.45) {
            voice1Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
          if (it.n.note <= a.n.note + 12 && Math.abs(it.durB - a.durB) <= 0.35 && it.n.note < v1Min - 1) {
            voice2Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
        }
      }
    }
    if (pairedWithAnchor) continue;
    if (it.n.note >= splitPitch) {
      voice1Indices.add(i);
    } else {
      voice2Indices.add(i);
    }
  }

  if (voice1Indices.size === 0 || voice2Indices.size === 0) return null;

  for (const i1 of voice1Indices) {
    const a = items[i1];
    for (const i2 of voice2Indices) {
      const b = items[i2];
      const overlaps = a.startB < b.endB - 0.08 && b.startB < a.endB - 0.08;
      if (overlaps && a.n.note <= b.n.note) {
        return null;
      }
    }
  }

  return {
    voice1: Array.from(voice1Indices)
      .sort((a, b) => a - b)
      .map((idx) => items[idx].n),
    voice2: Array.from(voice2Indices)
      .sort((a, b) => a - b)
      .map((idx) => items[idx].n),
  };
}

/**
 * Quantizes a ParsedMidiFile into adaptive 32nd-note (เขบ็ตสามชั้น) precision Grand Staff measures
 * following classical music engraving rules (Behind Bars):
 * - 24-key true enharmonic spelling
 * - Adaptive per-eighth-note 32nd-note precision (captures 32nd runs & 16d+32 without jittering slow bars)
 * - Meter-exact simple (4/4, 3/4, 2/4) & compound (6/8, 9/8, 12/8) beat/rest/tie grouping
 * - Centered whole-bar rests, staccato 8th promotion, accents, arpeggios, glissandos
 * - Half-bar chord symbol detection with intro 2-note resolution
 */
export function quantizeMidiToMeasures(
  song: ParsedMidiFile,
  bpm = 120,
  preferFlats = false,
  keySpec?: string
): QuantizedMeasure[] {
  if (song.notes.length === 0) return [];

  const { slotsPerMeasure, isCompound } = getEffectiveTimeSignature(song, bpm);
  const quarterMs = 60000 / bpm;
  const sixteenthMs = quarterMs / 4;
  const beatsPerMeasure = slotsPerMeasure / 8; // 8 thirty-second slots = 1 quarter beat
  const useBeatTicks = song.notes.every(
    (n) => n.startBeat !== undefined && n.durationBeats !== undefined
  );
  const tempoChanges = useBeatTicks ? song.tempoChanges : undefined;
  const sortedPedalEvents: ParsedPedalEvent[] = song.pedalEvents
    ? [...song.pedalEvents].sort((a, b) => a.startTimeMs - b.startTimeMs)
    : [];

  const getBeat = (n: ParsedMidiNote): number =>
    useBeatTicks && n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
  const getEndBeat = (n: ParsedMidiNote): number =>
    useBeatTicks && n.startBeat !== undefined && n.durationBeats !== undefined
      ? n.startBeat + n.durationBeats
      : (n.startTimeMs + n.durationMs) / quarterMs;

  const maxNoteEndBeat = song.notes.reduce((mx, n) => Math.max(mx, getEndBeat(n)), beatsPerMeasure);
  const totalBeats = Math.max(beatsPerMeasure, useBeatTicks ? maxNoteEndBeat : song.durationMs / quarterMs);
  const numMeasures = Math.min(320, Math.max(1, Math.ceil(totalBeats / beatsPerMeasure)));
  // Determine track-based Right Hand (Treble) vs Left Hand (Bass) assignment BEFORE ornament preprocessing
  // so rolled chords & grace notes isolate RH and LH cleanly!
  const trackPitchSum = new Map<number, { sum: number; count: number }>();
  for (const n of song.notes) {
    const entry = trackPitchSum.get(n.track) ?? { sum: 0, count: 0 };
    entry.sum += n.note;
    entry.count += 1;
    trackPitchSum.set(n.track, entry);
  }

  let rhTrack: number | null = null;
  let lhTrack: number | null = null;
  if (trackPitchSum.size >= 2) {
    const sortedTracks = Array.from(trackPitchSum.entries())
      .map(([track, stat]) => ({ track, avg: stat.sum / stat.count, count: stat.count }))
      .filter((t) => t.count >= 4)
      .sort((a, b) => b.avg - a.avg);
    if (sortedTracks.length >= 2 && sortedTracks[0].avg - sortedTracks[1].avg >= 5) {
      rhTrack = sortedTracks[0].track;
      lhTrack = sortedTracks[1].track;
    }
  }

  // Detect single-track monophonic vocal/lead melody so male & female vocal lines stay unbroken on one staff
  let isSingleTrackMelody = false;
  let singleMelodyToTreble = true;
  let singleMelodyTenor8vb = false;
  if (trackPitchSum.size === 1 && song.notes.length >= 4) {
    const sortedByStart = [...song.notes].sort((a, b) => a.startTimeMs - b.startTimeMs);
    let overlapCount = 0;
    let minP = 127;
    let maxP = 0;
    let sumP = 0;
    for (let i = 0; i < sortedByStart.length; i++) {
      const n = sortedByStart[i];
      if (n.note < minP) minP = n.note;
      if (n.note > maxP) maxP = n.note;
      sumP += n.note;
      if (
        i > 0 &&
        n.startTimeMs < sortedByStart[i - 1].startTimeMs + sortedByStart[i - 1].durationMs - 25
      ) {
        overlapCount++;
      }
    }
    if (overlapCount / sortedByStart.length < 0.04 && maxP - minP <= 32) {
      isSingleTrackMelody = true;
      const avgP = sumP / sortedByStart.length;
      singleMelodyToTreble = !(avgP < 50 && maxP <= 60);
      // Male Tenor / Baritone vocal range (e.g. E3..G4): use authentic SMuFL G-clef 8vb (U+E052)
      // displaying notes 1 octave higher so vocal line stays cleanly inside the 5 staff lines!
      singleMelodyTenor8vb = singleMelodyToTreble && minP < 55 && maxP <= 74 && avgP <= 59.5;
    }
  }

  const isTrebleHand = (n: ParsedMidiNote): boolean =>
    isSingleTrackMelody
      ? singleMelodyToTreble
      : rhTrack !== null && lhTrack !== null
        ? n.track === rhTrack || (n.track !== lhTrack && n.note >= 60)
        : n.note >= 57;

  const notationNotes = preprocessOrnaments(
    song.notes,
    quarterMs,
    song.pedalEvents,
    preferFlats,
    keySpec,
    isTrebleHand,
    beatsPerMeasure
  );

  const measures: QuantizedMeasure[] = [];
  const lhStats: { min: number; max: number; avg: number; count: number }[] = [];
  const barCalAvgs: number[] = [];
  const barLocalQuarterMs: number[] = [];
  const rawWindowAnalyses: WindowChordAnalysis[][] = [];
  let trebleCarryNotes: number[] = [];
  let trebleCarrySlots = 0;
  let bassCarryNotes: number[] = [];
  let bassCarrySlots = 0;
  // Auto Beat-Phase Calibration:
  // Live AI beat trackers (e.g. librosa) can carry a systematic ~35-65ms phase bias relative to piano onsets,
  // causing every Beat-1 chord to fall into the previous bar's final 16th note and misaligning the playhead!
  // Detect a clear consistent phase offset (0.035..0.16 beats with >= 55% onset consensus) and align the bar grid cleanly.
  let gridShiftBeats = 0;
  if (song.notes.length >= 24) {
    const phaseResiduals: number[] = [];
    for (const n of song.notes) {
      if (n.velocity < 52) continue;
      const b = getBeat(n);
      const err = b - Math.round(b * 2) / 2; // wrapped residual in [-0.25, +0.25] beats
      phaseResiduals.push(err);
    }
    if (phaseResiduals.length >= 20) {
      phaseResiduals.sort((a, b) => a - b);
      const med = phaseResiduals[Math.floor(phaseResiduals.length / 2)];
      if (Math.abs(med) >= 0.035 && Math.abs(med) <= 0.16) {
        let withinBand = 0;
        for (const r of phaseResiduals) {
          if (Math.abs(r - med) <= 0.085) withinBand++;
        }
        if (withinBand / phaseResiduals.length >= 0.55) {
          gridShiftBeats = med;
        }
      }
    }
  }

  const songVelStats = computeSongVelocityStats(song.notes);
  let lastDynVel = -1;
  let lastDynMark = '';
  let lastDynMeasure = -99;
  let lastSfzMeasure = -99;
  let prevBarCalAvg = -1;
  const beatEdgeTol = 0.085; // captures slightly early downbeats (~45ms) cleanly onto Beat 1 without stealing real 16th anticipations

  for (let m = 0; m < numMeasures; m++) {
    const mStartBeat = m === 0 ? Math.max(0, gridShiftBeats) : m * beatsPerMeasure + gridShiftBeats;
    const mEndBeat = (m + 1) * beatsPerMeasure + gridShiftBeats;
    const mStart = beatToTimeMs(mStartBeat, tempoChanges, bpm);
    const mEnd = beatToTimeMs(mEndBeat, tempoChanges, bpm);
    const localQuarterMs = Math.max(180, (mEnd - mStart) / Math.max(1, mEndBeat - mStartBeat));

    const inMeasure = notationNotes.filter((n) => {
      const nb = getBeat(n);
      return nb >= mStartBeat - beatEdgeTol && nb < mEndBeat - beatEdgeTol;
    });

    const avgVel =
      inMeasure.length > 0
        ? inMeasure.reduce((acc, n) => acc + n.velocity, 0) / inMeasure.length
        : 72;

    let trebleNotes: AnnotatedMidiNote[];
    let bassNotes: AnnotatedMidiNote[];

    if (isSingleTrackMelody) {
      trebleNotes = singleMelodyToTreble ? inMeasure : [];
      bassNotes = singleMelodyToTreble ? [] : inMeasure;
    } else if (rhTrack !== null && lhTrack !== null) {
      trebleNotes = inMeasure.filter(
        (n) => n.track === rhTrack || (n.track !== lhTrack && n.note >= 60)
      );
      bassNotes = inMeasure.filter(
        (n) => n.track === lhTrack || (n.track !== rhTrack && n.note < 60)
      );
      // Behind Bars / Pro Piano Engraving:
      // 1) When a bar's LH requires Bass Clef (contains or carries low notes < G3 / MIDI 55),
      //    any high crossover note >= G4 (MIDI 67, 3+ ledger lines above Bass clef) on lhTrack
      //    would stab up into the Treble staff! Route those >= G4 notes cleanly to Treble.
      // 2) Even in high Treble-clef LH bars, any extreme outlier >= E6 (MIDI 88, 3+ ledger lines
      //    above Treble on the bottom staff) routes cleanly to Treble to prevent center-gap crashes.
      const hasLowBass =
        bassNotes.some((n) => n.note < 55) || bassCarryNotes.some((p) => p < 55);
      const crossoverLimit = hasLowBass ? 64 : 88;
      const extremeHighBass = bassNotes.filter((n) => n.note >= crossoverLimit);
      if (extremeHighBass.length > 0) {
        trebleNotes = [...trebleNotes, ...extremeHighBass];
        bassNotes = bassNotes.filter((n) => n.note < crossoverLimit);
      }
      if (bassCarryNotes.length > 0 && bassCarryNotes.some((p) => p >= crossoverLimit)) {
        bassCarryNotes = bassCarryNotes.filter((p) => p < crossoverLimit);
        if (bassCarryNotes.length === 0) bassCarrySlots = 0;
      }
    } else {
      trebleNotes = inMeasure.filter((n) => n.note >= 57);
      bassNotes = inMeasure.filter((n) => n.note < 57);
    }

    if (bassNotes.length > 0) {
      let minP = 127;
      let maxP = 0;
      let sumP = 0;
      for (const bn of bassNotes) {
        if (bn.note < minP) minP = bn.note;
        if (bn.note > maxP) maxP = bn.note;
        sumP += bn.note;
      }
      lhStats.push({ min: minP, max: maxP, avg: sumP / bassNotes.length, count: bassNotes.length });
    } else {
      lhStats.push({ min: 0, max: 0, avg: 0, count: 0 });
    }

    // Detect 8va (Treble high register: min >= G5 & max >= E6, OR extreme >= A6 / continued 8va with min >= C5,
    // OR soaring high bars max >= G6 / continued >= E6 with high average >= E5-F#5 and min >= G4)
    // & 8vb (Bass ultra-low <= C2 with max <= Bb2 so +12 shift NEVER pokes ledger lines up into Treble!).
    // Behind Bars p. 319: Always include cross-bar tied carry notes in range checks AND never toggle 8va/8vb mid-tie!
    let trebleOctaveShift: 1 | 0 = 0;
    const prevHad8va = m > 0 && measures[m - 1].trebleOctaveShift === 1;
    const canStart8va = trebleCarrySlots === 0 || prevHad8va;
    if (canStart8va && trebleNotes.length + trebleCarryNotes.length >= 3) {
      let minT = 127;
      let maxT = 0;
      let sumT = 0;
      let cntT = 0;
      for (const tn of trebleNotes) {
        if (tn.note < minT) minT = tn.note;
        if (tn.note > maxT) maxT = tn.note;
        sumT += tn.note;
        cntT++;
      }
      for (const cp of trebleCarryNotes) {
        if (cp < minT) minT = cp;
        if (cp > maxT) maxT = cp;
        sumT += cp;
        cntT++;
      }
      const avgT = sumT / Math.max(1, cntT);
      if (
        (minT >= 79 && maxT >= 88) ||
        (minT >= 72 && maxT >= (prevHad8va ? 88 : 93)) ||
        (minT >= 67 && maxT >= (prevHad8va ? 88 : 93) && avgT >= (prevHad8va ? 76 : 79))
      ) {
        trebleOctaveShift = 1;
      }
    }

    let bassOctaveShift: -1 | 0 = 0;
    const prevHad8vb = m > 0 && measures[m - 1].bassOctaveShift === -1;
    const canStart8vb = bassCarrySlots === 0 || prevHad8vb;
    if (canStart8vb && bassNotes.length + bassCarryNotes.length >= 2) {
      let minB = 127;
      let maxB = 0;
      for (const bn of bassNotes) {
        if (bn.note < minB) minB = bn.note;
        if (bn.note > maxB) maxB = bn.note;
      }
      for (const cp of bassCarryNotes) {
        if (cp < minB) minB = cp;
        if (cp > maxB) maxB = cp;
      }
      // Strict <= 46 (Bb2 -> displayed Bb3, ZERO ledger lines above Bass!) prevents 8vb from launching notes into Treble!
      if (minB <= 36 && maxB <= 46) {
        bassOctaveShift = -1;
      }
    }

    // Detect tempo-map fermata (sudden tempo drop <= 62% of song/previous tempo inside this bar)
    let tempoFermata = false;
    if (tempoChanges && tempoChanges.length >= 2) {
      for (let t = 1; t < tempoChanges.length; t++) {
        const tc = tempoChanges[t];
        if (tc.beat >= mStartBeat - 0.1 && tc.beat < mEndBeat - 0.1) {
          if (tc.bpm <= tempoChanges[t - 1].bpm * 0.62) {
            tempoFermata = true;
            break;
          }
        }
      }
    }
    const isFinalMeasure = m === numMeasures - 1;

    const trebleDisplayShift =
      trebleOctaveShift === 1 ? -12 : singleMelodyTenor8vb ? 12 : 0;

    // Post-quantization 2-voice polyphony verifier:
    // Rejects fake splits where raw MIDI finger-overlap quantized into plain identical-rhythm notes + dangling rests,
    // OR where tuplets would tangle with Voice-2 rests (Behind Bars p. 305-307).
    const isGenuineQuantizedPolyphony = (
      anchorEvents: QuantizedNotationEvent[],
      movingEvents: QuantizedNotationEvent[]
    ): boolean => {
      if (
        anchorEvents.some((e) => e.tuplet || e.duration === '64') ||
        movingEvents.some((e) => e.tuplet || e.duration === '64')
      ) {
        return false;
      }
      const movingNotes = movingEvents.filter((e) => !e.isRest);
      const anchorNotes = anchorEvents.filter((e) => !e.isRest);
      if (movingNotes.length === 0 || anchorNotes.length === 0) return false;
      const movingRestSlots = movingEvents
        .filter((e) => e.isRest)
        .reduce((sum, e) => sum + e.slotCount, 0);
      if (movingNotes.length < 2 && movingRestSlots >= slotsPerMeasure * 0.65) return false;
      // Require at least one quantized anchor note to genuinely sustain across a strictly-later moving note attack
      for (const a of anchorNotes) {
        const aEnd = a.startSlot + a.slotCount;
        for (const b of movingNotes) {
          if (b.startSlot > a.startSlot && b.startSlot < aEnd) {
            return true;
          }
        }
      }
      return false;
    };

    // Detect genuine 2-voice polyphony (sustained melody over moving inner notes / sustained bass under tenor)
    const trebleSplit =
      !isSingleTrackMelody && trebleCarrySlots === 0
        ? splitStaffIntoPolyphonicVoices(trebleNotes, mStartBeat, localQuarterMs, 'treble', getBeat)
        : null;
    let trebleRes = buildStaffEventsForMeasure(
      trebleSplit ? trebleSplit.voice1 : trebleNotes,
      trebleCarryNotes,
      trebleCarrySlots,
      mStartBeat,
      localQuarterMs,
      slotsPerMeasure,
      preferFlats,
      isCompound,
      avgVel,
      keySpec,
      trebleDisplayShift,
      tempoFermata,
      isFinalMeasure,
      true,
      isSingleTrackMelody,
      sortedPedalEvents,
      false
    );

    let trebleVoice2: QuantizedNotationEvent[] | undefined;
    if (trebleSplit) {
      const t2Res = buildStaffEventsForMeasure(
        trebleSplit.voice2,
        [],
        0,
        mStartBeat,
        localQuarterMs,
        slotsPerMeasure,
        preferFlats,
        isCompound,
        avgVel,
        keySpec,
        trebleDisplayShift,
        false,
        isFinalMeasure,
        false,
        false,
        sortedPedalEvents,
        false
      );
      if (isGenuineQuantizedPolyphony(trebleRes.events, t2Res.events)) {
        trebleVoice2 = t2Res.events;
      } else {
        // Fake post-quantization split (no real rhythmic overlap or tuplet tangle) -> rebuild clean 1-voice!
        trebleRes = buildStaffEventsForMeasure(
          trebleNotes,
          trebleCarryNotes,
          trebleCarrySlots,
          mStartBeat,
          localQuarterMs,
          slotsPerMeasure,
          preferFlats,
          isCompound,
          avgVel,
          keySpec,
          trebleDisplayShift,
          tempoFermata,
          isFinalMeasure,
          true,
          isSingleTrackMelody,
          sortedPedalEvents,
          false
        );
      }
    }
    trebleCarryNotes = trebleRes.nextCarryNotes;
    trebleCarrySlots = trebleRes.nextCarrySlots;

    const bassSplit =
      !isSingleTrackMelody && bassCarrySlots === 0
        ? splitStaffIntoPolyphonicVoices(bassNotes, mStartBeat, localQuarterMs, 'bass', getBeat)
        : null;
    let bassRes = buildStaffEventsForMeasure(
      bassSplit ? bassSplit.voice1 : bassNotes,
      bassCarryNotes,
      bassCarrySlots,
      mStartBeat,
      localQuarterMs,
      slotsPerMeasure,
      preferFlats,
      isCompound,
      avgVel,
      keySpec,
      bassOctaveShift === -1 ? 12 : 0,
      tempoFermata,
      isFinalMeasure,
      false,
      false,
      sortedPedalEvents,
      true
    );

    let bassVoice2: QuantizedNotationEvent[] | undefined;
    if (bassSplit) {
      const b2Res = buildStaffEventsForMeasure(
        bassSplit.voice2,
        [],
        0,
        mStartBeat,
        localQuarterMs,
        slotsPerMeasure,
        preferFlats,
        isCompound,
        avgVel,
        keySpec,
        bassOctaveShift === -1 ? 12 : 0,
        false,
        isFinalMeasure,
        false,
        false,
        sortedPedalEvents,
        true
      );
      if (isGenuineQuantizedPolyphony(b2Res.events, bassRes.events)) {
        bassVoice2 = b2Res.events;
      } else {
        bassRes = buildStaffEventsForMeasure(
          bassNotes,
          bassCarryNotes,
          bassCarrySlots,
          mStartBeat,
          localQuarterMs,
          slotsPerMeasure,
          preferFlats,
          isCompound,
          avgVel,
          keySpec,
          bassOctaveShift === -1 ? 12 : 0,
          tempoFermata,
          isFinalMeasure,
          false,
          false,
          sortedPedalEvents,
          true
        );
      }
    }
    bassCarryNotes = bassRes.nextCarryNotes;
    bassCarrySlots = bassRes.nextCarrySlots;

    const hairpin = detectMeasureHairpin(
      trebleRes.eventVelocities,
      bassRes.eventVelocities,
      songVelStats
    );

    // Analyze harmonic chord windows (2 windows in 4/4, 2/2, 6/8, 12/8, 2/4; 1 window in 3/4)
    const mMid = (mStart + mEnd) * 0.5;
    const windowDefs =
      slotsPerMeasure >= 16 && !(slotsPerMeasure === 24 && !isCompound)
        ? [
            { fraction: 0, start: mStart, end: mMid },
            { fraction: 0.5, start: mMid, end: mEnd },
          ]
        : [{ fraction: 0, start: mStart, end: mEnd }];

    const measureWindows: WindowChordAnalysis[] = windowDefs.map((w) => {
      const wNotes = song.notes.filter(
        (n) =>
          (n.startTimeMs >= w.start - sixteenthMs * 0.45 && n.startTimeMs < w.end - sixteenthMs * 0.45) ||
          (n.startTimeMs < w.start && n.startTimeMs + n.durationMs > w.start + sixteenthMs * 1.5)
      );
      return analyzeWindowChord(wNotes, sixteenthMs, m, w.fraction, preferFlats, keySpec);
    });
    rawWindowAnalyses.push(measureWindows);

    // Full Concert-Grand Dynamic Markings (ppp..fff + fp + sfz + subito sudden contrasts):
    // Captures delicate whispers, fortepiano attacks, sudden subito drops/explosions, and climax peaks cleanly.
    let dynamic: string | undefined;
    let barCalAvg = -1;
    if (inMeasure.length > 0) {
      let calSum = 0;
      let calPeak = 0;
      let beat1CalPeak = 0;
      let tailCalSum = 0;
      let tailCalCount = 0;
      for (const n of inMeasure) {
        const cv = calibrateSongVelocity(n.velocity, songVelStats);
        calSum += cv;
        if (cv > calPeak) calPeak = cv;
        const relB = getBeat(n) - mStartBeat;
        if (relB <= 0.6) {
          if (cv > beat1CalPeak) beat1CalPeak = cv;
        } else if (relB >= 0.75) {
          tailCalSum += cv;
          tailCalCount++;
        }
      }
      const calAvg = calSum / inMeasure.length;
      barCalAvg = calAvg;
      // Blend bar mean with upper intensity so roaring climax chords register true f/ff/fff
      const effectiveDynVel = calAvg * 0.72 + calPeak * 0.28;
      const dyn = velocityToDynamic(effectiveDynVel);
      const tailAvg = tailCalCount >= 2 ? tailCalSum / tailCalCount : 999;
      // Fortepiano (fp): strong Beat-1 attack (>= f) immediately dropping abruptly into quiet piano (<= p/soft mp)
      const isFortepiano =
        beat1CalPeak >= 96 &&
        tailCalCount >= 2 &&
        tailAvg <= 58 &&
        beat1CalPeak - tailAvg >= 34 &&
        lastDynMark !== 'fp' &&
        m - lastDynMeasure >= 2;
      const isSfz =
        prevBarCalAvg >= 0 &&
        calPeak >= 120 &&
        calPeak >= calAvg + 30 &&
        calPeak >= prevBarCalAvg + 32 &&
        lastDynMark !== 'sfz' &&
        m - lastDynMeasure >= 1 &&
        m - lastSfzMeasure >= 6;
      const isSubito =
        lastDynVel >= 0 &&
        Math.abs(effectiveDynVel - lastDynVel) >= 26 &&
        dyn !== lastDynMark &&
        m - lastDynMeasure >= 1;
      const isPhraseShift =
        lastDynVel >= 0 &&
        Math.abs(effectiveDynVel - lastDynVel) >= 16 &&
        dyn !== lastDynMark &&
        m - lastDynMeasure >= 3;

      if (lastDynVel < 0) {
        dynamic = isFortepiano ? 'fp' : dyn;
        lastDynVel = isFortepiano ? tailAvg : effectiveDynVel;
        lastDynMark = dynamic;
        lastDynMeasure = m;
      } else if (isFortepiano) {
        dynamic = 'fp';
        lastDynVel = tailAvg;
        lastDynMark = 'fp';
        lastDynMeasure = m;
      } else if (isSfz) {
        dynamic = 'sfz';
        lastDynVel = calPeak;
        lastDynMark = 'sfz';
        lastDynMeasure = m;
        lastSfzMeasure = m;
      } else if (isSubito || isPhraseShift) {
        dynamic = dyn;
        lastDynVel = effectiveDynVel;
        lastDynMark = dyn;
        lastDynMeasure = m;
      }
      prevBarCalAvg = calAvg;
    }
    barCalAvgs.push(barCalAvg);
    barLocalQuarterMs.push(localQuarterMs);

    measures.push({
      measureIndex: m,
      startTimeMs: mStart,
      endTimeMs: mEnd,
      treble: trebleRes.events,
      trebleVoice2,
      bass: bassRes.events,
      bassVoice2,
      trebleClef: singleMelodyTenor8vb ? 'treble_8vb' : 'treble',
      bassClef: 'bass',
      trebleOctaveShift,
      bassOctaveShift,
      hairpin,
      dynamic,
    });
  }

  // Pass 1B: Dynamic Left-Hand Clef Assignment with Hysteresis (like pro piano transcriptions:
  // use Treble Clef on bottom staff when LH plays high >= G3, avoiding 3-6 ledger-line crashes!)
  const isHighLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && st.min >= 55 && st.avg >= 60;
  // Single-bar immediate Treble switch when LH stays >= G3 and reaches G4+ (3+ ledger lines above Bass) or avg >= D4
  const isExtremeHighLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && st.min >= 55 && (st.max >= 67 || st.avg >= 62);
  const isLowLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && (st.min < 54 || st.avg < 57);

  let curLhClef: 'bass' | 'treble' = 'bass';
  // Check if opening non-empty stretch starts high (e.g. Cinderella intro Bars 1-8!)
  const firstNonEmpty = lhStats.findIndex((s) => s.count > 0);
  if (firstNonEmpty >= 0 && isHighLhBar(lhStats[firstNonEmpty])) {
    const nextNonEmpty = lhStats.findIndex((s, i) => i > firstNonEmpty && s.count > 0);
    if (
      isExtremeHighLhBar(lhStats[firstNonEmpty]) ||
      nextNonEmpty < 0 ||
      isHighLhBar(lhStats[nextNonEmpty])
    ) {
      curLhClef = 'treble';
    }
  }

  for (let m = 0; m < measures.length; m++) {
    const st = lhStats[m];
    if (curLhClef === 'bass') {
      if (isExtremeHighLhBar(st)) {
        // Immediate switch even for a single soaring LH bar (eliminates 3-6 ledger-line collisions!)
        curLhClef = 'treble';
      } else if (isHighLhBar(st)) {
        // Moderate high range: require >= 2 consecutive high non-empty bars before switching bass -> treble
        let nextNe = -1;
        for (let k = m + 1; k < lhStats.length; k++) {
          if (lhStats[k].count > 0) {
            nextNe = k;
            break;
          }
        }
        if (nextNe >= 0 && isHighLhBar(lhStats[nextNe])) {
          curLhClef = 'treble';
        }
      }
    } else if (isLowLhBar(st)) {
      curLhClef = 'bass';
    }
    measures[m].bassClef = curLhClef;
  }

  // Pass 2: Resolve 2-note / partial windows (e.g. intro bassline B2-F#3) using nearest matching full chord in song
  const fullChords = rawWindowAnalyses
    .flat()
    .filter(
      (w): w is WindowChordAnalysis & { label: string; rootPc: number } =>
        w.label !== null && w.rootPc !== null
    );

  let lastChordLabel = '';
  for (let m = 0; m < measures.length; m++) {
    const windows = rawWindowAnalyses[m];
    const measureChords: MeasureChord[] = [];

    for (const w of windows) {
      let resolvedLabel = w.label;
      if (!resolvedLabel && w.distinctCount >= 2 && w.downbeatBassPc !== null && fullChords.length > 0) {
        let bestCandidate: (typeof fullChords)[number] | null = null;
        let bestDist = Infinity;
        for (const fc of fullChords) {
          if (fc.rootPc === w.downbeatBassPc && (fc.pitchMask & w.pitchMask) === w.pitchMask) {
            const dist = Math.abs(fc.measureIndex - w.measureIndex);
            if (dist < bestDist) {
              bestDist = dist;
              bestCandidate = fc;
            }
          }
        }
        if (bestCandidate) {
          resolvedLabel = bestCandidate.label;
        }
      }

      if (resolvedLabel && resolvedLabel !== lastChordLabel) {
        measureChords.push({ fraction: w.fraction, label: resolvedLabel });
        lastChordLabel = resolvedLabel;
      }
    }

    if (measureChords.length > 0) {
      measures[m].chords = measureChords;
      measures[m].chordLabel = measureChords[0].label;
    }
  }

  // Pass 3: Structural & Phrasing Polish — Cross-bar Vocal Breath Marks (`,`), Dramatic Caesuras (`//`),
  // and Section Double Barlines (`‖`, SMuFL barlineDouble U+E031) on clear musical transitions.
  let lastCaesuraBar = -99;
  let lastDoubleBar = -99;
  let activeBarsSeen = 0;

  for (let m = 0; m < measures.length - 1; m++) {
    const cur = measures[m];
    const next = measures[m + 1];
    const curTrebleNotes = cur.treble.filter((e) => !e.isRest);
    const curBassNotes = cur.bass.filter((e) => !e.isRest);
    const curHasSound = curTrebleNotes.length > 0 || curBassNotes.length > 0;
    const nextHasSound =
      next.treble.some((e) => !e.isRest) || next.bass.some((e) => !e.isRest);
    if (curHasSound) activeBarsSeen++;

    // 3A) Cross-bar Vocal Breath Mark (`,`):
    //   Case 1: vocal phrase ends near bar end, followed by brief breath rest at start of next bar
    //   Case 2: vocal phrase ends before trailing breath rest (4..12 slots) at end of this bar, followed by new phrase in next bar
    if (isSingleTrackMelody && curTrebleNotes.length >= 2) {
      const lastEv = cur.treble[cur.treble.length - 1];
      const nextFirst = next.treble[0];
      if (
        lastEv &&
        !lastEv.isRest &&
        !lastEv.tieToNext &&
        !lastEv.breathMark &&
        nextFirst?.isRest &&
        !nextFirst.isWholeBarRest &&
        nextFirst.slotCount >= 4 &&
        nextFirst.slotCount <= 12 &&
        next.treble.some((e) => !e.isRest)
      ) {
        lastEv.breathMark = true;
      } else if (
        lastEv?.isRest &&
        !lastEv.isWholeBarRest &&
        nextFirst &&
        !nextFirst.isRest
      ) {
        // Sum trailing rest slots at end of `cur` and locate the final vocal note before the breath
        let trailingRestSlots = 0;
        let lastNoteIdx = -1;
        for (let k = cur.treble.length - 1; k >= 0; k--) {
          if (cur.treble[k].isRest) {
            trailingRestSlots += cur.treble[k].slotCount;
          } else {
            lastNoteIdx = k;
            break;
          }
        }
        if (
          lastNoteIdx >= 0 &&
          trailingRestSlots >= 4 &&
          trailingRestSlots <= 12 &&
          !cur.treble[lastNoteIdx].tieToNext &&
          !cur.treble[lastNoteIdx].breathMark
        ) {
          cur.treble[lastNoteIdx].breathMark = true;
        }
      }
    }

    // 3B) Dramatic Caesura (`//`): full-ensemble silence break (>= 1 full beat empty at bar end or whole-bar silence)
    // after >= 4 active bars, immediately before a forceful entrance (next bar >= f or dramatic dynamic surge)
    if (activeBarsSeen >= 4 && nextHasSound && m - lastCaesuraBar >= 16) {
      const lastSoundEnd = Math.max(
        curTrebleNotes.length > 0
          ? curTrebleNotes[curTrebleNotes.length - 1].startSlot +
              curTrebleNotes[curTrebleNotes.length - 1].slotCount
          : 0,
        curBassNotes.length > 0
          ? curBassNotes[curBassNotes.length - 1].startSlot +
              curBassNotes[curBassNotes.length - 1].slotCount
          : 0
      );
      const trailingSilenceSlots = slotsPerMeasure - lastSoundEnd;
      const nextAvgVel = barCalAvgs[m + 1] ?? -1;
      const prevActiveVel = barCalAvgs[m] >= 0 ? barCalAvgs[m] : barCalAvgs[m - 1] ?? -1;
      const hasSuddenClimax =
        nextAvgVel >= 92 ||
        (prevActiveVel > 0 && nextAvgVel >= prevActiveVel + 22 && nextAvgVel >= 82);
      const hasFermataCadence =
        curTrebleNotes.some((e) => e.fermata) || curBassNotes.some((e) => e.fermata);

      if (
        (!curHasSound && barCalAvgs[m - 1] > 0 && hasSuddenClimax) ||
        (curHasSound && trailingSilenceSlots >= 8 && (hasSuddenClimax || hasFermataCadence))
      ) {
        cur.caesuraAtEnd = true;
        lastCaesuraBar = m;
      }
    }

    // 3C) Section Double Barline (`‖`): rare, meaningful structural transition (2-5 per song; >= 16 bars apart)
    if (m >= 7 && m <= measures.length - 5 && m - lastDoubleBar >= 16 && nextHasSound) {
      const curQ = barLocalQuarterMs[m] || quarterMs;
      const nextQ = barLocalQuarterMs[m + 1] || quarterMs;
      const tempoShiftRatio = Math.abs(nextQ - curQ) / Math.max(1, curQ);
      const curVel = barCalAvgs[m] ?? -1;
      const nextVel = barCalAvgs[m + 1] ?? -1;
      const isCadentialRest = !curHasSound && (barCalAvgs[m - 1] ?? -1) > 0;
      const endsWithLongCadence =
        curTrebleNotes.length > 0 &&
        curTrebleNotes[curTrebleNotes.length - 1].slotCount >= 16;
      const isMajorSectionContrast =
        endsWithLongCadence &&
        curVel > 0 &&
        nextVel > 0 &&
        Math.abs(nextVel - curVel) >= 32 &&
        Boolean(next.dynamic);

      if (
        cur.caesuraAtEnd ||
        tempoShiftRatio >= 0.18 ||
        (isCadentialRest && nextVel >= 76) ||
        isMajorSectionContrast
      ) {
        cur.sectionBarline = 'double';
        lastDoubleBar = m;
      }
    }
  }

  return measures;
}
