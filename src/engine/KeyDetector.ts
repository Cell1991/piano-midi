import { ParsedMidiFile } from '../types/midi';

export interface DetectedKey {
  tonicPc: number;
  mode: 'major' | 'minor';
  displayName: string;
  vexKeySpec: string;
  sharpsOrFlats: number; // positive = sharps, negative = flats
  confidence: number;
}

// Krumhansl-Schmuckler tonal hierarchy profiles (C = index 0)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const MAJOR_SCALE_SET = new Set([0, 2, 4, 5, 7, 9, 11]);
const MINOR_SCALE_SET = new Set([0, 2, 3, 5, 7, 8, 10]); // Natural minor
const HARMONIC_MINOR_LEADING = 11; // Raised 7th is common in minor keys

interface KeyMetadata {
  displayName: string;
  vexKeySpec: string;
  sharpsOrFlats: number;
}

const MAJOR_KEYS: KeyMetadata[] = [
  { displayName: 'C Major', vexKeySpec: 'C', sharpsOrFlats: 0 },
  { displayName: 'Db Major', vexKeySpec: 'Db', sharpsOrFlats: -5 },
  { displayName: 'D Major', vexKeySpec: 'D', sharpsOrFlats: 2 },
  { displayName: 'Eb Major', vexKeySpec: 'Eb', sharpsOrFlats: -3 },
  { displayName: 'E Major', vexKeySpec: 'E', sharpsOrFlats: 4 },
  { displayName: 'F Major', vexKeySpec: 'F', sharpsOrFlats: -1 },
  { displayName: 'F# Major', vexKeySpec: 'F#', sharpsOrFlats: 6 },
  { displayName: 'G Major', vexKeySpec: 'G', sharpsOrFlats: 1 },
  { displayName: 'Ab Major', vexKeySpec: 'Ab', sharpsOrFlats: -4 },
  { displayName: 'A Major', vexKeySpec: 'A', sharpsOrFlats: 3 },
  { displayName: 'Bb Major', vexKeySpec: 'Bb', sharpsOrFlats: -2 },
  { displayName: 'B Major', vexKeySpec: 'B', sharpsOrFlats: 5 },
];

const MINOR_KEYS: KeyMetadata[] = [
  { displayName: 'C Minor', vexKeySpec: 'Cm', sharpsOrFlats: -3 },
  { displayName: 'C# Minor', vexKeySpec: 'C#m', sharpsOrFlats: 4 },
  { displayName: 'D Minor', vexKeySpec: 'Dm', sharpsOrFlats: -1 },
  { displayName: 'Eb Minor', vexKeySpec: 'Ebm', sharpsOrFlats: -6 },
  { displayName: 'E Minor', vexKeySpec: 'Em', sharpsOrFlats: 1 },
  { displayName: 'F Minor', vexKeySpec: 'Fm', sharpsOrFlats: -4 },
  { displayName: 'F# Minor', vexKeySpec: 'F#m', sharpsOrFlats: 3 },
  { displayName: 'G Minor', vexKeySpec: 'Gm', sharpsOrFlats: -2 },
  { displayName: 'G# Minor', vexKeySpec: 'G#m', sharpsOrFlats: 5 },
  { displayName: 'A Minor', vexKeySpec: 'Am', sharpsOrFlats: 0 },
  { displayName: 'Bb Minor', vexKeySpec: 'Bbm', sharpsOrFlats: -5 },
  { displayName: 'B Minor', vexKeySpec: 'Bm', sharpsOrFlats: 2 },
];

function pearsonCorrelation(x: number[], y: number[]): number {
  const n = x.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den > 0 ? num / den : 0;
}

/**
 * Automatically detects the musical key of a ParsedMidiFile using
 * duration-weighted Krumhansl-Schmuckler pitch-class correlation + bass tonic weighting.
 */
export function detectSongKey(song: ParsedMidiFile): DetectedKey {
  if (!song || song.notes.length === 0) {
    return {
      tonicPc: 0,
      mode: 'major',
      displayName: 'C Major',
      vexKeySpec: 'C',
      sharpsOrFlats: 0,
      confidence: 0,
    };
  }

  const weights = new Array<number>(12).fill(0);
  const bassWeights = new Array<number>(12).fill(0);
  const lastMs = song.durationMs || song.notes[song.notes.length - 1].startTimeMs;
  let totalWeight = 0;

  for (const n of song.notes) {
    const pc = ((n.note % 12) + 12) % 12;
    const durWeight = Math.max(80, Math.min(2500, n.durationMs || 250)) / 250;
    const bassBoost = n.note < 55 ? 1.45 : 1.0;
    const cadenceBoost = n.startTimeMs < 3000 || n.startTimeMs > lastMs - 3000 ? 1.35 : 1.0;
    const w = durWeight * bassBoost * cadenceBoost;
    weights[pc] += w;
    totalWeight += w;
    if (n.note < 58) {
      bassWeights[pc] += durWeight * cadenceBoost;
    }
  }

  const totalBass = bassWeights.reduce((a, b) => a + b, 0) || 1;

  let bestScore = -Infinity;
  let bestCorr = 0;
  let bestTonic = 0;
  let bestMode: 'major' | 'minor' = 'major';

  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = weights.map((_, i) => weights[(tonic + i) % 12]);

    // 1. Major evaluation: correlation + diatonic in-key coverage + bass tonic support
    const majorCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    let majorInKey = 0;
    for (let i = 0; i < 12; i++) {
      if (MAJOR_SCALE_SET.has(i)) majorInKey += rotated[i];
    }
    const majorCoverage = totalWeight > 0 ? majorInKey / totalWeight : 0;
    const majorBassBonus = (bassWeights[tonic] / totalBass) * 0.18;
    const majorScore = majorCorr * 0.52 + majorCoverage * 0.48 + majorBassBonus;

    if (majorScore > bestScore) {
      bestScore = majorScore;
      bestCorr = majorCorr;
      bestTonic = tonic;
      bestMode = 'major';
    }

    // 2. Minor evaluation
    const minorCorr = pearsonCorrelation(rotated, MINOR_PROFILE);
    let minorInKey = 0;
    for (let i = 0; i < 12; i++) {
      if (MINOR_SCALE_SET.has(i) || i === HARMONIC_MINOR_LEADING) {
        minorInKey += i === HARMONIC_MINOR_LEADING ? rotated[i] * 0.75 : rotated[i];
      }
    }
    const minorCoverage = totalWeight > 0 ? minorInKey / totalWeight : 0;
    const minorBassBonus = (bassWeights[tonic] / totalBass) * 0.18;
    const minorScore = minorCorr * 0.52 + minorCoverage * 0.48 + minorBassBonus;

    if (minorScore > bestScore) {
      bestScore = minorScore;
      bestCorr = minorCorr;
      bestTonic = tonic;
      bestMode = 'minor';
    }
  }

  const meta = bestMode === 'major' ? MAJOR_KEYS[bestTonic] : MINOR_KEYS[bestTonic];
  return {
    tonicPc: bestTonic,
    mode: bestMode,
    displayName: meta.displayName,
    vexKeySpec: meta.vexKeySpec,
    sharpsOrFlats: meta.sharpsOrFlats,
    confidence: Math.max(0, Math.min(1, bestCorr)),
  };
}
