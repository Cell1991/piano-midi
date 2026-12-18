import { ParsedMidiFile, ParsedMidiNote, ParsedPedalChange, PracticeMode } from '../types/midi';
import { MidiEngine } from './MidiEngine';
import { MetronomeEngine } from './MetronomeEngine';
import {
  SongVelocityStats,
  buildHumanizedPlaybackVelocities,
  computeSongVelocityStats,
} from './DynamicsEngine';

export interface PlayerSnapshot {
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: number;
  mode: PracticeMode;
}

function buildPedalTimeline(song: ParsedMidiFile | null): ParsedPedalChange[] {
  if (!song) return [];
  if (song.rawPedalChanges && song.rawPedalChanges.length > 0) {
    return song.rawPedalChanges;
  }
  if (!song.pedalEvents || song.pedalEvents.length === 0) return [];
  const changes: ParsedPedalChange[] = [];
  for (const pe of song.pedalEvents) {
    changes.push({ timeMs: pe.startTimeMs, down: true });
    changes.push({ timeMs: pe.endTimeMs, down: false });
  }
  changes.sort((a, b) => a.timeMs - b.timeMs);
  return changes;
}

/**
 * Low-overhead MIDI file playback engine with authentic CC64 sustain pedal replay
 * and sample-accurate sub-frame Web Audio scheduling (keeps rapid glissandos silky smooth).
 */
export class MidiPlayer {
  private song: ParsedMidiFile | null = null;
  private songVelocityStats: SongVelocityStats | null = null;
  private playbackVelocities: Uint8Array = new Uint8Array(0);
  private pedalChanges: ParsedPedalChange[] = [];
  private mode: PracticeMode = 'free';
  private playbackRate = 1.0;

  private isPlaying = false;
  private currentTimeMs = 0;
  private lastTickPerfMs = 0;
  private lastEmitPerfMs = 0;

  // Indices into song.notes & pedalChanges
  private nextNoteIndex = 0;
  private nextPedalIndex = 0;
  private activePlayerNotes = new Map<number, number>(); // note -> endTimeMs
  private playerSustainDown = false;
  private pendingInitialSustain = false;

  // Optional A-B loop bounds (ms)
  private loopStartMs: number | null = null;
  private loopEndMs: number | null = null;
  private lastLoopJumpPerfMs = 0;
  private externalClockMode = false;
  private onLoopJump?: (loopStartMs: number) => void;

  private midiEngine: MidiEngine;
  private metronome?: MetronomeEngine;
  private onStateChange?: (snap: PlayerSnapshot) => void;

  constructor(
    midiEngine: MidiEngine,
    onStateChange?: (snap: PlayerSnapshot) => void,
    metronome?: MetronomeEngine
  ) {
    this.midiEngine = midiEngine;
    this.onStateChange = onStateChange;
    this.metronome = metronome;
  }

  public loadSong(song: ParsedMidiFile | null): void {
    this.loopStartMs = null;
    this.loopEndMs = null;
    this.stop();
    this.song = song;
    this.songVelocityStats = song ? computeSongVelocityStats(song.notes) : null;
    this.playbackVelocities = song
      ? buildHumanizedPlaybackVelocities(song.notes, this.songVelocityStats)
      : new Uint8Array(0);
    this.pedalChanges = buildPedalTimeline(song);
    this.currentTimeMs = 0;
    this.nextNoteIndex = 0;
    this.nextPedalIndex = 0;
    this.pendingInitialSustain = false;
    this.emitState();
  }

  public setLoopRange(startMs: number | null, endMs: number | null): void {
    this.lastLoopJumpPerfMs = 0;
    if (startMs !== null && endMs !== null && endMs > startMs) {
      this.loopStartMs = startMs;
      this.loopEndMs = endMs;
    } else {
      this.loopStartMs = null;
      this.loopEndMs = null;
    }
  }

  public getLoopRange(): { startMs: number; endMs: number } | null {
    if (this.loopStartMs !== null && this.loopEndMs !== null && this.loopEndMs > this.loopStartMs) {
      return { startMs: this.loopStartMs, endMs: this.loopEndMs };
    }
    return null;
  }

  public getSong(): ParsedMidiFile | null {
    return this.song;
  }

  public setMode(mode: PracticeMode): void {
    this.mode = mode;
    this.emitState();
  }

