import { ParsedMidiNote } from '../../types/midi';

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

export interface AnnotatedMidiNote extends ParsedMidiNote {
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

const VEX_SHARP_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const VEX_FLAT_NAMES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];

/**
 * True music-theory enharmonic spelling tables for all 24 Major & Minor keys.
 * Preserves exact diatonic spellings AND conventional chromatic alterations
 * (e.g. raised leading tone C# in D minor, F# in G minor, D# in E minor, E# in F# major).
 */
export const KEY_SPELLING_TABLES: Record<string, string[]> = {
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
