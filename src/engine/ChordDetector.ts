import { ChordResult } from '../types/midi';

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

interface ChordPattern {
  mask: number;
  suffix: string;
  quality: string;
  priority: number;
}

// 12-bit pitch-class masks relative to root (bit 0 = root)
const CHORD_PATTERNS: ChordPattern[] = [
  // Exact triads & suspended
  { mask: 0b000010010001, suffix: '', quality: 'Major', priority: 100 },
  { mask: 0b000010001001, suffix: 'm', quality: 'Minor', priority: 100 },
  { mask: 0b000001001001, suffix: 'dim', quality: 'Diminished', priority: 95 },
  { mask: 0b000100010001, suffix: 'aug', quality: 'Augmented', priority: 95 },
  { mask: 0b000010100001, suffix: 'sus4', quality: 'Suspended 4', priority: 92 },
  { mask: 0b000010000101, suffix: 'sus2', quality: 'Suspended 2', priority: 92 },
  { mask: 0b000010000001, suffix: '5', quality: 'Power', priority: 80 },

  // 6th & 6/9
  { mask: 0b001010010001, suffix: '6', quality: 'Major 6', priority: 94 },
  { mask: 0b001010001001, suffix: 'm6', quality: 'Minor 6', priority: 94 },
  { mask: 0b001010010101, suffix: '6/9', quality: 'Major 6/9', priority: 96 },
  { mask: 0b001010001101, suffix: 'm6/9', quality: 'Minor 6/9', priority: 96 },

  // 7th chords (with full and no-5th voicings)
  { mask: 0b100010010001, suffix: 'maj7', quality: 'Major 7', priority: 99 },
  { mask: 0b100000010001, suffix: 'maj7(no5)', quality: 'Major 7 (no5)', priority: 88 },
  { mask: 0b010010010001, suffix: '7', quality: 'Dominant 7', priority: 99 },
  { mask: 0b010000010001, suffix: '7(no5)', quality: 'Dominant 7 (no5)', priority: 87 },
  { mask: 0b010010001001, suffix: 'm7', quality: 'Minor 7', priority: 99 },
  { mask: 0b010000001001, suffix: 'm7(no5)', quality: 'Minor 7 (no5)', priority: 87 },
  { mask: 0b100010001001, suffix: 'm(maj7)', quality: 'Minor Major 7', priority: 97 },
  { mask: 0b010001001001, suffix: 'm7b5', quality: 'Half-Diminished', priority: 98 },
  { mask: 0b001001001001, suffix: 'dim7', quality: 'Diminished 7', priority: 98 },
  { mask: 0b010010100001, suffix: '7sus4', quality: '7 Sus4', priority: 95 },
  { mask: 0b100100010001, suffix: 'maj7#5', quality: 'Augmented Maj7', priority: 95 },

  // 9th & add9
  { mask: 0b000010010101, suffix: 'add9', quality: 'Add 9', priority: 95 },
  { mask: 0b000010001101, suffix: 'm(add9)', quality: 'Minor Add 9', priority: 95 },
  { mask: 0b010010010101, suffix: '9', quality: 'Dominant 9', priority: 98 },
  { mask: 0b010000010101, suffix: '9(no5)', quality: 'Dominant 9 (no5)', priority: 89 },
  { mask: 0b100010010101, suffix: 'maj9', quality: 'Major 9', priority: 99 },
  { mask: 0b100000010101, suffix: 'maj9(no5)', quality: 'Major 9 (no5)', priority: 89 },
  { mask: 0b010010001101, suffix: 'm9', quality: 'Minor 9', priority: 99 },
  { mask: 0b010000001101, suffix: 'm9(no5)', quality: 'Minor 9 (no5)', priority: 89 },
  { mask: 0b010010100101, suffix: '9sus4', quality: '9 Sus4', priority: 96 },
  { mask: 0b010000100101, suffix: '9sus4', quality: '9 Sus4 (no5)', priority: 88 },

  // 11th, 13th & Altered Jazz/Neo-Soul
  { mask: 0b010010101101, suffix: 'm11', quality: 'Minor 11', priority: 99 },
  { mask: 0b010000101101, suffix: 'm11', quality: 'Minor 11 (no5)', priority: 92 },
  { mask: 0b011010010101, suffix: '13', quality: 'Dominant 13', priority: 99 },
  { mask: 0b011010010001, suffix: '13', quality: 'Dominant 13 (no9)', priority: 93 },
  { mask: 0b011000010101, suffix: '13', quality: 'Dominant 13 (no5)', priority: 92 },
  { mask: 0b011010100101, suffix: '13sus4', quality: '13 Sus4', priority: 98 },
  { mask: 0b011000100101, suffix: '13sus4', quality: '13 Sus4 (no5)', priority: 90 },
  { mask: 0b100011010101, suffix: 'maj9#11', quality: 'Lydian Maj9', priority: 98 },
  { mask: 0b100011010001, suffix: 'maj7#11', quality: 'Lydian Maj7', priority: 96 },
  { mask: 0b010011010101, suffix: '9#11', quality: 'Lydian Dom 9', priority: 98 },
  { mask: 0b010010010011, suffix: '7b9', quality: 'Dom 7 Flat 9', priority: 97 },
  { mask: 0b010010011001, suffix: '7#9', quality: 'Dom 7 Sharp 9', priority: 97 },
  { mask: 0b010100011011, suffix: '7alt', quality: 'Altered Dom', priority: 98 },
  { mask: 0b010100010011, suffix: '7b9b13', quality: 'Altered Dom', priority: 97 },
  { mask: 0b010100011001, suffix: '7#9b13', quality: 'Altered Dom', priority: 97 },
];

