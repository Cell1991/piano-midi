import { ParsedMidiFile, ParsedMidiNote, PracticeMode } from '../types/midi';
import { MidiEngine } from './MidiEngine';
import { MetronomeEngine } from './MetronomeEngine';
import {
  SongVelocityStats,
  calibrateSongVelocity,
  computeSongVelocityStats,
} from './DynamicsEngine';

export interface PlayerSnapshot {
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: number;
  mode: PracticeMode;
}

/**
 * Low-overhead MIDI file playback engine.
 * Driven from the main animation loop (tick(now)) for tight visual sync.
 */
export class MidiPlayer {
  private song: ParsedMidiFile | null = null;
  private songVelocityStats: SongVelocityStats | null = null;
  private mode: PracticeMode = 'free';
  private playbackRate = 1.0;

  private isPlaying = false;
  private currentTimeMs = 0;
  private lastTickPerfMs = 0;
  private lastEmitPerfMs = 0;

  // Indices into song.notes
  private nextNoteIndex = 0;
  private activePlayerNotes = new Map<number, number>(); // note -> endTimeMs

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
    this.currentTimeMs = 0;
    this.nextNoteIndex = 0;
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
    this.metronome?.stopFreeMode();
    this.metronome?.resetSongSync();
    this.emitState();
  }

  public pause(): void {
    this.isPlaying = false;
    this.releaseAllPlayerNotes();
    this.metronome?.stopFreeMode();
    this.metronome?.resetSongSync();
    this.emitState();
  }

  public stop(): void {
    this.isPlaying = false;
    this.currentTimeMs = 0;
    this.nextNoteIndex = 0;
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

    const nextTimeMs = this.currentTimeMs + dt * this.playbackRate;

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

    // Release finished player notes
    for (const [note, endMs] of this.activePlayerNotes.entries()) {
      if (nextTimeMs >= endMs) {
        this.activePlayerNotes.delete(note);
        this.midiEngine.triggerNoteOff(note, nowPerfMs, 'player');
      }
    }

    // Trigger upcoming notes
    while (this.nextNoteIndex < notes.length) {
      const n: ParsedMidiNote = notes[this.nextNoteIndex];
      if (n.startTimeMs > nextTimeMs) break;

      // Play-along mode: play note with full calibrated concert-grand velocity expression
      const expressiveVel = calibrateSongVelocity(n.velocity, this.songVelocityStats);
      this.midiEngine.triggerNoteOn(n.note, expressiveVel, nowPerfMs, 'player');
      this.activePlayerNotes.set(n.note, n.startTimeMs + n.durationMs);
      this.nextNoteIndex++;
    }

    this.currentTimeMs = nextTimeMs;

    if (this.currentTimeMs >= this.song.durationMs && this.activePlayerNotes.size === 0) {
      this.isPlaying = false;
      this.emitState();
    } else if (nowPerfMs - this.lastEmitPerfMs >= 100) {
      this.lastEmitPerfMs = nowPerfMs;
      this.emitState();
    }
  }

  private releaseAllPlayerNotes(): void {
    const now = performance.now();
    for (const note of this.activePlayerNotes.keys()) {
      this.midiEngine.triggerNoteOff(note, now, 'player');
    }
    this.activePlayerNotes.clear();
  }

  private emitState(): void {
    this.onStateChange?.(this.getSnapshot());
  }
}
