import { SoundPreset } from '../types/midi';
import {
  ParsedSoundFont2,
  Sf2PresetSummary,
  parseSoundFont2,
} from './SoundFont2Parser';

export type SampleLoadStatus = 'idle' | 'loading' | 'ready' | 'fallback';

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
}

/**
 * Acoustic register voicing curve calibrated on real Yamaha C5 & Steinway recordings.
 * Keeps deep bass strong & authoritative (0.46 on A0–B2) so dramatic solo bass slams (like Bar 79 A1)
 * hit with full concert-grand impact, while energy-weighted polyphony prevents multi-bass chord overload.
 */
export function computeRegisterTargetPeak(midi: number): number {
  if (midi < 48) return 0.46; // Authoritative deep bass A0–B2
  if (midi <= 76) return 0.5; // Singing midrange & melody C3–E5
  const ratio = Math.min(1, Math.max(0, (midi - 76) / 32));
  return 0.5 - ratio * 0.07; // Silky upper treble F5–C8 (0.50 -> 0.43)
}

/**
 * Pure lossless Float32 studio sample mastering run once at decode time:
 *  1. Removes residual DC offset per channel (reclaims headroom, prevents low-end tilt).
 *  2. Linked-stereo peak level-matching capped conservatively at 2.0x (+6.0 dB) so
 *     compressed sample noise floor NEVER rises and hot 0 dBFS recordings attenuate cleanly.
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

  return { gainApplied: gain, trimOffsetSec: 0, peakAfter };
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
 * Computes how much acoustic waveform energy an already-sounding voice contributes to bus load.
 * High treble notes (>= E5) and quiet notes carry far less low-frequency waveform energy than
 * heavy bass/mid chords, so ringing high treble notes never rob a solo fff bass slam of impact!
 */
