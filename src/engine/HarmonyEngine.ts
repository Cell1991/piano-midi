import { ParsedMidiFile, ParsedMidiNote } from '../types/midi';

const PC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export interface HarmonyChord {
  symbol: string;
  roman: string;
  role: string;
  midiNotes: number[];
  durationBeats: number;
}

export interface HarmonyMove {
  title: string;
  technique: string;
  description: string;
  chords: HarmonyChord[];
}

export interface ChordGuidance {
  rootName: string;
  upgrades: HarmonyMove[];
  approaches: HarmonyMove[];
  destinations: HarmonyMove[];
}

export interface ProgressionBlueprint {
  id: string;
  name: string;
  style: string;
  description: string;
  chords: HarmonyChord[];
}

function buildVoicing(rootPc: number, intervals: number[], baseOctave = 4): number[] {
  const rootMidi = (baseOctave + 1) * 12 + (rootPc % 12);
  return intervals.map((iv) => rootMidi + iv);
}

function pcName(pc: number): string {
  return PC_NAMES[((pc % 12) + 12) % 12];
}

/**
 * Generates dynamic, pro-level harmony guidance (Upgrades, Approaches, Next Destinations)
 * anchored to any MIDI root pitch class the user is playing.
 */
export function getChordGuidance(rootPc: number, quality = 'Major'): ChordGuidance {
  const r = ((rootPc % 12) + 12) % 12;
  const rootName = pcName(r);
  const isMinor = quality.toLowerCase().includes('minor') && !quality.toLowerCase().includes('major');

  const upgrades: HarmonyMove[] = isMinor
    ? [
        {
          title: `${rootName}m9 (Neo-Soul / R&B)`,
          technique: '9th Extension',
          description: 'Adds 7th and 9th color tones for a warm, floating minor sound',
          chords: [
            {
              symbol: `${rootName}m9`,
              roman: 'i9',
              role: 'Warm Minor Voicing',
              midiNotes: buildVoicing(r, [-12, 3, 7, 10, 14], 4),
              durationBeats: 4,
            },
          ],
        },
        {
          title: `${rootName}m11 (Quartal Modern)`,
          technique: '11th Quartal Voicing',
          description: 'Open 4th-stack voicing for a clean modern Jazz / Lo-fi texture',
          chords: [
            {
              symbol: `${rootName}m11`,
              roman: 'i11',
              role: 'Open Quartal',
              midiNotes: buildVoicing(r, [-12, 3, 5, 10, 14], 4),
              durationBeats: 4,
            },
          ],
        },
      ]
    : [
        {
          title: `${rootName}maj9 (Rich Tonic)`,
          technique: 'Maj7 + 9th Extension',
          description: 'Replaces a plain triad with Maj9 for a lush Jazz/Pop tonic feel',
          chords: [
            {
              symbol: `${rootName}maj9`,
              roman: 'Imaj9',
              role: 'Lush Tonic',
              midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
              durationBeats: 4,
            },
          ],
        },
        {
          title: `${rootName}6/9 (Warm Gospel / Bossa)`,
          technique: 'Pentatonic Cluster 6/9',
          description: 'Zero harsh semitones — warm and open for intros or final resolutions',
          chords: [
            {
              symbol: `${rootName}6/9`,
              roman: 'I6/9',
              role: 'Warm Tonic',
              midiNotes: buildVoicing(r, [-12, 4, 9, 14, 19], 4),
              durationBeats: 4,
            },
          ],
        },
        {
          title: `${rootName}maj9#11 (Lydian Dreamy)`,
          technique: 'Lydian #11 Color',
          description: 'Adds #11 for a dreamy cinematic / Neo-Soul atmosphere',
          chords: [
            {
              symbol: `${rootName}maj9#11`,
              roman: 'Imaj9#11',
              role: 'Lydian Color',
              midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14, 18], 4),
              durationBeats: 4,
            },
          ],
        },
      ];

  // Approaches (how to lead into or return to this chord)
  const iiRoot = (r + 2) % 12;
  const vRoot = (r + 7) % 12;
  const tritoneRoot = (r + 1) % 12;
  const dimRoot = (r + 11) % 12;
  const ivRoot = (r + 5) % 12;
  const bVIIRoot = (r + 10) % 12;

  const approaches: HarmonyMove[] = [
    {
      title: `ii–V–I into ${rootName}`,
      technique: 'Secondary ii–V Cadence',
      description: `Approach ${rootName} via ${pcName(iiRoot)}m9 → ${pcName(vRoot)}13 for strong harmonic pull`,
      chords: [
        {
          symbol: `${pcName(iiRoot)}m9`,
          roman: 'ii9',
          role: 'Subdominant',
          midiNotes: buildVoicing(iiRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(vRoot)}13`,
          roman: 'V13',
          role: 'Dominant',
          midiNotes: buildVoicing(vRoot, [-12, 4, 10, 14, 21], 4),
          durationBeats: 2,
        },
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Target',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      title: `Tritone Sub (${pcName(tritoneRoot)}9#11 → ${rootName})`,
      technique: 'Tritone Substitution (bII7)',
      description: 'Substitutes V7 with a chord a half-step above target for smooth chromatic bass motion',
      chords: [
        {
          symbol: `${pcName(iiRoot)}m9`,
          roman: 'ii9',
          role: 'Prep',
          midiNotes: buildVoicing(iiRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(tritoneRoot)}9#11`,
          roman: 'bII9#11',
          role: 'Tritone Sub',
          midiNotes: buildVoicing(tritoneRoot, [-12, 4, 10, 14, 18], 4),
          durationBeats: 2,
        },
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Target',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      title: `Backdoor Progression (${pcName(ivRoot)}m7 → ${pcName(bVIIRoot)}9 → ${rootName})`,
      technique: 'Backdoor Cadence (iv–bVII7–I)',
      description: 'Borrows from Parallel Minor and resolves via bVII9 for a classic R&B / soul cadence',
      chords: [
        {
          symbol: `${pcName(ivRoot)}m7`,
          roman: 'ivm7',
          role: 'Modal Borrow',
          midiNotes: buildVoicing(ivRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(bVIIRoot)}9`,
          roman: 'bVII9',
          role: 'Backdoor Dom',
          midiNotes: buildVoicing(bVIIRoot, [-12, 4, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Target',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      title: `Diminished Passing (${pcName(dimRoot)}dim7 → ${rootName})`,
      technique: 'Chromatic Dim7 Approach',
      description: 'Uses a leading-tone Diminished 7th a half-step below to climb into the target chord',
      chords: [
        {
          symbol: `${pcName(dimRoot)}dim7`,
          roman: 'vii°7',
          role: 'Passing',
          midiNotes: buildVoicing(dimRoot, [-12, 3, 6, 9, 12], 4),
          durationBeats: 2,
        },
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Target',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
  ];

  // Next Destinations (where you can branch from this chord)
  const viRoot = (r + 9) % 12;
  const iiiRoot = (r + 4) % 12;
  const vOfViRoot = (r + 4) % 12;
  const vOfIiRoot = (r + 9) % 12;
  const bVIRoot = (r + 8) % 12;

  const destinations: HarmonyMove[] = [
    {
      title: `Move to vi9 via Secondary Dom (${pcName(vOfViRoot)}7b9 → ${pcName(viRoot)}m9)`,
      technique: 'V7/vi Altered Resolution',
      description: `Shifts mood dramatically into the Relative Minor (${pcName(viRoot)}m9) using 7b9`,
      chords: [
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Current',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(vOfViRoot)}7b9`,
          roman: 'V7b9/vi',
          role: 'Sec. Dominant',
          midiNotes: buildVoicing(vOfViRoot, [-12, 4, 10, 13, 16], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(viRoot)}m9`,
          roman: 'vi9',
          role: 'Destination',
          midiNotes: buildVoicing(viRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      title: `Branch to ii9 via ${pcName(vOfIiRoot)}7alt → ${pcName(iiRoot)}m9`,
      technique: 'V7alt/ii Turnaround',
      description: 'Classic Jazz turnaround cycling back into ii for another ii–V–I pass',
      chords: [
        {
          symbol: `${pcName(iiiRoot)}m7`,
          roman: 'iii7',
          role: 'Bridge',
          midiNotes: buildVoicing(iiiRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(vOfIiRoot)}7alt`,
          roman: 'VI7alt',
          role: 'Altered Dom',
          midiNotes: buildVoicing(vOfIiRoot, [-12, 4, 10, 13, 15, 20], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(iiRoot)}m9`,
          roman: 'ii9',
          role: 'Destination',
          midiNotes: buildVoicing(iiRoot, [-12, 3, 7, 10, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      title: `Cinematic Twist (${pcName(bVIRoot)}maj9 → ${pcName(bVIIRoot)}13 → ${rootName}maj9)`,
      technique: 'Mario Cadence (bVI–bVII–I)',
      description: 'Borrows bVI and bVII from Aeolian Mode for a grand film-score resolution',
      chords: [
        {
          symbol: `${pcName(bVIRoot)}maj9`,
          roman: 'bVImaj9',
          role: 'Borrowed',
          midiNotes: buildVoicing(bVIRoot, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(bVIIRoot)}13`,
          roman: 'bVII13',
          role: 'Borrowed',
          midiNotes: buildVoicing(bVIIRoot, [-12, 4, 10, 14, 21], 4),
          durationBeats: 2,
        },
        {
          symbol: `${rootName}maj9`,
          roman: 'Imaj9',
          role: 'Resolution',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
  ];

  return { rootName, upgrades, approaches, destinations };
}

/**
 * Curated Pro Progression Blueprints dynamically transposed to any root key.
 */
export function getAdvancedProgressions(rootPc: number): ProgressionBlueprint[] {
  const r = ((rootPc % 12) + 12) % 12;

  return [
    {
      id: 'neosoul-turnaround',
      name: `Neo-Soul / R&B (${pcName(r)})`,
      style: 'Neo-Soul',
      description: 'Popular Neo-Soul cadence: IVmaj9 → iii7 → vi9 → ii9 → V13sus4 → Imaj9',
      chords: [
        {
          symbol: `${pcName(r + 5)}maj9`,
          roman: 'IVmaj9',
          role: 'Subdominant',
          midiNotes: buildVoicing(r + 5, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 4)}m7`,
          roman: 'iii7',
          role: 'Mediant',
          midiNotes: buildVoicing(r + 4, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 9)}m9`,
          roman: 'vi9',
          role: 'Relative Minor',
          midiNotes: buildVoicing(r + 9, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 2)}m9`,
          roman: 'ii9',
          role: 'Predominant',
          midiNotes: buildVoicing(r + 2, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 7)}13sus4`,
          roman: 'V13sus4',
          role: 'Suspended Dom',
          midiNotes: buildVoicing(r + 7, [-12, 5, 10, 14, 21], 4),
          durationBeats: 4,
        },
        {
          symbol: `${pcName(r)}maj9`,
          roman: 'Imaj9',
          role: 'Tonic',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      id: 'jazz-altered',
      name: `Jazz Altered & Tritone (${pcName(r)})`,
      style: 'Modern Jazz',
      description: 'Uses Altered (7alt) and Tritone Sub (bII9#11) chords for rich Jazz color',
      chords: [
        {
          symbol: `${pcName(r + 2)}m9`,
          roman: 'ii9',
          role: 'Subdominant',
          midiNotes: buildVoicing(r + 2, [-12, 3, 7, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 7)}7alt`,
          roman: 'V7alt',
          role: 'Altered Tension',
          midiNotes: buildVoicing(r + 7, [-12, 4, 10, 13, 15, 20], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r)}maj9`,
          roman: 'Imaj9',
          role: 'Resolution',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 9)}7#9`,
          roman: 'VI7#9',
          role: 'Turnaround',
          midiNotes: buildVoicing(r + 9, [-12, 4, 10, 15, 19], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 2)}m11`,
          roman: 'ii11',
          role: 'Subdominant',
          midiNotes: buildVoicing(r + 2, [-12, 3, 5, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 1)}9#11`,
          roman: 'bII9#11',
          role: 'Tritone Sub',
          midiNotes: buildVoicing(r + 1, [-12, 4, 10, 14, 18], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r)}6/9`,
          roman: 'I6/9',
          role: 'Final Tonic',
          midiNotes: buildVoicing(r, [-12, 4, 9, 14, 19], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      id: 'gospel-walkup',
      name: `Gospel Chromatic Walk (${pcName(r)})`,
      style: 'Gospel',
      description: 'Rising chromatic bass walk-up: I/3 → IV → #iv°7 → V13sus4 → I6/9',
      chords: [
        {
          symbol: `${pcName(r)}/${pcName(r + 4)}`,
          roman: 'I/3',
          role: '1st Inversion',
          midiNotes: buildVoicing(r + 4, [-12, 0, 8, 12, 15], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 5)}maj9`,
          roman: 'IVmaj9',
          role: 'Subdominant',
          midiNotes: buildVoicing(r + 5, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 6)}dim7`,
          roman: '#iv°7',
          role: 'Chromatic Pass',
          midiNotes: buildVoicing(r + 6, [-12, 3, 6, 9, 12], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 7)}13sus4`,
          roman: 'V13sus4',
          role: 'Gospel Dom',
          midiNotes: buildVoicing(r + 7, [-12, 5, 10, 14, 21], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r)}6/9`,
          roman: 'I6/9',
          role: 'Tonic',
          midiNotes: buildVoicing(r, [-12, 4, 9, 14, 19], 4),
          durationBeats: 4,
        },
      ],
    },
    {
      id: 'emotional-ballad',
      name: `Emotional Ballad Reharm (${pcName(r)})`,
      style: 'Ballad / Pop',
      description: 'I → V/7 → vi11 → ivm6 → bVImaj7 → V13sus4 expressive ballad progression',
      chords: [
        {
          symbol: `${pcName(r)}add9`,
          roman: 'Iadd9',
          role: 'Tonic',
          midiNotes: buildVoicing(r, [-12, 4, 7, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 7)}/${pcName(r + 11)}`,
          roman: 'V/7',
          role: 'Bass Step Down',
          midiNotes: buildVoicing(r + 11, [-12, 3, 8, 15], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 9)}m11`,
          roman: 'vi11',
          role: 'Minor',
          midiNotes: buildVoicing(r + 9, [-12, 3, 5, 10, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 5)}m6`,
          roman: 'ivm6',
          role: 'Borrowed Minor',
          midiNotes: buildVoicing(r + 5, [-12, 3, 7, 9, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 8)}maj7`,
          roman: 'bVImaj7',
          role: 'Modal Borrow',
          midiNotes: buildVoicing(r + 8, [-12, 4, 7, 11, 14], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r + 7)}13sus4`,
          roman: 'V13sus4',
          role: 'Climax Dom',
          midiNotes: buildVoicing(r + 7, [-12, 5, 10, 14, 21], 4),
          durationBeats: 2,
        },
        {
          symbol: `${pcName(r)}maj9`,
          roman: 'Imaj9',
          role: 'Resolve',
          midiNotes: buildVoicing(r, [-12, 4, 7, 11, 14], 4),
          durationBeats: 4,
        },
      ],
    },
  ];
}

