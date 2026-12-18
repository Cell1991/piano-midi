import { ParsedTempoEvent } from '../types/midi';

export type MetronomeSoundPreset = 'woodblock' | 'marimba' | 'rim' | 'chime';

/**
 * Converts a MIDI song timestamp (ms) into exact continuous quarter-note beats,
 * honoring variable tempo maps (live human recordings / AI transcriptions).
 */
function timeMsToQuarterBeat(
  timeMs: number,
  tempoChanges: ParsedTempoEvent[] | undefined,
  fallbackBpm: number
): number {
  if (!tempoChanges || tempoChanges.length === 0) {
    return timeMs / (60000 / Math.max(30, fallbackBpm));
  }
  let lo = 0;
  let hi = tempoChanges.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (tempoChanges[mid].timeMs <= timeMs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const seg = tempoChanges[lo];
  const segBpm = Math.max(30, seg.bpm || fallbackBpm);
  return seg.beat + (timeMs - seg.timeMs) / (60000 / segBpm);
}

/**
 * Low-latency Studio Metronome Engine.
 * Can sync directly to a MIDI song's clock (phase-locked to beat boundaries & tempo map)
 * or run freely at any BPM & time signature during Free Play / paused practice.
 */
export class MetronomeEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  public enabled = false;
  public bpm = 120;
  public beatsPerBar = 4;
  public beatUnit = 4;
  public volume = 0.85;
  public accentDownbeat = true;
  public soundPreset: MetronomeSoundPreset = 'woodblock';

  private lastTriggeredBeat = -1;
  private freeTimer: number | null = null;
  private freeBeatCount = 0;
  private nextNoteTime = 0;
  private readonly scheduleAheadSec = 0.1;
  private readonly lookaheadMs = 25;
  private pendingBeatTimers = new Set<number>();
  private fallbackNextBeatMs = 0;

  private beatListeners = new Set<(beatInBar: number) => void>();

  /**
   * Synchronously initializes and resumes the AudioContext inside a direct user click gesture
   * so Chrome/Edge autoplay policies never mute or delay metronome clicks.
   */
  public unlock(): void {
    this.ensureContext();
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(this.ctx.destination);

      // Pre-allocate short noise buffer for organic wood/rim transients
      const len = Math.floor(this.ctx.sampleRate * 0.03);
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.01);
    }
  }

  public onBeat(cb: (beatInBar: number) => void): () => void {
    this.beatListeners.add(cb);
    return () => this.beatListeners.delete(cb);
  }

  private emitBeat(beatInBar: number): void {
    for (const cb of this.beatListeners) {
      cb(beatInBar);
    }
  }

  public playClick(isDownbeat: boolean, atTime?: number): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.gainNode) return;

    const accent = isDownbeat && this.accentDownbeat;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (this.enabled && this.ctx === ctx) {
          this.scheduleClick(ctx, accent, atTime);
        }
      });
      return;
    }

    this.scheduleClick(ctx, accent, atTime);
  }

  private scheduleClick(ctx: AudioContext, accent: boolean, atTime?: number): void {
    const now = Math.max(ctx.currentTime, atTime ?? ctx.currentTime);

    if (this.soundPreset === 'marimba') {
      // Warm wooden marimba / kalimba tap
      const freq = accent ? 1046.5 : 783.99; // C6 / G5
      const peak = accent ? 0.55 : 0.34;
      this.triggerSine(ctx, now, freq, freq, 0.095, peak);
      this.triggerSine(ctx, now, freq * 0.5, freq * 0.5, 0.075, peak * 0.28);
      this.triggerWoodTap(ctx, now, accent ? 1800 : 1400, 2.2, 0.008, peak * 0.14);
      return;
    }

    if (this.soundPreset === 'rim') {
      // Soft drummer cross-stick / rim tap
      const peak = accent ? 0.72 : 0.45;
      this.triggerSine(ctx, now, accent ? 440 : 340, accent ? 200 : 170, 0.035, peak * 0.65);
      this.triggerWoodTap(ctx, now, accent ? 2200 : 1750, 2.5, 0.018, peak * 0.55);
      return;
    }

    if (this.soundPreset === 'chime') {
      // Soft musical studio bell
      const freq = accent ? 1318.51 : 880; // E6 / A5
      const peak = accent ? 0.42 : 0.26;
      this.triggerSine(ctx, now, freq, freq, 0.11, peak);
      this.triggerSine(ctx, now, freq * 2, freq * 2, 0.045, peak * 0.18);
      return;
    }

    // Default: 'woodblock' — crisp, punchy studio woodblock / clave that cuts cleanly over YouTube & Grand Piano
    const freq = accent ? 1180 : 820;
    const peak = accent ? 0.92 : 0.65;
    this.triggerSine(ctx, now, freq * 1.15, freq, 0.06, peak);
    this.triggerSine(ctx, now, freq * 2.4, freq * 2.32, 0.022, peak * 0.28);
    this.triggerWoodTap(ctx, now, accent ? 2500 : 1950, 3.0, 0.012, peak * 0.38);
  }

  private triggerSine(
    ctx: AudioContext,
    now: number,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    peak: number
  ): void {
    if (!this.gainNode) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + Math.min(0.012, durationSec * 0.4));
    }

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(env);
    env.connect(this.gainNode);

    osc.start(now);
    osc.stop(now + durationSec + 0.008);
  }

  private triggerWoodTap(
    ctx: AudioContext,
    now: number,
    centerFreq: number,
    q: number,
    durationSec: number,
    peak: number
  ): void {
    if (!this.gainNode || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, now);
    filter.Q.setValueAtTime(q, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(peak, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.gainNode);

    src.start(now);
    src.stop(now + durationSec + 0.005);
  }

  /**
   * Syncs metronome clicks to a playing MIDI file's clock (honoring variable tempo maps).
   * `songBpm` is the native BPM of the song; `songTimeMs` advances at `playbackRate`.
   */
  public syncToSongClock(
    songTimeMs: number,
    songBpm: number,
    isPlaying: boolean,
    tempoChanges?: ParsedTempoEvent[]
  ): void {
    if (!this.enabled || !isPlaying || songTimeMs < 0) {
      if (!isPlaying) {
        this.lastTriggeredBeat = -1;
      }
      return;
    }

    const quarterBeat = timeMsToQuarterBeat(songTimeMs, tempoChanges, songBpm);
    const beatFloat = quarterBeat * (this.beatUnit / 4);
    const beatIndex = Math.floor(beatFloat);
    const beatFrac = beatFloat - beatIndex;

    if (beatIndex < 0) return;

    // Handle backward jumps (e.g. A-B loop wrap or external clock correction)
    if (this.lastTriggeredBeat >= 0 && beatIndex < this.lastTriggeredBeat) {
      this.lastTriggeredBeat = beatFrac < 0.2 ? beatIndex - 1 : beatIndex;
    }

    // First sync after toggling metronome ON mid-song: avoid firing an off-beat click mid-beat
    if (this.lastTriggeredBeat === -1 && beatIndex > 0 && beatFrac >= 0.22) {
      this.lastTriggeredBeat = beatIndex;
      return;
    }

    if (beatIndex > this.lastTriggeredBeat) {
      this.lastTriggeredBeat = beatIndex;
      const beatInBar = beatIndex % Math.max(1, this.beatsPerBar);
      this.playClick(beatInBar === 0);
      this.emitBeat(beatInBar);
    }
  }

  public resetSongSync(): void {
    this.lastTriggeredBeat = -1;
  }

  public startFreeMode(): void {
    this.stopFreeMode();
    if (!this.enabled) return;

    this.freeBeatCount = 0;
    const ctx = this.ensureContext();
    const getStepSec = () => (60 / Math.max(30, this.bpm)) * (4 / Math.max(1, this.beatUnit));

    if (ctx && this.gainNode) {
      // Sample-accurate Web Audio lookahead scheduler:
      // schedules clicks ~100ms ahead on AudioContext hardware clock, driven by a ~25ms tick.
      this.nextNoteTime = ctx.currentTime + 0.005;

      const scheduleAhead = () => {
        if (!this.enabled) {
          this.stopFreeMode();
          return;
        }
        const activeCtx = this.ctx;
        if (!activeCtx || !this.gainNode) return;

        if (activeCtx.state === 'suspended') {
          void activeCtx.resume();
          this.nextNoteTime = Math.max(this.nextNoteTime, activeCtx.currentTime + 0.005);
          return;
        }

        // Prevent a burst of queued clicks after a long background tab throttle
        if (this.nextNoteTime < activeCtx.currentTime - 0.15) {
          this.nextNoteTime = activeCtx.currentTime + 0.005;
        }

        const horizon = activeCtx.currentTime + this.scheduleAheadSec;
        while (this.nextNoteTime < horizon) {
          const scheduledTime = this.nextNoteTime;
          const beatInBar = this.freeBeatCount % Math.max(1, this.beatsPerBar);
          const accent = beatInBar === 0 && this.accentDownbeat;

          this.scheduleClick(activeCtx, accent, scheduledTime);

          const delayMs = Math.max(0, (scheduledTime - activeCtx.currentTime) * 1000);
          if (delayMs <= 8) {
            this.emitBeat(beatInBar);
          } else {
            const tid = window.setTimeout(() => {
              this.pendingBeatTimers.delete(tid);
              if (this.enabled && this.freeTimer !== null) {
                this.emitBeat(beatInBar);
              }
            }, delayMs);
            this.pendingBeatTimers.add(tid);
          }

          this.freeBeatCount++;
          this.nextNoteTime += getStepSec();
        }
      };

      scheduleAhead();
      this.freeTimer = window.setInterval(scheduleAhead, this.lookaheadMs);
      return;
    }

    // Fallback for environments without Web Audio (e.g. headless tests)
    if (typeof window === 'undefined') return;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.fallbackNextBeatMs = nowPerf;
    const tickFallback = () => {
      if (!this.enabled) {
        this.stopFreeMode();
        return;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (this.fallbackNextBeatMs < now - 150) {
        this.fallbackNextBeatMs = now;
      }
      while (this.fallbackNextBeatMs <= now) {
        const beatInBar = this.freeBeatCount % Math.max(1, this.beatsPerBar);
        this.emitBeat(beatInBar);
        this.freeBeatCount++;
        this.fallbackNextBeatMs += getStepSec() * 1000;
      }
    };
    tickFallback();
    this.freeTimer = window.setInterval(tickFallback, this.lookaheadMs);
  }

  public stopFreeMode(): void {
    if (this.freeTimer !== null) {
      clearInterval(this.freeTimer);
      this.freeTimer = null;
    }
    for (const tid of this.pendingBeatTimers) {
      clearTimeout(tid);
    }
    this.pendingBeatTimers.clear();
  }
}
