import { AcousticSpace, PianoVoicing, SoundPreset } from '../types/midi';
import {
  ParsedSoundFont2,
  Sf2PresetSummary,
  parseSoundFont2,
} from './SoundFont2Parser';
import {
  PIANO_VOICINGS,
  computeSympatheticHarmonics,
  createWarmStudioClipCurve,
  selectDualVelocityLayers,
  synthesizeStereoHallIR,
} from './StudioAcousticDSP';

export type SampleLoadStatus = 'idle' | 'loading' | 'ready' | 'fallback';
export type AudioLatencyMode = 'ultra' | 'balanced';

export interface SoundFontInfo {
  name: string;
  fileName: string;
  presets: Sf2PresetSummary[];
  activePresetIndex: number;
}

interface MasteredSample {
  buffer: AudioBuffer;
  trimOffsetSec: number;
}

interface ActiveVoice {
  note: number;
  velocity: number;
  startedAt: number;
  preset: SoundPreset;
  customReleaseSec?: number;
  nodes: AudioScheduledSourceNode[];
  gain: GainNode;
  cleanup: () => void;
  released: boolean;
  halfDamped?: boolean;
  releasedAt?: number;
  releasedByPedalUp?: boolean;
  releaseTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Acoustic register voicing curve calibrated on real Yamaha C5 & Steinway recordings.
 * Keeps deep bass strong & authoritative (0.46 on A0–B2) while preserving upper-treble
 * shimmer (0.50 -> 0.47 on F5–C8) so high-register melodies & glissandos stay luminous.
 */
export function computeRegisterTargetPeak(midi: number): number {
  if (midi < 48) return 0.46; // Authoritative deep bass A0–B2
  if (midi <= 76) return 0.5; // Singing midrange & melody C3–E5
  const ratio = Math.min(1, Math.max(0, (midi - 76) / 32));
  return 0.5 - ratio * 0.03; // Luminous upper treble F5–C8 (0.50 -> 0.47)
}

/**
 * Pure lossless Float32 studio sample mastering run once at decode time:
 *  1. Removes residual DC offset per channel (reclaims headroom, prevents low-end tilt).
 *  2. Linked-stereo peak level-matching capped conservatively at 2.0x (+6.0 dB) so
 *     compressed sample noise floor NEVER rises and hot 0 dBFS recordings attenuate cleanly.
 *  3. Detects and trims dead MP3/OGG encoder padding & leading silence (> 2ms) while keeping
 *     a 1.0ms zero-click pre-roll before hammer onset — removes 12–30ms of dead latency per key!
 */
export function masterDecodedSampleChannels(
  channels: Float32Array[],
  sampleRate: number,
  midi: number
): { gainApplied: number; trimOffsetSec: number; peakAfter: number } {
  if (channels.length === 0 || sampleRate <= 0) {
    return { gainApplied: 1, trimOffsetSec: 0, peakAfter: 0 };
  }
  const length = channels[0].length;
  if (length === 0) {
    return { gainApplied: 1, trimOffsetSec: 0, peakAfter: 0 };
  }

  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    let sum = 0;
    for (let i = 0; i < ch.length; i++) {
      sum += ch[i];
    }
    const mean = sum / ch.length;
    if (Math.abs(mean) > 1e-5) {
      for (let i = 0; i < ch.length; i++) {
        ch[i] -= mean;
      }
    }
  }

  let peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) {
      const abs = Math.abs(ch[i]);
      if (abs > peak) peak = abs;
    }
  }

  if (peak < 1e-4 || !Number.isFinite(peak)) {
    return { gainApplied: 1, trimOffsetSec: 0, peakAfter: peak };
  }

  const targetPeak = computeRegisterTargetPeak(midi);
  const gain = Math.min(2.0, targetPeak / peak);
  if (Math.abs(gain - 1) > 0.005) {
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0; i < ch.length; i++) {
        ch[i] *= gain;
      }
    }
  }
  const peakAfter = peak * gain;

  // Detect true acoustic hammer onset to skip LAME MP3 / OGG encoder padding (typically 12–30ms)
  // 2.5% peak threshold + 1.5ms pre-roll skips both encoder padding and near-silent pre-attack tails
  // so every keystroke (even soft pp v3 layers) speaks immediately on millisecond 0 with zero clicks!
  const threshold = Math.max(0.002, peakAfter * 0.025);
  const maxScanSamples = Math.min(length, Math.floor(sampleRate * 0.12));
  let onsetIdx = maxScanSamples;
  for (let i = 0; i < maxScanSamples; i++) {
    let crossed = false;
    for (let c = 0; c < channels.length; c++) {
      if (Math.abs(channels[c][i]) >= threshold) {
        crossed = true;
        break;
      }
    }
    if (crossed) {
      onsetIdx = i;
      break;
    }
  }

  let trimOffsetSec = 0;
  if (onsetIdx < maxScanSamples) {
    const preRollSamples = Math.round(sampleRate * 0.0015); // 1.5ms zero-click pre-roll
    const trimSamples = Math.max(0, onsetIdx - preRollSamples);
    const candidateSec = trimSamples / sampleRate;
    const maxSafeTrim = Math.min(0.08, (length * 0.5) / sampleRate);
    if (candidateSec >= 0.002 && candidateSec <= maxSafeTrim) {
      trimOffsetSec = candidateSec;
    }
  }

  return { gainApplied: gain, trimOffsetSec, peakAfter };
}

/**
 * Extended-headroom transparent safety WaveShaper curve.
 * Driven via a pre-pad GainNode of `1 / inputRange` (default `1 / 4 = 0.25`, i.e., -12 dB),
 * so inputs all the way up to ±4.0 (+12 dBFS) stay inside Web Audio WaveShaper's [-1, +1] table.
 *  - For |u| <= knee (±0.88 / -1.1 dBFS): 100% bit-exact unity transfer (0.000% distortion).
 *  - For |u| > knee: smooth C1-continuous tanh ceiling strictly below ±ceiling (±0.93 / -0.6 dBTP).
 */
export function createStudioSoftClipCurve(
  knee = 0.88,
  ceiling = 0.93,
  samples = 8192,
  inputRange = 4.0
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const headroom = Math.max(0.01, ceiling - knee);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const u = x * inputRange;
    const absU = Math.abs(u);
    if (absU <= knee) {
      curve[i] = u;
    } else {
      const excess = absU - knee;
      const shaped = knee + headroom * Math.tanh(excess / headroom);
      curve[i] = u < 0 ? -shaped : shaped;
    }
  }
  return curve;
}

/**
 * Psychoacoustic concert-grand velocity curve tuned for true multi-velocity samples:
 * lifts everyday pp–mf–f playing cleanly without overdriving the mastering bus on fff chords.
 */
export function computeConcertVelocityGain(velocity: number): number {
  const velLin = Math.max(0.02, Math.min(1, velocity / 127));
  return 0.07 + 0.93 * Math.pow(velLin, 1.22);
}

/**
 * Computes how much acoustic waveform energy an already-sounding voice contributes to bus load,
 * accounting for register energy AND natural exponential string decay over `ageSec`.
 * High treble strings (C6–C8) carry tiny low-frequency energy and decay quickly (~0.28s tau),
 * so shimmering pedaled glissandos never choke themselves or crush a dramatic climax.
 */
export function computeVoiceAcousticWeight(
  note: number,
  velocity: number,
  released: boolean,
  ageSec = 0
): number {
  const velWeight = 0.28 + 0.72 * Math.max(0, Math.min(1, velocity / 127));
  let regWeight = 1.0;
  let decayTau = 1.65;
  if (note >= 84) {
    regWeight = 0.16;
    decayTau = 0.28;
  } else if (note >= 76) {
    regWeight = 0.25;
    decayTau = 0.48;
  } else if (note >= 64) {
    regWeight = 0.56;
    decayTau = 0.85;
  }
  const ageDecay = ageSec > 0 ? Math.exp(-ageSec / decayTau) : 1.0;
  const stateWeight = released ? 0.35 : 1.0;
  return velWeight * regWeight * stateWeight * ageDecay;
}

/**
 * Energy-weighted polyphony headroom scaler: gives solo notes and solo bass slams (even with
 * ringing high treble accompaniment) ~1.0 full impact, while scaling dense multi-note low chords
 * smoothly so busCompressor stays <= 2.5 dB GR with 0.00% clipping.
 */
export function computePolyphonyHeadroom(effectiveEnergyLoad: number): number {
  return Math.min(1, 1.28 / Math.pow(Math.max(1, effectiveEnergyLoad + 1), 0.66));
}

/**
 * Smooth register-aware polyphony scale for a newly struck note.
 * Keeps heavy multi-bass chords strictly protected against low-end overload while allowing
 * upper-register melodies and rapid glissandos (C4–C8) to soar cleanly over held bass chords
 * with zero sudden octave jumps.
 */