  public setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.25, Math.min(2.0, rate));
    this.emitState();
  }

  public play(): void {
    if (!this.song) return;
    if (
      this.loopStartMs !== null &&
      this.loopEndMs !== null &&
      this.currentTimeMs >= this.loopEndMs - 20
    ) {
      this.seek(this.loopStartMs);
    } else if (this.currentTimeMs >= this.song.durationMs) {
      this.seek(0);
    }
    this.isPlaying = true;
    this.lastTickPerfMs = performance.now();
    // If user sought directly into the middle of a sustained passage (e.g. Bar 81 glissando),
    // engage the active sustain pedal immediately on play!
    if (this.pendingInitialSustain && this.currentTimeMs >= 0) {
      this.setPlayerSustain(true, this.lastTickPerfMs, 0);
      this.pendingInitialSustain = false;
    }
    this.metronome?.stopFreeMode();
    this.metronome?.resetSongSync();
    this.emitState();
  }

  public pause(): void {
    this.isPlaying = false;
    this.releaseAllPlayerNotes();
    this.pendingInitialSustain = this.isPedalDownAt(this.currentTimeMs);
    this.metronome?.stopFreeMode();
    this.metronome?.resetSongSync();
    this.emitState();
  }

  public stop(): void {
    this.isPlaying = false;
    this.currentTimeMs = 0;
    this.nextNoteIndex = 0;
    this.nextPedalIndex = 0;
    this.pendingInitialSustain = false;
    this.lastLoopJumpPerfMs = 0;
    this.releaseAllPlayerNotes();
    this.metronome?.stopFreeMode();
    this.metronome?.resetSongSync();
    this.emitState();
  }

  public setExternalClockMode(enabled: boolean): void {
    if (this.externalClockMode !== enabled && !enabled && this.isPlaying) {
      this.lastTickPerfMs = performance.now();
    }
    this.externalClockMode = enabled;
  }

  public setOnLoopJump(cb?: (loopStartMs: number) => void): void {
    this.onLoopJump = cb;
  }

  private triggerLoopJump(nowPerfMs: number): void {
    if (this.loopStartMs === null || this.loopEndMs === null) return;
    const targetLoopStart = this.loopStartMs;
    this.lastLoopJumpPerfMs = nowPerfMs;
    this.seekRaw(targetLoopStart, nowPerfMs);
    this.onLoopJump?.(targetLoopStart);
  }

  /**
   * Locks the MIDI playback clock smoothly to an external master clock (e.g. YouTube IFrame Player).
   * - Supports negative pre-roll times (YouTube intro before Bar 1 Beat 1) so falling notes glide smoothly onto Beat 1!
   * - Enforces active A-B loops strictly and filters stale pre-seek timestamps while YouTube executes a loop jump.
   * - Jumps immediately on large seeks (> 160ms) or forceJump; smoothly corrects tiny clock drift (22–160ms).
   */
  public syncExternalClock(targetMidiMs: number, nowPerfMs: number, forceJump = false): void {
    if (!this.song) return;
    const clamped = Math.max(-120000, Math.min(this.song.durationMs, targetMidiMs));

    if (this.loopStartMs !== null && this.loopEndMs !== null) {
      const loopDur = Math.max(200, this.loopEndMs - this.loopStartMs);
      const staleZoneStart = this.loopEndMs - Math.min(280, loopDur * 0.28);
      const sinceLoopJump = nowPerfMs - this.lastLoopJumpPerfMs;

      if (this.lastLoopJumpPerfMs > 0 && sinceLoopJump < 1300) {
        // Ignore stale pre-seek YouTube frames (including during BUFFERING -> PLAYING transitions)
        if (clamped >= staleZoneStart) {
          return;
        }
        // YouTube successfully landed back near loopStart — clear loop jump guard
        if (clamped >= this.loopStartMs - 1500) {
          this.lastLoopJumpPerfMs = 0;
        }
      } else if (this.isPlaying && clamped >= this.loopEndMs) {
        this.triggerLoopJump(nowPerfMs);
        return;
      }
    }

    const drift = clamped - this.currentTimeMs;

    if (forceJump || Math.abs(drift) > 160) {
      this.seekRaw(clamped, nowPerfMs);
      return;
    }

    if (Math.abs(drift) > 22) {
      this.currentTimeMs += drift * 0.32;
      if (this.currentTimeMs < 0) {
        this.nextNoteIndex = 0;
        this.nextPedalIndex = 0;
      }
      if (nowPerfMs - this.lastEmitPerfMs >= 100) {
        this.lastEmitPerfMs = nowPerfMs;
        this.emitState();
      }
    }
  }

  public seek(timeMs: number): void {
    if (!this.song) return;
    const clamped = Math.max(0, Math.min(this.song.durationMs, timeMs));
    this.seekRaw(clamped, performance.now());
  }

  private isPedalDownAt(timeMs: number): boolean {
    if (timeMs < 0 || this.pedalChanges.length === 0) return false;
    let lo = 0;
    let hi = this.pedalChanges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.pedalChanges[mid].timeMs <= timeMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo > 0 ? this.pedalChanges[lo - 1].down : false;
  }

  private seekRaw(timeMs: number, nowPerfMs: number): void {
    if (!this.song) return;
    this.releaseAllPlayerNotes();
    this.currentTimeMs = timeMs;
    this.metronome?.resetSongSync();

    // Binary search for nextNoteIndex (O(log N) for instant scrubbing on long MIDI files)
    const notes = this.song.notes;
    const searchTime = Math.max(0, this.currentTimeMs);
    let lo = 0;
    let hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid].startTimeMs < searchTime) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    this.nextNoteIndex = lo;

    // Binary search for nextPedalIndex and restore active sustain pedal if landing mid-pedal
    let pLo = 0;
    let pHi = this.pedalChanges.length;
    while (pLo < pHi) {
      const mid = (pLo + pHi) >>> 1;
      if (this.pedalChanges[mid].timeMs < searchTime) {
        pLo = mid + 1;
      } else {
        pHi = mid;
      }
    }
    this.nextPedalIndex = pLo;

    const shouldBeDown = timeMs >= 0 && pLo > 0 && this.pedalChanges[pLo - 1].down;
    if (this.isPlaying) {
      this.pendingInitialSustain = false;
      if (shouldBeDown) {
        this.setPlayerSustain(true, nowPerfMs, 0);
      }
    } else {
      this.pendingInitialSustain = shouldBeDown;
    }

    this.lastTickPerfMs = nowPerfMs;
    this.emitState();
  }

  public getCurrentTimeMs(): number {
    return this.currentTimeMs;
  }

  public getSnapshot(): PlayerSnapshot {
    return {
      isPlaying: this.isPlaying,
      currentTimeMs: this.currentTimeMs,
      durationMs: this.song?.durationMs ?? 0,
      playbackRate: this.playbackRate,
      mode: this.mode,
    };
  }

  /**
   * Called every animation frame. Advances song clock and triggers notes.
   */
  public tick(nowPerfMs: number): void {
    if (!this.song || !this.isPlaying) return;

    const maxDt = typeof document !== 'undefined' && document.hidden ? 1500 : 80;
    const dt = Math.min(maxDt, Math.max(0, nowPerfMs - this.lastTickPerfMs));
    this.lastTickPerfMs = nowPerfMs;

    const frameStartMs = this.currentTimeMs;
    const nextTimeMs = frameStartMs + dt * this.playbackRate;

    if (
      this.loopStartMs !== null &&
      this.loopEndMs !== null &&
      nextTimeMs >= this.loopEndMs
    ) {
      if (this.externalClockMode && this.lastLoopJumpPerfMs > 0 && nowPerfMs - this.lastLoopJumpPerfMs < 550) {
        return;
      }
      this.triggerLoopJump(nowPerfMs);
      return;
    }

    // Pre-roll window (e.g. YouTube intro talking before Bar 1 Beat 1):
    // glide smoothly toward 0ms so falling notes arrive right on Beat 1 without triggering early!
    if (nextTimeMs < 0) {
      this.currentTimeMs = nextTimeMs;
      if (nowPerfMs - this.lastEmitPerfMs >= 100) {
        this.lastEmitPerfMs = nowPerfMs;
        this.emitState();
      }
      return;
    }

    const notes = this.song.notes;

    // Sync metronome to song beat grid (honoring dynamic tempo map)
    this.metronome?.syncToSongClock(nextTimeMs, this.song.bpm, true, this.song.tempoChanges);

    // Collect all note-offs, CC64 sustain transitions, and note-ons inside this frame
    // and dispatch them in strict chronological order with sample-accurate sub-frame delays.
    // This eliminates 16-33ms rAF quantization clumping during ultra-fast glissandos and
    // preserves 20-35ms syncopated legato repedals cleanly!
    type FrameEvent =
      | { timeMs: number; order: 0; kind: 'off'; note: number }
      | { timeMs: number; order: 1 | 2; kind: 'pedal'; down: boolean }
      | { timeMs: number; order: 3; kind: 'on'; note: ParsedMidiNote; noteIndex: number };

    const frameEvents: FrameEvent[] = [];

    for (const [note, endMs] of this.activePlayerNotes.entries()) {
      if (nextTimeMs >= endMs) {
        frameEvents.push({ timeMs: endMs, order: 0, kind: 'off', note });
      }
    }

    while (this.nextPedalIndex < this.pedalChanges.length) {
      const pc = this.pedalChanges[this.nextPedalIndex];
      if (pc.timeMs > nextTimeMs) break;
      frameEvents.push({
        timeMs: pc.timeMs,
        order: pc.down ? 2 : 1,
        kind: 'pedal',
        down: pc.down,
      });
      this.nextPedalIndex++;
    }

    while (this.nextNoteIndex < notes.length) {
      const noteIdx = this.nextNoteIndex;
      const n: ParsedMidiNote = notes[noteIdx];
      if (n.startTimeMs > nextTimeMs) break;
      frameEvents.push({ timeMs: n.startTimeMs, order: 3, kind: 'on', note: n, noteIndex: noteIdx });
      const endMs = n.startTimeMs + n.durationMs;
      if (endMs <= nextTimeMs) {
        frameEvents.push({ timeMs: endMs, order: 0, kind: 'off', note: n.note });
      }
      this.nextNoteIndex++;
    }

    if (frameEvents.length > 1) {
      frameEvents.sort((a, b) => a.timeMs - b.timeMs || a.order - b.order);
    }

    const baseMs = Math.max(0, frameStartMs);
    const invRateMs = 1 / (1000 * this.playbackRate);

    for (const ev of frameEvents) {
      const delaySec = Math.max(0, Math.min(0.08, (ev.timeMs - baseMs) * invRateMs));
      if (ev.kind === 'off') {
        const trackedEnd = this.activePlayerNotes.get(ev.note);
        if (trackedEnd !== undefined && trackedEnd <= ev.timeMs + 0.5) {
          this.activePlayerNotes.delete(ev.note);
          this.midiEngine.triggerNoteOff(ev.note, nowPerfMs, 'player', delaySec);
        }
      } else if (ev.kind === 'pedal') {
        this.setPlayerSustain(ev.down, nowPerfMs, delaySec);
      } else {
        const n = ev.note;
        const expressiveVel = this.playbackVelocities[ev.noteIndex] ?? n.velocity;
        this.midiEngine.triggerNoteOn(n.note, expressiveVel, nowPerfMs, 'player', delaySec);
        this.activePlayerNotes.set(n.note, n.startTimeMs + n.durationMs);
      }
    }

    this.currentTimeMs = nextTimeMs;

    if (this.currentTimeMs >= this.song.durationMs && this.activePlayerNotes.size === 0) {
      this.isPlaying = false;
      this.setPlayerSustain(false, nowPerfMs, 0);
      this.emitState();
    } else if (nowPerfMs - this.lastEmitPerfMs >= 100) {
      this.lastEmitPerfMs = nowPerfMs;
      this.emitState();
    }
  }

  private setPlayerSustain(pressed: boolean, nowPerfMs: number, delaySec = 0): void {
    if (this.playerSustainDown === pressed) return;
    this.playerSustainDown = pressed;
    this.midiEngine.triggerSustain(pressed, nowPerfMs, 'player', delaySec);
  }

  private releaseAllPlayerNotes(): void {
    const now = performance.now();
    for (const note of this.activePlayerNotes.keys()) {
      this.midiEngine.triggerNoteOff(note, now, 'player');
    }
    this.activePlayerNotes.clear();
    if (this.playerSustainDown) {
      this.playerSustainDown = false;
      this.midiEngine.triggerSustain(false, now, 'player');
    }
  }

  private emitState(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