/**
 * Converts a HarmonyChord[] progression into a ParsedMidiFile so it can be played
 * on the visualizer AND rendered as Sheet Music immediately.
 */
export function progressionToParsedMidi(
  title: string,
  chords: HarmonyChord[],
  bpm = 100
): ParsedMidiFile {
  const msPerBeat = 60000 / bpm;
  const notes: ParsedMidiNote[] = [];
  let cursorMs = 500;

  for (const ch of chords) {
    const durMs = Math.max(250, ch.durationBeats * msPerBeat);
    ch.midiNotes.forEach((n, idx) => {
      if (n >= 21 && n <= 108) {
        notes.push({
          note: n,
          velocity: idx === 0 ? 92 : 76 + Math.min(16, idx * 3),
          startTimeMs: cursorMs + idx * 18, // subtle human strum
          durationMs: durMs - 40,
          channel: 0,
          track: 0,
        });
      }
    });
    cursorMs += durMs;
  }

  return {
    name: title,
    durationMs: cursorMs + 400,
    notes,
    tracks: 1,
    bpm,
    timeSignature: [4, 4],
  };
}

function writeVarLen(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  while ((value >>= 7) > 0) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) {
      buffer >>= 8;
    } else {
      break;
    }
  }
  return bytes;
}

/**
 * Encodes a chord progression into a standard binary .mid file (Format 0, 480 TPQN).
 */
