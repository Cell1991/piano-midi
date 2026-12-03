import { ParsedMidiFile, ParsedMidiNote } from '../types/midi';

const PC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export type ScaleCategory =
  | 'modes8'
  | 'melodic'
  | 'harmonic'
  | 'pentatonic_sym';

export interface ScaleDefinition {
  id: string;
  name: string;
  category: ScaleCategory;
  intervals: number[]; // semitones from root (0..12)
  formula: string;
  mood: string;
  useWithChords: string;
}

export interface ArpeggioDefinition {
  id: string;
  name: string;
  formula: string;
  description: string;
  intervals: number[]; // semitones across 1-2 octaves
}

export interface TechniqueLesson {
  id: string;
  title: string;
  level: 'Intermediate' | 'Advanced' | 'Pro';
  summary: string;
  steps: string[];
  exampleLabel: string;
  /** Intervals relative to root (in semitones) */
  chordSequenceIntervals: number[][];
}

export const SCALE_CATEGORIES: { id: ScaleCategory; label: string }[] = [
  { id: 'modes8', label: '8 Modes (Diatonic + Bebop)' },
  { id: 'melodic', label: 'Melodic Minor & Modes' },
  { id: 'harmonic', label: 'Harmonic Minor & Modes' },
  { id: 'pentatonic_sym', label: 'Pentatonic / Blues / Sym' },
];