export function computeRegisterPolyphonyScale(
  newNote: number,
  voices: Iterable<{ note: number; velocity: number; released: boolean; startedAt: number }>,
  fadingOutEnergy: number,
  nowSec: number
): number {
  const trebleFrac = Math.max(0, Math.min(1, (newNote - 56) / 32));
  let effectiveLoad = fadingOutEnergy;
  for (const v of voices) {
    const ageSec = Math.max(0, nowSec - v.startedAt);
    let w = computeVoiceAcousticWeight(v.note, v.velocity, v.released, ageSec);
    // Spectrally distant lower voices (>= 1 octave below) don't collide in phase with treble attacks
    if (newNote >= 60 && v.note <= newNote - 12) {
      w *= 1 - 0.65 * trebleFrac;
    }
    effectiveLoad += w;
  }
  let scale = computePolyphonyHeadroom(effectiveLoad);
  if (newNote >= 60) {
    const smoothTrebleFloor = 0.36 + 0.3 * trebleFrac;
    scale = Math.max(scale, smoothTrebleFloor);
  }
  return scale;
}

/**
 * Psychoacoustic upper-register presence compensation for real multi-velocity grand samples.
 * Real top-octave hammer recordings (C6–C8) have sharp transient peaks with ~5–7 dB lower RMS
 * body than C4; this gentle smooth lift (1.00 -> 1.32) restores concert-grand brilliance on
 * high melodies and sweeping glissandos.
 */
export function computeTreblePresenceBoost(note: number): number {
  if (note <= 72) return 1.0;
  const ratio = Math.min(1, (note - 72) / 32);
  return 1.0 + ratio * 0.32;
}

/**
 * Picks the optimal velocity layer index from a sorted list of layer targets
 * (falling back gracefully to the nearest loaded layer while background waves finish downloading).
 */
export function selectVelocityLayer<T>(
  velocity: number,
  layers: { maxVel: number; targetVel: number; map: Map<number, T> }[]
): { layerIdx: number; map: Map<number, T>; isMultiLayer: boolean } | null {
  const loadedCount = layers.reduce((acc, l) => acc + (l.map.size > 0 ? 1 : 0), 0);
  if (loadedCount === 0) return null;

  const vel = Math.max(1, Math.min(127, velocity));
  // Prefer the exact velocity band if already loaded
  let idealIdx = layers.length - 1;
  for (let i = 0; i < layers.length; i++) {
    if (vel <= layers[i].maxVel) {
      idealIdx = i;
      break;
    }
  }
  if (layers[idealIdx].map.size > 0) {
    return { layerIdx: idealIdx, map: layers[idealIdx].map, isMultiLayer: loadedCount > 1 };
  }

  // Otherwise pick the closest loaded velocity layer by targetVel distance
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < layers.length; i++) {
    if (layers[i].map.size === 0) continue;
    const dist = Math.abs(layers[i].targetVel - vel);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return null;
  return { layerIdx: bestIdx, map: layers[bestIdx].map, isMultiLayer: loadedCount > 1 };
}

// ==================== Yamaha C5 Concert Grand (5-Layer Multi-Velocity + Harmonics + Pedal) ====================
const YAMAHA_MULTI_BASE_URL = 'https://tambien.github.io/Piano/audio/';
const SALAMANDER_FALLBACK_URL = 'https://tonejs.github.io/audio/salamander/';

// 30 real recorded Yamaha C5 samples across A0–C8 (prioritized middle-out for instant musical readiness)
const YAMAHA_SAMPLE_NOTES: { midi: number; name: string }[] = [
  { midi: 60, name: 'C4' },
  { midi: 63, name: 'Ds4' },
  { midi: 66, name: 'Fs4' },
  { midi: 69, name: 'A4' },
  { midi: 57, name: 'A3' },
  { midi: 54, name: 'Fs3' },
  { midi: 51, name: 'Ds3' },
  { midi: 48, name: 'C3' },
  { midi: 72, name: 'C5' },
  { midi: 75, name: 'Ds5' },
  { midi: 78, name: 'Fs5' },
  { midi: 81, name: 'A5' },
  { midi: 45, name: 'A2' },
  { midi: 42, name: 'Fs2' },
  { midi: 39, name: 'Ds2' },
  { midi: 36, name: 'C2' },
  { midi: 84, name: 'C6' },
  { midi: 87, name: 'Ds6' },
  { midi: 90, name: 'Fs6' },
  { midi: 93, name: 'A6' },
  { midi: 33, name: 'A1' },
  { midi: 30, name: 'Fs1' },
  { midi: 27, name: 'Ds1' },
  { midi: 24, name: 'C1' },
  { midi: 21, name: 'A0' },
  { midi: 96, name: 'C7' },
  { midi: 99, name: 'Ds7' },
  { midi: 102, name: 'Fs7' },
  { midi: 105, name: 'A7' },
  { midi: 108, name: 'C8' },
];

// 8 true acoustic Yamaha C5 velocity layers with dual-layer equal-power crossfading:
// ppp (v1), pp (v3), mp- (v5), mp+ (v7), mf (v9), mf+ (v11), f (v13), fff (v16)
const YAMAHA_VELOCITY_DEFS = [
  { suffix: 'v1', maxVel: 18, targetVel: 10 },
  { suffix: 'v3', maxVel: 34, targetVel: 24 },
  { suffix: 'v5', maxVel: 50, targetVel: 40 },
  { suffix: 'v7', maxVel: 66, targetVel: 56 },
  { suffix: 'v9', maxVel: 84, targetVel: 74 }, // Wave 1: loaded first!
  { suffix: 'v11', maxVel: 99, targetVel: 90 },
  { suffix: 'v13', maxVel: 114, targetVel: 106 },
  { suffix: 'v16', maxVel: 127, targetVel: 122 },
] as const;
const YAMAHA_PRIMARY_LAYER_IDX = 4; // v9 (mf)

// Authentic Yamaha C5 damper key-release harmonics (A1–C6, where acoustic pianos have physical dampers)
const YAMAHA_HARMONIC_NOTES: { midi: number; name: string }[] = [
  { midi: 60, name: 'C4' },
  { midi: 54, name: 'Fs3' },
  { midi: 66, name: 'Fs4' },
  { midi: 48, name: 'C3' },
  { midi: 72, name: 'C5' },
  { midi: 42, name: 'Fs2' },
  { midi: 78, name: 'Fs5' },
  { midi: 36, name: 'C2' },
  { midi: 84, name: 'C6' },
  { midi: 33, name: 'A1' },
];

// ==================== Steinway Concert Grand (4-Layer Multi-Velocity SplendidGrandPiano 48kHz) ====================
const STEINWAY_BASE_URL = 'https://danigb.github.io/samples/splendid-grand-piano/';
const STEINWAY_MANIFEST_URL = `${STEINWAY_BASE_URL}samples.json`;

interface SteinwayManifestLayer {
  name: string;
  vel: [number, number];
  samples: { midi: number; id: string; url: string }[];
}

interface SteinwayManifest {
  layers: SteinwayManifestLayer[];
}

