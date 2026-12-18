import { describe, expect, it } from 'vitest';
import { quantizeMidiToMeasures } from '../SheetMusicQuantizer';
import { ParsedMidiFile } from '../../types/midi';

function makeSong(
  notes: ParsedMidiFile['notes'],
  options?: {
    bpm?: number;
    durationMs?: number;
    tracks?: number;
    pedalEvents?: ParsedMidiFile['pedalEvents'];
  }
): ParsedMidiFile {
  const bpm = options?.bpm ?? 120;
  return {
    name: 'pianist-engraving-fixture.mid',
    durationMs: options?.durationMs ?? (bpm === 60 ? 4000 : 2000),
    notes,
    tracks: options?.tracks ?? 1,
    bpm,
    timeSignature: [4, 4],
    pedalEvents: options?.pedalEvents,
  };
}

describe('Phase 4 Pianist Musical Engraving Regression Suite', () => {
  it('Scenario 1: preserves legato single-line 16th melody with 40ms finger overlap as 4 sequential single-note events', () => {
    const song = makeSong([
      { note: 72, velocity: 82, startTimeMs: 0, durationMs: 165, channel: 0, track: 0 },
      { note: 74, velocity: 82, startTimeMs: 125, durationMs: 165, channel: 0, track: 0 },
      { note: 76, velocity: 82, startTimeMs: 250, durationMs: 165, channel: 0, track: 0 },
      { note: 77, velocity: 82, startTimeMs: 375, durationMs: 165, channel: 0, track: 0 },
    ]);

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched).toHaveLength(4);
    expect(pitched.every((e) => e.duration === '16' && e.keys.length === 1)).toBe(true);
    expect(pitched.map((e) => e.keys[0])).toEqual(['c/5', 'd/5', 'e/5', 'f/5']);
  });

  it('Scenario 2: never merges rubato legato pickup (A4 -> B4, 58ms apart) into a vertical minor-2nd chord', () => {
    const song = makeSong([
      { note: 69, velocity: 78, startTimeMs: 0, durationMs: 220, channel: 0, track: 0 },
      { note: 71, velocity: 86, startTimeMs: 58, durationMs: 442, channel: 0, track: 0 },
    ]);

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched.some((e) => e.keys.length > 1)).toBe(false);

    const isTwoSequential =
      pitched.length === 2 &&
      pitched[0].keys.length === 1 &&
      pitched[1].keys.length === 1 &&
      pitched[0].keys[0] === 'a/4' &&
      pitched[1].keys[0] === 'b/4';

    const isGraceOnB4 =
      pitched.length === 1 &&
      pitched[0].keys.length === 1 &&
      pitched[0].keys[0] === 'b/4' &&
      Array.isArray(pitched[0].graceNotes) &&
      pitched[0].graceNotes.length >= 1;

    expect(isTwoSequential || isGraceOnB4).toBe(true);
  });

  it('Scenario 3: groups true block chord (C5/E5/G5 within 15ms) into 1 vertical quarter chord with no arpeggio', () => {
    const song = makeSong([
      { note: 72, velocity: 84, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 76, velocity: 84, startTimeMs: 9, durationMs: 472, channel: 0, track: 0 },
      { note: 79, velocity: 84, startTimeMs: 15, durationMs: 468, channel: 0, track: 0 },
    ]);

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched).toHaveLength(1);
    expect(pitched[0]).toMatchObject({
      duration: 'q',
      keys: ['c/5', 'e/5', 'g/5'],
    });
    expect(pitched[0].arpeggio).toBeUndefined();
  });

  it('Scenario 4: keeps written-out ballad arpeggio under sustain pedal as 4 sequential 16th bass notes', () => {
    const song = makeSong(
      [
        { note: 48, velocity: 78, startTimeMs: 0, durationMs: 110, channel: 0, track: 1 },
        { note: 55, velocity: 78, startTimeMs: 125, durationMs: 110, channel: 0, track: 1 },
        { note: 60, velocity: 78, startTimeMs: 250, durationMs: 110, channel: 0, track: 1 },
        { note: 64, velocity: 78, startTimeMs: 375, durationMs: 110, channel: 0, track: 1 },
      ],
      {
        tracks: 2,
        pedalEvents: [{ startTimeMs: 0, endTimeMs: 1000 }],
      }
    );

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitchedBass = bar.bass.filter((e) => !e.isRest);
    expect(pitchedBass).toHaveLength(4);
    expect(pitchedBass.every((e) => e.duration === '16' && e.keys.length === 1)).toBe(true);
    expect(pitchedBass.every((e) => e.arpeggio === undefined)).toBe(true);
  });

  it('Scenario 5: collapses true rapid upward rolled Cmaj9 chord into 1 stacked arpeggiated chord', () => {
    const song = makeSong([
      { note: 60, velocity: 80, startTimeMs: 0, durationMs: 596, channel: 0, track: 0 },
      { note: 67, velocity: 82, startTimeMs: 32, durationMs: 564, channel: 0, track: 0 },
      { note: 74, velocity: 84, startTimeMs: 64, durationMs: 532, channel: 0, track: 0 },
      { note: 76, velocity: 88, startTimeMs: 96, durationMs: 500, channel: 0, track: 0 },
    ]);

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched).toHaveLength(1);
    expect(pitched[0].arpeggio).toBe('up');
    expect(pitched[0].keys).toHaveLength(4);
  });

  it('Scenario 6: separates true 2-voice polyphony into sustained treble half note + 4 eighth notes in trebleVoice2', () => {
    const song = makeSong([
      { note: 79, velocity: 90, startTimeMs: 0, durationMs: 980, channel: 0, track: 0 },
      { note: 72, velocity: 72, startTimeMs: 0, durationMs: 240, channel: 0, track: 0 },
      { note: 74, velocity: 72, startTimeMs: 250, durationMs: 240, channel: 0, track: 0 },
      { note: 76, velocity: 72, startTimeMs: 500, durationMs: 240, channel: 0, track: 0 },
      { note: 74, velocity: 72, startTimeMs: 750, durationMs: 240, channel: 0, track: 0 },
    ]);

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const v1Pitched = bar.treble.filter((e) => !e.isRest);
    const v2Pitched = (bar.trebleVoice2 ?? []).filter((e) => !e.isRest);

    expect(v1Pitched.some((e) => e.duration === 'h' && e.keys.includes('g/5'))).toBe(true);
    expect(v2Pitched).toHaveLength(4);
    expect(v2Pitched.every((e) => e.duration === '8' && e.keys.length === 1)).toBe(true);
    expect(v2Pitched.map((e) => e.keys[0])).toEqual(['c/5', 'd/5', 'e/5', 'd/5']);
  });

  it('Scenario 7 (Edge case): keeps Alberti bass 16ths under sustain pedal as 4 sequential bass single-note events', () => {
    const song = makeSong(
      [
        { note: 48, velocity: 76, startTimeMs: 0, durationMs: 115, channel: 0, track: 0 },
        { note: 55, velocity: 74, startTimeMs: 125, durationMs: 115, channel: 0, track: 0 },
        { note: 52, velocity: 74, startTimeMs: 250, durationMs: 115, channel: 0, track: 0 },
        { note: 55, velocity: 74, startTimeMs: 375, durationMs: 115, channel: 0, track: 0 },
      ],
      {
        pedalEvents: [{ startTimeMs: 0, endTimeMs: 1000 }],
      }
    );

    const bar = quantizeMidiToMeasures(song, 120, false, 'C')[0];
    const pitchedBass = bar.bass.filter((e) => !e.isRest);
    expect(pitchedBass).toHaveLength(4);
    expect(pitchedBass.every((e) => e.keys.length === 1 && e.arpeggio === undefined)).toBe(true);
  });

  it('Scenario 8 (Edge case): keeps slow 60 BPM legato broken chord as 3 separate single-note events', () => {
    const song = makeSong(
      [
        { note: 60, velocity: 80, startTimeMs: 0, durationMs: 450, channel: 0, track: 0 },
        { note: 64, velocity: 80, startTimeMs: 90, durationMs: 450, channel: 0, track: 0 },
        { note: 67, velocity: 80, startTimeMs: 180, durationMs: 450, channel: 0, track: 0 },
      ],
      { bpm: 60, durationMs: 4000 }
    );

    const bar = quantizeMidiToMeasures(song, 60, false, 'C')[0];
    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched).toHaveLength(3);
    expect(pitched.every((e) => e.keys.length === 1)).toBe(true);
  });
});