export const SCALES_CATALOG: ScaleDefinition[] = [
  // 8 Core Modes (7 Diatonic + 8th Bebop Dominant)
  {
    id: 'ionian',
    name: '1. Ionian (Major)',
    category: 'modes8',
    intervals: [0, 2, 4, 5, 7, 9, 11, 12],
    formula: '1 - 2 - 3 - 4 - 5 - 6 - 7',
    mood: 'Bright, stable, and resolved',
    useWithChords: 'Imaj7, I6/9, Iadd9',
  },
  {
    id: 'dorian',
    name: '2. Dorian',
    category: 'modes8',
    intervals: [0, 2, 3, 5, 7, 9, 10, 12],
    formula: '1 - 2 - b3 - 4 - 5 - 6 - b7',
    mood: 'Cool, soulful Jazz / Funk / Neo-Soul',
    useWithChords: 'iim7, m9, m11, m13',
  },
  {
    id: 'phrygian',
    name: '3. Phrygian',
    category: 'modes8',
    intervals: [0, 1, 3, 5, 7, 8, 10, 12],
    formula: '1 - b2 - b3 - 4 - 5 - b6 - b7',
    mood: 'Dark, mysterious, Spanish / Flamenco color',
    useWithChords: 'iiim7, sus4(b9)',
  },
  {
    id: 'lydian',
    name: '4. Lydian',
    category: 'modes8',
    intervals: [0, 2, 4, 6, 7, 9, 11, 12],
    formula: '1 - 2 - 3 - #4 - 5 - 6 - 7',
    mood: 'Dreamy, floating, Film Score / Fusion',
    useWithChords: 'IVmaj7, maj9#11',
  },
  {
    id: 'mixolydian',
    name: '5. Mixolydian',
    category: 'modes8',
    intervals: [0, 2, 4, 5, 7, 9, 10, 12],
    formula: '1 - 2 - 3 - 4 - 5 - 6 - b7',
    mood: 'Bluesy, upbeat, strong pull to Tonic',
    useWithChords: 'V7, V9, V13, 13sus4',
  },
  {
    id: 'aeolian',
    name: '6. Aeolian (Natural Minor)',
    category: 'modes8',
    intervals: [0, 2, 3, 5, 7, 8, 10, 12],
    formula: '1 - 2 - b3 - 4 - 5 - b6 - b7',
    mood: 'Melancholic, emotional Ballad / Pop Minor',
    useWithChords: 'vim7, im7, bVImaj7',
  },
  {
    id: 'locrian',
    name: '7. Locrian',
    category: 'modes8',
    intervals: [0, 1, 3, 5, 6, 8, 10, 12],
    formula: '1 - b2 - b3 - 4 - b5 - b6 - b7',
    mood: 'Tense, unstable, seeking resolution',
    useWithChords: 'viim7b5, Half-Diminished',
  },
  {
    id: 'bebop-dom',
    name: '8. Bebop Dominant (8-Note Mode)',
    category: 'modes8',
    intervals: [0, 2, 4, 5, 7, 9, 10, 11, 12],
    formula: '1 - 2 - 3 - 4 - 5 - 6 - b7 - 7',
    mood: '8-note Jazz solo scale aligning chord tones on downbeats',
    useWithChords: 'V7, V13, ii–V7 Lines',
  },

  // Melodic Minor & Modes
  {
    id: 'melodic-minor',
    name: 'Melodic Minor (Jazz Minor)',
    category: 'melodic',
    intervals: [0, 2, 3, 5, 7, 9, 11, 12],
    formula: '1 - 2 - b3 - 4 - 5 - 6 - 7',
    mood: 'Sophisticated minor with a Major 7th color',
    useWithChords: 'm(maj7), m6/9',
  },
  {
    id: 'dorian-b2',
    name: 'Dorian b2 (Phrygian #6)',
    category: 'melodic',
    intervals: [0, 1, 3, 5, 7, 9, 10, 12],
    formula: '1 - b2 - b3 - 4 - 5 - 6 - b7',
    mood: 'Mode 2 of Melodic Minor — modern dark texture',
    useWithChords: 'sus4(b9), Phrygian Vamps',
  },
  {
    id: 'lydian-aug',
    name: 'Lydian Augmented',
    category: 'melodic',
    intervals: [0, 2, 4, 6, 8, 9, 11, 12],
    formula: '1 - 2 - 3 - #4 - #5 - 6 - 7',
    mood: 'Mode 3 of Melodic Minor — wide and mysterious',
    useWithChords: 'maj7#5, maj9#11',
  },
  {
    id: 'lydian-dom',
    name: 'Lydian Dominant (Overtone)',
    category: 'melodic',
    intervals: [0, 2, 4, 6, 7, 9, 10, 12],
    formula: '1 - 2 - 3 - #4 - 5 - 6 - b7',
    mood: 'Mode 4 — prime scale for Tritone Sub chords',
    useWithChords: '7#11, bII9#11, IV7',
  },
  {
    id: 'mixolydian-b6',
    name: 'Mixolydian b6 (Hindu)',
    category: 'melodic',
    intervals: [0, 2, 4, 5, 7, 8, 10, 12],
    formula: '1 - 2 - 3 - 4 - 5 - b6 - b7',
    mood: 'Mode 5 — blends bright major and bittersweet minor',
    useWithChords: 'V7b13, 9b13',
  },
  {
    id: 'locrian-nat2',
    name: 'Locrian #2 (Half-Dim)',
    category: 'melodic',
    intervals: [0, 2, 3, 5, 6, 8, 10, 12],
    formula: '1 - 2 - b3 - 4 - b5 - b6 - b7',
    mood: 'Mode 6 — smoother than natural Locrian over m7b5',
    useWithChords: 'm7b5, m9b5',
  },
  {
    id: 'altered',
    name: 'Altered Scale (Super Locrian)',
    category: 'melodic',
    intervals: [0, 1, 3, 4, 6, 8, 10, 12],
    formula: '1 - b9 - #9 - 3 - #11 - b13 - b7',
    mood: 'Mode 7 — maximum dominant tension before resolving to I',
    useWithChords: 'V7alt, V7#9b13, V7b9',
  },

  // Harmonic Minor & Modes
  {
    id: 'harmonic-minor',
    name: 'Harmonic Minor',
    category: 'harmonic',
    intervals: [0, 2, 3, 5, 7, 8, 11, 12],
    formula: '1 - 2 - b3 - 4 - 5 - b6 - 7',
    mood: 'Classical, dramatic, Neo-Classical / Chopin feel',
    useWithChords: 'm(maj7), ivm - V7 - i',
  },
  {
    id: 'phrygian-dom',
    name: 'Phrygian Dominant (Spanish Gypsy)',
    category: 'harmonic',
    intervals: [0, 1, 4, 5, 7, 8, 10, 12],
    formula: '1 - b2 - 3 - 4 - 5 - b6 - b7',
    mood: 'Mode 5 of Harmonic Minor — resolves V7b9 → i',
    useWithChords: 'V7b9, V7b9b13 (in Minor)',
  },
  {
    id: 'lydian-sharp2',
    name: 'Lydian #2',
    category: 'harmonic',
    intervals: [0, 3, 4, 6, 7, 9, 11, 12],
    formula: '1 - #2 - 3 - #4 - 5 - 6 - 7',
    mood: 'Mode 6 of Harmonic Minor — exotic and powerful',
    useWithChords: 'bVImaj7#11',
  },
  {
    id: 'ultralocrian',
    name: 'Super Locrian bb7 (Diminished)',
    category: 'harmonic',
    intervals: [0, 1, 3, 4, 6, 8, 9, 12],
    formula: '1 - b2 - b3 - b4 - b5 - b6 - bb7',
    mood: 'Mode 7 of Harmonic Minor — tailored for Dim7 chords',
    useWithChords: 'vii°7',
  },

  // Pentatonic, Blues & Symmetric
  {
    id: 'maj-pent',
    name: 'Major Pentatonic',
    category: 'pentatonic_sym',
    intervals: [0, 2, 4, 7, 9, 12],
    formula: '1 - 2 - 3 - 5 - 6',
    mood: 'Open, consonant, zero avoid notes (Gospel / Pop / Country)',
    useWithChords: 'I, I6/9, IV, V',
  },
  {
    id: 'min-pent',
    name: 'Minor Pentatonic',
    category: 'pentatonic_sym',
    intervals: [0, 3, 5, 7, 10, 12],
    formula: '1 - b3 - 4 - 5 - b7',
    mood: 'Most versatile scale for Pop / Rock / R&B improvisation',
    useWithChords: 'im7, IV7, V7#9',
  },
  {
    id: 'blues',
    name: 'Minor Blues Scale',
    category: 'pentatonic_sym',
    intervals: [0, 3, 5, 6, 7, 10, 12],
    formula: '1 - b3 - 4 - b5 - 5 - b7',
    mood: 'Adds the b5 blue note for soulful Blues / Gospel phrasing',
    useWithChords: 'I7, IV7, V7, im7',
  },
  {
    id: 'whole-tone',
    name: 'Whole Tone Scale',
    category: 'pentatonic_sym',
    intervals: [0, 2, 4, 6, 8, 10, 12],
    formula: '1 - 2 - 3 - #4 - #5 - b7',
    mood: 'Floating, ambiguous Debussy / Impressionist color',
    useWithChords: 'V7#5, V9#5, Aug',
  },
  {
    id: 'dim-hw',
    name: 'Diminished (Half-Whole, 8-Note)',
    category: 'pentatonic_sym',
    intervals: [0, 1, 3, 4, 6, 7, 9, 10, 12],
    formula: '1 - b2 - #2 - 3 - #4 - 5 - 6 - b7',
    mood: 'Symmetrical 8-note Jazz scale over Dominant chords',
    useWithChords: 'V13b9, V7#9',
  },
  {
    id: 'double-harmonic',
    name: 'Double Harmonic Major (Arabic)',
    category: 'pentatonic_sym',
    intervals: [0, 1, 4, 5, 7, 8, 11, 12],
    formula: '1 - b2 - 3 - 4 - 5 - b6 - 7',
    mood: 'Rich Middle-Eastern ornamental color',
    useWithChords: 'Imaj7, bII',
  },
  {
    id: 'hirajoshi',
    name: 'Hirajoshi (Japanese Pentatonic)',
    category: 'pentatonic_sym',
    intervals: [0, 2, 3, 7, 8, 12],
    formula: '1 - 2 - b3 - 5 - b6',
    mood: 'Serene, crystalline traditional Japanese mood',
    useWithChords: 'im, bVImaj7',
  },
];