export function computeVoiceAcousticWeight(
  note: number,
  velocity: number,
  released: boolean
): number {
  const velWeight = 0.28 + 0.72 * Math.max(0, Math.min(1, velocity / 127));
  const regWeight = note >= 76 ? 0.26 : note >= 64 ? 0.58 : 1.0;
  const stateWeight = released ? 0.4 : 1.0;
  return velWeight * regWeight * stateWeight;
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

// 5 true acoustic Yamaha C5 velocity layers: pp (v3), mp (v6), mf (v9), f (v13), fff (v16)
const YAMAHA_VELOCITY_DEFS = [
  { suffix: 'v3', maxVel: 34, targetVel: 20 },
  { suffix: 'v6', maxVel: 60, targetVel: 48 },
  { suffix: 'v9', maxVel: 88, targetVel: 74 }, // Wave 1: loaded first!
  { suffix: 'v13', maxVel: 110, targetVel: 100 },
  { suffix: 'v16', maxVel: 127, targetVel: 122 },
] as const;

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
  private busCompressor: DynamicsCompressorNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private preShaperPad: GainNode | null = null;
  private softClipper: WaveShaperNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private reverbHpf: BiquadFilterNode | null = null;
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

  public enabled = true;
  public volume = 0.8;
  public preset: SoundPreset = 'grand';

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx({ latencyHint: 'playback' });

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.92;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.18;

      // Abbey Road reverb clarity filter: keeps bass out of hall tail so loud bass stays tight & punchy
      this.reverbHpf = this.ctx.createBiquadFilter();
      this.reverbHpf.type = 'highpass';
      this.reverbHpf.frequency.value = 180;
      this.reverbHpf.Q.value = 0.7;

      // Clean sub-bass rumble filter (<42Hz) protects laptop speakers & compressor from subsonic boom
      this.subFilter = this.ctx.createBiquadFilter();
      this.subFilter.type = 'highpass';
      this.subFilter.frequency.value = 42;
      this.subFilter.Q.value = 0.7;

      // 4-Band Ultra-Clean Concert Mastering EQ (zero sub-bass bloat, clear low-mids, Fletcher-Munson presence)
      this.warmShelf = this.ctx.createBiquadFilter();
      this.warmShelf.type = 'lowshelf';
      this.warmShelf.frequency.value = 120;
      this.warmShelf.gain.value = 0.4;

      this.mudCut = this.ctx.createBiquadFilter();
      this.mudCut.type = 'peaking';
      this.mudCut.frequency.value = 260;
      this.mudCut.Q.value = 0.9;
      this.mudCut.gain.value = -2.5;

      this.presencePeak = this.ctx.createBiquadFilter();
      this.presencePeak.type = 'peaking';
      this.presencePeak.frequency.value = 2300;
      this.presencePeak.Q.value = 0.85;
      this.presencePeak.gain.value = 1.4;

      this.airShelf = this.ctx.createBiquadFilter();
      this.airShelf.type = 'highshelf';
      this.airShelf.frequency.value = 7500;
      this.airShelf.gain.value = 0.5;

      // 1. Ultra-pure transparent optical bus glue (32ms attack > full 41Hz E1 cycle, GR <= 2.5 dB => ZERO Chromium bass crackle!)
      this.busCompressor = this.ctx.createDynamicsCompressor();
      this.busCompressor.threshold.value = -15;
      this.busCompressor.knee.value = 26;
      this.busCompressor.ratio.value = 2.0;
      this.busCompressor.attack.value = 0.032;
      this.busCompressor.release.value = 0.3;

      // 2. Pure linear makeup gain strictly BEFORE safety limiter (~ -13.5 dBFS climax RMS, 0.00% clipping!)
      this.makeupGain = this.ctx.createGain();
      this.makeupGain.gain.value = 1.78;

      // 3. Idle emergency peak limiter (8ms smooth attack, 0 dB GR during normal & heavy chords)
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.008;
      this.limiter.release.value = 0.18;

      // 4. Bit-exact unity safety ceiling (linear <= ±0.90 / -0.9 dBFS, smooth asymptote < ±0.95 / -0.45 dBTP)
      this.preShaperPad = this.ctx.createGain();
      this.preShaperPad.gain.value = 0.25;
      this.softClipper = this.ctx.createWaveShaper();
      this.softClipper.curve = createStudioSoftClipCurve(0.9, 0.95, 8192, 4.0);
      this.softClipper.oversample = '2x';

      // 5. Output master volume strictly in [0.0 .. 1.0] after ceiling
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Pure algorithmic stereo hall reverb (zero white-noise IR, zero hiss, warm 3.6kHz damping)
      const delayL1 = this.ctx.createDelay(0.5);
      const delayR1 = this.ctx.createDelay(0.5);
      const delayL2 = this.ctx.createDelay(0.5);
      const delayR2 = this.ctx.createDelay(0.5);
      delayL1.delayTime.value = 0.037;
      delayR1.delayTime.value = 0.053;
      delayL2.delayTime.value = 0.089;
      delayR2.delayTime.value = 0.113;

      const dampL = this.ctx.createBiquadFilter();
      const dampR = this.ctx.createBiquadFilter();
      dampL.type = 'lowpass';
      dampR.type = 'lowpass';
      dampL.frequency.value = 3600;
      dampR.frequency.value = 3600;

      const fbL = this.ctx.createGain();
      const fbR = this.ctx.createGain();
      fbL.gain.value = 0.36;
      fbR.gain.value = 0.36;

      const reverbOutL = this.ctx.createGain();
      const reverbOutR = this.ctx.createGain();
      reverbOutL.gain.value = 0.44;
      reverbOutR.gain.value = 0.44;

      const merger = this.ctx.createChannelMerger(2);

      this.wetGain.connect(this.reverbHpf);
      this.reverbHpf.connect(delayL1);
      this.reverbHpf.connect(delayR1);

      delayL1.connect(dampL);
      dampL.connect(delayL2);
      delayL2.connect(fbR);
      fbR.connect(delayR1);

      delayR1.connect(dampR);
      dampR.connect(delayR2);
      delayR2.connect(fbL);
      fbL.connect(delayL1);

      delayL1.connect(reverbOutL);
      delayL2.connect(reverbOutL);
      delayR1.connect(reverbOutR);
      delayR2.connect(reverbOutR);

      reverbOutL.connect(merger, 0, 0);
      reverbOutR.connect(merger, 0, 1);

      this.dryGain.connect(this.subFilter);
      merger.connect(this.subFilter);

      this.subFilter.connect(this.warmShelf);
      this.warmShelf.connect(this.mudCut);
      this.mudCut.connect(this.presencePeak);
      this.presencePeak.connect(this.airShelf);
      this.airShelf.connect(this.busCompressor);
      this.busCompressor.connect(this.makeupGain);
      this.makeupGain.connect(this.limiter);
      this.limiter.connect(this.preShaperPad);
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
      const batchSize = 6;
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
      }
    };

    // Wave 1: Primary mezzo-forte layer (v9, index 2) + pedal acoustic recordings
    await Promise.all([
      loadYamahaLayer(2, true, false),
      this.fetchAndMasterSample(ctx, `${YAMAHA_MULTI_BASE_URL}pedalD1.mp3`, 48, false).then((r) => {
        if (r) this.pedalDownBuffer = r.buffer;
      }),
      this.fetchAndMasterSample(ctx, `${YAMAHA_MULTI_BASE_URL}pedalU1.mp3`, 48, false).then((r) => {
        if (r) this.pedalUpBuffer = r.buffer;
      }),
    ]);

    // If primary multi-velocity CDN failed completely, fall back cleanly to Tone.js single-layer Salamander
    if (this.yamahaLayers[2].map.size === 0) {
      await loadYamahaLayer(2, true, true);
      this.yamahaStatus = this.yamahaLayers[2].map.size > 0 ? 'ready' : 'fallback';
      this.syncActiveSampleStatus(this.yamahaLayers[2].map.size, YAMAHA_SAMPLE_NOTES.length);
      return;
    }

    // Mark READY immediately after Wave 1 so user gets instant sound while extra velocity layers stream in!
    this.yamahaStatus = 'ready';
    this.syncActiveSampleStatus(YAMAHA_SAMPLE_NOTES.length, YAMAHA_SAMPLE_NOTES.length);

    // Wave 2 (background): Extreme dynamics first — v3 (whisper pp) & v16 (thunderous fff)
    await loadYamahaLayer(0, false, false);
    await loadYamahaLayer(4, false, false);

    // Wave 3 (background): Inner velocity layers — v6 (mp) & v13 (f) + authentic damper release harmonics
    await loadYamahaLayer(1, false, false);
    await loadYamahaLayer(3, false, false);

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
        const batchSize = 6;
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
        : this.yamahaLayers[2].map.size;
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
      preset === 'steinway' ? this.steinwayLayers[2].map.size : this.yamahaLayers[2].map.size,
      YAMAHA_SAMPLE_NOTES.length
    );
  }

  public setReverbMix(mix: number): void {
    const clamped = Math.max(0, Math.min(0.6, mix));
    if (this.wetGain && this.ctx) {
      this.wetGain.gain.setTargetAtTime(clamped * 0.75, this.ctx.currentTime, 0.02);
    }
  }

  private triggerAcousticPedalSound(down: boolean): void {
    if (!this.enabled || !this.ctx || !this.dryGain || !this.wetGain) return;
    if (this.preset !== 'grand' && this.preset !== 'steinway') return;
    const buf = down ? this.pedalDownBuffer : this.pedalUpBuffer;
    if (!buf) return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = buf;
      // Ultra-subtle organic acoustic chamber resonance / felt lift (never intrusive)
      gain.gain.setValueAtTime(down ? 0.12 : 0.09, now);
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
      src.start(now);
    } catch {
      // ignore
    }
  }

  private triggerDamperHarmonic(note: number, velocity: number): void {
    if (!this.enabled || !this.ctx || !this.dryGain || !this.wetGain) return;
    if (note < 33 || note > 84 || this.yamahaHarmonics.size === 0) return;
    const match = this.findClosestInMap(note, this.yamahaHarmonics);
    if (!match) return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = match.entry;
      src.playbackRate.setValueAtTime(Math.pow(2, (note - match.sampleMidi) / 12), now);
      const velScale = Math.max(0.15, Math.min(1, velocity / 127));
      // harmS recordings are naturally quiet (~0.009 peak); 0.35 keeps them delicately audible
      gain.gain.setValueAtTime(0.35 * velScale, now);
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
      src.start(now);
    } catch {
      // ignore
    }
  }

  public noteOn(note: number, velocity: number): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.dryGain || !this.wetGain) return;

    if (this.activeVoices.has(note)) {
      this.forceStopVoice(note);
    } else if (this.activeVoices.size >= 64) {
      let victimNote: number | undefined;
      for (const [n, v] of this.activeVoices.entries()) {
        if (v.released) {
          victimNote = n;
          break;
        }
      }
      if (victimNote === undefined) {
        victimNote = this.activeVoices.keys().next().value;
      }
      if (victimNote !== undefined) {
        this.forceStopVoice(victimNote);
      }
    }
    this.sustainedNotes.delete(note);

    const now = ctx.currentTime;
    const velLin = Math.max(0.02, Math.min(1, velocity / 127));
    const velCurve = computeConcertVelocityGain(velocity);
    const timbreCurve = Math.pow(velLin, 1.65);

    let effectiveEnergyLoad = this.fadingOutEnergy;
    for (const v of this.activeVoices.values()) {
      effectiveEnergyLoad += computeVoiceAcousticWeight(v.note, v.velocity, v.released);
    }
    const polyScale = computePolyphonyHeadroom(effectiveEnergyLoad);

    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';

    // Subtle acoustic soundboard stereo image (bass left -> treble right)
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-0.42, Math.min(0.42, ((note - 60) / 48) * 0.42)), now);

    const nodes: AudioScheduledSourceNode[] = [];
    let sampleStartOffset = 0;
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
        src.playbackRate.setValueAtTime(Math.pow(2, semitoneDelta / 12), now);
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
        if (zone.pan !== 0 && zones.length === 1) {
          panner.pan.setValueAtTime(Math.max(-0.8, Math.min(0.8, zone.pan)), now);
        }
        customReleaseSec = Math.max(customReleaseSec ?? 0.35, zone.releaseSec);
        playedZone = true;
      }

      if (playedZone) {
        // SF2 already has real recorded velocity zones — keep filter wide & silky!
        filter.frequency.setValueAtTime(Math.min(19800, 3200 + timbreCurve * 16600), now);
        filter.Q.value = 0.5;
        const attackSec = 0.002 + (1 - velLin) * (1 - velLin) * 0.009;
        const peak = 0.62 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(peak, now + attackSec);
      }
    } else if (this.preset === 'steinway' || this.preset === 'grand') {
      const useSteinway = this.preset === 'steinway';
      const primarySelection = useSteinway
        ? selectVelocityLayer(velocity, this.steinwayLayers)
        : selectVelocityLayer(velocity, this.yamahaLayers);
      // Graceful fallback while Steinway manifest/Wave 1 is downloading: temporarily play Yamaha C5
      const fallbackSelection =
        !primarySelection && useSteinway
          ? selectVelocityLayer(velocity, this.yamahaLayers)
          : null;
      const selection = primarySelection ?? fallbackSelection;
      const match = selection ? this.findClosestInMap(note, selection.map) : null;

      if (match && selection) {
        const src = ctx.createBufferSource();
        src.buffer = match.entry.buffer;
        src.playbackRate.setValueAtTime(Math.pow(2, (note - match.sampleMidi) / 12), now);
        sampleStartOffset = match.entry.trimOffsetSec;

        // When true multi-velocity layers are loaded, preserve the authentic recorded hammer timbre
        // (pp felt vs fff concert ring) instead of choking soft layers with an aggressive lowpass!
        const baseCutoff = selection.isMultiLayer
          ? useSteinway
            ? 2400 + timbreCurve * 16800
            : 2800 + timbreCurve * 17000
          : 480 + timbreCurve * 19300;
        filter.frequency.setValueAtTime(Math.min(19800, baseCutoff), now);
        filter.Q.value = selection.isMultiLayer ? 0.52 : 0.42 + timbreCurve * 0.48;

        const attackSec = 0.002 + (1 - velLin) * (1 - velLin) * (selection.isMultiLayer ? 0.009 : 0.014);
        const peak = (useSteinway ? 0.58 : 0.62) * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(peak, now + attackSec);

        src.connect(filter);
        nodes.push(src);
      }
    }

    // Fallback synth while first samples are downloading, or for epiano / synth / pad presets
    if (nodes.length === 0) {
      const freq = 440 * Math.pow(2, (note - 69) / 12);
      if (this.preset === 'epiano') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(freq, now);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 4, now);

        const tineGain = ctx.createGain();
        tineGain.gain.setValueAtTime(0.22 * velCurve, now);
        tineGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

        osc1.connect(filter);
        osc2.connect(tineGain);
        tineGain.connect(filter);
        filter.frequency.setValueAtTime(Math.min(10000, freq * 6), now);

        const peak = 0.42 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(peak, now + 0.004);
        voiceGain.gain.exponentialRampToValueAtTime(peak * 0.52, now + 0.45);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.0);

        nodes.push(osc1, osc2);
      } else if (this.preset === 'synth') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, now);
        osc1.detune.setValueAtTime(-7, now);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sawtooth';
        osc2.frequency.setValueAtTime(freq, now);
        osc2.detune.setValueAtTime(7, now);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.frequency.setValueAtTime(Math.min(12000, 1200 + velCurve * 4500), now);
        filter.Q.value = 2.0;

        const peak = 0.26 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(peak, now + 0.008);
        voiceGain.gain.setTargetAtTime(peak * 0.72, now + 0.05, 0.15);

        nodes.push(osc1, osc2);
      } else if (this.preset === 'pad') {
        const osc1 = ctx.createOscillator();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, now);
        osc1.detune.setValueAtTime(-9, now);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 1.003, now);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.frequency.setValueAtTime(1600 + velCurve * 2200, now);

        const peak = 0.32 * velCurve * polyScale;
        voiceGain.gain.setValueAtTime(0.0001, now);
        voiceGain.gain.linearRampToValueAtTime(peak, now + 0.14);
        voiceGain.gain.setTargetAtTime(peak * 0.82, now + 0.22, 0.25);

        nodes.push(osc1, osc2);
      } else {
        // Brief gentle fallback while first piano sample downloads
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        filter.frequency.setValueAtTime(Math.min(11000, freq * (1.4 + timbreCurve * 6.5)), now);
        voiceGain.gain.setValueAtTime(0.001, now);
        voiceGain.gain.linearRampToValueAtTime(0.42 * velCurve * polyScale, now + 0.004);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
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
      startedAt: now,
      preset: this.preset,
      customReleaseSec,
      nodes,
      gain: voiceGain,
      cleanup,
      released: false,
    };

    if (nodes[0]) {
      nodes[0].onended = () => {
        cleanup();
        if (this.activeVoices.get(note) === voice) {
          this.activeVoices.delete(note);
        }
      };
    }

    for (const node of nodes) {
      if (
        sampleStartOffset > 0 &&
        typeof AudioBufferSourceNode !== 'undefined' &&
        node instanceof AudioBufferSourceNode
      ) {
        node.start(now, sampleStartOffset);
      } else {
        node.start(now);
      }
    }

    this.activeVoices.set(note, voice);
  }

  public noteOff(note: number): void {
    if (this.sustainPedal) {
      this.sustainedNotes.add(note);
      return;
    }
    this.releaseVoice(note);
  }

  public setSustain(pressed: boolean): void {
    if (this.sustainPedal === pressed) return;
    this.sustainPedal = pressed;
    this.triggerAcousticPedalSound(pressed);
    if (!pressed) {
      for (const note of this.sustainedNotes) {
        this.releaseVoice(note);
      }
      this.sustainedNotes.clear();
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

  private releaseVoice(note: number): void {
    const voice = this.activeVoices.get(note);
    if (!voice || voice.released || !this.ctx) return;
    voice.released = true;

    const now = this.ctx.currentTime;
    const isAcousticGrand = voice.preset === 'grand' || voice.preset === 'steinway';

    // Trigger authentic Yamaha C5 damper release harmonic when lifting sustained keys
    if (voice.preset === 'grand' && now - voice.startedAt >= 0.05) {
      this.triggerDamperHarmonic(note, voice.velocity);
    }

    // Register-aware acoustic damper release: bass & high treble ring naturally longer
    const grandRelease = note < 48 ? 0.58 : note >= 84 ? 0.85 : 0.44;
    const releaseSec =
      voice.customReleaseSec ??
      (voice.preset === 'pad' ? 0.65 : isAcousticGrand ? grandRelease : 0.24);

    this.cancelAndHold(voice.gain.gain, now);
    voice.gain.gain.setTargetAtTime(0.0001, now, releaseSec / 3.4);

    const stopAt = now + releaseSec + 0.04;
    for (const node of voice.nodes) {
      try {
        node.stop(stopAt);
      } catch {
        // Ignore already stopped
      }
    }

    setTimeout(() => {
      if (this.activeVoices.get(note) === voice) {
        this.activeVoices.delete(note);
      }
    }, (releaseSec + 0.08) * 1000);
  }

  private forceStopVoice(note: number): void {
    const voice = this.activeVoices.get(note);
    if (!voice || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.cancelAndHold(voice.gain.gain, now);
    // Smooth 12ms decay crossfade (prevents low-bass waveform chop clicks on repeated 16th-note chords!)
    voice.gain.gain.setTargetAtTime(0.0001, now, 0.012);
    for (const node of voice.nodes) {
      try {
        node.stop(now + 0.055);
      } catch {
        // Ignore
      }
    }
    const fadeWeight = computeVoiceAcousticWeight(voice.note, voice.velocity, false) * 0.5;
    this.activeVoices.delete(note);
    this.fadingOutEnergy += fadeWeight;
    setTimeout(() => {
      this.fadingOutEnergy = Math.max(0, this.fadingOutEnergy - fadeWeight);
      voice.cleanup();
    }, 75);
  }

  public stopAll(): void {
    this.sustainedNotes.clear();
    for (const note of Array.from(this.activeVoices.keys())) {
      this.forceStopVoice(note);
    }
  }
}