export function midiNoteToName(note: number): string {
  const octave = Math.floor(note / 12) - 1;
  return `${NOTE_NAMES[note % 12]}${octave}`;
}

export function midiNoteToPitchClass(note: number): string {
  return NOTE_NAMES[note % 12];
}

export function pitchClassNameToIndex(name: string): number {
  const idx = NOTE_NAMES.indexOf(name);
  return idx >= 0 ? idx : 0;
}

export function isBlackKey(note: number): boolean {
  const pc = note % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

/**
 * High-accuracy scored chord detector supporting triads, no-5th voicings,
 * inversions/slash chords, 7ths, 9ths, 11ths, 13ths, and altered dominants.
 */
export function detectChord(midiNotes: number[]): ChordResult | null {
  if (midiNotes.length === 0) return null;

  const sorted = [...midiNotes].sort((a, b) => a - b);
  const noteNames = sorted.map(midiNoteToName);

  if (sorted.length < 2) {
    const pcName = NOTE_NAMES[sorted[0] % 12];
    return {
      name: pcName,
      root: pcName,
      quality: 'Single Note',
      bass: pcName,
      notes: noteNames,
      midiNotes: sorted,
    };
  }

  let pitchMask = 0;
  for (const n of sorted) {
    pitchMask |= 1 << (n % 12);
  }

  const bassPc = sorted[0] % 12;
  const bassName = NOTE_NAMES[bassPc];

  const candidates: number[] = [bassPc];
  for (let pc = 0; pc < 12; pc++) {
    if (pc !== bassPc && (pitchMask & (1 << pc)) !== 0) {
      candidates.push(pc);
    }
  }

  let bestMatch: {
    score: number;
    rootPc: number;
    pattern: ChordPattern;
  } | null = null;

  for (const rootPc of candidates) {
    const rotated = ((pitchMask >> rootPc) | (pitchMask << (12 - rootPc))) & 0xfff;
    const isRootInBass = rootPc === bassPc;

    for (const pattern of CHORD_PATTERNS) {
      if (rotated === pattern.mask) {
        const score = pattern.priority + (isRootInBass ? 25 : 0);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { score, rootPc, pattern };
        }
      }
    }
  }

  if (bestMatch) {
    const rootName = NOTE_NAMES[bestMatch.rootPc];
    const baseName = `${rootName}${bestMatch.pattern.suffix}`;
    const name = bestMatch.rootPc === bassPc ? baseName : `${baseName}/${bassName}`;
    return {
      name,
      root: rootName,
      quality: bestMatch.pattern.quality,
      bass: bassName,
      notes: noteNames,
      midiNotes: sorted,
    };
  }

  if (sorted.length === 2) {
    const interval = (sorted[1] - sorted[0]) % 12;
    const intervalNames: Record<number, string> = {
      1: 'Minor 2nd',
      2: 'Major 2nd',
      3: 'Minor 3rd',
      4: 'Major 3rd',
      5: 'Perfect 4th',
      6: 'Tritone',
      7: 'Perfect 5th',
      8: 'Minor 6th',
      9: 'Major 6th',
      10: 'Minor 7th',
      11: 'Major 7th',
      0: 'Octave',
    };
    return {
      name: `${bassName} (${intervalNames[interval] ?? 'Interval'})`,
      root: bassName,
      quality: intervalNames[interval] ?? 'Interval',
      bass: bassName,
      notes: noteNames,
      midiNotes: sorted,
    };
  }

  return {
    name: `${bassName} Cluster`,
    root: bassName,
    quality: 'Custom Voicing',
    bass: bassName,
    notes: noteNames,
    midiNotes: sorted,
  };
}