export const ARPEGGIO_PATTERNS: ArpeggioDefinition[] = [
  {
    id: 'arp-maj9',
    name: 'Maj9 Open Spread (1–5–9–3–7–9)',
    formula: '1 - 5 - 9 - 3 - 7 - 9',
    description: 'Wide open arpeggio spread ideal for lush intros and outros',
    intervals: [0, 7, 14, 16, 23, 26],
  },
  {
    id: 'arp-m11',
    name: 'Minor 11 Quartal Sweep',
    formula: '1 - b3 - 5 - b7 - 9 - 11',
    description: 'Clean modern Neo-Soul / Lo-Fi ascending sweep',
    intervals: [0, 3, 7, 10, 14, 17, 24],
  },
  {
    id: 'arp-dom13',
    name: 'Dominant 13th Jazz Line',
    formula: '1 - 3 - 5 - b7 - 9 - 13',
    description: 'Full dominant 13th arpeggio leading smoothly to Tonic',
    intervals: [0, 4, 7, 10, 14, 21, 24],
  },
  {
    id: 'arp-dim7',
    name: 'Symmetrical Diminished 7th',
    formula: '1 - b3 - b5 - bb7 (every 3 semitones)',
    description: 'Moves in minor 3rds — great as a chromatic passing run',
    intervals: [0, 3, 6, 9, 12, 15, 18, 21, 24],
  },
  {
    id: 'arp-pent-cascade',
    name: 'Pentatonic Cascade (1–2–3–5–6)',
    formula: '1 - 2 - 3 - 5 - 6 - 8 - 9',
    description: 'Alternating pentatonic fill for Pop and Gospel phrase endings',
    intervals: [0, 2, 4, 7, 9, 12, 14, 16, 19],
  },
];

