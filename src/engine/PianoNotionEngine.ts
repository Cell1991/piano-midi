import { ParsedMidiFile, ParsedMidiNote } from '../types/midi';

/**
 * Piano Notion — Complete Conservatory Method Engine (Bobby Cyr, 112 pages)
 * Faithful digital realization of:
 *   1. Key Signatures & Scales Reference (p. 3)
 *   2. 24 Major & Harmonic Minor Scales + 72 Arpeggios in 3 Inversions with exact R.H. & L.H. fingerings (pp. 4–27)
 *   3. 340 Chords (20 chord types × 17 enharmonic roots) with Inversions, 2-Hand Extended Voicings & Recommended Fingerings (pp. 28–95)
 *   4. 15 Finger Independence Exercises (5/4, 4/4, 9/8, 6/8) with exact Ascending & Descending R.H. & L.H. fingerings (pp. 96–110)
 */

export type FingerNum = 1 | 2 | 3 | 4 | 5;
export type HandMode = 'both' | 'rh' | 'lh';

// ============================================================================
// 1. KEY SIGNATURES & SCALES TABLE (Book p. 3)
// ============================================================================

export interface KeySignatureEntry {
  accidentalType: 'none' | 'sharp' | 'flat';
  count: number;
  majorName: string;
  minorName: string;
  vexKeyMajor: string;
  vexKeyMinor: string;
  accidentalsOrder: string[];
  /** Corresponding ScaleKeyId in SCALES_AND_ARPEGGIOS_24 (if present in the 24-key book chapters) */
  majorScaleId?: string;
  minorScaleId?: string;
}

