import { ParsedMidiNote } from '../../types/midi';
import { detectChord } from '../ChordDetector';
import {
  SongVelocityStats,
  calibrateSongVelocity,
  velocityToDynamicMark,
} from '../DynamicsEngine';
import { KEY_SPELLING_TABLES, MeasureHairpin } from './types';

export function velocityToDynamic(vel: number): string {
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
  // Preserve dominant-13th / altered-13th chord symbols (e.g. G13, G7b9b13) rather than stripping to bare triads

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

export interface WindowChordAnalysis {
  measureIndex: number;
  fraction: number;
  label: string | null;
  rootPc: number | null;
  downbeatBassPc: number | null;
  pitchMask: number;
  distinctCount: number;
}

export function analyzeWindowChord(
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

export function detectMeasureHairpin(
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