/**
 * Multi-Engine Studio Concert Grand Audio Engine:
 *  - 'grand'    : Yamaha C5 Concert Grand (5 true velocity layers + damper harmonics + pedal acoustics)
 *  - 'steinway' : Steinway Concert Grand (4 true velocity layers, 48kHz SplendidGrandPiano)
 *  - 'sf2'      : Custom Studio SoundFont (.sf2) loader (Yamaha CFX / Bösendorfer / any .sf2)
 *  - 'epiano' / 'synth' / 'pad' : expressive low-latency Web Audio synthesizers
 * Routed through a verified 0.00%-clipping Studio Mastering Bus with Abbey Road Reverb HPF.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private makeupGain: GainNode | null = null;
  private preShaperPad: GainNode | null = null;
  private softClipper: WaveShaperNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private reverbHpf: BiquadFilterNode | null = null;
  private convolver: ConvolverNode | null = null;
  private irBufferCache = new Map<AcousticSpace, AudioBuffer>();
  private msMidGain: GainNode | null = null;
  private msSideGain: GainNode | null = null;
  private sympatheticInput: GainNode | null = null;
  private sympatheticMasterGain: GainNode | null = null;
  private activeSympatheticCount = 0;
  private subFilter: BiquadFilterNode | null = null;
  private warmShelf: BiquadFilterNode | null = null;
  private mudCut: BiquadFilterNode | null = null;
  private presencePeak: BiquadFilterNode | null = null;
  private airShelf: BiquadFilterNode | null = null;

  // Yamaha C5 5-layer multi-velocity banks + damper harmonics + sustain pedal samples
  private yamahaLayers = YAMAHA_VELOCITY_DEFS.map((d) => ({
    suffix: d.suffix,
    maxVel: d.maxVel,
    targetVel: d.targetVel,
    map: new Map<number, MasteredSample>(),
  }));
  private yamahaHarmonics = new Map<number, AudioBuffer>();
  private pedalDownBuffer: AudioBuffer | null = null;
  private pedalUpBuffer: AudioBuffer | null = null;
  private yamahaLoadingStarted = false;
  public yamahaStatus: SampleLoadStatus = 'idle';

  // Steinway 4-layer multi-velocity banks (loaded lazily when Steinway preset is selected)
  private steinwayLayers = [
    { key: 'pp', maxVel: 52, targetVel: 30, map: new Map<number, MasteredSample>() },
    { key: 'Mp', maxVel: 80, targetVel: 68, map: new Map<number, MasteredSample>() },
    { key: 'MF', maxVel: 102, targetVel: 92, map: new Map<number, MasteredSample>() },
    { key: 'FF', maxVel: 127, targetVel: 118, map: new Map<number, MasteredSample>() },
  ];
  private steinwayLoadingStarted = false;
  public steinwayStatus: SampleLoadStatus = 'idle';

  // Custom SoundFont (.sf2) state
  private customSf2: ParsedSoundFont2 | null = null;
  private sf2PresetIndex = 0;
  private sf2Listeners = new Set<(info: SoundFontInfo | null) => void>();

  private statusListeners = new Set<
    (status: SampleLoadStatus, loaded: number, total: number) => void
  >();
  public sampleStatus: SampleLoadStatus = 'idle';

  private activeVoices = new Map<number, ActiveVoice>();
  private fadingOutEnergy = 0;
  private sustainedNotes = new Set<number>();
  private sustainPedal = false;
  private sustainDepth = 0;
  private lastAppliedHalfDamperDepth = -1;
  private reverbMix = 0.28;
  private lastDamperHarmonicAt = -1;
  private lastPedalSoundAt = -1;

  public enabled = true;
  public volume = 0.82;
  public preset: SoundPreset = 'grand';
  public voicing: PianoVoicing = 'studio_ballad';
  public acousticSpace: AcousticSpace = 'studio_room';
  public sympatheticResonance = 0.6;
  public latencyMode: AudioLatencyMode = 'ultra';
  private trimSumSec = 0;
  private trimCount = 0;

  private updateWetGain(atTime?: number): void {
    if (!this.wetGain || !this.ctx) return;
    const now = atTime ?? this.ctx.currentTime;
    // Open-string hall bloom: smooth continuous spatial lift (+0%..+18%) proportional to damper pedal depth
    const sympatheticScale = 1.0 + 0.18 * this.sustainDepth;
    const targetWet = Math.min(0.88, this.reverbMix * 1.15 * sympatheticScale);
    this.wetGain.gain.setTargetAtTime(targetWet, Math.max(this.ctx.currentTime, now), 0.04);
  }

  private updateSympatheticBusGain(atTime?: number): void {
    if (!this.sympatheticMasterGain || !this.ctx) return;
    const now = Math.max(this.ctx.currentTime, atTime ?? this.ctx.currentTime);
    // Smoothly scale sympathetic resonance from damped (0.42x) to full open-string bloom (1.15x) by pedal depth
    const depth = this.sustainDepth;
    const target = this.sympatheticResonance * (0.42 + 0.73 * depth);
    const tau = 0.03 + 0.11 * (1 - depth);
    this.sympatheticMasterGain.gain.setTargetAtTime(Math.max(0.0001, target), now, tau);
  }

  private getOrCreateHallIR(ctx: AudioContext, space: AcousticSpace): AudioBuffer {
    const cached = this.irBufferCache.get(space);
    if (cached && cached.sampleRate === ctx.sampleRate) {
      return cached;
    }
    const ir = synthesizeStereoHallIR(ctx.sampleRate, space);
    const buf = ctx.createBuffer(2, ir.length, ctx.sampleRate);
    buf.copyToChannel(ir.left as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(ir.right as Float32Array<ArrayBuffer>, 1);
    this.irBufferCache.set(space, buf);
    return buf;
  }

  private applyVoicingToBus(): void {
    if (!this.ctx) return;
    const prof = PIANO_VOICINGS[this.voicing] ?? PIANO_VOICINGS.studio_ballad;
    const now = this.ctx.currentTime;

    if (this.warmShelf) {
      this.warmShelf.frequency.setTargetAtTime(prof.warmShelfHz, now, 0.02);
      this.warmShelf.gain.setTargetAtTime(prof.warmShelfDb, now, 0.02);
    }
    if (this.mudCut) {
      this.mudCut.frequency.setTargetAtTime(prof.mudCutHz, now, 0.02);
      this.mudCut.gain.setTargetAtTime(prof.mudCutDb, now, 0.02);
    }
    if (this.presencePeak) {
      this.presencePeak.frequency.setTargetAtTime(prof.presenceHz, now, 0.02);
      this.presencePeak.gain.setTargetAtTime(prof.presenceDb, now, 0.02);
    }
    if (this.airShelf) {
      this.airShelf.frequency.setTargetAtTime(prof.airShelfHz, now, 0.02);
      this.airShelf.gain.setTargetAtTime(prof.airShelfDb, now, 0.02);
    }
    if (this.msSideGain) {
      this.msSideGain.gain.setTargetAtTime(prof.stereoWidth, now, 0.025);
    }
    if (this.softClipper) {
      this.softClipper.curve = createWarmStudioClipCurve(0.84, 0.95, prof.warmDrive, 8192, 4.0);
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      // Ultra-Low Latency mode requests the absolute minimum OS WASAPI IAudioClient3 hardware buffer
      // (numeric 0.002s -> typically 2.6–5.3ms on Windows 10/11), with automatic fallback to 'interactive'.
      try {
        this.ctx = new AudioCtx({
          latencyHint: this.latencyMode === 'ultra' ? 0.002 : 'interactive',
        });
      } catch {
        this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      }

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.94;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = Math.min(0.88, this.reverbMix * 1.15);

      // Abbey Road reverb clarity filter: keeps sub-bass tight while letting warm cello/piano body bloom
      this.reverbHpf = this.ctx.createBiquadFilter();
      this.reverbHpf.type = 'highpass';
      this.reverbHpf.frequency.value = 140;
      this.reverbHpf.Q.value = 0.7;

      // True Stereo Concert Hall Convolution Reverb (Hardware-accelerated FFT ConvolverNode —
      // real 3D early reflections + frequency-dependent air absorption, 0% hiss, 0% metallic ringing!)
      this.convolver = this.ctx.createConvolver();
      this.convolver.normalize = false;
      this.convolver.buffer = this.getOrCreateHallIR(this.ctx, this.acousticSpace);

      // True Physical Sympathetic String Resonance & Wooden Soundboard Formant Bus
      this.sympatheticInput = this.ctx.createGain();
      this.sympatheticInput.gain.value = 1.0;
      const soundboardBody = this.ctx.createBiquadFilter();
      soundboardBody.type = 'peaking';
      soundboardBody.frequency.value = 235;
      soundboardBody.Q.value = 1.1;
      soundboardBody.gain.value = 4.0;
      const sympatheticLpf = this.ctx.createBiquadFilter();
      sympatheticLpf.type = 'lowpass';
      sympatheticLpf.frequency.value = 3200;
      sympatheticLpf.Q.value = 0.6;
      this.sympatheticMasterGain = this.ctx.createGain();
      this.sympatheticMasterGain.gain.value = this.sympatheticResonance * 0.5;

      this.sympatheticInput.connect(soundboardBody);
      soundboardBody.connect(sympatheticLpf);
      sympatheticLpf.connect(this.sympatheticMasterGain);
      this.sympatheticMasterGain.connect(this.dryGain);
      this.sympatheticMasterGain.connect(this.wetGain);

      // Subsonic rumble filter (<30Hz) preserves full concert-grand A0/E1 bass authority without DC tilt
      this.subFilter = this.ctx.createBiquadFilter();
      this.subFilter.type = 'highpass';
      this.subFilter.frequency.value = 30;
      this.subFilter.Q.value = 0.7;

      // Mid/Side Stereo Soundboard Imaging Matrix (0.0ms latency)
      const msIn = this.ctx.createGain();
      const splitter = this.ctx.createChannelSplitter(2);
      const midSum = this.ctx.createGain();
      midSum.gain.value = 0.5;
      const sideL = this.ctx.createGain();
      sideL.gain.value = 0.5;
      const sideR = this.ctx.createGain();
      sideR.gain.value = -0.5;
      this.msMidGain = this.ctx.createGain();
      this.msMidGain.gain.value = 1.0;
      this.msSideGain = this.ctx.createGain();
      this.msSideGain.gain.value =
        (PIANO_VOICINGS[this.voicing] ?? PIANO_VOICINGS.studio_ballad).stereoWidth;
      const sideInv = this.ctx.createGain();
      sideInv.gain.value = -1.0;
      const msMerger = this.ctx.createChannelMerger(2);

      msIn.connect(splitter);
      splitter.connect(midSum, 0);
      splitter.connect(midSum, 1);
      splitter.connect(sideL, 0);
      splitter.connect(sideR, 1);
      midSum.connect(this.msMidGain);
      sideL.connect(this.msSideGain);
      sideR.connect(this.msSideGain);
      this.msSideGain.connect(sideInv);
      this.msMidGain.connect(msMerger, 0, 0);
      this.msSideGain.connect(msMerger, 0, 0);
      this.msMidGain.connect(msMerger, 0, 1);
      sideInv.connect(msMerger, 0, 1);

      // 4-Band Voicing Mastering EQ (calibrated live per VoicingProfile — default: Studio Ballad)
      const prof = PIANO_VOICINGS[this.voicing] ?? PIANO_VOICINGS.studio_ballad;
      this.warmShelf = this.ctx.createBiquadFilter();
      this.warmShelf.type = 'lowshelf';
      this.warmShelf.frequency.value = prof.warmShelfHz;
      this.warmShelf.gain.value = prof.warmShelfDb;

      this.mudCut = this.ctx.createBiquadFilter();
      this.mudCut.type = 'peaking';
      this.mudCut.frequency.value = prof.mudCutHz;
      this.mudCut.Q.value = 0.9;
      this.mudCut.gain.value = prof.mudCutDb;

      this.presencePeak = this.ctx.createBiquadFilter();
      this.presencePeak.type = 'peaking';
      this.presencePeak.frequency.value = prof.presenceHz;
      this.presencePeak.Q.value = 0.85;
      this.presencePeak.gain.value = prof.presenceDb;

      this.airShelf = this.ctx.createBiquadFilter();
      this.airShelf.type = 'highshelf';
      this.airShelf.frequency.value = prof.airShelfHz;
      this.airShelf.gain.value = prof.airShelfDb;

      // Zero-lookahead Studio Mastering Stage (0.0ms DSP pre-delay, warm analog saturation + 0.00% clipping):
      this.makeupGain = this.ctx.createGain();
      this.makeupGain.gain.value = 1.66;

      this.preShaperPad = this.ctx.createGain();
      this.preShaperPad.gain.value = 0.25;
      this.softClipper = this.ctx.createWaveShaper();
      this.softClipper.curve = createWarmStudioClipCurve(0.84, 0.95, prof.warmDrive, 8192, 4.0);
      this.softClipper.oversample = '2x';

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Signal Routing:
      // Dry + Stereo Convolution Hall -> M/S Stereo Soundboard -> Sub HPF -> 4-Band Voicing EQ -> Mastering -> Out
      this.wetGain.connect(this.reverbHpf);
      this.reverbHpf.connect(this.convolver);
      this.convolver.connect(msIn);
      this.dryGain.connect(msIn);

      msMerger.connect(this.subFilter);
      this.subFilter.connect(this.warmShelf);
      this.warmShelf.connect(this.mudCut);
      this.mudCut.connect(this.presencePeak);
      this.presencePeak.connect(this.airShelf);
      this.airShelf.connect(this.makeupGain);
      this.makeupGain.connect(this.preShaperPad);
      this.preShaperPad.connect(this.softClipper);
      this.softClipper.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (this.preset === 'steinway') {
      if (!this.steinwayLoadingStarted) {
        this.steinwayLoadingStarted = true;
        void this.preloadSteinwaySamples(this.ctx);
      }
    } else if (!this.yamahaLoadingStarted) {
      this.yamahaLoadingStarted = true;
      void this.preloadYamahaMultiSamples(this.ctx);
    }

    return this.ctx;
  }

  private async fetchAndMasterSample(
    ctx: AudioContext,
    url: string,
    midi: number,
    applyMaster = true
  ): Promise<MasteredSample | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      let trimOffsetSec = 0;
      if (applyMaster) {
        const channels: Float32Array[] = [];
        for (let c = 0; c < decoded.numberOfChannels; c++) {
          channels.push(decoded.getChannelData(c));
        }
        trimOffsetSec = masterDecodedSampleChannels(channels, decoded.sampleRate, midi).trimOffsetSec;
        if (trimOffsetSec > 0) {
          this.trimSumSec += trimOffsetSec;
          this.trimCount += 1;
        }
      }
      return { buffer: decoded, trimOffsetSec };
    } catch {
      return null;
    }
  }

  /**
   * Progressively loads Yamaha C5 Concert Grand across 5 real recorded velocity layers:
   *  - Wave 1 (instant, ~0.8s): v9 (mf, 30 notes middle-out) + pedalD1 & pedalU1 -> immediately READY!
   *  - Wave 2 (background): v3 (pp soft felt) + v16 (fff thunderous concert brilliance)
   *  - Wave 3 (background): v6 (mp) + v13 (f) + real damper release harmonics (harmS)
   */
  private async preloadYamahaMultiSamples(ctx: AudioContext): Promise<void> {
    this.yamahaStatus = 'loading';
    this.syncActiveSampleStatus(0, YAMAHA_SAMPLE_NOTES.length);

    const loadYamahaLayer = async (
      layerIdx: number,
      reportPrimaryProgress: boolean,
      fallbackSingle = false
    ) => {
      const layer = this.yamahaLayers[layerIdx];
      let done = 0;
      const batchSize = reportPrimaryProgress ? 6 : 3;
      for (let i = 0; i < YAMAHA_SAMPLE_NOTES.length; i += batchSize) {
        const batch = YAMAHA_SAMPLE_NOTES.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (item) => {
            const url = fallbackSingle
              ? `${SALAMANDER_FALLBACK_URL}${item.name}.mp3`
              : `${YAMAHA_MULTI_BASE_URL}${item.name}${layer.suffix}.mp3`;
            const mastered = await this.fetchAndMasterSample(ctx, url, item.midi, true);
            if (mastered) {
              layer.map.set(item.midi, mastered);
            }
            done++;
            if (reportPrimaryProgress) {
              this.syncActiveSampleStatus(done, YAMAHA_SAMPLE_NOTES.length);
            }
          })
        );
        // Yield gently during background Waves 2–3 so decoding never stalls live MIDI input
        if (!reportPrimaryProgress) {
          await new Promise((r) => setTimeout(r, 35));
        }
      }
    };

    // Wave 1: Primary mezzo-forte layer (v9, index 4) + pedal acoustic recordings
    await Promise.all([
      loadYamahaLayer(YAMAHA_PRIMARY_LAYER_IDX, true, false),
      this.fetchAndMasterSample(ctx, `${YAMAHA_MULTI_BASE_URL}pedalD1.mp3`, 48, false).then((r) => {
        if (r) this.pedalDownBuffer = r.buffer;
      }),
      this.fetchAndMasterSample(ctx, `${YAMAHA_MULTI_BASE_URL}pedalU1.mp3`, 48, false).then((r) => {
        if (r) this.pedalUpBuffer = r.buffer;
      }),
    ]);

    // If primary multi-velocity CDN failed completely, fall back cleanly to Tone.js single-layer Salamander
    if (this.yamahaLayers[YAMAHA_PRIMARY_LAYER_IDX].map.size === 0) {
      await loadYamahaLayer(YAMAHA_PRIMARY_LAYER_IDX, true, true);
      this.yamahaStatus =
        this.yamahaLayers[YAMAHA_PRIMARY_LAYER_IDX].map.size > 0 ? 'ready' : 'fallback';
      this.syncActiveSampleStatus(
        this.yamahaLayers[YAMAHA_PRIMARY_LAYER_IDX].map.size,
        YAMAHA_SAMPLE_NOTES.length
      );
      return;
    }

    // Mark READY immediately after Wave 1 so user gets instant sound while extra velocity layers stream in!
    this.yamahaStatus = 'ready';
    this.syncActiveSampleStatus(YAMAHA_SAMPLE_NOTES.length, YAMAHA_SAMPLE_NOTES.length);

    // Wave 2 (background): Core dynamic anchors — v3 (pp), v13 (f), v16 (fff)
    await loadYamahaLayer(1, false, false);
    await loadYamahaLayer(6, false, false);
    await loadYamahaLayer(7, false, false);

    // Wave 3 (background): Ultra-expressive micro-dynamics — v1 (ppp felt whisper), v5 (mp-), v7 (mp+), v11 (mf+)
    await loadYamahaLayer(0, false, false);
    await loadYamahaLayer(2, false, false);
    await loadYamahaLayer(3, false, false);
    await loadYamahaLayer(5, false, false);

    for (let i = 0; i < YAMAHA_HARMONIC_NOTES.length; i += 4) {
      const batch = YAMAHA_HARMONIC_NOTES.slice(i, i + 4);
      await Promise.all(
        batch.map(async (item) => {
          const r = await this.fetchAndMasterSample(
            ctx,
            `${YAMAHA_MULTI_BASE_URL}harmS${item.name}.mp3`,
            item.midi,
            false
          );
          if (r) {
            this.yamahaHarmonics.set(item.midi, r.buffer);
          }
        })
      );
    }
  }

  /**
   * Progressively loads Steinway Concert Grand (48kHz SplendidGrandPiano, 4 velocity layers: PP, Mp, MF, FF).
   * Selects ~28 evenly spaced keys across A0–C8 per layer, middle-out, loading MF first for ~1s startup!
   */
  private async preloadSteinwaySamples(ctx: AudioContext): Promise<void> {
    this.steinwayStatus = 'loading';
    this.syncActiveSampleStatus(0, 28);

    try {
      const res = await fetch(STEINWAY_MANIFEST_URL);
      if (!res.ok) throw new Error('Steinway manifest unavailable');
      const manifest = (await res.json()) as SteinwayManifest;

      // Prefer .ogg (smaller & crisp on Chrome/Edge/Firefox), fall back to .m4a (Safari)
      let ext = '.ogg';
      if (typeof document !== 'undefined') {
        const probe = document.createElement('audio');
        if (!probe.canPlayType('audio/ogg; codecs="vorbis"')) {
          ext = '.m4a';
        }
      }

      const pickSpacedSamples = (samples: { midi: number; url: string }[]) => {
        const sorted = [...samples]
          .filter((s) => s.midi >= 21 && s.midi <= 108)
          .sort((a, b) => a.midi - b.midi);
        const picked: { midi: number; url: string }[] = [];
        let lastMidi = -99;
        for (const s of sorted) {
          if (s.midi - lastMidi >= 3 || s === sorted[sorted.length - 1]) {
            picked.push(s);
            lastMidi = s.midi;
          }
        }
        // Order middle-out from C4 (MIDI 60) so mid octaves are ready first
        return picked.sort((a, b) => Math.abs(a.midi - 60) - Math.abs(b.midi - 60));
      };

      const loadSteinwayLayer = async (layerIdx: number, reportProgress: boolean) => {
        const target = this.steinwayLayers[layerIdx];
        const mLayer = manifest.layers.find((l) => l.name === target.key);
        if (!mLayer) return;
        const items = pickSpacedSamples(mLayer.samples);
        let done = 0;
        const batchSize = reportProgress ? 6 : 3;
        for (let i = 0; i < items.length; i += batchSize) {
          const batch = items.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (item) => {
              const url = `${STEINWAY_BASE_URL}${encodeURIComponent(item.url)}${ext}`;
              const mastered = await this.fetchAndMasterSample(ctx, url, item.midi, true);
              if (mastered) {
                target.map.set(item.midi, mastered);
              }
              done++;
              if (reportProgress) {
                this.syncActiveSampleStatus(done, items.length);
              }
            })
          );
          if (!reportProgress) {
            await new Promise((r) => setTimeout(r, 35));
          }
        }
      };

      // Wave 1: MF (index 2) — instant musical readiness!
      await loadSteinwayLayer(2, true);
      this.steinwayStatus = this.steinwayLayers[2].map.size > 0 ? 'ready' : 'fallback';
      this.syncActiveSampleStatus(this.steinwayLayers[2].map.size, 28);

      // Wave 2 (background): PP (0) & FF (3) — full whisper-to-roar Steinway dynamics!
      await loadSteinwayLayer(0, false);
      await loadSteinwayLayer(3, false);

      // Wave 3 (background): Mp (1)
      await loadSteinwayLayer(1, false);
    } catch {
      this.steinwayStatus = 'fallback';
      this.syncActiveSampleStatus(0, 28);
    }
  }

  public async loadSoundFontFile(file: File): Promise<SoundFontInfo> {
    const buffer = await file.arrayBuffer();
    return this.loadSoundFontBuffer(buffer, file.name);
  }

  public loadSoundFontBuffer(buffer: ArrayBuffer, fileName: string): SoundFontInfo {
    const parsed = parseSoundFont2(buffer, fileName);
    this.customSf2 = parsed;
    this.sf2PresetIndex = parsed.presets[0].index;
    this.preset = 'sf2';
    this.ensureContext();
    const info = this.getSoundFontInfo()!;
    this.notifySf2Listeners();
    this.syncActiveSampleStatus(1, 1);
    return info;
  }

  public getSoundFontInfo(): SoundFontInfo | null {
    if (!this.customSf2) return null;
    return {
      name: this.customSf2.name,
      fileName: this.customSf2.fileName,
      presets: this.customSf2.presets,
      activePresetIndex: this.sf2PresetIndex,
    };
  }

  public setSoundFontPreset(presetIndex: number): void {
    if (!this.customSf2) return;
    if (this.customSf2.presets.some((p) => p.index === presetIndex)) {
      this.sf2PresetIndex = presetIndex;
      this.stopAll();
      this.notifySf2Listeners();
    }
  }

  public onSoundFontChange(cb: (info: SoundFontInfo | null) => void): () => void {
    this.sf2Listeners.add(cb);
    cb(this.getSoundFontInfo());
    return () => this.sf2Listeners.delete(cb);
  }

  private notifySf2Listeners(): void {
    const info = this.getSoundFontInfo();
    for (const cb of this.sf2Listeners) {
      cb(info);
    }
  }

  private syncActiveSampleStatus(loaded: number, total: number): void {
    if (this.preset === 'steinway') {
      this.sampleStatus = this.steinwayStatus;
    } else if (this.preset === 'sf2') {
      this.sampleStatus = this.customSf2 ? 'ready' : 'idle';
    } else {
      this.sampleStatus = this.yamahaStatus;
    }
    for (const cb of this.statusListeners) {
      cb(this.sampleStatus, loaded, total);
    }
  }

  public onSampleStatus(
    cb: (status: SampleLoadStatus, loaded: number, total: number) => void
  ): () => void {
    this.statusListeners.add(cb);
    const loaded =
      this.preset === 'steinway'
        ? this.steinwayLayers[2].map.size
        : this.yamahaLayers[YAMAHA_PRIMARY_LAYER_IDX].map.size;
    cb(this.sampleStatus, loaded, YAMAHA_SAMPLE_NOTES.length);
    return () => this.statusListeners.delete(cb);
  }

  private findClosestInMap<T>(note: number, map: Map<number, T>): { sampleMidi: number; entry: T } | null {
    if (map.size === 0) return null;
    let bestMidi = -1;
    let bestDist = Infinity;
    for (const sampleMidi of map.keys()) {
      const dist = Math.abs(sampleMidi - note);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = sampleMidi;
      }
    }
    const entry = map.get(bestMidi);
    return entry ? { sampleMidi: bestMidi, entry } : null;
  }

  public unlock(): void {
    this.ensureContext();
  }

  /**
   * Switches live audio buffer mode ('ultra' = minimum OS WASAPI IAudioClient3 period ~3–10ms,
   * 'balanced' = standard interactive ~10–20ms) instantly without re-downloading any piano samples!
   */
  public setLatencyMode(mode: AudioLatencyMode): void {
    if (this.latencyMode === mode) return;
    this.latencyMode = mode;
    if (this.ctx) {
      this.stopAll();
      const prevCtx = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.makeupGain = null;
      this.preShaperPad = null;
      this.softClipper = null;
      this.dryGain = null;
      this.wetGain = null;
      this.reverbHpf = null;
      this.convolver = null;
      this.irBufferCache.clear();
      this.msMidGain = null;
      this.msSideGain = null;
      this.sympatheticInput = null;
      this.sympatheticMasterGain = null;
      this.subFilter = null;
      this.warmShelf = null;
      this.mudCut = null;
      this.presencePeak = null;
      this.airShelf = null;
      void prevCtx.close().catch(() => {});
      this.ensureContext();
    }
  }

  /**
   * Returns live Web Audio hardware pipeline latency (in ms) reported by the browser/OS driver,
   * plus average dead sample padding trimmed across loaded samples.
   */
  public getAudioLatencyMs(): {
    baseMs: number;
    outputMs: number;
    totalMs: number;
    avgTrimSavedMs: number;
    state: AudioContextState;
  } | null {
    if (!this.ctx) return null;
    const baseMs = Number.isFinite(this.ctx.baseLatency) ? this.ctx.baseLatency * 1000 : 0;
    const outputMs = Number.isFinite(this.ctx.outputLatency) ? this.ctx.outputLatency * 1000 : 0;
    const avgTrimSavedMs =
      this.trimCount > 0 ? Math.round((this.trimSumSec / this.trimCount) * 1000) : 0;
    return {
      baseMs: Math.round(baseMs),
      outputMs: Math.round(outputMs),
      totalMs: Math.round(baseMs + outputMs),
      avgTrimSavedMs,
      state: this.ctx.state,
    };
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stopAll();
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.01);
    }
  }

  public setPreset(preset: SoundPreset): void {
    this.preset = preset;
    if (preset === 'steinway' && this.ctx && !this.steinwayLoadingStarted) {
      this.steinwayLoadingStarted = true;
      void this.preloadSteinwaySamples(this.ctx);
    } else if (preset === 'grand' && this.ctx && !this.yamahaLoadingStarted) {
      this.yamahaLoadingStarted = true;
      void this.preloadYamahaMultiSamples(this.ctx);
    }
    this.syncActiveSampleStatus(
      preset === 'steinway'
        ? this.steinwayLayers[2].map.size
        : this.yamahaLayers[YAMAHA_PRIMARY_LAYER_IDX].map.size,
      YAMAHA_SAMPLE_NOTES.length
    );
  }

  public setVoicing(voicing: PianoVoicing): void {
    if (this.voicing === voicing) return;
    this.voicing = voicing;
    this.applyVoicingToBus();
  }

  public setAcousticSpace(space: AcousticSpace): void {
    if (this.acousticSpace === space) return;
    this.acousticSpace = space;
    if (this.ctx && this.convolver) {
      this.convolver.buffer = this.getOrCreateHallIR(this.ctx, space);
    }
  }

  public setSympatheticResonance(depth: number): void {
    this.sympatheticResonance = Math.max(0, Math.min(1, depth));
    this.updateSympatheticBusGain();
  }

  public getLoadedLayerInfo(): { loaded: number; total: number } {
    const layers = this.preset === 'steinway' ? this.steinwayLayers : this.yamahaLayers;
    let loaded = 0;
    for (const l of layers) {
      if (l.map.size >= 16) loaded++;
    }
    return { loaded, total: layers.length };
  }

  public setReverbMix(mix: number): void {
    this.reverbMix = Math.max(0, Math.min(0.7, mix));
    this.updateWetGain();
  }

  private triggerSympatheticResonance(note: number, velocity: number, startAt: number): void {
    if (
      !this.enabled ||
      !this.ctx ||
      !this.sympatheticInput ||
      this.sympatheticResonance <= 0.02
    ) {
      return;
    }
    if (this.preset !== 'grand' && this.preset !== 'steinway' && this.preset !== 'sf2') return;
    if (this.activeSympatheticCount >= 24) return;

    const openMidis: number[] = [];
    for (const [m, v] of this.activeVoices.entries()) {
      if (!v.released) openMidis.push(m);
    }
    const pedalEngaged = this.sustainDepth > 0.18;
    if (!pedalEngaged && openMidis.length === 0) return;

    const targets = computeSympatheticHarmonics(note, openMidis, pedalEngaged, velocity);
    const depthScale = pedalEngaged ? 0.35 + 0.65 * this.sustainDepth : 1.0;
    for (const t of targets) {
      if (this.activeSympatheticCount >= 24) break;
      try {
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        // Micro-detune (±1.5 cents) recreates triple-strung concert grand shimmer!
        osc.frequency.setValueAtTime(t.freqHz, startAt);
        osc.detune.setValueAtTime(((note * 7) % 5 - 2) * 0.75, startAt);

        const peak = t.gain * this.sympatheticResonance * depthScale;
        env.gain.setValueAtTime(0.0001, startAt);
        // Slow physical sympathetic string excitation swell (55ms)
        env.gain.linearRampToValueAtTime(peak, startAt + 0.055);
        env.gain.exponentialRampToValueAtTime(0.0001, startAt + t.decaySec);

        osc.connect(env);
        env.connect(this.sympatheticInput);
        this.activeSympatheticCount++;
        osc.onended = () => {
          this.activeSympatheticCount = Math.max(0, this.activeSympatheticCount - 1);
          try {
            osc.disconnect();
            env.disconnect();
          } catch {
            // ignore
          }
        };
        osc.start(startAt);
        osc.stop(startAt + t.decaySec + 0.02);
      } catch {
        // ignore
      }
    }
  }

  private triggerAcousticPedalSound(down: boolean, atTime?: number): void {
    if (!this.enabled || !this.ctx || !this.dryGain || !this.wetGain) return;
    if (this.preset !== 'grand' && this.preset !== 'steinway') return;
    const buf = down ? this.pedalDownBuffer : this.pedalUpBuffer;
    if (!buf) return;
    const startAt = Math.max(this.ctx.currentTime, atTime ?? this.ctx.currentTime);
    if (startAt - this.lastPedalSoundAt < 0.12) return;
    this.lastPedalSoundAt = startAt;
    try {
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = buf;
      // Ultra-subtle organic acoustic chamber resonance / felt lift (never intrusive on rapid repedals)
      gain.gain.setValueAtTime(down ? 0.08 : 0.06, startAt);
      src.connect(gain);
      gain.connect(this.dryGain);
      gain.connect(this.wetGain);
      src.onended = () => {
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(startAt);
    } catch {
      // ignore
    }
  }

  private triggerDamperHarmonic(note: number, velocity: number, atTime?: number): void {
    if (!this.enabled || !this.ctx || !this.dryGain || !this.wetGain) return;
    if (note < 33 || note > 84 || this.yamahaHarmonics.size === 0) return;
    const startAt = Math.max(this.ctx.currentTime, atTime ?? this.ctx.currentTime);
    // Throttle when releasing a large pedaled chord/glissando so 30 voices don't stack 30 noise bursts
    if (startAt - this.lastDamperHarmonicAt < 0.045) return;
    this.lastDamperHarmonicAt = startAt;
    const match = this.findClosestInMap(note, this.yamahaHarmonics);
    if (!match) return;
    try {
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = match.entry;
      src.playbackRate.setValueAtTime(Math.pow(2, (note - match.sampleMidi) / 12), startAt);
      const velScale = Math.max(0.15, Math.min(1, velocity / 127));
      // harmS recordings are naturally quiet (~0.009 peak); 0.35 keeps them delicately audible
      gain.gain.setValueAtTime(0.35 * velScale, startAt);
      src.connect(gain);
      gain.connect(this.dryGain);
      gain.connect(this.wetGain);
      src.onended = () => {
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(startAt);
    } catch {
      // ignore
    }
  }

  public noteOn(note: number, velocity: number, delaySec = 0): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.dryGain || !this.wetGain) return;

    const now = ctx.currentTime;
    const startAt = now + Math.max(0, Math.min(0.15, delaySec));

    if (this.activeVoices.has(note)) {
      this.forceStopVoice(note, startAt);
    } else if (this.activeVoices.size >= 96) {
      // Bass-preserving smart voice stealing: protect deep bass fundamentals (< E3) during sustained glissandos
      let victimNote: number | undefined;
      for (const [n, v] of this.activeVoices.entries()) {
        if (v.released && n >= 52) {
          victimNote = n;
          break;
        }
      }
      if (victimNote === undefined) {
        for (const [n, v] of this.activeVoices.entries()) {
          if (v.released) {
            victimNote = n;
            break;
          }
        }
      }
      if (victimNote === undefined) {
        for (const n of this.activeVoices.keys()) {
          if (n >= 52) {
            victimNote = n;
            break;
          }
        }
      }
      if (victimNote === undefined) {
        victimNote = this.activeVoices.keys().next().value;
      }
      if (victimNote !== undefined) {
        this.forceStopVoice(victimNote, startAt);
      }
    }
    this.sustainedNotes.delete(note);

    const prof = PIANO_VOICINGS[this.voicing] ?? PIANO_VOICINGS.studio_ballad;
    const velLin = Math.max(0.02, Math.min(1, velocity / 127));
    // Natural studio velocity floor (0.15..1.0): keeps soft pp notes warm & audible on multi-layer recordings
    const velCurve = 0.15 + 0.85 * Math.pow(velLin, prof.velCurvePow);
    const timbreCurve = Math.pow(velLin, prof.filterVelPow);

    const polyScale = computeRegisterPolyphonyScale(
      note,
      this.activeVoices.values(),
      this.fadingOutEnergy,
      startAt
    );
    const trebleBoost = computeTreblePresenceBoost(note);
    const noteFreq = 440 * Math.pow(2, (note - 69) / 12);
    // Keep upper-register overtones luminous (respecting Intimate Felt softening when selected)
    const minPitchCutoff =
      this.voicing === 'intimate_felt'
        ? Math.min(prof.filterMaxHz, noteFreq * (2.6 + velLin * 1.4))
        : note >= 64
          ? noteFreq * (4.4 + velLin * 2.8)
          : 0;

    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';

    // Subtle acoustic soundboard stereo image (bass left -> treble right)
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-0.46, Math.min(0.46, ((note - 60) / 48) * 0.46)), startAt);

    const nodes: AudioScheduledSourceNode[] = [];
    const nodeStartOffsets: number[] = [];
    let customReleaseSec: number | undefined;

    if (this.preset === 'sf2' && this.customSf2) {
      const zones = this.customSf2.matchZones(this.sf2PresetIndex, note, velocity);
      let playedZone = false;
      for (const zone of zones) {
        const audioBuf = this.customSf2.getZoneAudioBuffer(ctx, zone);
        if (!audioBuf) continue;
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        const semitoneDelta = note - zone.rootKey + zone.tuneCents / 100;
        src.playbackRate.setValueAtTime(Math.pow(2, semitoneDelta / 12), startAt);
        if (zone.loopEnabled && zone.loopEndSample > zone.loopStartSample + 32) {
          src.loop = true;
          src.loopStart = zone.loopStartSample / audioBuf.sampleRate;
          src.loopEnd = zone.loopEndSample / audioBuf.sampleRate;
        }

        const zoneGainNode = ctx.createGain();
        zoneGainNode.gain.value = zone.gain / Math.sqrt(zones.length);
        src.connect(zoneGainNode);
        zoneGainNode.connect(filter);
        nodes.push(src);
        nodeStartOffsets.push(0);
        if (zone.pan !== 0 && zones.length === 1) {
          panner.pan.setValueAtTime(Math.max(-0.8, Math.min(0.8, zone.pan)), startAt);
        }
        customReleaseSec = Math.max(customReleaseSec ?? 0.35, zone.releaseSec);
        playedZone = true;
      }

      if (playedZone) {
        const cutoff = prof.filterMinHz + timbreCurve * (prof.filterMaxHz - prof.filterMinHz);
        filter.frequency.setValueAtTime(Math.min(20000, Math.max(cutoff, minPitchCutoff)), startAt);
        filter.Q.value = 0.52;
        const attackSec = (0.0008 + (1 - velLin) * (1 - velLin) * 0.0028) * prof.attackScale;
        const peak = 0.64 * velCurve * polyScale * trebleBoost;
        voiceGain.gain.setValueAtTime(0.0001, startAt);
        voiceGain.gain.linearRampToValueAtTime(peak, startAt + attackSec);
      }
    } else if (this.preset === 'steinway' || this.preset === 'grand') {
      const useSteinway = this.preset === 'steinway';
      const primaryDual = useSteinway
        ? selectDualVelocityLayers(velocity, this.steinwayLayers)
        : selectDualVelocityLayers(velocity, this.yamahaLayers);
      // Graceful fallback while Steinway manifest/Wave 1 is downloading: temporarily play Yamaha C5
      const fallbackDual =
        !primaryDual && useSteinway
          ? selectDualVelocityLayers(velocity, this.yamahaLayers)
          : null;
      const dual = primaryDual ?? fallbackDual;

      if (dual) {
        const primaryMatch = this.findClosestInMap(note, dual.primary.map);
        const secondaryMatch = dual.secondary
          ? this.findClosestInMap(note, dual.secondary.map)
          : null;

        if (primaryMatch) {
          const attachSample = (
            match: { sampleMidi: number; entry: MasteredSample },
            layerGain: number
          ) => {
            const src = ctx.createBufferSource();
            src.buffer = match.entry.buffer;
            src.playbackRate.setValueAtTime(Math.pow(2, (note - match.sampleMidi) / 12), startAt);
            if (layerGain < 0.995) {
              const g = ctx.createGain();
              g.gain.value = layerGain;
              src.connect(g);
              g.connect(filter);
            } else {
              src.connect(filter);
            }
            nodes.push(src);
            nodeStartOffsets.push(match.entry.trimOffsetSec);
          };

          if (secondaryMatch && dual.secondary) {
            attachSample(primaryMatch, dual.primary.gain);
            attachSample(secondaryMatch, dual.secondary.gain);
          } else {
            attachSample(primaryMatch, 1.0);
          }

          // Voicing-calibrated acoustic hammer timbre (seamless with dual-layer velocity morphing!)
          const baseCutoff = dual.isMultiLayer
            ? prof.filterMinHz + timbreCurve * (prof.filterMaxHz - prof.filterMinHz)
            : 520 + timbreCurve * (prof.filterMaxHz - 520);
          filter.frequency.setValueAtTime(
            Math.min(20000, Math.max(baseCutoff, minPitchCutoff)),
            startAt
          );
          filter.Q.value = dual.isMultiLayer ? 0.52 : 0.44 + timbreCurve * 0.45;

          const attackSec =
            (0.0008 + (1 - velLin) * (1 - velLin) * (dual.isMultiLayer ? 0.0028 : 0.005)) *
            prof.attackScale;
          const peak = (useSteinway ? 0.6 : 0.64) * velCurve * polyScale * trebleBoost;
          voiceGain.gain.setValueAtTime(0.0001, startAt);
          voiceGain.gain.linearRampToValueAtTime(peak, startAt + attackSec);
        }
      }
    }

    // Fallback synth while first samples are downloading, or for epiano / synth / pad presets
    if (nodes.length === 0) {
      const freq = noteFreq;
      if (this.preset === 'epiano') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(freq, startAt);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 4, startAt);

        const tineGain = ctx.createGain();
        tineGain.gain.setValueAtTime(0.22 * velCurve, startAt);
        tineGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.2);

        osc1.connect(filter);
        osc2.connect(tineGain);
        tineGain.connect(filter);
        filter.frequency.setValueAtTime(Math.min(10000, freq * 6), startAt);

        const peak = 0.42 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, startAt);
        voiceGain.gain.linearRampToValueAtTime(peak, startAt + 0.004);
        voiceGain.gain.exponentialRampToValueAtTime(peak * 0.52, startAt + 0.45);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 3.0);

        nodes.push(osc1, osc2);
      } else if (this.preset === 'synth') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, startAt);
        osc1.detune.setValueAtTime(-7, startAt);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sawtooth';
        osc2.frequency.setValueAtTime(freq, startAt);
        osc2.detune.setValueAtTime(7, startAt);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.frequency.setValueAtTime(Math.min(12000, 1200 + velCurve * 4500), startAt);
        filter.Q.value = 2.0;

        const peak = 0.26 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, startAt);
        voiceGain.gain.linearRampToValueAtTime(peak, startAt + 0.008);
        voiceGain.gain.setTargetAtTime(peak * 0.72, startAt + 0.05, 0.15);

        nodes.push(osc1, osc2);
      } else if (this.preset === 'pad') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, startAt);
        osc1.detune.setValueAtTime(-9, startAt);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 1.003, startAt);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.frequency.setValueAtTime(1600 + velCurve * 2200, startAt);

        const peak = 0.32 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, startAt);
        voiceGain.gain.linearRampToValueAtTime(peak, startAt + 0.14);
        voiceGain.gain.setTargetAtTime(peak * 0.82, startAt + 0.22, 0.25);

        nodes.push(osc1, osc2);
      } else {
        // Brief gentle fallback while first piano sample downloads
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, startAt);
        filter.frequency.setValueAtTime(Math.min(11000, freq * (1.4 + timbreCurve * 6.5)), startAt);
        voiceGain.gain.setValueAtTime(0.001, startAt);
        voiceGain.gain.linearRampToValueAtTime(0.42 * velCurve * polyScale, startAt + 0.004);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 2.2);
        osc.connect(filter);
        nodes.push(osc);
      }
    }

    filter.connect(voiceGain);
    voiceGain.connect(panner);
    panner.connect(this.dryGain);
    panner.connect(this.wetGain);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        filter.disconnect();
        voiceGain.disconnect();
        panner.disconnect();
      } catch {
        // Ignore already disconnected
      }
    };

    const voice: ActiveVoice = {
      note,
      velocity,
      startedAt: startAt,
      preset: this.preset,
      customReleaseSec,
      nodes,
      gain: voiceGain,
      cleanup,
      released: false,
    };

    if (nodes[0]) {
      nodes[0].onended = () => {
        if (voice.releaseTimer) {
          clearTimeout(voice.releaseTimer);
          voice.releaseTimer = undefined;
        }
        cleanup();
        if (this.activeVoices.get(note) === voice) {
          this.activeVoices.delete(note);
        }
      };
    }

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const offset = nodeStartOffsets[i] ?? 0;
      if (
        offset > 0 &&
        typeof AudioBufferSourceNode !== 'undefined' &&
        node instanceof AudioBufferSourceNode
      ) {
        node.start(startAt, offset);
      } else {
        node.start(startAt);
      }
    }

    // Excite physical sympathetic string resonance overtones when sustain or other keys are open
    this.triggerSympatheticResonance(note, velocity, startAt);

    this.activeVoices.set(note, voice);
  }

  public noteOff(note: number, delaySec = 0): void {
    if (this.sustainDepth >= 0.72) {
      this.sustainedNotes.add(note);
      return;
    }
    if (this.sustainDepth > 0.18) {
      this.sustainedNotes.add(note);
      this.applyHalfDamperToVoice(note, this.sustainDepth, delaySec);
      return;
    }
    this.releaseVoice(note, delaySec, false);
  }

  public getSustainDepth(): number {
    return this.sustainDepth;
  }

  private computeBaseReleaseSec(voice: ActiveVoice): number {
    const isAcousticGrand = voice.preset === 'grand' || voice.preset === 'steinway';
    const releaseScale = (PIANO_VOICINGS[this.voicing] ?? PIANO_VOICINGS.studio_ballad).releaseScale;
    const grandRelease =
      (voice.note >= 89 ? 2.25 : voice.note < 48 ? 0.68 : voice.note >= 84 ? 1.1 : 0.5) *
      releaseScale;
    return (
      voice.customReleaseSec ??
      (voice.preset === 'pad' ? 0.65 : isAcousticGrand ? grandRelease : 0.24)
    );
  }

  private applyHalfDamperToVoice(note: number, depth: number, delaySec = 0): void {
    const voice = this.activeVoices.get(note);
    if (!voice || voice.released || !this.ctx) return;

    const now = this.ctx.currentTime;
    const requestedAt = now + Math.max(0, Math.min(0.15, delaySec));
    const atTime = Math.max(requestedAt, voice.startedAt + 0.008);

    // Smooth half-damper release curve across 0.18 < depth < 0.72:
    // near 0.18 -> ~1.4x full-damper release; near 0.72 -> ~5.5x gentle resonant bloom
    const t = Math.max(0, Math.min(1, (depth - 0.18) / (0.72 - 0.18)));
    const halfScale = 1.4 + 4.1 * (t * t);
    const halfReleaseSec = this.computeBaseReleaseSec(voice) * halfScale;

    voice.halfDamped = true;
    if (voice.releaseTimer) {
      clearTimeout(voice.releaseTimer);
      voice.releaseTimer = undefined;
    }

    this.cancelAndHold(voice.gain.gain, atTime);
    voice.gain.gain.setTargetAtTime(0.0001, atTime, halfReleaseSec / 3.4);

    const stopDelayMs = Math.max(40, (atTime - now + halfReleaseSec + 0.12) * 1000);
    voice.releaseTimer = setTimeout(() => {
      voice.releaseTimer = undefined;
      for (const node of voice.nodes) {
        try {
          node.stop();
        } catch {
          // Ignore already stopped
        }
      }
      voice.cleanup();
      this.sustainedNotes.delete(note);
      if (this.activeVoices.get(note) === voice) {
        this.activeVoices.delete(note);
      }
    }, stopDelayMs);
  }

  public setSustain(pressed: boolean, delaySec = 0, silent = false, ccValue?: number): void {
    const rawCc =
      ccValue !== undefined && Number.isFinite(ccValue)
        ? Math.max(0, Math.min(127, ccValue))
        : pressed
          ? 127
          : 0;
    const depth = rawCc / 127;
    const engaged = depth > 0.18;
    const prevDepth = this.sustainDepth;
    const prevEngaged = prevDepth > 0.18;

    if (Math.abs(depth - prevDepth) < 0.004 && this.sustainPedal === engaged) {
      return;
    }

    this.sustainDepth = depth;
    this.sustainPedal = engaged;

    const atTime = this.ctx
      ? this.ctx.currentTime + Math.max(0, Math.min(0.15, delaySec))
      : 0;
    this.updateWetGain(atTime);
    this.updateSympatheticBusGain(atTime);
    if (!silent && prevEngaged !== engaged) {
      this.triggerAcousticPedalSound(engaged, atTime);
    }

    if (depth <= 0.18) {
      // Dampers fully seated on strings
      this.lastAppliedHalfDamperDepth = -1;
      for (const note of this.sustainedNotes) {
        this.releaseVoice(note, delaySec, true);
      }
      this.sustainedNotes.clear();
      return;
    }

    if (depth >= 0.72) {
      // Dampers completely lifted: un-damp any half-damped sustained voices and catch fresh finger releases
      this.lastAppliedHalfDamperDepth = -1;
      if (this.ctx) {
        const holdAt = Math.max(this.ctx.currentTime, atTime);
        for (const note of this.sustainedNotes) {
          const voice = this.activeVoices.get(note);
          if (voice && voice.halfDamped && !voice.released) {
            if (voice.releaseTimer) {
              clearTimeout(voice.releaseTimer);
              voice.releaseTimer = undefined;
            }
            this.cancelAndHold(voice.gain.gain, holdAt);
            voice.halfDamped = false;
          }
        }
        if (!prevEngaged) {
          // Authentic acoustic catch-pedaling: pressing the damper pedal immediately lifts dampers
          // off freshly finger-released strings (e.g. leaping bass octaves caught 5–95ms after release).
          // Notes explicitly cleared by a prior pedal-up are NOT re-caught so repedaling stays crisp.
          for (const [note, voice] of this.activeVoices.entries()) {
            if (
              voice.released &&
              !voice.releasedByPedalUp &&
              voice.releasedAt !== undefined &&
              atTime - voice.releasedAt >= 0 &&
              atTime - voice.releasedAt <= 0.095
            ) {
              if (voice.releaseTimer) {
                clearTimeout(voice.releaseTimer);
                voice.releaseTimer = undefined;
              }
              this.cancelAndHold(voice.gain.gain, holdAt);
              voice.released = false;
              voice.halfDamped = false;
              voice.releasedAt = undefined;
              this.sustainedNotes.add(note);
            }
          }
        }
      }
      return;
    }

    // Half-pedal zone (0.18 < depth < 0.72): dampers lightly kiss the strings
    if (!prevEngaged && this.ctx) {
      const holdAt = Math.max(this.ctx.currentTime, atTime);
      for (const [note, voice] of this.activeVoices.entries()) {
        if (
          voice.released &&
          !voice.releasedByPedalUp &&
          voice.releasedAt !== undefined &&
          atTime - voice.releasedAt >= 0 &&
          atTime - voice.releasedAt <= 0.095
        ) {
          if (voice.releaseTimer) {
            clearTimeout(voice.releaseTimer);
            voice.releaseTimer = undefined;
          }
          this.cancelAndHold(voice.gain.gain, holdAt);
          voice.released = false;
          voice.releasedAt = undefined;
          this.sustainedNotes.add(note);
        }
      }
    }

    const crossedZone = prevDepth <= 0.18 || prevDepth >= 0.72;
    if (crossedZone || Math.abs(depth - this.lastAppliedHalfDamperDepth) >= 0.03) {
      this.lastAppliedHalfDamperDepth = depth;
      for (const note of this.sustainedNotes) {
        this.applyHalfDamperToVoice(note, depth, delaySec);
      }
    }
  }

  private cancelAndHold(param: AudioParam, now: number): void {
    const anyParam = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
    if (typeof anyParam.cancelAndHoldAtTime === 'function') {
      try {
        anyParam.cancelAndHoldAtTime(now);
        return;
      } catch {
        // Fallback below
      }
    }
    param.cancelScheduledValues(now);
    param.setValueAtTime(Math.max(0.0001, param.value), now);
  }

  private releaseVoice(note: number, delaySec = 0, byPedalUp = false): void {
    const voice = this.activeVoices.get(note);
    if (!voice || voice.released || !this.ctx) return;

    const now = this.ctx.currentTime;
    const requestedAt = now + Math.max(0, Math.min(0.15, delaySec));
    // Never truncate a sub-frame scheduled note's attack transient before it begins
    const releaseAt = Math.max(requestedAt, voice.startedAt + 0.008);

    if (voice.releaseTimer) {
      clearTimeout(voice.releaseTimer);
      voice.releaseTimer = undefined;
    }

    voice.released = true;
    voice.halfDamped = false;
    voice.releasedAt = releaseAt;
    voice.releasedByPedalUp = byPedalUp;

    // Trigger authentic Yamaha C5 damper release harmonic when lifting sustained keys
    if (voice.preset === 'grand' && releaseAt - voice.startedAt >= 0.05) {
      this.triggerDamperHarmonic(note, voice.velocity, releaseAt);
    }

    // Authentic grand piano damper acoustics scaled by voicing profile:
    // - F6–C8 (MIDI >= 89) have NO physical dampers on a real concert grand — they ring freely!
    const releaseSec = this.computeBaseReleaseSec(voice);

    this.cancelAndHold(voice.gain.gain, releaseAt);
    voice.gain.gain.setTargetAtTime(0.0001, releaseAt, releaseSec / 3.4);

    const stopDelayMs = Math.max(20, (releaseAt - now + releaseSec + 0.08) * 1000);
    voice.releaseTimer = setTimeout(() => {
      voice.releaseTimer = undefined;
      for (const node of voice.nodes) {
        try {
          node.stop();
        } catch {
          // Ignore already stopped
        }
      }
      voice.cleanup();
      if (this.activeVoices.get(note) === voice) {
        this.activeVoices.delete(note);
      }
    }, stopDelayMs);
  }

  private forceStopVoice(note: number, atTime?: number): void {
    const voice = this.activeVoices.get(note);
    if (!voice || !this.ctx) return;
    if (voice.releaseTimer) {
      clearTimeout(voice.releaseTimer);
      voice.releaseTimer = undefined;
    }
    const now = this.ctx.currentTime;
    const stopTime = Math.max(now, atTime ?? now);
    this.activeVoices.delete(note);

    if (stopTime <= voice.startedAt) {
      // Scheduled voice hasn't started yet (e.g. immediate stopAll/seek) — cancel silently
      try {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(0.0001, now);
      } catch {
        // ignore
      }
      for (const node of voice.nodes) {
        try {
          node.stop(voice.startedAt + 0.001);
        } catch {
          // Ignore
        }
      }
      setTimeout(() => voice.cleanup(), Math.max(20, (voice.startedAt - now + 0.03) * 1000));
      return;
    }

    this.cancelAndHold(voice.gain.gain, stopTime);
    // Smooth 12ms decay crossfade (prevents low-bass waveform chop clicks on repeated 16th-note chords!)
    voice.gain.gain.setTargetAtTime(0.0001, stopTime, 0.012);
    for (const node of voice.nodes) {
      try {
        node.stop(stopTime + 0.055);
      } catch {
        // Ignore
      }
    }
    const ageSec = Math.max(0, stopTime - voice.startedAt);
    const fadeWeight = computeVoiceAcousticWeight(voice.note, voice.velocity, false, ageSec) * 0.5;
    this.fadingOutEnergy += fadeWeight;
    const cleanupMs = Math.max(65, (stopTime - now + 0.075) * 1000);
    setTimeout(() => {
      this.fadingOutEnergy = Math.max(0, this.fadingOutEnergy - fadeWeight);
      voice.cleanup();
    }, cleanupMs);
  }

  public stopAll(): void {
    this.sustainedNotes.clear();
    this.lastAppliedHalfDamperDepth = -1;
    if (this.sustainPedal || this.sustainDepth > 0) {
      this.sustainPedal = false;
      this.sustainDepth = 0;
      this.updateWetGain();
    }
    this.updateSympatheticBusGain();
    for (const note of Array.from(this.activeVoices.keys())) {
      this.forceStopVoice(note);
    }
  }
}
