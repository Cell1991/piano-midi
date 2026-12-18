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
  // yet its dynamic span was compressed by an AI model (< 68 spread) — NEVER double-expand
  // songs that already have full 70+ spread!
  const needsCalibration = spread >= 20 && spread < 68 && (p95 < 104 || p5 > 34);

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
 * Conditions MIDI playback velocities into natural, human concert-pianist phrasing:
 *  - Preserves macro-level song dynamics (soft intros vs loud choruses, crescendos, accents)
 *  - Smooths erratic single-note AI transcription velocity jumps/dropoffs (e.g. 106 -> 28 -> 98)
 *    within each same-register 450ms melodic phrase while preserving natural ±14 human nuance
 *  - Projects the top melody voice cleanly above inner accompaniment chords
 *  - Enforces a realistic audible floor (>= 42, melody >= 48) so soft notes stay warm & intimate
 *    instead of disappearing into silence!
 *  - Leaves uniform/constant-velocity MIDI files cleanly untouched.
 */
export function buildHumanizedPlaybackVelocities(
  notes: ParsedMidiNote[],
  stats?: SongVelocityStats | null
): Uint8Array {
  const n = notes.length;
  const out = new Uint8Array(n);
  if (n === 0) return out;

  // Start from calibrated base velocity (for truly compressed AI tracks) or raw velocity
  const base = new Float32Array(n);
  let jumpSum = 0;
  let largeJumps = 0;
  let phrasePairs = 0;
  for (let i = 0; i < n; i++) {
    const raw = Math.max(1, Math.min(127, notes[i].velocity || 72));
    const v = stats?.needsCalibration ? calibrateSongVelocity(raw, stats) : raw;
    base[i] = v;

    // Detect erratic frame-to-frame AI velocity jumpiness within the same melodic phrase
    // (skip simultaneous chord notes <=35ms and cross-hand/cross-register jumps so genuine
    //  expressive human phrasing & soft pp passages are never misclassified as erratic AI)
    const t0 = notes[i].startTimeMs;
    const pitch = notes[i].note;
    const track = notes[i].track;
    for (let j = i - 1; j >= 0; j--) {
      const dt = t0 - notes[j].startTimeMs;
      if (dt > 450) break;
      if (dt <= 35) continue;
      if (notes[j].track === track || Math.abs(notes[j].note - pitch) <= 16) {
        const prevRaw = Math.max(1, Math.min(127, notes[j].velocity || 72));
        const d = Math.abs(raw - prevRaw);
        jumpSum += d;
        if (d >= 26) largeJumps++;
        phrasePairs++;
        break;
      }
    }
  }

  // Constant-velocity or ultra-clean narrow MIDI (e.g. sheet-export MIDI all vel=80 or quiet lullaby)
  const spread = stats?.spread ?? 0;
  if (n < 6 || spread < 12) {
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(1, Math.min(127, Math.round(base[i])));
    }
    return out;
  }

  const erraticRatio = phrasePairs > 0 ? largeJumps / phrasePairs : 0;
  const avgPhraseJump = phrasePairs > 0 ? jumpSum / phrasePairs : 0;
  const hasErraticAiDynamics = erraticRatio >= 0.08 || avgPhraseJump >= 12;
  const shouldLiftAiFloor = hasErraticAiDynamics || Boolean(stats?.needsCalibration);

  // Step 1: Same-register local phrase contour outlier damping (±450ms melodic window)
  const smoothed = new Float32Array(n);
  const winBuf: number[] = [];

  for (let i = 0; i < n; i++) {
    const cur = notes[i];
    const t0 = cur.startTimeMs;
    const pitch = cur.note;
    const track = cur.track;

    if (!hasErraticAiDynamics) {
      smoothed[i] = base[i];
      continue;
    }

    winBuf.length = 0;
    // Scan backwards up to 450ms
    for (let j = i - 1; j >= 0; j--) {
      if (t0 - notes[j].startTimeMs > 450) break;
      if (notes[j].track === track || Math.abs(notes[j].note - pitch) <= 16) {
        winBuf.push(base[j]);
      }
    }
    winBuf.push(base[i]);
    // Scan forwards up to 450ms
    for (let j = i + 1; j < n; j++) {
      if (notes[j].startTimeMs - t0 > 450) break;
      if (notes[j].track === track || Math.abs(notes[j].note - pitch) <= 16) {
        winBuf.push(base[j]);
      }
    }

    if (winBuf.length >= 3) {
      winBuf.sort((a, b) => a - b);
      const phraseMed = winBuf[winBuf.length >> 1];
      const diff = base[i] - phraseMed;
      const absDiff = Math.abs(diff);
      // Preserve natural ±12 human accents/phrasing verbatim; softly tame erratic AI spikes/drops
      const deadzone = 12;
      if (absDiff <= deadzone) {
        smoothed[i] = base[i];
      } else {
        const damped = deadzone + (absDiff - deadzone) * 0.34;
        smoothed[i] = phraseMed + (diff >= 0 ? damped : -damped);
      }
    } else {
      smoothed[i] = base[i];
    }
  }

  // Step 2: Pianist melodic voicing & AI whisper-floor protection
  // Authentic expressive human/studio tracks preserve genuine ppp/pp dynamics verbatim;
  // erratic/compressed AI transcriptions receive smooth upward floor protection (42..58)
  // so noisy single-note dropoffs stay warm & audible instead of vanishing.
  if (!shouldLiftAiFloor) {
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(1, Math.min(127, Math.round(smoothed[i])));
    }
    return out;
  }

  // Soft AI notes remain warm & intimate (~42-54), singing melodies sit clearly (~68-92), climaxes reach ~114.
  for (let i = 0; i < n; i++) {
    const cur = notes[i];
    const t0 = cur.startTimeMs;
    const pitch = cur.note;

    // Detect if this note is the top melody note in a simultaneous onset cluster (±35ms)
    let isTopInCluster = true;
    let clusterCount = 1;
    for (let j = i - 1; j >= 0 && t0 - notes[j].startTimeMs <= 35; j--) {
      clusterCount++;
      if (notes[j].note > pitch) isTopInCluster = false;
    }
    for (let j = i + 1; j < n && notes[j].startTimeMs - t0 <= 35; j++) {
      clusterCount++;
      if (notes[j].note > pitch) isTopInCluster = false;
    }

    let v = smoothed[i];

    // Gentle upward compression below 58 so whisper notes stay warm & clearly audible
    if (v < 58) {
      v = 42 + ((Math.max(10, v) - 10) / 48) * 16; // 10..58 -> 42..58
    } else if (v > 110) {
      v = 110 + (v - 110) * 0.45; // Smooth musical top ceiling (~110..117)
    }

    // Subtle right-hand melody projection when voicing chords (real pianist balance)
    if (isTopInCluster && clusterCount >= 2 && pitch >= 57) {
      v = Math.min(116, Math.max(52, v + 4.5));
    }

    out[i] = Math.max(40, Math.min(118, Math.round(v)));
  }

  return out;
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