export const PIANO_TECHNIQUES: TechniqueLesson[] = [
  {
    id: 'shell-voicing',
    title: '1. Shell Voicings (3 & 7 Guide Tones)',
    level: 'Intermediate',
    summary:
      'Play Root + 3rd + 7th in the left hand (omitting the 5th) for a clean, uncluttered sound, leaving the right hand free for melody or 9/11/13 extensions.',
    steps: [
      'Anchor the Root in the low bass register',
      'Pair the 3rd and 7th (Guide Tones) to define Major/Minor/Dom7 quality',
      'In a ii–V–I progression, the 7th of each chord resolves down a half-step to the 3rd of the next',
    ],
    exampleLabel: 'Audition Shell Voicing (ii7 → V7 → Imaj7)',
    chordSequenceIntervals: [
      [2, 17, 24], // Dm7 shell (D, F, C)
      [7, 17, 23], // G7 shell (G, F, B)
      [0, 16, 23], // Cmaj7 shell (C, E, B)
    ],
  },
  {
    id: 'rootless-voicing',
    title: '2. Rootless Voicings (Bill Evans Style)',
    level: 'Advanced',
    summary:
      'Omit the Root from the left hand (let a bass player or low octave handle it) and voice 3-5-7-9 or 7-9-3-5 for a tight, sophisticated jazz sound.',
    steps: [
      'Type A: Start with the 3rd on the bottom (3 - 5 - 7 - 9)',
      'Type B: Start with the 7th on the bottom (7 - 9 - 3 - 5)',
      'Alternate Type A → Type B through ii–V–I for minimal hand movement',
    ],
    exampleLabel: 'Audition Rootless ii9 → V13 → Imaj9',
    chordSequenceIntervals: [
      [17, 21, 24, 28], // Dm9 rootless (F A C E)
      [17, 21, 23, 28], // G13 rootless (F A B E)
      [16, 19, 23, 26], // Cmaj9 rootless (E G B D)
    ],
  },
  {
    id: 'drop2-voicing',
    title: '3. Drop-2 Voicing (Big Band Spread)',
    level: 'Advanced',
    summary:
      'Take the 2nd highest note of a 4-note close chord and drop it down an octave, splitting the chord evenly (2+2) between left and right hands.',
    steps: [
      'Start with a close-position chord such as C–E–G–B',
      'Drop the 2nd note from the top (G) down one octave into the bass',
      'Resulting G – C – E – B spread sounds wide and orchestral',
    ],
    exampleLabel: 'Audition Drop-2 (Cmaj7 → Am7 → Fmaj7)',
    chordSequenceIntervals: [
      [7, 12, 16, 23], // Cmaj7 drop 2
      [4, 9, 12, 19],  // Am7 drop 2
      [0, 5, 9, 16],   // Fmaj7 drop 2
    ],
  },
  {
    id: 'gospel-grace',
    title: '4. Gospel Slide / Grace Note',
    level: 'Pro',
    summary:
      'Quickly flick from an adjacent chromatic key (e.g. b3 → 3 or b5 → 5) right before landing on the full chord for expressive R&B / Gospel phrasing.',
    steps: [
      'Slide your index or middle finger from a half-step below into the 3rd of the chord',
      'Hold the remaining chord tones steady to create contrast against the grace note',
    ],
    exampleLabel: 'Audition Gospel Walk & Resolution',
    chordSequenceIntervals: [
      [0, 15, 19, 26], // quick minor-3rd color
      [0, 16, 19, 26], // resolve to Major 9
    ],
  },
];

export function buildScaleMidiNotes(rootPc: number, intervals: number[], octave = 4): number[] {
  const base = (octave + 1) * 12 + (((rootPc % 12) + 12) % 12);
  return intervals.map((iv) => base + iv).filter((n) => n >= 21 && n <= 108);
}

export function sequenceToParsedMidi(
  title: string,
  midiNotes: number[],
  stepMs = 260
): ParsedMidiFile {
  const notes: ParsedMidiNote[] = midiNotes.map((note, idx) => ({
    note,
    velocity: 88,
    startTimeMs: 400 + idx * stepMs,
    durationMs: Math.max(180, stepMs - 30),
    channel: 0,
    track: 0,
  }));

  return {
    name: title,
    durationMs: 400 + midiNotes.length * stepMs + 400,
    notes,
    tracks: 1,
    bpm: Math.round(60000 / stepMs),
    timeSignature: [4, 4],
  };
}

export function getRootName(rootPc: number): string {
  return PC_NAMES[((rootPc % 12) + 12) % 12];
}