export const KEY_SIGNATURES_TABLE: KeySignatureEntry[] = [
  {
    accidentalType: 'none',
    count: 0,
    majorName: 'C major',
    minorName: 'A minor',
    vexKeyMajor: 'C',
    vexKeyMinor: 'Am',
    accidentalsOrder: [],
    majorScaleId: 'c-major',
    minorScaleId: 'a-minor',
  },
  // Sharps (Order: F, C, G, D, A, E, B)
  { accidentalType: 'sharp', count: 1, majorName: 'G major', minorName: 'E minor', vexKeyMajor: 'G', vexKeyMinor: 'Em', accidentalsOrder: ['F♯'], majorScaleId: 'g-major', minorScaleId: 'e-minor' },
  { accidentalType: 'sharp', count: 2, majorName: 'D major', minorName: 'B minor', vexKeyMajor: 'D', vexKeyMinor: 'Bm', accidentalsOrder: ['F♯', 'C♯'], majorScaleId: 'd-major', minorScaleId: 'b-minor' },
  { accidentalType: 'sharp', count: 3, majorName: 'A major', minorName: 'F♯ minor', vexKeyMajor: 'A', vexKeyMinor: 'F#m', accidentalsOrder: ['F♯', 'C♯', 'G♯'], majorScaleId: 'a-major', minorScaleId: 'fsharp-minor' },
  { accidentalType: 'sharp', count: 4, majorName: 'E major', minorName: 'C♯ minor', vexKeyMajor: 'E', vexKeyMinor: 'C#m', accidentalsOrder: ['F♯', 'C♯', 'G♯', 'D♯'], majorScaleId: 'e-major', minorScaleId: 'csharp-minor' },
  { accidentalType: 'sharp', count: 5, majorName: 'B major', minorName: 'G♯ minor', vexKeyMajor: 'B', vexKeyMinor: 'G#m', accidentalsOrder: ['F♯', 'C♯', 'G♯', 'D♯', 'A♯'], majorScaleId: 'b-major', minorScaleId: 'ab-minor' },
  { accidentalType: 'sharp', count: 6, majorName: 'F♯ major', minorName: 'D♯ minor', vexKeyMajor: 'F#', vexKeyMinor: 'D#m', accidentalsOrder: ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯'], majorScaleId: 'fsharp-major', minorScaleId: 'eb-minor' },
  { accidentalType: 'sharp', count: 7, majorName: 'C♯ major', minorName: 'A♯ minor', vexKeyMajor: 'C#', vexKeyMinor: 'A#m', accidentalsOrder: ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯', 'B♯'], majorScaleId: 'db-major', minorScaleId: 'bb-minor' },
  // Flats (Order: B, E, A, D, G, C, F)
  { accidentalType: 'flat', count: 1, majorName: 'F major', minorName: 'D minor', vexKeyMajor: 'F', vexKeyMinor: 'Dm', accidentalsOrder: ['B♭'], majorScaleId: 'f-major', minorScaleId: 'd-minor' },
  { accidentalType: 'flat', count: 2, majorName: 'B♭ major', minorName: 'G minor', vexKeyMajor: 'Bb', vexKeyMinor: 'Gm', accidentalsOrder: ['B♭', 'E♭'], majorScaleId: 'bb-major', minorScaleId: 'g-minor' },
  { accidentalType: 'flat', count: 3, majorName: 'E♭ major', minorName: 'C minor', vexKeyMajor: 'Eb', vexKeyMinor: 'Cm', accidentalsOrder: ['B♭', 'E♭', 'A♭'], majorScaleId: 'eb-major', minorScaleId: 'c-minor' },
  { accidentalType: 'flat', count: 4, majorName: 'A♭ major', minorName: 'F minor', vexKeyMajor: 'Ab', vexKeyMinor: 'Fm', accidentalsOrder: ['B♭', 'E♭', 'A♭', 'D♭'], majorScaleId: 'ab-major', minorScaleId: 'f-minor' },
  { accidentalType: 'flat', count: 5, majorName: 'D♭ major', minorName: 'B♭ minor', vexKeyMajor: 'Db', vexKeyMinor: 'Bbm', accidentalsOrder: ['B♭', 'E♭', 'A♭', 'D♭', 'G♭'], majorScaleId: 'db-major', minorScaleId: 'bb-minor' },
  { accidentalType: 'flat', count: 6, majorName: 'G♭ major', minorName: 'E♭ minor', vexKeyMajor: 'Gb', vexKeyMinor: 'Ebm', accidentalsOrder: ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭'], majorScaleId: 'fsharp-major', minorScaleId: 'eb-minor' },
  { accidentalType: 'flat', count: 7, majorName: 'C♭ major', minorName: 'A♭ minor', vexKeyMajor: 'Cb', vexKeyMinor: 'Abm', accidentalsOrder: ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭', 'F♭'], majorScaleId: 'b-major', minorScaleId: 'ab-minor' },
];

export const THEORETICAL_SCALES_NOTE =
  'G♯, D♯, A♯, E♯, B♯, E♯ min, B♯ min, F♭, D♭ min, G♭ min, C♭ min, F♭ min';

// ============================================================================
// 2. ALL 24 SCALES & 72 ARPEGGIOS WITH EXACT R.H. & L.H. FINGERINGS (pp. 4–27)
// ============================================================================

export type ArpeggioInversionKey = 'root' | 'first' | 'second';

export interface BookArpeggioInversion {
  inversion: ArpeggioInversionKey;
  label: string;
  noteNames: [string, string, string, string];
  rhFingers: [FingerNum, FingerNum, FingerNum, FingerNum];
  lhFingers: [FingerNum, FingerNum, FingerNum, FingerNum];
  /** Semitone offsets from the key's tonic (0..24) for 1-octave ascending (4 notes) */
  semitoneOffsets: [number, number, number, number];
}

export interface BookScaleKeyEntry {
  id: string;
  page: number;
  title: string;
  enharmonicAlias?: string;
  mode: 'major' | 'minor';
  tonicPc: number;
  /** VexFlow key signature spec (e.g. 'C', 'Cm', 'Db', 'C#m', 'F#', 'Abm') */
  vexKeySpec: string;
  /** Starting MIDI octave for R.H. (typically 4, or 3 for high keys like A/Bb/B to keep comfortable staff placement) */
  rhBaseMidi: number;
  /** Starting MIDI octave for L.H. (typically 1 octave below R.H.) */
  lhBaseMidi: number;
  scaleNotes: [string, string, string, string, string, string, string, string];
  scaleRhFingers: [FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum];
  scaleLhFingers: [FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum, FingerNum];
  /** Optional explicit L.H. 2nd-octave note-8 finger override (B major & B minor use 3 on C#3 instead of 4!) */
  lhSecondOctaveTurnFinger?: FingerNum;
  arpeggios: [BookArpeggioInversion, BookArpeggioInversion, BookArpeggioInversion];
}

const MAJOR_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12] as const;
const HARMONIC_MINOR_SEMITONES = [0, 2, 3, 5, 7, 8, 11, 12] as const;

export const SCALES_AND_ARPEGGIOS_24: BookScaleKeyEntry[] = [
  {
    id: 'c-major',
    page: 4,
    title: 'C major',
    mode: 'major',
    tonicPc: 0,
    vexKeySpec: 'C',
    rhBaseMidi: 60,
    lhBaseMidi: 48,
    scaleNotes: ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['C', 'E', 'G', 'C'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['E', 'G', 'C', 'E'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['G', 'C', 'E', 'G'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'c-minor',
    page: 5,
    title: 'C minor',
    mode: 'minor',
    tonicPc: 0,
    vexKeySpec: 'Cm',
    rhBaseMidi: 60,
    lhBaseMidi: 48,
    scaleNotes: ['C', 'D', 'E♭', 'F', 'G', 'A♭', 'B', 'C'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['C', 'E♭', 'G', 'C'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['E♭', 'G', 'C', 'E♭'], rhFingers: [3, 1, 2, 3], lhFingers: [4, 2, 1, 4], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['G', 'C', 'E♭', 'G'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'db-major',
    page: 6,
    title: 'D♭ major',
    enharmonicAlias: 'C♯ major',
    mode: 'major',
    tonicPc: 1,
    vexKeySpec: 'Db',
    rhBaseMidi: 61,
    lhBaseMidi: 49,
    scaleNotes: ['D♭', 'E♭', 'F', 'G♭', 'A♭', 'B♭', 'C', 'D♭'],
    scaleRhFingers: [2, 3, 1, 2, 3, 4, 1, 2],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['D♭', 'F', 'A♭', 'D♭'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['F', 'A♭', 'D♭', 'F'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['A♭', 'D♭', 'F', 'A♭'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'csharp-minor',
    page: 7,
    title: 'C♯ minor',
    enharmonicAlias: 'D♭ minor',
    mode: 'minor',
    tonicPc: 1,
    vexKeySpec: 'C#m',
    rhBaseMidi: 61,
    lhBaseMidi: 49,
    scaleNotes: ['C♯', 'D♯', 'E', 'F♯', 'G♯', 'A', 'B♯', 'C♯'],
    scaleRhFingers: [3, 4, 1, 2, 3, 1, 2, 3],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['C♯', 'E', 'G♯', 'C♯'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['E', 'G♯', 'C♯', 'E'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['G♯', 'C♯', 'E', 'G♯'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'd-major',
    page: 8,
    title: 'D major',
    mode: 'major',
    tonicPc: 2,
    vexKeySpec: 'D',
    rhBaseMidi: 62,
    lhBaseMidi: 50,
    scaleNotes: ['D', 'E', 'F♯', 'G', 'A', 'B', 'C♯', 'D'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['D', 'F♯', 'A', 'D'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['F♯', 'A', 'D', 'F♯'], rhFingers: [4, 1, 2, 4], lhFingers: [3, 2, 1, 3], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['A', 'D', 'F♯', 'A'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'd-minor',
    page: 9,
    title: 'D minor',
    mode: 'minor',
    tonicPc: 2,
    vexKeySpec: 'Dm',
    rhBaseMidi: 62,
    lhBaseMidi: 50,
    scaleNotes: ['D', 'E', 'F', 'G', 'A', 'B♭', 'C♯', 'D'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['D', 'F', 'A', 'D'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['F', 'A', 'D', 'F'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['A', 'D', 'F', 'A'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'eb-major',
    page: 10,
    title: 'E♭ major',
    enharmonicAlias: 'D♯ major',
    mode: 'major',
    tonicPc: 3,
    vexKeySpec: 'Eb',
    rhBaseMidi: 63,
    lhBaseMidi: 51,
    scaleNotes: ['E♭', 'F', 'G', 'A♭', 'B♭', 'C', 'D', 'E♭'],
    scaleRhFingers: [3, 1, 2, 3, 4, 1, 2, 3],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['E♭', 'G', 'B♭', 'E♭'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['G', 'B♭', 'E♭', 'G'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['B♭', 'E♭', 'G', 'B♭'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'eb-minor',
    page: 11,
    title: 'E♭ minor',
    enharmonicAlias: 'D♯ minor',
    mode: 'minor',
    tonicPc: 3,
    vexKeySpec: 'Ebm',
    rhBaseMidi: 63,
    lhBaseMidi: 51,
    scaleNotes: ['E♭', 'F', 'G♭', 'A♭', 'B♭', 'C♭', 'D', 'E♭'],
    scaleRhFingers: [3, 1, 2, 3, 4, 1, 2, 3],
    scaleLhFingers: [2, 1, 4, 3, 2, 1, 3, 2],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['E♭', 'G♭', 'B♭', 'E♭'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['G♭', 'B♭', 'E♭', 'G♭'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['B♭', 'E♭', 'G♭', 'B♭'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'e-major',
    page: 12,
    title: 'E major',
    mode: 'major',
    tonicPc: 4,
    vexKeySpec: 'E',
    rhBaseMidi: 64,
    lhBaseMidi: 52,
    scaleNotes: ['E', 'F♯', 'G♯', 'A', 'B', 'C♯', 'D♯', 'E'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['E', 'G♯', 'B', 'E'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['G♯', 'B', 'E', 'G♯'], rhFingers: [4, 1, 2, 4], lhFingers: [3, 2, 1, 3], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['B', 'E', 'G♯', 'B'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'e-minor',
    page: 13,
    title: 'E minor',
    mode: 'minor',
    tonicPc: 4,
    vexKeySpec: 'Em',
    rhBaseMidi: 64,
    lhBaseMidi: 52,
    scaleNotes: ['E', 'F♯', 'G', 'A', 'B', 'C', 'D♯', 'E'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['E', 'G', 'B', 'E'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['G', 'B', 'E', 'G'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['B', 'E', 'G', 'B'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'f-major',
    page: 14,
    title: 'F major',
    mode: 'major',
    tonicPc: 5,
    vexKeySpec: 'F',
    rhBaseMidi: 65,
    lhBaseMidi: 53,
    scaleNotes: ['F', 'G', 'A', 'B♭', 'C', 'D', 'E', 'F'],
    scaleRhFingers: [1, 2, 3, 4, 1, 2, 3, 4],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['F', 'A', 'C', 'F'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['A', 'C', 'F', 'A'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['C', 'F', 'A', 'C'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'f-minor',
    page: 15,
    title: 'F minor',
    mode: 'minor',
    tonicPc: 5,
    vexKeySpec: 'Fm',
    rhBaseMidi: 65,
    lhBaseMidi: 53,
    scaleNotes: ['F', 'G', 'A♭', 'B♭', 'C', 'D♭', 'E', 'F'],
    scaleRhFingers: [1, 2, 3, 4, 1, 2, 3, 4],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['F', 'A♭', 'C', 'F'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['A♭', 'C', 'F', 'A♭'], rhFingers: [3, 1, 2, 3], lhFingers: [4, 2, 1, 4], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['C', 'F', 'A♭', 'C'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'fsharp-major',
    page: 16,
    title: 'F♯ major',
    enharmonicAlias: 'G♭ major',
    mode: 'major',
    tonicPc: 6,
    vexKeySpec: 'F#',
    rhBaseMidi: 66,
    lhBaseMidi: 54,
    scaleNotes: ['F♯', 'G♯', 'A♯', 'B', 'C♯', 'D♯', 'E♯', 'F♯'],
    scaleRhFingers: [2, 3, 4, 1, 2, 3, 1, 2],
    scaleLhFingers: [4, 3, 2, 1, 3, 2, 1, 4],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['F♯', 'A♯', 'C♯', 'F♯'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['A♯', 'C♯', 'F♯', 'A♯'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['C♯', 'F♯', 'A♯', 'C♯'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'fsharp-minor',
    page: 17,
    title: 'F♯ minor',
    enharmonicAlias: 'G♭ minor',
    mode: 'minor',
    tonicPc: 6,
    vexKeySpec: 'F#m',
    rhBaseMidi: 66,
    lhBaseMidi: 54,
    scaleNotes: ['F♯', 'G♯', 'A', 'B', 'C♯', 'D', 'E♯', 'F♯'],
    scaleRhFingers: [3, 4, 1, 2, 3, 1, 2, 3],
    scaleLhFingers: [4, 3, 2, 1, 3, 2, 1, 4],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['F♯', 'A', 'C♯', 'F♯'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['A', 'C♯', 'F♯', 'A'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['C♯', 'F♯', 'A', 'C♯'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'g-major',
    page: 18,
    title: 'G major',
    mode: 'major',
    tonicPc: 7,
    vexKeySpec: 'G',
    rhBaseMidi: 67,
    lhBaseMidi: 43,
    scaleNotes: ['G', 'A', 'B', 'C', 'D', 'E', 'F♯', 'G'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['G', 'B', 'D', 'G'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['B', 'D', 'G', 'B'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['D', 'G', 'B', 'D'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'g-minor',
    page: 19,
    title: 'G minor',
    mode: 'minor',
    tonicPc: 7,
    vexKeySpec: 'Gm',
    rhBaseMidi: 67,
    lhBaseMidi: 43,
    scaleNotes: ['G', 'A', 'B♭', 'C', 'D', 'E♭', 'F♯', 'G'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['G', 'B♭', 'D', 'G'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['B♭', 'D', 'G', 'B♭'], rhFingers: [3, 1, 2, 3], lhFingers: [4, 2, 1, 4], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['D', 'G', 'B♭', 'D'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'ab-major',
    page: 20,
    title: 'A♭ major',
    enharmonicAlias: 'G♯ major',
    mode: 'major',
    tonicPc: 8,
    vexKeySpec: 'Ab',
    rhBaseMidi: 56,
    lhBaseMidi: 44,
    scaleNotes: ['A♭', 'B♭', 'C', 'D♭', 'E♭', 'F', 'G', 'A♭'],
    scaleRhFingers: [3, 4, 1, 2, 3, 1, 2, 3],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['A♭', 'C', 'E♭', 'A♭'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['C', 'E♭', 'A♭', 'C'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['E♭', 'A♭', 'C', 'E♭'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'ab-minor',
    page: 21,
    title: 'A♭ minor',
    enharmonicAlias: 'G♯ minor',
    mode: 'minor',
    tonicPc: 8,
    vexKeySpec: 'Abm',
    rhBaseMidi: 56,
    lhBaseMidi: 44,
    scaleNotes: ['A♭', 'B♭', 'C♭', 'D♭', 'E♭', 'F♭', 'G', 'A♭'],
    scaleRhFingers: [3, 4, 1, 2, 3, 1, 2, 3],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['A♭', 'C♭', 'E♭', 'A♭'], rhFingers: [4, 1, 2, 4], lhFingers: [2, 1, 4, 2], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['C♭', 'E♭', 'A♭', 'C♭'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['E♭', 'A♭', 'C♭', 'E♭'], rhFingers: [2, 4, 1, 2], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'a-major',
    page: 22,
    title: 'A major',
    mode: 'major',
    tonicPc: 9,
    vexKeySpec: 'A',
    rhBaseMidi: 57,
    lhBaseMidi: 45,
    scaleNotes: ['A', 'B', 'C♯', 'D', 'E', 'F♯', 'G♯', 'A'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['A', 'C♯', 'E', 'A'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['C♯', 'E', 'A', 'C♯'], rhFingers: [4, 1, 2, 4], lhFingers: [3, 2, 1, 3], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['E', 'A', 'C♯', 'E'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'a-minor',
    page: 23,
    title: 'A minor',
    mode: 'minor',
    tonicPc: 9,
    vexKeySpec: 'Am',
    rhBaseMidi: 57,
    lhBaseMidi: 45,
    scaleNotes: ['A', 'B', 'C', 'D', 'E', 'F', 'G♯', 'A'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['A', 'C', 'E', 'A'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['C', 'E', 'A', 'C'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['E', 'A', 'C', 'E'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'bb-major',
    page: 24,
    title: 'B♭ major',
    enharmonicAlias: 'A♯ major',
    mode: 'major',
    tonicPc: 10,
    vexKeySpec: 'Bb',
    rhBaseMidi: 58,
    lhBaseMidi: 46,
    scaleNotes: ['B♭', 'C', 'D', 'E♭', 'F', 'G', 'A', 'B♭'],
    scaleRhFingers: [4, 1, 2, 3, 1, 2, 3, 4],
    scaleLhFingers: [3, 2, 1, 4, 3, 2, 1, 3],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['B♭', 'D', 'F', 'B♭'], rhFingers: [4, 1, 2, 4], lhFingers: [3, 2, 1, 3], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['D', 'F', 'B♭', 'D'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['F', 'B♭', 'D', 'F'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'bb-minor',
    page: 25,
    title: 'B♭ minor',
    enharmonicAlias: 'A♯ minor',
    mode: 'minor',
    tonicPc: 10,
    vexKeySpec: 'Bbm',
    rhBaseMidi: 58,
    lhBaseMidi: 46,
    scaleNotes: ['B♭', 'C', 'D♭', 'E♭', 'F', 'G♭', 'A', 'B♭'],
    scaleRhFingers: [4, 1, 2, 3, 1, 2, 3, 4],
    scaleLhFingers: [2, 1, 3, 2, 1, 4, 3, 2],
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['B♭', 'D♭', 'F', 'B♭'], rhFingers: [2, 3, 1, 2], lhFingers: [3, 2, 1, 3], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['D♭', 'F', 'B♭', 'D♭'], rhFingers: [3, 1, 2, 3], lhFingers: [2, 1, 3, 2], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['F', 'B♭', 'D♭', 'F'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
  {
    id: 'b-major',
    page: 26,
    title: 'B major',
    mode: 'major',
    tonicPc: 11,
    vexKeySpec: 'B',
    rhBaseMidi: 59,
    lhBaseMidi: 35,
    scaleNotes: ['B', 'C♯', 'D♯', 'E', 'F♯', 'G♯', 'A♯', 'B'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [4, 3, 2, 1, 4, 3, 2, 1],
    lhSecondOctaveTurnFinger: 3, // Verified from Piano Notion p. 26: L.H. uses 3 on C#3 going into 2nd octave!
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['B', 'D♯', 'F♯', 'B'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 3, 2, 1], semitoneOffsets: [0, 4, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['D♯', 'F♯', 'B', 'D♯'], rhFingers: [2, 3, 1, 2], lhFingers: [3, 2, 1, 3], semitoneOffsets: [4, 7, 12, 16] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['F♯', 'B', 'D♯', 'F♯'], rhFingers: [3, 1, 2, 3], lhFingers: [2, 1, 3, 2], semitoneOffsets: [7, 12, 16, 19] },
    ],
  },
  {
    id: 'b-minor',
    page: 27,
    title: 'B minor',
    mode: 'minor',
    tonicPc: 11,
    vexKeySpec: 'Bm',
    rhBaseMidi: 59,
    lhBaseMidi: 35,
    scaleNotes: ['B', 'C♯', 'D', 'E', 'F♯', 'G', 'A♯', 'B'],
    scaleRhFingers: [1, 2, 3, 1, 2, 3, 4, 5],
    scaleLhFingers: [4, 3, 2, 1, 4, 3, 2, 1],
    lhSecondOctaveTurnFinger: 3, // Verified from Piano Notion p. 27: L.H. uses 3 on C#3 going into 2nd octave!
    arpeggios: [
      { inversion: 'root', label: 'Root position', noteNames: ['B', 'D', 'F♯', 'B'], rhFingers: [1, 2, 3, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [0, 3, 7, 12] },
      { inversion: 'first', label: 'First inversion', noteNames: ['D', 'F♯', 'B', 'D'], rhFingers: [1, 2, 4, 5], lhFingers: [5, 4, 2, 1], semitoneOffsets: [3, 7, 12, 15] },
      { inversion: 'second', label: 'Second inversion', noteNames: ['F♯', 'B', 'D', 'F♯'], rhFingers: [3, 1, 2, 3], lhFingers: [4, 2, 1, 4], semitoneOffsets: [7, 12, 15, 19] },
    ],
  },
];

export interface PracticeStep {
  rhMidi: number;
  lhMidi: number;
  rhFinger: FingerNum;
  lhFinger: FingerNum;
  noteName: string;
  rhVexKey: string;
  lhVexKey: string;
  /** Duration in quarter-note beats (e.g. 0.5 for 8th, 1 for quarter, 4 for whole) */
  durationBeats: number;
}

/**
 * Converts a display note name (`C♯`, `E♭`, `B♯`, `F♭`, `G𝄪`, `B𝄫`) + MIDI pitch into a VexFlow key string (`c#/4`, `eb/4`, `b#/4`, `bb/3`).
 */
export function spelledNoteToVexKey(noteName: string, midi: number): string {
  const clean = noteName
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/𝄪/g, '##')
    .replace(/𝄫/g, 'bb')
    .trim();
  const m = /^([A-Ga-g])(#{1,2}|b{1,2})?$/.exec(clean);
  if (!m) {
    const fallbackNames = ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'];
    const oct = Math.floor(midi / 12) - 1;
    return `${fallbackNames[((midi % 12) + 12) % 12]}/${oct}`;
  }
  const letter = m[1].toLowerCase();
  const acc = m[2] ?? '';
  const letterPcMap: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const accDelta = acc === '##' ? 2 : acc === '#' ? 1 : acc === 'bb' ? -2 : acc === 'b' ? -1 : 0;
  const basePc = letterPcMap[letter];
  // Compute true written octave so B#4 (MIDI 72) stays b#/4 and Cb5 (MIDI 71) stays cb/5!
  const writtenOct = Math.round((midi - basePc - accDelta) / 12) - 1;
  return `${letter}${acc}/${writtenOct}`;
}

/**
 * Builds the exact 1-octave (15 steps up+down) or 2-octave (29 steps up+down) Scale practice sequence
 * matching every single finger number engraved on Piano Notion pp. 4–27!
 */
export function buildBookScaleSequence(
  entry: BookScaleKeyEntry,
  octaves: 1 | 2 = 2
): PracticeStep[] {
  const semis = entry.mode === 'major' ? MAJOR_SEMITONES : HARMONIC_MINOR_SEMITONES;
  const rh1 = entry.scaleRhFingers;
  const lh1 = entry.scaleLhFingers;

  const ascCount = octaves === 1 ? 8 : 15;
  const ascSteps: PracticeStep[] = [];

  for (let i = 0; i < ascCount; i++) {
    const deg = i % 7;
    const octShift = Math.floor(i / 7);
    const semi = octShift * 12 + semis[deg];
    const rhMidi = entry.rhBaseMidi + semi;
    const lhMidi = entry.lhBaseMidi + semi;
    const noteName = entry.scaleNotes[deg];

    let rhF: FingerNum;
    if (i < 7) {
      rhF = rh1[i];
    } else if (i === ascCount - 1) {
      rhF = rh1[7];
    } else if (i === 7) {
      // Turnaround into 2nd octave: if scale starts on thumb (1), turn under to thumb (1), else repeat black-key start finger
      rhF = rh1[0] === 1 ? 1 : rh1[0];
    } else {
      rhF = rh1[deg];
    }

    let lhF: FingerNum;
    if (i < 7) {
      lhF = lh1[i];
    } else if (i === ascCount - 1) {
      lhF = lh1[7];
    } else if (i === 7) {
      lhF = lh1[7]; // Thumb (1) on octave tonic for white keys, or seamless start finger on black keys
    } else if (i === 8) {
      if (entry.lhSecondOctaveTurnFinger !== undefined) {
        lhF = entry.lhSecondOctaveTurnFinger;
      } else {
        lhF = lh1[0] === 5 ? 4 : lh1[1];
      }
    } else {
      lhF = lh1[deg];
    }

    ascSteps.push({
      rhMidi,
      lhMidi,
      rhFinger: rhF,
      lhFinger: lhF,
      noteName,
      rhVexKey: spelledNoteToVexKey(noteName, rhMidi),
      lhVexKey: spelledNoteToVexKey(noteName, lhMidi),
      durationBeats: 0.5,
    });
  }

  // Descending is the exact mirror back down to tonic (verified on all 24 pages of Piano Notion!)
  const descSteps: PracticeStep[] = [];
  for (let i = ascCount - 2; i >= 0; i--) {
    descSteps.push({ ...ascSteps[i] });
  }
  // Final tonic holds a crisp quarter beat
  if (descSteps.length > 0) {
    descSteps[descSteps.length - 1] = {
      ...descSteps[descSteps.length - 1],
      durationBeats: 1,
    };
  }
  return [...ascSteps, ...descSteps];
}

/**
 * Builds the exact 1-octave (7 steps up+down) or 2-octave (13 steps up+down) Arpeggio sequence
 * for Root, First, or Second inversion with verbatim Piano Notion R.H. & L.H. fingerings!
 */
export function buildBookArpeggioSequence(
  entry: BookScaleKeyEntry,
  inversion: ArpeggioInversionKey,
  octaves: 1 | 2 = 2
): PracticeStep[] {
  const arp = entry.arpeggios.find((a) => a.inversion === inversion) ?? entry.arpeggios[0];
  const rh1 = arp.rhFingers;
  const lh1 = arp.lhFingers;

  // Keep arpeggio range comfortably inside Treble (C4..G6) & Bass (C2..G4)
  const baseRh = entry.rhBaseMidi + arp.semitoneOffsets[0] > 71 ? entry.rhBaseMidi - 12 : entry.rhBaseMidi;
  const baseLh = baseRh - 12;

  const ascCount = octaves === 1 ? 4 : 7;
  const ascSteps: PracticeStep[] = [];

  for (let i = 0; i < ascCount; i++) {
    const idx3 = i % 3;
    const octShift = Math.floor(i / 3);
    const semi = arp.semitoneOffsets[idx3] + octShift * 12;
    const rhMidi = baseRh + semi;
    const lhMidi = baseLh + semi;
    const noteName = arp.noteNames[idx3];

    let rhF: FingerNum;
    if (i < 3) {
      rhF = rh1[i];
    } else if (i === ascCount - 1) {
      rhF = rh1[3];
    } else if (i === 3) {
      rhF = rh1[0]; // Thumb under (1) for white-key start, or repeating black-key finger (2/3/4)
    } else {
      rhF = rh1[idx3];
    }

    let lhF: FingerNum;
    if (i < 3) {
      lhF = lh1[i];
    } else if (i === ascCount - 1) {
      lhF = lh1[3];
    } else if (i === 3) {
      lhF = lh1[3]; // Thumb (1) on octave crossing for 5-x-2-1, or seamless black-key finger
    } else {
      lhF = lh1[idx3];
    }

    ascSteps.push({
      rhMidi,
      lhMidi,
      rhFinger: rhF,
      lhFinger: lhF,
      noteName,
      rhVexKey: spelledNoteToVexKey(noteName, rhMidi),
      lhVexKey: spelledNoteToVexKey(noteName, lhMidi),
      durationBeats: 0.5,
    });
  }

  const descSteps: PracticeStep[] = [];
  for (let i = ascCount - 2; i >= 0; i--) {
    descSteps.push({ ...ascSteps[i] });
  }
  if (descSteps.length > 0) {
    descSteps[descSteps.length - 1] = {
      ...descSteps[descSteps.length - 1],
      durationBeats: 1,
    };
  }
  return [...ascSteps, ...descSteps];
}

// ============================================================================
// 3. ALL 340 CHORDS (17 ENHARMONIC ROOTS × 20 CHORD QUALITIES — pp. 28–95)
// ============================================================================

export interface BookChordRoot {
  id: string;
  label: string;
  pc: number;
  letterIndex: number; // 0=C, 1=D, 2=E, 3=F, 4=G, 5=A, 6=B
  accidental: -1 | 0 | 1; // -1=flat, 0=natural, 1=sharp
  startPage: number;
}

export const CHORD_ROOTS_17: BookChordRoot[] = [
  { id: 'C', label: 'C', pc: 0, letterIndex: 0, accidental: 0, startPage: 28 },
  { id: 'C#', label: 'C♯', pc: 1, letterIndex: 0, accidental: 1, startPage: 32 },
  { id: 'Db', label: 'D♭', pc: 1, letterIndex: 1, accidental: -1, startPage: 36 },
  { id: 'D', label: 'D', pc: 2, letterIndex: 1, accidental: 0, startPage: 40 },
  { id: 'D#', label: 'D♯', pc: 3, letterIndex: 1, accidental: 1, startPage: 44 },
  { id: 'Eb', label: 'E♭', pc: 3, letterIndex: 2, accidental: -1, startPage: 48 },
  { id: 'E', label: 'E', pc: 4, letterIndex: 2, accidental: 0, startPage: 52 },
  { id: 'F', label: 'F', pc: 5, letterIndex: 3, accidental: 0, startPage: 56 },
  { id: 'F#', label: 'F♯', pc: 6, letterIndex: 3, accidental: 1, startPage: 60 },
  { id: 'Gb', label: 'G♭', pc: 6, letterIndex: 4, accidental: -1, startPage: 64 },
  { id: 'G', label: 'G', pc: 7, letterIndex: 4, accidental: 0, startPage: 68 },
  { id: 'G#', label: 'G♯', pc: 8, letterIndex: 4, accidental: 1, startPage: 72 },
  { id: 'Ab', label: 'A♭', pc: 8, letterIndex: 5, accidental: -1, startPage: 76 },
  { id: 'A', label: 'A', pc: 9, letterIndex: 5, accidental: 0, startPage: 80 },
  { id: 'A#', label: 'A♯', pc: 10, letterIndex: 5, accidental: 1, startPage: 84 },
  { id: 'Bb', label: 'B♭', pc: 10, letterIndex: 6, accidental: -1, startPage: 88 },
  { id: 'B', label: 'B', pc: 11, letterIndex: 6, accidental: 0, startPage: 92 },
];

export type ChordPageGroup = 'triads' | 'sus_sixth' | 'sevenths' | 'extended';

export interface BookChordQualityDef {
  id: string;
  group: ChordPageGroup;
  pageOffset: 0 | 1 | 2 | 3;
  suffix: string;
  altSuffix?: string;
  formulaLabel: string;
  /** Diatonic degree offsets (0=1, 1=2/9, 2=3, 3=4/11, 4=5, 5=6/13, 6=7) */
  degreeSteps: number[];
  /** Semitone offsets from root */
  semitones: number[];
  /** True for 5–7 note chords (7b9, 9, Maj9, m9, 11, 13) that use 2-hand practical voicings on pp. 30–31 */
  isExtendedTwoHand?: boolean;
  twoHandVoicings?: {
    label: string;
    lhOffsets: number[];
    rhOffsets: number[];
  }[];
}

export const CHORD_QUALITIES_20: BookChordQualityDef[] = [
  // Page +0: Triads & Diminished 7th
  { id: 'maj', group: 'triads', pageOffset: 0, suffix: '', formulaLabel: '1 · 3 · 5', degreeSteps: [0, 2, 4], semitones: [0, 4, 7] },
  { id: 'min', group: 'triads', pageOffset: 0, suffix: 'm', formulaLabel: '1 · ♭3 · 5', degreeSteps: [0, 2, 4], semitones: [0, 3, 7] },
  { id: 'aug', group: 'triads', pageOffset: 0, suffix: ' aug', altSuffix: '+', formulaLabel: '1 · 3 · ♯5', degreeSteps: [0, 2, 4], semitones: [0, 4, 8] },
  { id: 'dim', group: 'triads', pageOffset: 0, suffix: ' dim', altSuffix: '-', formulaLabel: '1 · ♭3 · ♭5', degreeSteps: [0, 2, 4], semitones: [0, 3, 6] },
  { id: 'dim7', group: 'triads', pageOffset: 0, suffix: ' dim7', altSuffix: '-7', formulaLabel: '1 · ♭3 · ♭5 · 𝄫7', degreeSteps: [0, 2, 4, 6], semitones: [0, 3, 6, 9] },

  // Page +1: Sus, Flat-5 & 6th Chords
  { id: 'sus2', group: 'sus_sixth', pageOffset: 1, suffix: ' sus2', formulaLabel: '1 · 2 · 5', degreeSteps: [0, 1, 4], semitones: [0, 2, 7] },
  { id: 'sus4', group: 'sus_sixth', pageOffset: 1, suffix: ' sus4', formulaLabel: '1 · 4 · 5', degreeSteps: [0, 3, 4], semitones: [0, 5, 7] },
  { id: 'b5', group: 'sus_sixth', pageOffset: 1, suffix: ' ♭5', formulaLabel: '1 · 3 · ♭5', degreeSteps: [0, 2, 4], semitones: [0, 4, 6] },
  { id: '6', group: 'sus_sixth', pageOffset: 1, suffix: '6', altSuffix: ' add6', formulaLabel: '1 · 3 · 5 · 6', degreeSteps: [0, 2, 4, 5], semitones: [0, 4, 7, 9] },
  { id: 'm6', group: 'sus_sixth', pageOffset: 1, suffix: 'm6', altSuffix: 'm add6', formulaLabel: '1 · ♭3 · 5 · 6', degreeSteps: [0, 2, 4, 5], semitones: [0, 3, 7, 9] },

  // Page +2: 7th Chords & Dominant ♭9
  { id: '7', group: 'sevenths', pageOffset: 2, suffix: '7', formulaLabel: '1 · 3 · 5 · ♭7', degreeSteps: [0, 2, 4, 6], semitones: [0, 4, 7, 10] },
  { id: 'maj7', group: 'sevenths', pageOffset: 2, suffix: 'Maj7', formulaLabel: '1 · 3 · 5 · 7', degreeSteps: [0, 2, 4, 6], semitones: [0, 4, 7, 11] },
  { id: 'm7', group: 'sevenths', pageOffset: 2, suffix: 'm7', formulaLabel: '1 · ♭3 · 5 · ♭7', degreeSteps: [0, 2, 4, 6], semitones: [0, 3, 7, 10] },
  { id: '7b5', group: 'sevenths', pageOffset: 2, suffix: '7♭5', formulaLabel: '1 · 3 · ♭5 · ♭7', degreeSteps: [0, 2, 4, 6], semitones: [0, 4, 6, 10] },
  {
    id: '7b9',
    group: 'sevenths',
    pageOffset: 2,
    suffix: '7♭9',
    altSuffix: 'm9 (Classical)',
    formulaLabel: '1 · 3 · 5 · ♭7 · ♭9',
    degreeSteps: [0, 2, 4, 6, 1],
    semitones: [0, 4, 7, 10, 13],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + ♭9)', lhOffsets: [0, 7, 10], rhOffsets: [13, 16, 19] },
      { label: '2-Hand Voicing B (Open 5th + Guide)', lhOffsets: [0, 7, 12], rhOffsets: [16, 22, 25] },
    ],
  },

  // Page +3: Extended 9th, 11th & 13th Chords (Pop & Jazz Notation per Book p. 1)
  {
    id: '9',
    group: 'extended',
    pageOffset: 3,
    suffix: '9',
    formulaLabel: '1 · 3 · 5 · ♭7 · 9',
    degreeSteps: [0, 2, 4, 6, 1],
    semitones: [0, 4, 7, 10, 14],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + 9)', lhOffsets: [0, 7, 10], rhOffsets: [14, 16, 19] },
      { label: '2-Hand Voicing B (Open 5th + 3·♭7·9)', lhOffsets: [0, 7, 12], rhOffsets: [16, 22, 26] },
    ],
  },
  {
    id: 'maj9',
    group: 'extended',
    pageOffset: 3,
    suffix: 'Maj9',
    formulaLabel: '1 · 3 · 5 · 7 · 9',
    degreeSteps: [0, 2, 4, 6, 1],
    semitones: [0, 4, 7, 11, 14],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + 9)', lhOffsets: [0, 7, 11], rhOffsets: [14, 16, 19] },
      { label: '2-Hand Voicing B (Open 5th + 3·7·9)', lhOffsets: [0, 7, 12], rhOffsets: [16, 23, 26] },
    ],
  },
  {
    id: 'm9',
    group: 'extended',
    pageOffset: 3,
    suffix: 'm9',
    formulaLabel: '1 · ♭3 · 5 · ♭7 · 9',
    degreeSteps: [0, 2, 4, 6, 1],
    semitones: [0, 3, 7, 10, 14],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + 9)', lhOffsets: [0, 7, 10], rhOffsets: [14, 15, 19] },
      { label: '2-Hand Voicing B (Open 5th + ♭3·♭7·9)', lhOffsets: [0, 7, 12], rhOffsets: [15, 22, 26] },
    ],
  },
  {
    id: '11',
    group: 'extended',
    pageOffset: 3,
    suffix: '11',
    formulaLabel: '1 · 3 · 5 · ♭7 · 9 · 11',
    degreeSteps: [0, 2, 4, 6, 1, 3],
    semitones: [0, 4, 7, 10, 14, 17],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + 9·11)', lhOffsets: [0, 7, 10], rhOffsets: [14, 17] },
      { label: '2-Hand Voicing B (Shell + 5·9·11)', lhOffsets: [0, 7, 10], rhOffsets: [19, 26, 29] },
    ],
  },
  {
    id: '13',
    group: 'extended',
    pageOffset: 3,
    suffix: '13',
    formulaLabel: '1 · 3 · 5 · ♭7 · 9 · 11 · 13',
    degreeSteps: [0, 2, 4, 6, 1, 3, 5],
    semitones: [0, 4, 7, 10, 14, 17, 21],
    isExtendedTwoHand: true,
    twoHandVoicings: [
      { label: '2-Hand Voicing A (Shell + Upper 9·11·13)', lhOffsets: [0, 7, 10], rhOffsets: [14, 17, 21] },
      { label: '2-Hand Voicing B (Shell + 3·13·9)', lhOffsets: [0, 7, 10], rhOffsets: [16, 21, 26] },
    ],
  },
];

const DIATONIC_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const DIATONIC_NATURAL_PC = [0, 2, 4, 5, 7, 9, 11] as const;

/**
 * Spells a chord tone accurately from its root letter + diatonic degree step + semitone offset,
 * matching Piano Notion's enharmonic simplification rule (p. 1) when an extreme triple accidental would occur.
 */
function spellChordTone(
  root: BookChordRoot,
  degreeStep: number,
  semitone: number
): string {
  const targetPc = (root.pc + semitone) % 12;
  const letterIdx = (root.letterIndex + degreeStep) % 7;
  const letter = DIATONIC_LETTERS[letterIdx];
  const natPc = DIATONIC_NATURAL_PC[letterIdx];
  let diff = (targetPc - natPc + 12) % 12;
  if (diff > 6) diff -= 12;

  if (diff === 0) return letter;
  if (diff === 1) return `${letter}♯`;
  if (diff === -1) return `${letter}♭`;
  if (diff === 2) return `${letter}𝄪`;
  if (diff === -2) return `${letter}𝄫`;

  // Practical enharmonic fallback (per Piano Notion p. 1) to avoid triple sharps/flats
  const sharpNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const flatNames = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  return root.accidental < 0 ? flatNames[targetPc] : sharpNames[targetPc];
}

/**
 * Recommends ergonomic conservatory R.H. & L.H. chord fingerings (`1–5`) based on note count & interval gaps.
 * (Paired with Piano Notion p. 1 note: "Various fingerings are possible depending on musical context.")
 */
export function recommendChordFingerings(
  midiNotes: number[],
  hand: 'rh' | 'lh'
): FingerNum[] {
  const n = midiNotes.length;
  if (n === 0) return [];
  if (n === 1) return [hand === 'rh' ? 1 : 5];
  if (n === 2) {
    const span = midiNotes[1] - midiNotes[0];
    if (hand === 'rh') return span <= 3 ? [1, 3] : span <= 6 ? [1, 4] : [1, 5];
    return span <= 3 ? [3, 1] : span <= 6 ? [4, 1] : [5, 1];
  }
  if (n === 3) {
    const g1 = midiNotes[1] - midiNotes[0];
    const g2 = midiNotes[2] - midiNotes[1];
    if (hand === 'rh') {
      // Wide top gap (e.g. 1st inversion E-G-C -> 1-2-5) vs standard triad (1-3-5)
      return g2 >= 5 && g1 <= 4 ? [1, 2, 5] : [1, 3, 5];
    } else {
      // Wide bottom gap (e.g. 2nd inversion G-C-E -> 5-2-1) vs standard triad (5-3-1)
      return g1 >= 5 && g2 <= 4 ? [5, 2, 1] : [5, 3, 1];
    }
  }
  if (n === 4) {
    const g2 = midiNotes[2] - midiNotes[1];
    if (hand === 'rh') return g2 >= 5 ? [1, 2, 4, 5] : [1, 2, 3, 5];
    return g2 >= 5 ? [5, 4, 2, 1] : [5, 3, 2, 1];
  }
  if (n === 5) {
    return hand === 'rh' ? [1, 2, 3, 4, 5] : [5, 4, 3, 2, 1];
  }
  // 6–7 note full theoretical stack: repeat 5 on top (practice with the 2-Hand Voicings!)
  return midiNotes.map((_, idx) =>
    (hand === 'rh' ? Math.min(5, idx + 1) : Math.max(1, 5 - idx)) as FingerNum
  );
}

export interface ResolvedChordVoicing {
  id: string;
  label: string;
  isTwoHandSplit: boolean;
  rhMidi: number[];
  lhMidi: number[];
  rhVexKeys: string[];
  lhVexKeys: string[];
  rhFingers: FingerNum[];
  lhFingers: FingerNum[];
}

export interface ResolvedBookChord {
  root: BookChordRoot;
  quality: BookChordQualityDef;
  displayName: string;
  altName?: string;
  page: number;
  noteNames: string[];
  voicings: ResolvedChordVoicing[];
}

function spellMidiForChord(
  midi: number,
  root: BookChordRoot,
  quality: BookChordQualityDef,
  toneNames: string[]
): string {
  const pc = ((midi % 12) + 12) % 12;
  for (let i = 0; i < quality.semitones.length; i++) {
    if ((root.pc + quality.semitones[i]) % 12 === pc) {
      return spelledNoteToVexKey(toneNames[i], midi);
    }
  }
  return spelledNoteToVexKey(toneNames[0], midi);
}

/**
 * Resolves any of the 340 chords in Piano Notion (pp. 28–95) with exact spelling,
 * all inversions (or Full Stack + 2-Hand Voicings A/B for extended chords), and ergonomic R.H./L.H. fingerings.
 */
export function resolveBookChord(
  rootId: string,
  qualityId: string
): ResolvedBookChord {
  const root = CHORD_ROOTS_17.find((r) => r.id === rootId) ?? CHORD_ROOTS_17[0];
  const quality = CHORD_QUALITIES_20.find((q) => q.id === qualityId) ?? CHORD_QUALITIES_20[0];
  const toneNames = quality.semitones.map((s, idx) =>
    spellChordTone(root, quality.degreeSteps[idx], s)
  );

  // Comfortable C4..B4 root octave for Treble, C3..B3 for Bass (matching Piano Notion staves)
  const baseRhRoot = 60 + root.pc - (root.pc >= 9 ? 12 : 0);
  const baseLhRoot = baseRhRoot - 12;

  const voicings: ResolvedChordVoicing[] = [];

  if (quality.isExtendedTwoHand && quality.twoHandVoicings) {
    // 1) Theoretical Full Root Stack (matches Column 1 on Book pp. 30–31)
    const fullRh = quality.semitones.map((s) => baseRhRoot + s);
    const fullLh = quality.semitones.map((s) => baseLhRoot + s);
    voicings.push({
      id: 'stack',
      label: 'Full Stack (Root)',
      isTwoHandSplit: false,
      rhMidi: fullRh,
      lhMidi: fullLh,
      rhVexKeys: fullRh.map((m) => spellMidiForChord(m, root, quality, toneNames)),
      lhVexKeys: fullLh.map((m) => spellMidiForChord(m, root, quality, toneNames)),
      rhFingers: recommendChordFingerings(fullRh, 'rh'),
      lhFingers: recommendChordFingerings(fullLh, 'lh'),
    });

    // 2) Practical Two-Hand Voicings A & B (matches Columns 2 & 3 on Book pp. 30–31!)
    quality.twoHandVoicings.forEach((v, vIdx) => {
      const lhBase = 48 + root.pc - (root.pc >= 7 ? 12 : 0);
      const lhMidi = v.lhOffsets.map((o) => lhBase + o);
      const rhMidi = v.rhOffsets.map((o) => lhBase + o);
      voicings.push({
        id: `voicing-${vIdx}`,
        label: v.label,
        isTwoHandSplit: true,
        rhMidi,
        lhMidi,
        rhVexKeys: rhMidi.map((m) => spellMidiForChord(m, root, quality, toneNames)),
        lhVexKeys: lhMidi.map((m) => spellMidiForChord(m, root, quality, toneNames)),
        rhFingers: recommendChordFingerings(rhMidi, 'rh'),
        lhFingers: recommendChordFingerings(lhMidi, 'lh'),
      });
    });
  } else {
    // Standard 3-note (3 inversions) or 4-note (4 inversions) chords (matches Book pp. 28–30!)
    const invLabels = ['Root position', '1st inversion', '2nd inversion', '3rd inversion'];
    const numInv = quality.semitones.length;
    for (let inv = 0; inv < numInv; inv++) {
      const offsets: number[] = [];
      for (let k = 0; k < numInv; k++) {
        const srcIdx = (inv + k) % numInv;
        let semi = quality.semitones[srcIdx];
        if (srcIdx < inv) semi += 12;
        offsets.push(semi);
      }
      const rhMidi = offsets.map((o) => baseRhRoot + o);
      const lhMidi = offsets.map((o) => baseLhRoot + o);
      voicings.push({
        id: `inv-${inv}`,
        label: invLabels[inv] ?? `Inversion ${inv}`,
        isTwoHandSplit: false,
        rhMidi,
        lhMidi,
        rhVexKeys: rhMidi.map((m) => spellMidiForChord(m, root, quality, toneNames)),
        lhVexKeys: lhMidi.map((m) => spellMidiForChord(m, root, quality, toneNames)),
        rhFingers: recommendChordFingerings(rhMidi, 'rh'),
        lhFingers: recommendChordFingerings(lhMidi, 'lh'),
      });
    }
  }

  return {
    root,
    quality,
    displayName: `${root.label}${quality.suffix}`,
    altName: quality.altSuffix ? `${root.label}${quality.altSuffix}` : undefined,
    page: root.startPage + quality.pageOffset,
    noteNames: toneNames,
    voicings,
  };
}

// ============================================================================
// 4. ALL 15 FINGER INDEPENDENCE EXERCISES (Book pp. 96–110)
// ============================================================================

export interface BookExerciseDef {
  id: number;
  page: number;
  title: string;
  /** Printed formula shown at top of page (RH ascending / LH ascending) */
  rhFormulaAsc: string;
  lhFormulaAsc: string;
  timeSignature: [number, number];
  tempoMin: number;
  tempoMax: number;
  tempoBeatLabel: '♩' | '♩.';
  noteDurationBeats: number; // 1 = quarter (Ex.1), 0.5 = eighth (Ex.2..15)
  finalHoldBeats: number; // 5 (Ex.1 5/4), 4 (Ex.2..12 4/4), 4.5 (Ex.13..14 9/8), 3 (Ex.15 6/8)
  focus: string;
  /** Diatonic white-key offsets from bar start note (ascending starts at G4/G3; descending starts at C5/C4) */
  ascDegreeOffsets: number[];
  descDegreeOffsets: number[];
  ascRhFingers: FingerNum[];
  ascLhFingers: FingerNum[];
  descRhFingers: FingerNum[];
  descLhFingers: FingerNum[];
}

function mirrorFingers(f: FingerNum[]): FingerNum[] {
  return f.map((x) => (6 - x) as FingerNum);
}

function makeStandardExercise(cfg: {
  id: number;
  page: number;
  timeSignature: [number, number];
  tempoMin: number;
  tempoMax: number;
  tempoBeatLabel: '♩' | '♩.';
  noteDurationBeats: number;
  finalHoldBeats: number;
  focus: string;
  ascRhFingers: FingerNum[];
  ascDegreeOffsets?: number[];
  descDegreeOffsets?: number[];
  rhFormulaOverride?: string;
  lhFormulaOverride?: string;
}): BookExerciseDef {
  const ascRh = cfg.ascRhFingers;
  const ascLh = mirrorFingers(ascRh);
  // In all 15 exercises, descending RH uses the exact mirror fingers of ascending RH (1..5),
  // and descending LH uses the exact ascending RH fingers (5..1)! Verified on PDF pp. 97–111!
  const descRh = ascLh;
  const descLh = ascRh;
  // Standard 5-finger position: finger 5 sits on degree 0 (G), finger 4 on -1 (F), ..., finger 1 on -4 (C)
  const ascOffsets = cfg.ascDegreeOffsets ?? ascRh.map((f) => f - 5);
  const descOffsets = cfg.descDegreeOffsets ?? descRh.map((f) => f - 1);

  return {
    id: cfg.id,
    page: cfg.page,
    title: `Exercise ${cfg.id}`,
    rhFormulaAsc: cfg.rhFormulaOverride ?? `${ascRh.join(' ')} ↗`,
    lhFormulaAsc: cfg.lhFormulaOverride ?? `${ascLh.join(' ')} ↗`,
    timeSignature: cfg.timeSignature,
    tempoMin: cfg.tempoMin,
    tempoMax: cfg.tempoMax,
    tempoBeatLabel: cfg.tempoBeatLabel,
    noteDurationBeats: cfg.noteDurationBeats,
    finalHoldBeats: cfg.finalHoldBeats,
    focus: cfg.focus,
    ascDegreeOffsets: ascOffsets,
    descDegreeOffsets: descOffsets,
    ascRhFingers: ascRh,
    ascLhFingers: ascLh,
    descRhFingers: descRh,
    descLhFingers: descLh,
  };
}

/**
 * ALL 15 Exercises verified visually page-by-page against PDF pp. 97–111 (Book pp. 96–110)!
 * Note: Exercises 9, 10, 11 follow the ACTUAL engraved music pages (correcting the book's TOC swap).
 */
export const PIANO_NOTION_EXERCISES_15: BookExerciseDef[] = [
  makeStandardExercise({
    id: 1,
    page: 96,
    timeSignature: [5, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 1,
    finalHoldBeats: 5,
    focus: '5-finger evenness & steady quarter-note hand transfer in 5/4',
    ascRhFingers: [5, 4, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 2,
    page: 97,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Continuous 5-finger eighth-note wave (turnaround on 1 / 5)',
    ascRhFingers: [5, 4, 3, 2, 1, 2, 3, 4],
  }),
  makeStandardExercise({
    id: 3,
    page: 98,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Hanon-style 6th stretch between fingers 1–2 (asc) & 4–5 (desc)',
    ascRhFingers: [5, 4, 3, 2, 1, 2, 3, 4],
    // Verified on PDF p. 99 (Book p. 98): G F E D B D E F (asc) & C D E F A F E D (desc)!
    ascDegreeOffsets: [0, -1, -2, -3, -5, -3, -2, -1],
    descDegreeOffsets: [0, 1, 2, 3, 5, 3, 2, 1],
    rhFormulaOverride: '5 4 3 2 1 ↗ 2 3 4',
    lhFormulaOverride: '1 2 3 4 5 ↗ 4 3 2',
  }),
  makeStandardExercise({
    id: 4,
    page: 99,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Outer-finger anchor (pinky 5 / thumb 1) & widening intervals',
    ascRhFingers: [5, 4, 5, 3, 5, 2, 5, 1],
  }),
  makeStandardExercise({
    id: 5,
    page: 100,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Overlapping 4-note step cascades strengthening fingers 4 & 2',
    ascRhFingers: [5, 4, 3, 2, 4, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 6,
    page: 101,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Lower-half rebound (1–3–2–1 / 5–3–4–5) for agile articulation',
    ascRhFingers: [5, 4, 3, 2, 1, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 7,
    page: 102,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Weak-finger trill preparation (5–4–3–4–5) & 3rd leap release',
    ascRhFingers: [5, 4, 3, 4, 5, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 8,
    page: 103,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Skip-to-thumb leap (3–1) with inner neighbor rebound (2–3–2–1)',
    ascRhFingers: [5, 4, 3, 1, 2, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 9,
    page: 104,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Alternating descending 3rds & ring-finger independence (4–2–3–1)',
    ascRhFingers: [5, 4, 5, 3, 4, 2, 3, 1],
  }),
  makeStandardExercise({
    id: 10,
    page: 105,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Broken-triad drop (5–3–1) into inner oscillation (2–3–2–3–4)',
    ascRhFingers: [5, 3, 1, 2, 3, 2, 3, 4],
  }),
  makeStandardExercise({
    id: 11,
    page: 106,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Full 5th leap (5–1) followed by smooth arch (2–3–4–3–2–1)',
    ascRhFingers: [5, 1, 2, 3, 4, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 12,
    page: 107,
    timeSignature: [4, 4],
    tempoMin: 60,
    tempoMax: 120,
    tempoBeatLabel: '♩',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4,
    focus: 'Rapid thumb/index & 4–5 shake drill (2–1–2–1 / 4–5–4–5)',
    ascRhFingers: [5, 4, 3, 1, 2, 1, 2, 1],
  }),
  makeStandardExercise({
    id: 13,
    page: 108,
    timeSignature: [9, 8],
    tempoMin: 60,
    tempoMax: 100,
    tempoBeatLabel: '♩.',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4.5,
    focus: 'Compound 9/8 descending triplet groups (5–4–3 | 4–3–2 | 3–2–1)',
    ascRhFingers: [5, 4, 3, 4, 3, 2, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 14,
    page: 109,
    timeSignature: [9, 8],
    tempoMin: 60,
    tempoMax: 100,
    tempoBeatLabel: '♩.',
    noteDurationBeats: 0.5,
    finalHoldBeats: 4.5,
    focus: 'Compound 9/8 weaving triplet wave (5–4–3 | 2–3–4 | 3–2–1)',
    ascRhFingers: [5, 4, 3, 2, 3, 4, 3, 2, 1],
  }),
  makeStandardExercise({
    id: 15,
    page: 110,
    timeSignature: [6, 8],
    tempoMin: 60,
    tempoMax: 100,
    tempoBeatLabel: '♩.',
    noteDurationBeats: 0.5,
    finalHoldBeats: 3,
    focus: 'Compound 6/8 broken-third dexterity (5–3–4 | 2–3–1)',
    ascRhFingers: [5, 3, 4, 2, 3, 1],
  }),
];

/**
 * Helper: maps a diatonic degree index in C major (0=C4, 1=D4, ..., 4=G4, 7=C5, etc.)
 * transposed into any target Major key (`keyScaleEntry`) to MIDI pitch + spelled note name.
 */
function diatonicDegreeToNote(
  diatonicDegFromC4: number,
  keyEntry: BookScaleKeyEntry
): { midi: number; name: string } {
  const octaveOffset = Math.floor(diatonicDegFromC4 / 7);
  const deg = ((diatonicDegFromC4 % 7) + 7) % 7;
  const tonicBase = 60 + keyEntry.tonicPc; // Major tonic in octave 4 (C4..B4)
  const midi = tonicBase + octaveOffset * 12 + MAJOR_SEMITONES[deg];
  const name = keyEntry.scaleNotes[deg];
  return { midi, name };
}

export interface ExerciseSequenceBundle {
  ascending: PracticeStep[];
  descending: PracticeStep[];
  all: PracticeStep[];
}

/**
 * Generates the exact 16-bar (7 asc + hold + 7 desc + hold) note & fingering sequence for any Exercise 1–15,
 * in C Major (exact book notation) or optionally transposed to any of the 12 Major keys!
 */
export function buildBookExerciseSequence(
  exercise: BookExerciseDef,
  majorKeyId = 'c-major'
): ExerciseSequenceBundle {
  const keyEntry =
    SCALES_AND_ARPEGGIOS_24.find((k) => k.id === majorKeyId && k.mode === 'major') ??
    SCALES_AND_ARPEGGIOS_24[0];

  const ascending: PracticeStep[] = [];
  // 7 ascending bars: start degree 4 (G4) .. 10 (F5), then hold on 11 (G5)
  for (let bar = 0; bar < 7; bar++) {
    const startDeg = 4 + bar;
    for (let i = 0; i < exercise.ascDegreeOffsets.length; i++) {
      const deg = startDeg + exercise.ascDegreeOffsets[i];
      const { midi: rhMidi, name } = diatonicDegreeToNote(deg, keyEntry);
      const lhMidi = rhMidi - 12;
      ascending.push({
        rhMidi,
        lhMidi,
        rhFinger: exercise.ascRhFingers[i],
        lhFinger: exercise.ascLhFingers[i],
        noteName: name,
        rhVexKey: spelledNoteToVexKey(name, rhMidi),
        lhVexKey: spelledNoteToVexKey(name, lhMidi),
        durationBeats: exercise.noteDurationBeats,
      });
    }
  }
  // Final ascending hold on G5 (deg 11)
  {
    const { midi: rhMidi, name } = diatonicDegreeToNote(11, keyEntry);
    const lhMidi = rhMidi - 12;
    ascending.push({
      rhMidi,
      lhMidi,
      rhFinger: 5,
      lhFinger: 1,
      noteName: name,
      rhVexKey: spelledNoteToVexKey(name, rhMidi),
      lhVexKey: spelledNoteToVexKey(name, lhMidi),
      durationBeats: exercise.finalHoldBeats,
    });
  }

  const descending: PracticeStep[] = [];
  // 7 descending bars: start degree 7 (C5) .. 1 (D4), then hold on 0 (C4)
  for (let bar = 0; bar < 7; bar++) {
    const startDeg = 7 - bar;
    for (let i = 0; i < exercise.descDegreeOffsets.length; i++) {
      const deg = startDeg + exercise.descDegreeOffsets[i];
      const { midi: rhMidi, name } = diatonicDegreeToNote(deg, keyEntry);
      const lhMidi = rhMidi - 12;
      descending.push({
        rhMidi,
        lhMidi,
        rhFinger: exercise.descRhFingers[i],
        lhFinger: exercise.descLhFingers[i],
        noteName: name,
        rhVexKey: spelledNoteToVexKey(name, rhMidi),
        lhVexKey: spelledNoteToVexKey(name, lhMidi),
        durationBeats: exercise.noteDurationBeats,
      });
    }
  }
  // Final descending hold on C4 (deg 0)
  {
    const { midi: rhMidi, name } = diatonicDegreeToNote(0, keyEntry);
    const lhMidi = rhMidi - 12;
    descending.push({
      rhMidi,
      lhMidi,
      rhFinger: 1,
      lhFinger: 5,
      noteName: name,
      rhVexKey: spelledNoteToVexKey(name, rhMidi),
      lhVexKey: spelledNoteToVexKey(name, lhMidi),
      durationBeats: exercise.finalHoldBeats,
    });
  }

  return {
    ascending,
    descending,
    all: [...ascending, ...descending],
  };
}

// ============================================================================
// 5. TWO-TRACK MIDI BUILDERS (Sends Directly Into PiaMid Falling Notes & Score!)
// ============================================================================

/**
 * Converts any Piano Notion sequence (Scale, Arpeggio, or Exercise) into a clean 2-track ParsedMidiFile
 * (Track 0 = R.H. Treble, Track 1 = L.H. Bass) ready for PiaMid's Falling Notes, VexFlow Score, Metronome & Loop!
 */
export function practiceStepsToParsedMidi(params: {
  title: string;
  steps: PracticeStep[];
  bpm: number;
  handMode?: HandMode;
  timeSignature?: [number, number];
}): ParsedMidiFile {
  const { title, steps, bpm, handMode = 'both', timeSignature = [4, 4] } = params;
  const quarterMs = 60000 / Math.max(40, bpm);
  const notes: ParsedMidiNote[] = [];

  let cursorBeats = 0;
  for (const step of steps) {
    const startMs = Math.round(cursorBeats * quarterMs);
    const durMs = Math.max(80, Math.round(step.durationBeats * quarterMs * 0.92));
    if (handMode === 'both' || handMode === 'rh') {
      notes.push({
        note: step.rhMidi,
        velocity: 88,
        startTimeMs: startMs,
        durationMs: durMs,
        startBeat: cursorBeats,
        durationBeats: step.durationBeats * 0.92,
        channel: 0,
        track: 0,
      });
    }
    if (handMode === 'both' || handMode === 'lh') {
      notes.push({
        note: step.lhMidi,
        velocity: 80,
        startTimeMs: startMs,
        durationMs: durMs,
        startBeat: cursorBeats,
        durationBeats: step.durationBeats * 0.92,
        channel: 1,
        track: 1,
      });
    }
    cursorBeats += step.durationBeats;
  }

  return {
    name: `${title}.mid`,
    durationMs: Math.max(1000, Math.round(cursorBeats * quarterMs + 400)),
    tracks: handMode === 'both' ? 2 : 1,
    bpm,
    timeSignature,
    notes: notes.sort((a, b) => a.startTimeMs - b.startTimeMs || a.note - b.note),
  };
}

/**
 * Converts a resolved Piano Notion chord (playing all inversions / 2-hand voicings sequentially)
 * into a 2-track ParsedMidiFile for PiaMid's Falling Notes & Sheet Music panel!
 */
export function chordVoicingsToParsedMidi(
  chord: ResolvedBookChord,
  bpm = 84,
  handMode: HandMode = 'both'
): ParsedMidiFile {
  const quarterMs = 60000 / Math.max(40, bpm);
  const notes: ParsedMidiNote[] = [];

  let cursorBeats = 0;
  for (const voicing of chord.voicings) {
    const startMs = Math.round(cursorBeats * quarterMs);
    const durBeats = 2;
    const durMs = Math.round(durBeats * quarterMs * 0.92);

    if (handMode === 'both' || handMode === 'rh') {
      for (const m of voicing.rhMidi) {
        notes.push({
          note: m,
          velocity: 86,
          startTimeMs: startMs,
          durationMs: durMs,
          startBeat: cursorBeats,
          durationBeats: durBeats * 0.92,
          channel: 0,
          track: 0,
        });
      }
    }
    if (handMode === 'both' || handMode === 'lh') {
      for (const m of voicing.lhMidi) {
        notes.push({
          note: m,
          velocity: 78,
          startTimeMs: startMs,
          durationMs: durMs,
          startBeat: cursorBeats,
          durationBeats: durBeats * 0.92,
          channel: 1,
          track: 1,
        });
      }
    }
    cursorBeats += durBeats;
  }

  return {
    name: `${chord.displayName} — Inversions & Voicings.mid`,
    durationMs: Math.max(1000, Math.round(cursorBeats * quarterMs + 400)),
    tracks: handMode === 'both' ? 2 : 1,
    bpm,
    timeSignature: [4, 4],
    notes: notes.sort((a, b) => a.startTimeMs - b.startTimeMs || a.note - b.note),
  };
}