export function exportChordsToMidiBytes(chords: HarmonyChord[], bpm = 100): Uint8Array {
  const tpqn = 480;
  const microsPerBeat = Math.round(60000000 / bpm);

  interface RawMidiMsg {
    tick: number;
    bytes: number[];
  }

  const msgs: RawMidiMsg[] = [
    // Set Tempo meta event
    {
      tick: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (microsPerBeat >> 16) & 0xff,
        (microsPerBeat >> 8) & 0xff,
        microsPerBeat & 0xff,
      ],
    },
  ];

  let currentTick = 0;
  for (const ch of chords) {
    const durTicks = Math.max(120, Math.round(ch.durationBeats * tpqn));
    for (const note of ch.midiNotes) {
      if (note < 0 || note > 127) continue;
      msgs.push({ tick: currentTick, bytes: [0x90, note, 88] });
      msgs.push({ tick: currentTick + durTicks - 20, bytes: [0x80, note, 0] });
    }
    currentTick += durTicks;
  }

  msgs.sort((a, b) => a.tick - b.tick);

  const trackData: number[] = [];
  let lastTick = 0;
  for (const m of msgs) {
    const delta = Math.max(0, m.tick - lastTick);
    lastTick = m.tick;
    trackData.push(...writeVarLen(delta), ...m.bytes);
  }
  // End of Track
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  const trackLen = trackData.length;
  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // len 6
    0x00, 0x00, // format 0
    0x00, 0x01, // 1 track
    (tpqn >> 8) & 0xff,
    tpqn & 0xff,
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (trackLen >> 24) & 0xff,
    (trackLen >> 16) & 0xff,
    (trackLen >> 8) & 0xff,
    trackLen & 0xff,
  ];

  return new Uint8Array([...header, ...trackData]);
}
