import { describe, expect, it } from 'vitest';
import {
  getEffectiveTimeSignature,
  midiToVexKey,
  quantizeMidiToMeasures,
} from '../SheetMusicQuantizer';
import { ParsedMidiFile } from '../../types/midi';

function makeSong(
  notes: ParsedMidiFile['notes'],
  timeSignature: [number, number] = [4, 4],
  bpm = 120,
  durationMs = 2000,
  pedalEvents?: ParsedMidiFile['pedalEvents']
): ParsedMidiFile {
  return {
    name: 'phase3-quantizer-fixture.mid',
    durationMs,
    notes,
    tracks: 2,
    bpm,
    timeSignature,
    pedalEvents,
  };
}

describe('Phase 3 Quantizer Contract (SheetMusicQuantizer)', () => {
  it('spells key-signature enharmonic pitches accurately (sharps vs flats)', () => {
    // Sharp keys
    expect(midiToVexKey(61, false, 'D').key).toBe('c#/4');
    expect(midiToVexKey(66, false, 'G').key).toBe('f#/4');
    expect(midiToVexKey(65, false, 'F#').key).toBe('e#/4');
    // Flat keys
    expect(midiToVexKey(70, true, 'F').key).toBe('bb/4');
    expect(midiToVexKey(63, true, 'Eb').key).toBe('eb/4');
    expect(midiToVexKey(61, true, 'Db').key).toBe('db/4');
  });

  it('resolves simple and compound time signatures via getEffectiveTimeSignature', () => {
    expect(getEffectiveTimeSignature({ timeSignature: [4, 4], bpm: 120 })).toMatchObject({
      tsNum: 4,
      tsDen: 4,
      slotsPerMeasure: 32,
      isCompound: false,
    });
    expect(getEffectiveTimeSignature({ timeSignature: [3, 4], bpm: 100 })).toMatchObject({
      tsNum: 3,
      tsDen: 4,
      slotsPerMeasure: 24,
      isCompound: false,
    });
    expect(getEffectiveTimeSignature({ timeSignature: [6, 8], bpm: 120 })).toMatchObject({
      tsNum: 6,
      tsDen: 8,
      slotsPerMeasure: 24,
      isCompound: true,
    });
    // High-BPM 2/8 auto-promotes to compound 6/8
    expect(getEffectiveTimeSignature({ timeSignature: [2, 8], bpm: 213 })).toMatchObject({
      tsNum: 6,
      tsDen: 8,
      slotsPerMeasure: 24,
      isCompound: true,
    });
  });

  it('quantizes rhythms and splits syncopated notes across the 4/4 mid-barline with ties', () => {
    // At 120 BPM (500ms/beat), note at 750ms ("and" of beat 2, slot 12) lasting 480ms crosses slot 16
    const song = makeSong([
      { note: 64, velocity: 82, startTimeMs: 750, durationMs: 480, channel: 0, track: 0 },
    ]);
    const bar = quantizeMidiToMeasures(song, 120)[0];
    expect(bar.treble.reduce((acc, e) => acc + e.slotCount, 0)).toBe(32);

    const pitched = bar.treble.filter((e) => !e.isRest);
    expect(pitched.map((n) => `${n.startSlot}:${n.duration}`)).toEqual(['12:8', '16:8']);
    expect(pitched[0].tieToNext).toBe(true);
    expect(pitched[1].tieFromPrev).toBe(true);
  });

  it('detects grace notes, trills, and rolled arpeggio chords', () => {
    // 1) Grace notes (G5 -> A5 pickup into B5)
    const graceSong = makeSong([
      { note: 79, velocity: 70, startTimeMs: 400, durationMs: 55, channel: 0, track: 0 },
      { note: 81, velocity: 72, startTimeMs: 450, durationMs: 50, channel: 0, track: 0 },
      { note: 83, velocity: 90, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const gracePitched = quantizeMidiToMeasures(graceSong, 120)[0].treble.filter((e) => !e.isRest);
    expect(gracePitched).toHaveLength(1);
    expect(gracePitched[0].graceNotes).toHaveLength(2);

    // 2) Trill (rapid E5-F#5 alternation)
    const trillSong = makeSong(
      [76, 78, 76, 78, 76, 78, 76].map((note, idx) => ({
        note,
        velocity: 84,
        startTimeMs: idx * 65,
        durationMs: 60,
        channel: 0,
        track: 0,
      }))
    );
    const trillEv = quantizeMidiToMeasures(trillSong, 120, false, 'C')[0].treble.find((e) => !e.isRest);
    expect(trillEv).toMatchObject({ ornament: 'tr', keys: ['e/5'] });

    // 3) Rolled chord under sustain pedal -> arpeggio: 'up'
    const rolledSong = makeSong(
      [
        { note: 60, velocity: 82, startTimeMs: 0, durationMs: 120, channel: 0, track: 0 },
        { note: 64, velocity: 84, startTimeMs: 45, durationMs: 120, channel: 0, track: 0 },
        { note: 67, velocity: 86, startTimeMs: 90, durationMs: 140, channel: 0, track: 0 },
        { note: 72, velocity: 90, startTimeMs: 135, durationMs: 520, channel: 0, track: 0 },
      ],
      [4, 4],
      96,
      2500,
      [{ startTimeMs: 0, endTimeMs: 1200 }]
    );
    const rolledEv = quantizeMidiToMeasures(rolledSong, 96, false, 'C')[0].treble.find((e) => !e.isRest);
    expect(rolledEv?.arpeggio).toBe('up');
    expect(rolledEv?.keys).toHaveLength(4);
  });

  it('quantizes eighth-note triplets accurately', () => {
    // At 120 BPM: beat 3 = 1000ms, eighth triplet step = 166.7ms
    const tripSong = makeSong([
      { note: 72, velocity: 82, startTimeMs: 1000, durationMs: 150, channel: 0, track: 0 },
      { note: 74, velocity: 82, startTimeMs: 1167, durationMs: 150, channel: 0, track: 0 },
      { note: 76, velocity: 84, startTimeMs: 1333, durationMs: 150, channel: 0, track: 0 },
    ]);
    const bar = quantizeMidiToMeasures(tripSong, 120)[0];
    const triplets = bar.treble.filter((e) => e.tuplet && e.duration === '8');
    expect(triplets).toHaveLength(3);
    expect(triplets.map((t) => t.keys[0])).toEqual(['c/5', 'd/5', 'e/5']);
  });

  it('detects crescendo hairpins and dynamic markings from velocity contour', () => {
    const crescSong = makeSong([
      { note: 64, velocity: 48, startTimeMs: 0, durationMs: 450, channel: 0, track: 0 },
      { note: 67, velocity: 72, startTimeMs: 500, durationMs: 450, channel: 0, track: 0 },
      { note: 71, velocity: 96, startTimeMs: 1000, durationMs: 450, channel: 0, track: 0 },
      { note: 72, velocity: 118, startTimeMs: 1500, durationMs: 450, channel: 0, track: 0 },
    ]);
    const bar = quantizeMidiToMeasures(crescSong, 120)[0];
    expect(bar.hairpin).toMatchObject({ type: 'cresc', staff: 'treble' });
  });

  it('splits polyphonic two-voice passages cleanly while preserving exact measure slot totals', () => {
    // Sustained soprano half note (C5, 0..1000ms) over moving alto quarter notes (E4 @ 0ms, F4 @ 500ms)
    const polySong = makeSong([
      { note: 72, velocity: 90, startTimeMs: 0, durationMs: 980, channel: 0, track: 0 },
      { note: 64, velocity: 72, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 65, velocity: 72, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
      { note: 48, velocity: 80, startTimeMs: 0, durationMs: 1960, channel: 0, track: 1 },
    ]);
    const bar = quantizeMidiToMeasures(polySong, 120)[0];
    expect(bar.treble.reduce((sum, e) => sum + e.slotCount, 0)).toBe(32);
    expect(bar.bass.reduce((sum, e) => sum + e.slotCount, 0)).toBe(32);
    if (bar.trebleVoice2 && bar.trebleVoice2.length > 0) {
      expect(bar.trebleVoice2.reduce((sum, e) => sum + e.slotCount, 0)).toBe(32);
    }
  });
});
