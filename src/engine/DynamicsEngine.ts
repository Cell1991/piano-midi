import { ParsedMidiNote } from '../types/midi';

export interface SongVelocityStats {
  p5: number;
  p50: number;
  p95: number;
  max: number;
  spread: number;
  needsCalibration: boolean;
}

export type DynamicMark = 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff';

/**
 * Computes robust velocity distribution percentiles for a MIDI song.
 * Detects AI-compressed transcriptions (e.g. Mel-spectrogram CRNN outputs clustered in 35..92)
 * while leaving full-range live/studio MIDI performances untouched.
 */
export function computeSongVelocityStats(notes: ParsedMidiNote[]): SongVelocityStats {
  if (!notes || notes.length < 12) {
    return { p5: 25, p50: 72, p95: 112, max: 120, spread: 87, needsCalibration: false };
  }

  const vels = new Float32Array(notes.length);
  for (let i = 0; i < notes.length; i++) {
    vels[i] = Math.max(1, Math.min(127, notes[i].velocity || 72));
  }
  vels.sort();

  const at = (q: number) => {
    const idx = Math.max(0, Math.min(vels.length - 1, Math.floor((vels.length - 1) * q)));
    return vels[idx];
  };

  const p5 = at(0.05);
  const p50 = at(0.5);
  const p95 = at(0.95);
  const max = vels[vels.length - 1];
  const spread = p95 - p5;

  // Calibrate only when a performance has genuine dynamic contrast (spread >= 20)
  // yet its upper/lower extremes were compressed away from full concert-grand range.
  const needsCalibration = spread >= 20 && (p95 < 108 || p5 > 34);

  return { p5, p50, p95, max, spread, needsCalibration };
}

/**
 * Expands compressed AI MIDI velocities into an authentic concert-grand spectrum (14..127)
 * while preserving gentle songs (low spread stays soft) and leaving full-range MIDI untouched.
 */
export function calibrateSongVelocity(
  rawVelocity: number,
  stats?: SongVelocityStats | null
): number {
  const clamped = Math.max(1, Math.min(127, rawVelocity));
  if (!stats || !stats.needsCalibration || stats.spread < 20) {
    return clamped;
  }

  // Softly normalize into [0..1] around the song's true p5..p95 envelope (allowing peaks > 1)
  const norm = (clamped - stats.p5) / Math.max(18, stats.spread);

  // Respect the song's real dynamic span: a quiet lullaby (spread 24) shouldn't explode to 127,
  // whereas an expressive ballad/rock piece (spread >= 46) reaches full whisper-to-thunder range.
  const spanFactor = Math.max(0.45, Math.min(1.0, (stats.spread - 16) / 36));
  const targetLow = Math.round(32 - 16 * spanFactor); // 25 -> 16 (ppp)
  const targetHigh = Math.round(98 + 25 * spanFactor); // 109 -> 123 (fff)

  // Smooth expressive S-curve: opens up delicate whisper tail & impactful climax peaks
  const clampedUnit = Math.max(0, Math.min(1, norm));
  const shaped =
    clampedUnit < 0.5
      ? 0.5 * Math.pow(clampedUnit * 2, 1.18)
      : 1 - 0.5 * Math.pow((1 - clampedUnit) * 2, 1.18);

  let mapped = targetLow + shaped * (targetHigh - targetLow);

  // Preserve extreme peaks above p95 cleanly all the way to 127 (sfz / fff slams)
  if (norm > 1) {
    mapped += Math.min(12, (norm - 1) * 18);
  } else if (norm < 0) {
    mapped += Math.max(-10, norm * 14);
  }

  return Math.max(10, Math.min(127, Math.round(mapped)));
}

/**
 * Maps MIDI velocity (1..127) to perceptual expressive intensity (0..1)
 * with realistic concert-grand weighting (soft whispers stay delicate, heavy strikes surge).
 */
export function velocityToIntensity(velocity: number): number {
  const linear = Math.max(0, Math.min(1, (velocity - 10) / 117));
  return Math.pow(linear, 1.5);
}

/**
 * Full 8-tier classical concert-grand dynamic marking scale (ppp .. fff).
 */
export function velocityToDynamicMark(velocity: number): DynamicMark {
  if (velocity < 22) return 'ppp';
  if (velocity < 36) return 'pp';
  if (velocity < 52) return 'p';
  if (velocity < 68) return 'mp';
  if (velocity < 86) return 'mf';
  if (velocity < 103) return 'f';
  if (velocity < 116) return 'ff';
  return 'fff';
}
