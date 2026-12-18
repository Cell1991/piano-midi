import { afterEach, describe, expect, it, vi } from 'vitest';
import { MidiEngine } from '../MidiEngine';
import { AudioEngine } from '../AudioEngine';
import { MetronomeEngine } from '../MetronomeEngine';

describe('Phase 2: MidiEngine continuous CC64 half-pedaling', () => {
  it('passes exact CC64 value (48, 96, 0, 127) while keeping pressed boolean backward-compatible', () => {
    const engine = new MidiEngine();
    const received: Array<{ pressed: boolean; value?: number }> = [];

    // Phase 2 listener signature: (pressed, timestamp, source, audioDelaySec, ccValue)
    engine.onSustain(((pressed: boolean, _ts: number, _src: string, _delay?: number, ccValue?: number) => {
      received.push({ pressed, value: ccValue });
    }) as Parameters<MidiEngine['onSustain']>[0]);

    const handleMidi = (
      engine as unknown as { handleMidiMessage: (ev: { data: Uint8Array; timeStamp: number }) => void }
    ).handleMidiMessage;

    handleMidi({ data: new Uint8Array([0xb0, 64, 48]), timeStamp: 10 });
    handleMidi({ data: new Uint8Array([0xb0, 64, 96]), timeStamp: 20 });
    handleMidi({ data: new Uint8Array([0xb0, 64, 0]), timeStamp: 30 });
    handleMidi({ data: new Uint8Array([0xb0, 64, 127]), timeStamp: 40 });

    expect(received.map((r) => r.pressed)).toEqual([false, true, false, true]);
    expect(received.map((r) => r.value)).toEqual([48, 96, 0, 127]);
  });
});

describe('Phase 2: AudioEngine continuous sustain & sympathetic bus reset', () => {
  it('accepts 4th ccValue parameter on setSustain and safely resets sympathetic bus in stopAll()', () => {
    const audio = new AudioEngine();
    const setSustain = audio.setSustain.bind(audio) as (
      pressed: boolean,
      delaySec?: number,
      silent?: boolean,
      ccValue?: number
    ) => void;

    // Must not throw when called with half-pedal CC64 values even before AudioContext init
    expect(() => setSustain(true, 0, true, 64)).not.toThrow();
    expect(() => setSustain(true, 0, true, 127)).not.toThrow();
    expect(() => setSustain(false, 0, true, 0)).not.toThrow();

    // stopAll() must safely reset state & sympathetic bus without throwing
    expect(() => audio.stopAll()).not.toThrow();
  });
});

describe('Phase 2: MetronomeEngine beat emission & scheduling', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('emits phase-locked beats on song clock boundaries and handles backward loop wraps', () => {
    const metro = new MetronomeEngine();
    metro.enabled = true;
    metro.beatsPerBar = 4;
    metro.beatUnit = 4;

    const beats: number[] = [];
    const unsub = metro.onBeat((b) => beats.push(b));

    // At 120 BPM, 1 beat = 500ms
    metro.syncToSongClock(0, 120, true);
    metro.syncToSongClock(250, 120, true); // same beat 0 -> no duplicate emit
    metro.syncToSongClock(510, 120, true); // beat 1
    metro.syncToSongClock(1010, 120, true); // beat 2
    metro.syncToSongClock(1510, 120, true); // beat 3
    metro.syncToSongClock(2010, 120, true); // beat 4 -> downbeat 0
    // Loop wrap back to beat 0
    metro.syncToSongClock(10, 120, true);

    expect(beats).toEqual([0, 1, 2, 3, 0, 0]);
    unsub();
  });

  it('runs free mode interval and stops cleanly without leaking timers', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    });

    const metro = new MetronomeEngine();
    metro.enabled = true;
    metro.bpm = 120; // 500ms per beat
    metro.beatsPerBar = 3;

    const beats: number[] = [];
    metro.onBeat((b) => beats.push(b));

    metro.startFreeMode();
    vi.advanceTimersByTime(1050);
    metro.stopFreeMode();
    vi.advanceTimersByTime(1000);

    expect(beats).toEqual([0, 1, 2]);
  });
});
