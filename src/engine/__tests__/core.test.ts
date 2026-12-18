import { describe, expect, it } from 'vitest';
import { detectChord, midiNoteToName } from '../ChordDetector';
import { MidiEngine } from '../MidiEngine';
import { MidiPlayer } from '../MidiPlayer';
import { MetronomeEngine } from '../MetronomeEngine';
import {
  buildHumanizedPlaybackVelocities,
  calibrateSongVelocity,
  computeSongVelocityStats,
  velocityToDynamicMark,
} from '../DynamicsEngine';
import {
  computeConcertVelocityGain,
  computePolyphonyHeadroom,
  computeRegisterPolyphonyScale,
  computeRegisterTargetPeak,
  computeTreblePresenceBoost,
  computeVoiceAcousticWeight,
  createStudioSoftClipCurve,
  masterDecodedSampleChannels,
  selectVelocityLayer,
} from '../AudioEngine';
import { parseSoundFont2 } from '../SoundFont2Parser';
import {
  ACOUSTIC_SPACES,
  PIANO_VOICINGS,
  computeSympatheticHarmonics,
  createWarmStudioClipCurve,
  selectDualVelocityLayers,
  synthesizeStereoHallIR,
} from '../StudioAcousticDSP';
import { extractYoutubeVideoId } from '../YoutubeTranscriber';
import { parseMidiFile } from '../MidiFileParser';
import {
  getEffectiveTimeSignature,
  midiToVexKey,
  quantizeMidiToMeasures,
} from '../SheetMusicQuantizer';
import { exportScoreToMusicXml } from '../MusicXmlExporter';
import { chordToRomanNumeral } from '../RomanNumeralAnalyzer';
import { buildPrintLayoutItems } from '../SheetPrintExporter';
import { Accidental, Element, Formatter, Stave, StaveNote, Voice } from 'vexflow';

// Provide a lightweight text-measurement canvas for VexFlow in Node/Vitest so
// Element.measureText() does not emit "No context for txtCanvas" stderr noise.
Element.setTextMeasurementCanvas({
  getContext: () =>
    ({
      font: '',
      measureText: () => ({
        width: 0,
        actualBoundingBoxAscent: 0,
        actualBoundingBoxDescent: 0,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: 0,
      }),
    }) as unknown as CanvasRenderingContext2D,
} as unknown as HTMLCanvasElement);
import {
  SMUFL_DYNAMIC_GLYPHS,
  computeSafeDynamicPosition,
  computeSafeHairpinLayout,
  computeSafeOctaveBracketBaselineY,
  computeWholeNoteTieDirection,
  enforceCrossBarTiedAccidentals,
  measureNoteInkBounds,
  toClassicalAlternatingTremoloConfig,
} from '../SmuflEngraver';
import {
  ALL_GARDNER_READ_LESSONS,
  GARDNER_READ_MODULES,
} from '../GardnerReadManual';
import { pageToHash, parsePageFromHash } from '../../pages/router';
import { detectSongKey } from '../KeyDetector';
import { ParsedMidiFile } from '../../types/midi';
import {
  CHORD_QUALITIES_20,
  CHORD_ROOTS_17,
  KEY_SIGNATURES_TABLE,
  PIANO_NOTION_EXERCISES_15,
  SCALES_AND_ARPEGGIOS_24,
  buildBookArpeggioSequence,
  buildBookExerciseSequence,
  buildBookScaleSequence,
  chordVoicingsToParsedMidi,
  practiceStepsToParsedMidi,
  recommendChordFingerings,
  resolveBookChord,
} from '../PianoNotionEngine';

describe('ChordDetector', () => {
  it('detects root-position triads and 7th chords', () => {
    expect(detectChord([60, 64, 67])?.name).toBe('C');
    expect(detectChord([57, 60, 64])?.name).toBe('Am');
    expect(detectChord([60, 64, 67, 71])?.name).toBe('Cmaj7');
    expect(detectChord([60, 64, 71])?.name).toBe('Cmaj7(no5)');
    expect(detectChord([62, 65, 69, 72])?.name).toBe('Dm7');
    expect(detectChord([59, 62, 65, 69])?.name).toBe('Bm7b5');
  });

  it('detects inversions as slash chords', () => {
    expect(detectChord([64, 67, 72])?.name).toBe('C/E');
  });

  it('formats MIDI note names accurately', () => {
    expect(midiNoteToName(60)).toBe('C4');
    expect(midiNoteToName(21)).toBe('A0');
    expect(midiNoteToName(108)).toBe('C8');
  });
});

describe('MidiEngine', () => {
  it('tracks key velocities and sustain pedal without allocations', () => {
    const engine = new MidiEngine();
    let onCount = 0;
    let offCount = 0;

    engine.onNoteOn(() => onCount++);
    engine.onNoteOff(() => offCount++);

    engine.triggerNoteOn(60, 100, 10, 'midi');
    expect(engine.keyVelocities[60]).toBe(100);
    expect(onCount).toBe(1);

    engine.triggerSustain(true, 15);
    engine.triggerNoteOff(60, 20, 'midi');
    expect(engine.keyVelocities[60]).toBe(0);
    expect(engine.sustainedNotes[60]).toBe(1);
    expect(offCount).toBe(1);

    engine.triggerSustain(false, 30);
    expect(engine.sustainedNotes[60]).toBe(0);
  });

  it('resets all active notes on panic', () => {
    const engine = new MidiEngine();
    engine.triggerNoteOn(60, 90, 10, 'keyboard');
    engine.triggerNoteOn(64, 90, 10, 'keyboard');
    engine.panic();
    expect(engine.keyVelocities[60]).toBe(0);
    expect(engine.keyVelocities[64]).toBe(0);
  });
});

describe('MidiFileParser', () => {
  it('parses a binary Standard MIDI File (.mid)', () => {
    // Minimal Format 0 MIDI file: 1 track, 480 TPQN, C4 noteOn at tick 0, noteOff at tick 480 (500ms at 120 BPM)
    const bytes = new Uint8Array([
      // MThd
      0x4d, 0x54, 0x68, 0x64,
      0x00, 0x00, 0x00, 0x06,
      0x00, 0x00, // format 0
      0x00, 0x01, // 1 track
      0x01, 0xe0, // 480 ticks per quarter note
      // MTrk
      0x4d, 0x54, 0x72, 0x6b,
      0x00, 0x00, 0x00, 0x0d, // length 13
      0x00, 0x90, 0x3c, 0x64, // delta 0, Note On C4 vel 100
      0x83, 0x60, 0x80, 0x3c, 0x00, // delta 480 (0x83 0x60), Note Off C4
      0x00, 0xff, 0x2f, 0x00, // End of track
    ]);

    const parsed = parseMidiFile(bytes.buffer, 'test.mid');
    expect(parsed.name).toBe('test.mid');
    expect(parsed.bpm).toBe(120);
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.notes[0].note).toBe(60);
    expect(parsed.notes[0].velocity).toBe(100);
    expect(parsed.notes[0].durationMs).toBeCloseTo(500, 1);
  });

  it('quantizes MIDI songs into Grand Staff measures', () => {
    const sampleSong: ParsedMidiFile = {
      name: 'Grand Staff Fixture',
      durationMs: 2000,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 2,
      notes: [
        { note: 48, velocity: 88, startTimeMs: 0, durationMs: 1000, channel: 0, track: 0 },
        { note: 60, velocity: 84, startTimeMs: 0, durationMs: 500, channel: 0, track: 1 },
        { note: 64, velocity: 82, startTimeMs: 500, durationMs: 500, channel: 0, track: 1 },
        { note: 67, velocity: 86, startTimeMs: 1000, durationMs: 1000, channel: 0, track: 1 },
      ],
    };
    const measures = quantizeMidiToMeasures(sampleSong, 120);
    expect(measures.length).toBeGreaterThan(0);
    const totalTrebleSlots = measures[0].treble.reduce((acc, ev) => acc + ev.slotCount, 0);
    const totalBassSlots = measures[0].bass.reduce((acc, ev) => acc + ev.slotCount, 0);
    expect(totalTrebleSlots).toBe(32);
    expect(totalBassSlots).toBe(32);
  });

  it('provides all 15 key signatures, 24 book scales, and 72 arpeggio inversions with exact RH/LH fingerings', () => {
    expect(KEY_SIGNATURES_TABLE).toHaveLength(15);
    expect(SCALES_AND_ARPEGGIOS_24).toHaveLength(24);
    expect(SCALES_AND_ARPEGGIOS_24.filter((k) => k.mode === 'major')).toHaveLength(12);
    expect(SCALES_AND_ARPEGGIOS_24.filter((k) => k.mode === 'minor')).toHaveLength(12);

    // Book p. 14: F major RH scale uses 1-2-3-4-1-2-3-4 (never pinky 5 on 1-octave!)
    const fMajor = SCALES_AND_ARPEGGIOS_24.find((k) => k.id === 'f-major')!;
    const fSeq1 = buildBookScaleSequence(fMajor, 1);
    expect(fSeq1.slice(0, 8).map((s) => s.rhFinger)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    expect(fSeq1.slice(0, 8).map((s) => s.lhFinger)).toEqual([5, 4, 3, 2, 1, 3, 2, 1]);

    // Book p. 26: B major LH starts on 4 and enters the 2nd octave on finger 3 (not 4!)
    const bMajor = SCALES_AND_ARPEGGIOS_24.find((k) => k.id === 'b-major')!;
    const bSeq2 = buildBookScaleSequence(bMajor, 2);
    expect(bSeq2.slice(0, 15).map((s) => s.lhFinger)).toEqual([
      4, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1,
    ]);
    expect(bSeq2.slice(0, 15).map((s) => s.rhFinger)).toEqual([
      1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5,
    ]);

    // Book p. 6: Db major root arpeggio RH uses 4-1-2-4 (2-oct: 4-1-2-4-1-2-4)
    const dbMajor = SCALES_AND_ARPEGGIOS_24.find((k) => k.id === 'db-major')!;
    const dbArp2 = buildBookArpeggioSequence(dbMajor, 'root', 2);
    expect(dbArp2.slice(0, 7).map((s) => s.rhFinger)).toEqual([4, 1, 2, 4, 1, 2, 4]);

    // Verify every single one of the 24 keys × 3 arpeggio inversions generates valid sequences
    for (const entry of SCALES_AND_ARPEGGIOS_24) {
      expect(buildBookScaleSequence(entry, 2)).toHaveLength(29);
      for (const inv of ['root', 'first', 'second'] as const) {
        expect(buildBookArpeggioSequence(entry, inv, 2)).toHaveLength(13);
      }
    }
  });

  it('resolves all 340 book chords (17 roots x 20 qualities) with spelling, 2-hand extended voicings & fingerings', () => {
    expect(CHORD_ROOTS_17).toHaveLength(17);
    expect(CHORD_QUALITIES_20).toHaveLength(20);
    expect(CHORD_ROOTS_17.length * CHORD_QUALITIES_20.length).toBe(340);

    // Book p. 1 & pp. 30-31: Pop/Jazz Cm9 (C Eb G Bb D) vs C7b9 (C E G Bb Db)
    const cm9 = resolveBookChord('C', 'm9');
    expect(cm9.noteNames).toEqual(['C', 'E♭', 'G', 'B♭', 'D']);
    expect(cm9.voicings).toHaveLength(3); // Full stack + 2 practical two-hand voicings
    expect(cm9.voicings[1].isTwoHandSplit).toBe(true);
    expect(cm9.voicings[2].isTwoHandSplit).toBe(true);

    const c7b9 = resolveBookChord('C', '7b9');
    expect(c7b9.noteNames).toEqual(['C', 'E', 'G', 'B♭', 'D♭']);
    expect(c7b9.altName).toContain('Classical');

    // Enharmonic chord spelling: C♯ aug = C♯ E♯ G𝄪 (degree steps 0, 2, 4)
    const csAug = resolveBookChord('C#', 'aug');
    expect(csAug.noteNames).toEqual(['C♯', 'E♯', 'G𝄪']);

    // Triad & 7th chord recommended ergonomic fingerings
    expect(recommendChordFingerings([60, 64, 67], 'rh')).toEqual([1, 3, 5]);
    expect(recommendChordFingerings([48, 52, 55], 'lh')).toEqual([5, 3, 1]);
    expect(recommendChordFingerings([60, 64, 67, 70], 'rh')).toEqual([1, 2, 3, 5]);

    // Convert chord voicings to playable 2-track ParsedMidiFile
    const midi = chordVoicingsToParsedMidi(cm9, 72, 'both');
    expect(midi.tracks).toBe(2);
    expect(midi.notes.length).toBeGreaterThan(8);
  });

  it('builds all 15 Piano Notion exercises accurately including 5/4, 9/8, 6/8, Ex.3 stretch & Ex.9-11 book formulas', () => {
    expect(PIANO_NOTION_EXERCISES_15).toHaveLength(15);

    // Ex. 1 (p. 96): 5/4 meter, 5-4-3-2-1
    const ex1 = PIANO_NOTION_EXERCISES_15[0];
    expect(ex1.timeSignature).toEqual([5, 4]);
    expect(ex1.ascRhFingers).toEqual([5, 4, 3, 2, 1]);
    expect(buildBookExerciseSequence(ex1, 'c-major').ascending).toHaveLength(7 * 5 + 1);

    // Ex. 3 (p. 98): Hanon 6th stretch G4-F4-E4-D4-B3-D4-E4-F4
    const ex3 = PIANO_NOTION_EXERCISES_15[2];
    const ex3Seq = buildBookExerciseSequence(ex3, 'c-major');
    expect(ex3Seq.ascending.slice(0, 8).map((s) => s.rhMidi)).toEqual([
      67, 65, 64, 62, 59, 62, 64, 65,
    ]);
    expect(ex3Seq.descending.slice(0, 8).map((s) => s.rhMidi)).toEqual([
      72, 74, 76, 77, 81, 77, 76, 74,
    ]);

    // Ex. 9, 10, 11 (pp. 104-106): verified directly against engraved pages (NOT swapped TOC!)
    expect(PIANO_NOTION_EXERCISES_15[8].ascRhFingers).toEqual([5, 4, 5, 3, 4, 2, 3, 1]);
    expect(PIANO_NOTION_EXERCISES_15[9].ascRhFingers).toEqual([5, 3, 1, 2, 3, 2, 3, 4]);
    expect(PIANO_NOTION_EXERCISES_15[10].ascRhFingers).toEqual([5, 1, 2, 3, 4, 3, 2, 1]);

    // Ex. 13 & 14 (pp. 108-109): 9/8 compound meter; Ex. 15 (p. 110): 6/8
    expect(PIANO_NOTION_EXERCISES_15[12].timeSignature).toEqual([9, 8]);
    expect(PIANO_NOTION_EXERCISES_15[13].timeSignature).toEqual([9, 8]);
    expect(PIANO_NOTION_EXERCISES_15[14].timeSignature).toEqual([6, 8]);

    // Practice MIDI export produces valid 2-track ParsedMidiFile with RH & LH tracks
    const parsed = practiceStepsToParsedMidi({
      title: 'Exercise 11 — C Major',
      steps: buildBookExerciseSequence(PIANO_NOTION_EXERCISES_15[10], 'c-major').all,
      bpm: 80,
      handMode: 'both',
      timeSignature: [4, 4],
    });
    expect(parsed.tracks).toBe(2);
    expect(parsed.notes.some((n) => n.track === 0)).toBe(true);
    expect(parsed.notes.some((n) => n.track === 1)).toBe(true);
  });

  it('parses MIDI CC64 sustain pedal events cleanly', () => {
    // Format 0 MIDI, 480 TPQN (500ms/beat at 120 BPM): CC64 down at tick 0, C4 note, CC64 up at tick 480
    const bytes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64,
      0x00, 0x00, 0x00, 0x06,
      0x00, 0x00,
      0x00, 0x01,
      0x01, 0xe0,
      0x4d, 0x54, 0x72, 0x6b,
      0x00, 0x00, 0x00, 0x15, // length 21
      0x00, 0xb0, 0x40, 0x7f, // delta 0: sustain ON
      0x00, 0x90, 0x3c, 0x64, // delta 0: C4 ON
      0x83, 0x60, 0x80, 0x3c, 0x00, // delta 480: C4 OFF
      0x00, 0xb0, 0x40, 0x00, // delta 0: sustain OFF
      0x00, 0xff, 0x2f, 0x00, // EOT
    ]);
    const parsed = parseMidiFile(bytes.buffer, 'pedal.mid');
    expect(parsed.pedalEvents).toHaveLength(1);
    expect(parsed.pedalEvents![0].startTimeMs).toBeCloseTo(0, 1);
    expect(parsed.pedalEvents![0].endTimeMs).toBeCloseTo(500, 1);
  });
});

describe('SheetMusicQuantizer (Behind Bars Music Theory Compliance)', () => {
  const makeSong = (
    notes: ParsedMidiFile['notes'],
    timeSignature: [number, number] = [4, 4],
    bpm = 120,
    durationMs = 2000
  ): ParsedMidiFile => ({
    name: 'theory-test.mid',
    durationMs,
    notes,
    tracks: 1,
    bpm,
    timeSignature,
  });

  it('spells enharmonic accidentals accurately across 24+ keys including octave adjustments', () => {
    // Minor key harmonic leading tones use sharps, never flats
    expect(midiToVexKey(61, true, 'Dm').key).toBe('c#/4');
    expect(midiToVexKey(66, true, 'Gm').key).toBe('f#/4');
    expect(midiToVexKey(63, false, 'Em').key).toBe('d#/4');
    expect(midiToVexKey(65, false, 'F#m').key).toBe('e#/4');
    expect(midiToVexKey(67, false, 'G#m').key).toBe('f##/4');
    // Octave adjustments for B# (MIDI 60 = C4 = B#3) and Cb (MIDI 71 = B4 = Cb5)
    expect(midiToVexKey(60, false, 'C#m').key).toBe('b#/3');
    expect(midiToVexKey(71, true, 'Ebm').key).toBe('cb/5');
    // Diatonic E# in F# major
    expect(midiToVexKey(65, false, 'F#').key).toBe('e#/4');
  });

  it('uses a single centered Whole-Bar Rest for empty staves in 3/4 and 6/8', () => {
    // Only a treble note in bar 1; bass staff is completely empty
    const song34 = makeSong(
      [{ note: 64, velocity: 80, startTimeMs: 0, durationMs: 500, channel: 0, track: 0 }],
      [3, 4],
      120,
      1500
    );
    const m34 = quantizeMidiToMeasures(song34, 120);
    expect(m34[0].bass).toHaveLength(1);
    expect(m34[0].bass[0]).toMatchObject({
      isRest: true,
      isWholeBarRest: true,
      duration: 'w',
      slotCount: 24,
    });

    const song68 = makeSong(
      [{ note: 64, velocity: 80, startTimeMs: 0, durationMs: 750, channel: 0, track: 0 }],
      [6, 8],
      120,
      1500
    );
    const m68 = quantizeMidiToMeasures(song68, 120);
    expect(m68[0].bass).toHaveLength(1);
    expect(m68[0].bass[0]).toMatchObject({
      isRest: true,
      isWholeBarRest: true,
      duration: 'w',
      slotCount: 24,
    });
  });

  it('enforces the 4/4 invisible barline, forbids beat-2 half rests, and splits beats 2-3-4 cleanly', () => {
    // At 120 BPM (32nd-note grid): 1 thirty-second = 62.5ms, 1 beat = 8 slots (500ms), 1 bar (4/4) = 32 slots (2000ms)
    // 1) Note on beat 1 (slot 0, 500ms) + note on beat 4 (slot 24, 500ms) -> silent beats 2-3 (slots 8..23)
    //    MUST NOT use a half rest on beat 2; must be qr (beat 2) + qr (beat 3)!
    const songRests = makeSong([
      { note: 64, velocity: 80, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 67, velocity: 80, startTimeMs: 1500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const restsBar = quantizeMidiToMeasures(songRests, 120)[0].treble;
    const midRests = restsBar.filter((e) => e.isRest);
    expect(midRests.map((r) => `${r.startSlot}:${r.duration}`)).toEqual(['8:q', '16:q']);

    // 2) Note at slot 12 ("and of 2") lasting 8 thirty-seconds (slots 12..19) crosses slot 16 invisible barline
    //    MUST split into tied 8th (slot 12) + 8th (slot 16)
    const songSync = makeSong([
      { note: 64, velocity: 80, startTimeMs: 750, durationMs: 480, channel: 0, track: 0 },
    ]);
    const syncNotes = quantizeMidiToMeasures(songSync, 120)[0].treble.filter((e) => !e.isRest);
    expect(syncNotes.map((n) => `${n.startSlot}:${n.duration}`)).toEqual(['12:8', '16:8']);
    expect(syncNotes[0].tieToNext).toBe(true);
    expect(syncNotes[1].tieFromPrev).toBe(true);

    // 3) Note starting on beat 2 (slot 8) lasting beats 2-3-4 (24 slots) -> ties q (slot 8) ~ h (slot 16)
    const songB234 = makeSong([
      { note: 64, velocity: 80, startTimeMs: 500, durationMs: 1480, channel: 0, track: 0 },
    ]);
    const b234Notes = quantizeMidiToMeasures(songB234, 120)[0].treble.filter((e) => !e.isRest);
    expect(b234Notes.map((n) => `${n.startSlot}:${n.duration}`)).toEqual(['8:q', '16:h']);
    expect(b234Notes[0].tieToNext).toBe(true);
    expect(b234Notes[1].tieFromPrev).toBe(true);

    // 4) Classic q-h-q syncopation on beat 2 (slot 8, exact 16 slots) stays a single half note
    const songQhq = makeSong([
      { note: 64, velocity: 80, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 67, velocity: 80, startTimeMs: 500, durationMs: 980, channel: 0, track: 0 },
      { note: 69, velocity: 80, startTimeMs: 1500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const qhqNotes = quantizeMidiToMeasures(songQhq, 120)[0].treble;
    expect(qhqNotes.map((n) => `${n.startSlot}:${n.duration}`)).toEqual(['0:q', '8:h', '24:q']);
  });

  it('enforces compound 6/8 beat grouping and rest rules', () => {
    // 120 BPM, 6/8: 24 thirty-second slots/bar (1500ms); compound beats at slots 0..11 and 12..23
    const song68 = makeSong(
      [
        { note: 64, velocity: 80, startTimeMs: 0, durationMs: 240, channel: 0, track: 0 },
        { note: 67, velocity: 80, startTimeMs: 750, durationMs: 740, channel: 0, track: 0 },
      ],
      [6, 8],
      120,
      1500
    );
    const bar = quantizeMidiToMeasures(song68, 120)[0].treble;
    // Behind Bars p. 161: 2nd+3rd eighths silent in 6/8 MUST be 8r + 8r (never qr!)
    expect(bar.map((e) => `${e.startSlot}:${e.duration}${e.isRest ? 'r' : ''}`)).toEqual([
      '0:8',
      '4:8r',
      '8:8r',
      '12:qd',
    ]);
    expect(getEffectiveTimeSignature({ timeSignature: [2, 8], bpm: 213 })).toMatchObject({
      tsNum: 6,
      tsDen: 8,
      slotsPerMeasure: 24,
      isCompound: true,
    });
  });

  it('carries multi-chunk notes cleanly across barlines with matching ties', () => {
    // At 120 BPM, 4/4 (2000ms/bar): note starts at slot 20 (1250ms) and lasts 1250ms -> crosses bar 1 into bar 2
    const songCross = makeSong(
      [{ note: 64, velocity: 80, startTimeMs: 1250, durationMs: 1250, channel: 0, track: 0 }],
      [4, 4],
      120,
      4000
    );
    const bars = quantizeMidiToMeasures(songCross, 120);
    expect(bars.length).toBeGreaterThanOrEqual(2);
    const bar1Last = bars[0].treble[bars[0].treble.length - 1];
    const bar2First = bars[1].treble[0];
    expect(bar1Last.tieToNext).toBe(true);
    expect(bar2First.tieFromPrev).toBe(true);
    expect(bar2First.keys).toEqual(bar1Last.keys);
    expect(bar2First.duration).toBe('q');
  });

  it('promotes crisp detached 16th-length notes on 8th boundaries to Staccato 8th notes', () => {
    // At 120 BPM (sixteenth = 125ms): detached 110ms notes on slots 0 and 4 -> staccato 8ths
    const songStacc = makeSong([
      { note: 64, velocity: 80, startTimeMs: 0, durationMs: 110, channel: 0, track: 0 },
      { note: 67, velocity: 80, startTimeMs: 250, durationMs: 110, channel: 0, track: 0 },
      { note: 72, velocity: 112, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const bar = quantizeMidiToMeasures(songStacc, 120)[0].treble;
    expect(bar[0]).toMatchObject({ startSlot: 0, duration: '8', staccato: true });
    expect(bar[1]).toMatchObject({ startSlot: 4, duration: '8', staccato: true });
    expect(bar[2]).toMatchObject({ startSlot: 8, duration: 'q', accent: true });
  });

  it('captures genuine 32nd-note (เขบ็ตสามชั้น) arpeggio runs without smashing notes into fake chords, while keeping human chords unified', () => {
    // At 110 BPM (like Tor Saksit Live): 1 thirty-second = 68.18ms!
    // 8 rapid arpeggio notes 68ms apart on beat 1 (slots 0..7) -> MUST be 8 individual 32nd notes!
    const thirtySecondMs = 60000 / 110 / 8;
    const arpPitches = [62, 66, 69, 74, 78, 81, 86, 81];
    const runNotes = arpPitches.map((note, idx) => ({
      note,
      velocity: 86,
      startTimeMs: Math.round(idx * thirtySecondMs),
      durationMs: 400, // sustain pedal held!
      channel: 0,
      track: 0,
    }));
    // Plus a normal slightly-rolled human chord on beat 3 (12ms finger spread) -> MUST stay ONE chord!
    const beat3Ms = Math.round(thirtySecondMs * 16);
    const chordNotes = [
      { note: 62, velocity: 82, startTimeMs: beat3Ms, durationMs: 500, channel: 0, track: 0 },
      { note: 66, velocity: 82, startTimeMs: beat3Ms + 10, durationMs: 500, channel: 0, track: 0 },
      { note: 69, velocity: 82, startTimeMs: beat3Ms + 20, durationMs: 500, channel: 0, track: 0 },
    ];
    const bars = quantizeMidiToMeasures(
      makeSong([...runNotes, ...chordNotes], [4, 4], 110, 2200),
      110
    );
    const beat1 = bars[0].treble.filter((e) => !e.isRest && e.startSlot < 8);
    expect(beat1).toHaveLength(8);
    expect(beat1.every((e) => e.duration === '32' && e.keys.length === 1)).toBe(true);

    const beat3 = bars[0].treble.find((e) => !e.isRest && e.startSlot === 16);
    expect(beat3).toBeDefined();
    expect(beat3!.keys).toHaveLength(3);
    expect(beat3!.duration).toBe('q');
  });

  it('eliminates phantom release-overhang ties (q~16, 16~16) and uses clean dotted notes (16r-8d) instead of redundant within-beat ties', () => {
    // At 120 BPM (1 sixteenth = 125ms, 1 beat = 500ms, 1 bar = 2000ms):
    // 1) Warm human quarter note (580ms) on beat 1 -> clean 'q' with NO tie (not q ~ 16!)
    const warmQ = makeSong([
      { note: 64, velocity: 80, startTimeMs: 0, durationMs: 580, channel: 0, track: 0 },
    ]);
    const warmBar = quantizeMidiToMeasures(warmQ, 120)[0].treble;
    expect(warmBar[0]).toMatchObject({ startSlot: 0, duration: 'q', tieToNext: false });

    // 2) Anticipation 16th note on last 16th of beat 1 (375ms) slightly overhanging beat 2 (190ms) -> clean '16', NO 16~16 tie!
    const antic = makeSong([
      { note: 64, velocity: 80, startTimeMs: 375, durationMs: 190, channel: 0, track: 0 },
    ]);
    const anticNotes = quantizeMidiToMeasures(antic, 120)[0].treble.filter((e) => !e.isRest);
    expect(anticNotes).toHaveLength(1);
    expect(anticNotes[0]).toMatchObject({ startSlot: 6, duration: '16', tieToNext: false });

    // 3) Lombardic chord starting at 2nd 16th (125ms) filling beat 1 (375ms) -> single '8d' with NO 16~8 tie!
    const lomb = makeSong([
      { note: 64, velocity: 80, startTimeMs: 125, durationMs: 375, channel: 0, track: 0 },
      { note: 67, velocity: 80, startTimeMs: 125, durationMs: 375, channel: 0, track: 0 },
      { note: 72, velocity: 80, startTimeMs: 500, durationMs: 500, channel: 0, track: 0 },
    ]);
    const lombBeat1 = quantizeMidiToMeasures(lomb, 120)[0].treble.filter((e) => e.startSlot < 8);
    expect(lombBeat1.map((e) => `${e.startSlot}:${e.duration}${e.isRest ? 'r' : ''}`)).toEqual([
      '0:16r',
      '2:8d',
    ]);
    expect(lombBeat1[1].tieToNext).toBe(false);

    // 4) Quarter note on beat 4 (1500ms) with tiny 100ms finger-lift tail past barline -> NO phantom cross-bar tie!
    const tinyTail = makeSong(
      [{ note: 64, velocity: 80, startTimeMs: 1500, durationMs: 600, channel: 0, track: 0 }],
      [4, 4],
      120,
      4000
    );
    const tailBars = quantizeMidiToMeasures(tinyTail, 120);
    const bar1Last = tailBars[0].treble[tailBars[0].treble.length - 1];
    expect(bar1Last.tieToNext).toBe(false);
    expect(tailBars[1].treble[0].isRest).toBe(true);
  });

  it('engraves double-dotted half notes (8r + hdd), quarter/eighth triplets, grace notes, dynamic LH treble clef, and tempo-map beats', () => {
    // 1) Double-dotted half after 8th pickup (Wata Cinderella Bar 3: 8r + Em6/11 hdd = 3.5 beats, ZERO ties!)
    const songHdd = makeSong([
      { note: 64, velocity: 82, startTimeMs: 250, durationMs: 1750, channel: 0, track: 0 },
      { note: 67, velocity: 82, startTimeMs: 250, durationMs: 1750, channel: 0, track: 0 },
    ]);
    const hddBar = quantizeMidiToMeasures(songHdd, 120)[0].treble;
    expect(hddBar.map((e) => `${e.startSlot}:${e.duration}${e.isRest ? 'r' : ''}`)).toEqual([
      '0:8r',
      '4:hdd',
    ]);
    expect(hddBar[1].tieToNext).toBe(false);

    // 2) Quarter-note Triplet [qr, chord, chord] in Beats 1-2 (Wata Bars 5-7) + Eighth-note Triplet [8r, E5, F#5] in Beat 3!
    // At 120 BPM (500ms/beat): quarter triplet step = 2/3 beat = 333.3ms; eighth triplet step = 1/3 beat = 166.7ms
    const songTrip = makeSong([
      { note: 71, velocity: 82, startTimeMs: 333, durationMs: 310, channel: 0, track: 0 },
      { note: 69, velocity: 82, startTimeMs: 667, durationMs: 310, channel: 0, track: 0 },
      { note: 76, velocity: 80, startTimeMs: 1167, durationMs: 150, channel: 0, track: 0 },
      { note: 78, velocity: 80, startTimeMs: 1333, durationMs: 150, channel: 0, track: 0 },
      { note: 79, velocity: 84, startTimeMs: 1500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const tripBar = quantizeMidiToMeasures(songTrip, 120)[0].treble;
    const qTrip = tripBar.filter((e) => e.tuplet && e.duration === 'q');
    expect(qTrip).toHaveLength(3);
    expect(qTrip[0].isRest).toBe(true);
    expect(qTrip[1].isRest).toBe(false);
    expect(qTrip[2].isRest).toBe(false);
    const eTrip = tripBar.filter((e) => e.tuplet && e.duration === '8');
    expect(eTrip).toHaveLength(3);
    expect(eTrip[0].isRest).toBe(true);
    expect(eTrip[1].keys).toEqual(['e/5']);
    expect(eTrip[2].keys).toEqual(['f#/5']);

    // 3) Grace Notes (2 short stepwise pickup notes G5->A5 -> landing B5, Wata Bar 8!)
    const songGrace = makeSong([
      { note: 79, velocity: 72, startTimeMs: 400, durationMs: 55, channel: 0, track: 0 },
      { note: 81, velocity: 74, startTimeMs: 450, durationMs: 50, channel: 0, track: 0 },
      { note: 83, velocity: 90, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const graceNotes = quantizeMidiToMeasures(songGrace, 120)[0].treble.filter((e) => !e.isRest);
    expect(graceNotes).toHaveLength(1);
    expect(graceNotes[0].graceNotes).toHaveLength(2);
    expect(graceNotes[0].graceNotes!.map((g) => g.keys[0])).toEqual(['g/5', 'a/5']);

    // 4) Dynamic Left-Hand Clef: opens in Treble Clef when LH plays high (>= G3 / avg >= C4) on Bars 1-2,
    //    then switches cleanly back to Bass Clef on Bar 3 when LH drops low!
    const songClef: ParsedMidiFile = {
      name: 'clef-test.mid',
      durationMs: 6000,
      tracks: 2,
      bpm: 120,
      timeSignature: [4, 4],
      notes: [
        // RH track 0 (high notes >= 72)
        { note: 76, velocity: 80, startTimeMs: 0, durationMs: 1900, channel: 0, track: 0 },
        { note: 76, velocity: 80, startTimeMs: 2000, durationMs: 1900, channel: 0, track: 0 },
        { note: 76, velocity: 80, startTimeMs: 4000, durationMs: 1900, channel: 0, track: 0 },
        { note: 79, velocity: 80, startTimeMs: 4500, durationMs: 1400, channel: 0, track: 0 },
        // LH track 1: Bars 1-2 high (G3-D4-G4 -> Treble!), Bar 3 low (E2-B2 -> Bass!)
        { note: 60, velocity: 75, startTimeMs: 0, durationMs: 1900, channel: 0, track: 1 },
        { note: 64, velocity: 75, startTimeMs: 2000, durationMs: 1900, channel: 0, track: 1 },
        { note: 40, velocity: 80, startTimeMs: 4000, durationMs: 1900, channel: 0, track: 1 },
        { note: 47, velocity: 80, startTimeMs: 4500, durationMs: 1400, channel: 0, track: 1 },
      ],
    };
    const clefBars = quantizeMidiToMeasures(songClef, 120);
    expect(clefBars[0].bassClef).toBe('treble');
    expect(clefBars[1].bassClef).toBe('treble');
    expect(clefBars[2].bassClef).toBe('bass');

    // 5) Tempo-Map Beat-Tick Accuracy: Bar 1 @ 60 BPM (4000ms), Bar 2 @ 120 BPM (2000ms) -> zero drift!
    const songTempo: ParsedMidiFile = {
      name: 'tempo-map.mid',
      durationMs: 6000,
      tracks: 1,
      bpm: 120,
      timeSignature: [4, 4],
      tempoChanges: [
        { beat: 0, bpm: 60, timeMs: 0 },
        { beat: 4, bpm: 120, timeMs: 4000 },
      ],
      notes: [
        { note: 64, velocity: 80, startTimeMs: 0, durationMs: 4000, startBeat: 0, durationBeats: 4, channel: 0, track: 0 },
        { note: 67, velocity: 80, startTimeMs: 4000, durationMs: 2000, startBeat: 4, durationBeats: 4, channel: 0, track: 0 },
      ],
    };
    const tempoBars = quantizeMidiToMeasures(songTempo, 120);
    expect(tempoBars[0].startTimeMs).toBeCloseTo(0, 1);
    expect(tempoBars[0].endTimeMs).toBeCloseTo(4000, 1);
    expect(tempoBars[1].startTimeMs).toBeCloseTo(4000, 1);
    expect(tempoBars[1].endTimeMs).toBeCloseTo(6000, 1);
    expect(tempoBars[1].treble[0]).toMatchObject({ startSlot: 0, duration: 'w' });
  });

  it('merges and collapses a 12-note descending glissando even with sustain pedal, with zero intervening notes', () => {
    const pitches = [84, 83, 81, 79, 77, 76, 74, 72, 71, 69, 67, 65];
    // Simulate sustain pedal extending every intermediate note to 900ms + stray harmonic mid-gliss
    const glissNotes = [
      ...pitches.map((note, idx) => ({
        note,
        velocity: 85,
        startTimeMs: idx * 25,
        durationMs: 900,
        channel: 0,
        track: 0,
      })),
      { note: 75, velocity: 70, startTimeMs: 130, durationMs: 800, channel: 0, track: 0 },
    ];
    const bars = quantizeMidiToMeasures(makeSong(glissNotes, [4, 4], 120, 2000), 120);
    const allTreble = bars.flatMap((b) => b.treble).filter((e) => !e.isRest);
    const startIdx = allTreble.findIndex((e) => e.glissStartId !== undefined);
    const endIdx = allTreble.findIndex((e) => e.glissEndId !== undefined);
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(endIdx).toBe(startIdx + 1); // STRICTLY ADJACENT: zero intervening notes!
    expect(allTreble[startIdx].glissStartId).toBe(allTreble[endIdx].glissEndId);

    // Fast broken arpeggio (all 3-4 semitone skips) must NEVER false-trigger a glissando
    const arpPitches = [60, 63, 66, 69, 72, 75, 78, 81, 84];
    const arpNotes = arpPitches.map((note, idx) => ({
      note,
      velocity: 85,
      startTimeMs: idx * 35,
      durationMs: 200,
      channel: 0,
      track: 0,
    }));
    const arpBars = quantizeMidiToMeasures(makeSong(arpNotes, [4, 4], 120, 2000), 120);
    const arpEvents = arpBars.flatMap((b) => b.treble);
    expect(arpEvents.some((e) => e.glissStartId !== undefined)).toBe(false);
  });

  it('accurately discriminates rolled chords (with pedal & dyads) from genuine 32nd-note (เขบ็ด 3 ชั้น) runs', () => {
    // 1) Expressive 95 BPM ballad rolled chord (F#4+B4 dyad -> D#5 -> F#5+C#6 dyad -> F#6) with sustain pedal:
    //    Fingers lift early (~110ms) because CC64 sustain pedal holds the chord until 900ms!
    //    MUST collapse into ONE rolled chord (arpeggio: 'up') with ZERO 32nd notes!
    const rolledSong: ParsedMidiFile = {
      name: 'rolled-chord-test.mid',
      durationMs: 2526,
      tracks: 1,
      bpm: 95,
      timeSignature: [4, 4],
      pedalEvents: [{ startTimeMs: 0, endTimeMs: 1200 }],
      notes: [
        { note: 66, velocity: 84, startTimeMs: 0, durationMs: 110, channel: 0, track: 0 },
        { note: 71, velocity: 84, startTimeMs: 6, durationMs: 110, channel: 0, track: 0 },
        { note: 75, velocity: 86, startTimeMs: 48, durationMs: 120, channel: 0, track: 0 },
        { note: 78, velocity: 88, startTimeMs: 92, durationMs: 130, channel: 0, track: 0 },
        { note: 85, velocity: 88, startTimeMs: 98, durationMs: 140, channel: 0, track: 0 },
        { note: 90, velocity: 94, startTimeMs: 142, durationMs: 520, channel: 0, track: 0 },
        // Next melody note arrives well after the roll lands (on beat 2 = 632ms)
        { note: 88, velocity: 82, startTimeMs: 632, durationMs: 420, channel: 0, track: 0 },
      ],
    };
    const rolledBar = quantizeMidiToMeasures(rolledSong, 95, false, 'F#')[0].treble;
    const nonRestRolled = rolledBar.filter((e) => !e.isRest);
    expect(nonRestRolled[0].arpeggio).toBe('up');
    expect(nonRestRolled[0].keys).toHaveLength(6);
    expect(nonRestRolled[0].keys[0]).toBe('f#/4');
    expect(nonRestRolled[0].keys[5]).toBe('f#/6');
    expect(nonRestRolled.some((e) => e.duration === '32')).toBe(false);

    // 2) Genuine 5-note scalar 32nd-note run (C5-D5-E5-F5-G5, 1-2st steps, detached) -> MUST remain 32nd notes, NOT rolled chord!
    const thirtySecond95 = 60000 / 95 / 8; // ~78.9ms
    const scaleRunNotes = [72, 74, 76, 77, 79].map((note, idx) => ({
      note,
      velocity: 84,
      startTimeMs: Math.round(idx * thirtySecond95),
      durationMs: 70,
      channel: 0,
      track: 0,
    }));
    const scaleBar = quantizeMidiToMeasures(makeSong(scaleRunNotes, [4, 4], 95, 2526), 95)[0].treble;
    const scaleNonRest = scaleBar.filter((e) => !e.isRest);
    expect(scaleNonRest.some((e) => e.arpeggio !== undefined)).toBe(false);
    expect(scaleNonRest.filter((e) => e.duration === '32').length).toBeGreaterThanOrEqual(4);
  });

  it('detects Trills (with chromatic upper accidental & LH chord), Mordents, Turns, and Tremolos accurately', () => {
    // 1) Trill on E5-F#5 in key of C Major (F# is chromatic -> ornamentAccidental: '#') while LH plays C3-G3!
    const trillNotes: ParsedMidiFile['notes'] = [
      { note: 48, velocity: 76, startTimeMs: 0, durationMs: 900, channel: 0, track: 0 },
      { note: 55, velocity: 76, startTimeMs: 0, durationMs: 900, channel: 0, track: 0 },
      ...[76, 78, 76, 78, 76, 78, 76].map((note, idx) => ({
        note,
        velocity: 84,
        startTimeMs: idx * 65,
        durationMs: 60,
        channel: 0,
        track: 0,
      })),
    ];
    const trillBar = quantizeMidiToMeasures(makeSong(trillNotes, [4, 4], 120, 2000), 120, false, 'C')[0];
    const trillEv = trillBar.treble.find((e) => !e.isRest);
    expect(trillEv).toMatchObject({
      ornament: 'tr',
      ornamentAccidental: '#',
      keys: ['e/5'],
    });

    // 2) Upper Mordent (G5 -> A5 -> G5 held) on Beat 1 + Lower Mordent (E5 -> D#5 -> E5 held) on Beat 3
    const mordentNotes: ParsedMidiFile['notes'] = [
      { note: 79, velocity: 82, startTimeMs: 0, durationMs: 55, channel: 0, track: 0 },
      { note: 81, velocity: 82, startTimeMs: 55, durationMs: 55, channel: 0, track: 0 },
      { note: 79, velocity: 86, startTimeMs: 110, durationMs: 380, channel: 0, track: 0 },
      { note: 76, velocity: 82, startTimeMs: 1000, durationMs: 55, channel: 0, track: 0 },
      { note: 75, velocity: 82, startTimeMs: 1055, durationMs: 55, channel: 0, track: 0 },
      { note: 76, velocity: 86, startTimeMs: 1110, durationMs: 380, channel: 0, track: 0 },
    ];
    const mordentEvs = quantizeMidiToMeasures(makeSong(mordentNotes, [4, 4], 120, 2000), 120)[0].treble.filter(
      (e) => !e.isRest
    );
    expect(mordentEvs[0]).toMatchObject({ ornament: 'mordent', keys: ['g/5'] });
    expect(mordentEvs[1]).toMatchObject({ ornament: 'mordentInverted', keys: ['e/5'] });

    // 3) Classical Turn (A5 -> G5 -> F5 -> G5 held)
    const turnNotes: ParsedMidiFile['notes'] = [
      { note: 81, velocity: 80, startTimeMs: 0, durationMs: 60, channel: 0, track: 0 },
      { note: 79, velocity: 80, startTimeMs: 60, durationMs: 60, channel: 0, track: 0 },
      { note: 77, velocity: 80, startTimeMs: 120, durationMs: 60, channel: 0, track: 0 },
      { note: 79, velocity: 86, startTimeMs: 180, durationMs: 320, channel: 0, track: 0 },
    ];
    const turnEvs = quantizeMidiToMeasures(makeSong(turnNotes, [4, 4], 120, 2000), 120)[0].treble.filter(
      (e) => !e.isRest
    );
    expect(turnEvs[0]).toMatchObject({ ornament: 'turn', keys: ['g/5'] });

    // 4) Single-note Tremolo (6 rapid repeated C5 attacks 55ms apart)
    const tremNotes: ParsedMidiFile['notes'] = Array.from({ length: 6 }, (_, idx) => ({
      note: 72,
      velocity: 88,
      startTimeMs: idx * 55,
      durationMs: 48,
      channel: 0,
      track: 0,
    }));
    const tremEvs = quantizeMidiToMeasures(makeSong(tremNotes, [4, 4], 120, 2000), 120)[0].treble.filter(
      (e) => !e.isRest
    );
    expect(tremEvs[0]).toMatchObject({ tremolo: 3, keys: ['c/5'] });
  });

  it('detects Staccatissimo, Marcato, Fermata, Crescendo/Decrescendo Hairpins, 16th Triplets, and 8va/8vb octave brackets', () => {
    // 1) Crescendo Hairpin across 4 beats (vel 45 -> 68 -> 92 -> 118) + Staccatissimo on Beat 1 + Marcato on Beat 4!
    const exprNotes: ParsedMidiFile['notes'] = [
      { note: 64, velocity: 76, startTimeMs: 0, durationMs: 40, channel: 0, track: 0 }, // razor-short staccatissimo
      { note: 67, velocity: 88, startTimeMs: 500, durationMs: 420, channel: 0, track: 0 },
      { note: 71, velocity: 102, startTimeMs: 1000, durationMs: 420, channel: 0, track: 0 },
      { note: 72, velocity: 120, startTimeMs: 1500, durationMs: 460, channel: 0, track: 0 }, // hammered marcato
    ];
    const exprBar = quantizeMidiToMeasures(makeSong(exprNotes, [4, 4], 120, 2000), 120)[0];
    expect(exprBar.hairpin).toMatchObject({ type: 'cresc', staff: 'treble' });
    const exprNonRest = exprBar.treble.filter((e) => !e.isRest);
    expect(exprNonRest[0].staccatissimo).toBe(true);
    expect(exprNonRest[exprNonRest.length - 1].marcato).toBe(true);

    // 2) 16th-note Triplet on Beat 1 (3 notes in 0.5 beat = 250ms -> 0, 83, 167ms)
    const trip16Notes: ParsedMidiFile['notes'] = [
      { note: 64, velocity: 80, startTimeMs: 0, durationMs: 75, channel: 0, track: 0 },
      { note: 67, velocity: 80, startTimeMs: 83, durationMs: 75, channel: 0, track: 0 },
      { note: 72, velocity: 80, startTimeMs: 167, durationMs: 75, channel: 0, track: 0 },
      { note: 76, velocity: 84, startTimeMs: 250, durationMs: 240, channel: 0, track: 0 },
    ];
    const trip16Bar = quantizeMidiToMeasures(makeSong(trip16Notes, [4, 4], 120, 2000), 120)[0].treble;
    const t16 = trip16Bar.filter((e) => e.tuplet && e.duration === '16');
    expect(t16).toHaveLength(3);

    // 3) 8va (Treble ultra-high C6-E6-G6 -> displayed down 1 octave as c/5-e/5-g/5 under 8va!)
    //    & 8vb (Bass ultra-low C2-G2 -> displayed up 1 octave as c/3-g/3 under 8vb!)
    const octNotes: ParsedMidiFile['notes'] = [
      { note: 84, velocity: 80, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 88, velocity: 80, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
      { note: 91, velocity: 80, startTimeMs: 1000, durationMs: 960, channel: 0, track: 0 },
      { note: 36, velocity: 82, startTimeMs: 0, durationMs: 960, channel: 0, track: 0 },
      { note: 43, velocity: 82, startTimeMs: 1000, durationMs: 960, channel: 0, track: 0 },
    ];
    const octBar = quantizeMidiToMeasures(makeSong(octNotes, [4, 4], 120, 2000), 120)[0];
    expect(octBar.trebleOctaveShift).toBe(1);
    expect(octBar.bassOctaveShift).toBe(-1);
    expect(octBar.treble.filter((e) => !e.isRest).map((e) => e.keys[0])).toEqual(['c/5', 'e/5', 'g/5']);
    expect(octBar.bass.filter((e) => !e.isRest).map((e) => e.keys[0])).toEqual(['c/3', 'g/3']);

    // 4) Tempo-map Fermata (sudden tempo drop <= 62% on Beat 3 half note)
    const fermataSong: ParsedMidiFile = {
      name: 'fermata-test.mid',
      durationMs: 3000,
      tracks: 1,
      bpm: 120,
      timeSignature: [4, 4],
      tempoChanges: [
        { beat: 0, bpm: 120, timeMs: 0 },
        { beat: 2, bpm: 60, timeMs: 1000 },
      ],
      notes: [
        { note: 64, velocity: 80, startTimeMs: 0, durationMs: 960, startBeat: 0, durationBeats: 2, channel: 0, track: 0 },
        { note: 60, velocity: 82, startTimeMs: 1000, durationMs: 1900, startBeat: 2, durationBeats: 2, channel: 0, track: 0 },
      ],
    };
    const fermataBar = quantizeMidiToMeasures(fermataSong, 120)[0].treble.filter((e) => !e.isRest);
    expect(fermataBar[fermataBar.length - 1].fermata).toBe(true);
  });

  it('detects pedaled & chord-landing Grace Notes, Cue Notes, forbids 8~qdd / 16~32 / spurious down-arpeggio, and spells chords in key', () => {
    // 1) Sustain-Pedaled Grace Note + Beat-Snap (C6 flicked 62ms before D6, both held under Ped., WITH LH bass chord!)
    //    MUST become clean q(G4) + [grace C6] q(D6) with ZERO 32nd notes and ZERO 32~q tie!
    const pedGraceSong: ParsedMidiFile = {
      name: 'pedaled-grace.mid',
      durationMs: 2000,
      tracks: 1,
      bpm: 120,
      timeSignature: [4, 4],
      pedalEvents: [{ startTimeMs: 0, endTimeMs: 1800 }],
      notes: [
        // LH bass note right near Beat 1 & Beat 2 (must NOT disrupt RH grace note detection!)
        { note: 47, velocity: 78, startTimeMs: 0, durationMs: 960, channel: 0, track: 0 },
        { note: 51, velocity: 76, startTimeMs: 410, durationMs: 550, channel: 0, track: 0 },
        // RH: G4 on Beat 1, pedaled C6 grace flick at 375ms (durationMs=700ms!), D6 landing slightly early at 437ms -> holds to 1000ms
        { note: 67, velocity: 80, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
        { note: 84, velocity: 74, startTimeMs: 375, durationMs: 700, channel: 0, track: 0 },
        { note: 86, velocity: 88, startTimeMs: 437, durationMs: 560, channel: 0, track: 0 },
        { note: 83, velocity: 82, startTimeMs: 1000, durationMs: 480, channel: 0, track: 0 },
      ],
    };
    const pedGraceBar = quantizeMidiToMeasures(pedGraceSong, 120, false, 'C')[0].treble;
    const pedGraceNonRest = pedGraceBar.filter((e) => !e.isRest);
    expect(pedGraceNonRest.some((e) => e.duration === '32')).toBe(false);
    expect(pedGraceNonRest[0]).toMatchObject({ startSlot: 0, duration: 'q', tieToNext: false });
    expect(pedGraceNonRest[1]).toMatchObject({ startSlot: 8, duration: 'q', keys: ['d/6'] });
    expect(pedGraceNonRest[1].graceNotes?.map((g) => g.keys[0])).toEqual(['c/6']);

    // 2) Uneven top-first ballad chord (35ms finger spread: [C#4+F#4] before B3) -> MUST stay plain chord (NO ↓ arrow, NO 32nds!),
    //    AND 2-note ornamental pickup (E4 -> F#4 -> [G#4, D#5] chord) under sustain pedal -> MUST attach as beamed grace group on chord!
    const chordPickupSong: ParsedMidiFile = {
      name: 'chord-pickup-grace.mid',
      durationMs: 4000,
      tracks: 1,
      bpm: 80, // 750ms/beat, 93.75ms/32nd (ballad tempo!)
      timeSignature: [4, 4],
      pedalEvents: [{ startTimeMs: 2000, endTimeMs: 3400 }],
      notes: [
        // Beat 4.0: G#4, Beat 4.25: uneven top-first chord [C#4+F#4 35ms before B3] (must NOT draw downward arrow ↓!)
        { note: 68, velocity: 82, startTimeMs: 2250, durationMs: 180, channel: 0, track: 0 },
        { note: 61, velocity: 80, startTimeMs: 2437, durationMs: 260, channel: 0, track: 0 },
        { note: 66, velocity: 80, startTimeMs: 2437, durationMs: 260, channel: 0, track: 0 },
        { note: 59, velocity: 78, startTimeMs: 2472, durationMs: 230, channel: 0, track: 0 },
        // 2-note ornamental stepwise pickup E4 -> F#4 -> [G#4, D#5] landing into Bar 2
        { note: 64, velocity: 68, startTimeMs: 2780, durationMs: 420, channel: 0, track: 0 },
        { note: 66, velocity: 70, startTimeMs: 2860, durationMs: 360, channel: 0, track: 0 },
        { note: 68, velocity: 86, startTimeMs: 2940, durationMs: 520, channel: 0, track: 0 },
        { note: 75, velocity: 88, startTimeMs: 2945, durationMs: 520, channel: 0, track: 0 },
      ],
    };
    const pickupBars = quantizeMidiToMeasures(chordPickupSong, 80, false, 'B');
    const allPickupTreble = pickupBars.flatMap((b) => b.treble).filter((e) => !e.isRest);
    expect(allPickupTreble.some((e) => e.arpeggio === 'down')).toBe(false);
    expect(allPickupTreble.some((e) => e.duration === '32')).toBe(false);
    const gracedChord = allPickupTreble.find((e) => e.graceNotes && e.graceNotes.length === 2);
    expect(gracedChord).toBeDefined();
    expect(gracedChord!.graceNotes!.map((g) => g.keys[0])).toEqual(['e/4', 'f#/4']);
    expect(gracedChord!.keys).toEqual(['g#/4', 'd#/5']);

    // 3) No illegal tied double-dotted quarter (`8 ~ qdd`) in Bass:
    //    Bass note starting on slot 12 (Beat 2.5 = 750ms) held to slot 30 (1875ms) before a 16th at slot 30
    //    MUST spell cleanly as 12:8 ~ 16:q ~ 24:8d + 30:16 (NEVER qdd!)
    const bassTiedSong = makeSong([
      { note: 43, velocity: 80, startTimeMs: 750, durationMs: 1125, channel: 0, track: 0 },
      { note: 43, velocity: 82, startTimeMs: 1875, durationMs: 120, channel: 0, track: 0 },
    ]);
    const bassEvs = quantizeMidiToMeasures(bassTiedSong, 120)[0].bass.filter((e) => !e.isRest);
    expect(bassEvs.some((e) => e.duration === 'qdd' || e.duration === 'hdd')).toBe(false);
    expect(bassEvs.map((e) => `${e.startSlot}:${e.duration}`)).toEqual(['12:8', '16:q', '24:8d', '30:16']);

    // 4) Zero `16 ~ 32` overhang tie even right before a genuine 3-note 32nd burst in the next 8th bin
    const noMicroTieSong = makeSong([
      // Slot 24 (1500ms): 16th, Slot 26 (1625ms): chord held 188ms (3 thirty-seconds: 26,27,28 -> must trim to 16, NO 16~32!)
      { note: 67, velocity: 84, startTimeMs: 1500, durationMs: 120, channel: 0, track: 0 },
      { note: 60, velocity: 84, startTimeMs: 1625, durationMs: 188, channel: 0, track: 0 },
      { note: 64, velocity: 84, startTimeMs: 1625, durationMs: 188, channel: 0, track: 0 },
      // Genuine 3-note 32nd burst in bin 7 (slots 29, 30, 31)
      { note: 62, velocity: 84, startTimeMs: 1813, durationMs: 60, channel: 0, track: 0 },
      { note: 64, velocity: 84, startTimeMs: 1875, durationMs: 60, channel: 0, track: 0 },
      { note: 67, velocity: 84, startTimeMs: 1938, durationMs: 60, channel: 0, track: 0 },
    ]);
    const noMicroEvs = quantizeMidiToMeasures(noMicroTieSong, 120)[0].treble.filter((e) => !e.isRest);
    const slot26Ev = noMicroEvs.find((e) => e.startSlot === 26);
    expect(slot26Ev).toBeDefined();
    expect(slot26Ev!.duration).toBe('16');
    expect(slot26Ev!.tieToNext).toBe(false);

    // 5) Cue-Size Ornamental / Ghost Fill Notes (`isCue: true`) vs normal quiet bars:
    //    Whisper-soft 16th fill (vel 42) inside an mf bar (melody vel 92) -> isCue: true!
    const cueSong = makeSong([
      { note: 72, velocity: 92, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 74, velocity: 92, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
      { note: 64, velocity: 42, startTimeMs: 1000, durationMs: 120, channel: 0, track: 0 },
      { note: 67, velocity: 44, startTimeMs: 1125, durationMs: 120, channel: 0, track: 0 },
      { note: 76, velocity: 94, startTimeMs: 1500, durationMs: 480, channel: 0, track: 0 },
    ]);
    const cueEvs = quantizeMidiToMeasures(cueSong, 120)[0].treble.filter((e) => !e.isRest);
    expect(cueEvs[0].isCue).toBeUndefined();
    expect(cueEvs[2].isCue).toBe(true);
    expect(cueEvs[3].isCue).toBe(true);
    expect(cueEvs[4].isCue).toBeUndefined();

    // 6) Key-aware chord symbol spelling in B Major: Badd9/D# (NEVER Badd9/Eb!)
    const bMajChordSong = makeSong([
      { note: 51, velocity: 82, startTimeMs: 0, durationMs: 1900, channel: 0, track: 0 }, // D#3 bass
      { note: 59, velocity: 82, startTimeMs: 0, durationMs: 1900, channel: 0, track: 0 }, // B3
      { note: 61, velocity: 82, startTimeMs: 0, durationMs: 1900, channel: 0, track: 0 }, // C#4
      { note: 66, velocity: 82, startTimeMs: 0, durationMs: 1900, channel: 0, track: 0 }, // F#4
    ]);
    const bMajBar = quantizeMidiToMeasures(bMajChordSong, 120, false, 'B')[0];
    expect(bMajBar.chordLabel).toBe('Badd9/D#');
  });

  it('syncs MidiPlayer smoothly to external YouTube clock (pre-roll, drift correction, jump, A-B loop) and extracts video IDs', () => {
    expect(extractYoutubeVideoId('https://www.youtube.com/watch?v=6jv2C-Abc12&t=30s')).toBe('6jv2C-Abc12');
    expect(extractYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=test')).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeVideoId('https://youtube.com/shorts/abcdefghijk')).toBe('abcdefghijk');

    const engine = new MidiEngine();
    const player = new MidiPlayer(engine);
    const song = makeSong([
      { note: 60, velocity: 85, startTimeMs: 0, durationMs: 500, channel: 0, track: 0 },
      { note: 64, velocity: 85, startTimeMs: 500, durationMs: 500, channel: 0, track: 0 },
      { note: 67, velocity: 85, startTimeMs: 1000, durationMs: 500, channel: 0, track: 0 },
    ]);
    player.loadSong(song);
    player.setMode('playalong');
    player.setExternalClockMode(true);

    // 1) Pre-roll before Bar 1 Beat 1 (YouTube intro at -1500ms -> no notes triggered yet!)
    let triggered = 0;
    engine.onNoteOn((_n, _v, _t, src) => {
      if (src === 'player') triggered++;
    });
    player.play();
    player.syncExternalClock(-1500, 100, true);
    expect(player.getCurrentTimeMs()).toBe(-1500);
    player.tick(150);
    expect(triggered).toBe(0);
    expect(player.getCurrentTimeMs()).toBeCloseTo(-1450, 1);

    // 2) Jump into song (YouTube scrubbed to 520ms) -> snaps immediately
    player.syncExternalClock(520, 200, true);
    expect(player.getCurrentTimeMs()).toBe(520);

    // 3) Small drift (60ms ahead) -> smooth blend without hard jump
    player.syncExternalClock(580, 216, false);
    expect(player.getCurrentTimeMs()).toBeGreaterThan(520);
    expect(player.getCurrentTimeMs()).toBeLessThan(580);

    // 4) A-B Loop wrap fires onLoopJump callback so YouTube seeks back in lockstep
    let jumpedTo: number | null = null;
    player.setOnLoopJump((ms) => {
      jumpedTo = ms;
    });
    player.setLoopRange(200, 1000);
    player.syncExternalClock(980, 300, true);
    player.tick(340); // advances past 1000ms -> loops back to 200ms
    expect(jumpedTo).toBe(200);
    expect(player.getCurrentTimeMs()).toBe(200);
  });

  it('preserves full glissando across a brief 78ms tail skim without triplet swallowing, and auto-calibrates systematic beat-phase bias', () => {
    // 1) 18-note descending white-key glissando (F7 -> B4) with a 78ms finger-skim gap at F5 -> D5 -> C5 -> B4:
    //    MUST stay ONE unbroken glissando (GS -> GE strictly adjacent, zero triplet swallowing GE!)
    const glissPitches = [101, 100, 98, 96, 95, 93, 91, 89, 88, 86, 84, 83, 81, 79, 77, 74, 72, 71];
    const glissTimes = [1000, 1032, 1047, 1091, 1125, 1147, 1175, 1203, 1228, 1257, 1292, 1311, 1341, 1365, 1374, 1452, 1463, 1480];
    const glissNotes = glissPitches.map((note, idx) => ({
      note,
      velocity: 74,
      startTimeMs: glissTimes[idx],
      durationMs: 650,
      startBeat: glissTimes[idx] / 500,
      durationBeats: 650 / 500,
      channel: 0,
      track: 0,
    }));
    const gBar = quantizeMidiToMeasures(makeSong(glissNotes, [4, 4], 120, 2000), 120)[0].treble;
    const gNonRest = gBar.filter((e) => !e.isRest);
    const gsIdx = gNonRest.findIndex((e) => e.glissStartId !== undefined);
    const geIdx = gNonRest.findIndex((e) => e.glissEndId !== undefined);
    expect(gsIdx).toBeGreaterThanOrEqual(0);
    expect(geIdx).toBe(gsIdx + 1); // Strictly adjacent: zero intervening notes or fake triplets!
    expect(gNonRest[gsIdx].glissStartId).toBe(gNonRest[geIdx].glissEndId);
    expect(gNonRest[geIdx].keys).toContain('b/4');
    expect(gBar.some((e) => e.tuplet !== undefined)).toBe(false);

    // 2) Systematic beat-phase bias (-0.095 beats early across 8 bars, typical librosa onset lag):
    //    Auto Beat-Phase Calibration MUST align every Beat-1 chord to startSlot 0 (no 8r / 30:16 leaks!)
    const biasedNotes: ParsedMidiFile['notes'] = [];
    for (let bar = 0; bar < 8; bar++) {
      for (let beat = 0; beat < 4; beat++) {
        const trueBeat = bar * 4 + beat - 0.095;
        if (trueBeat < 0) continue;
        biasedNotes.push({
          note: 64,
          velocity: 82,
          startTimeMs: Math.round(trueBeat * 500),
          durationMs: 460,
          startBeat: trueBeat,
          durationBeats: 0.92,
          channel: 0,
          track: 0,
        });
      }
    }
    const calBars = quantizeMidiToMeasures(makeSong(biasedNotes, [4, 4], 120, 16000), 120);
    // Bars 2..7 should all start cleanly at slot 0 with 4 quarter notes (zero barline leaks!)
    for (let b = 1; b <= 6; b++) {
      expect(calBars[b].treble.map((e) => `${e.startSlot}:${e.duration}`)).toEqual([
        '0:q',
        '8:q',
        '16:q',
        '24:q',
      ]);
    }
  });

  it('engraves rapid repeated-note streams cleanly without fake mordents/32r/cues, routes >=C5 bass crossovers to Treble, and continues 8va', () => {
    // 1) Bar 1 @ ~101 BPM (quarterMs = 592ms): steady rapid repeated A6 (93) 16ths with:
    //    - one slightly softer bounce hit (vel 55 -> must NOT become random isCue!)
    //    - slightly rushed Beat 4 (dt = 116..138ms -> must stay crisp 16ths, NEVER 32+32r+32+32!)
    //    - faint brushed G6 (91, vel 52, dur 520ms) 33ms before Bar 2 downbeat A6 -> must NOT trigger
    //      cross-barline mordentInverted or swallow Bar 2 Beat 1 into a fake 16r!
    //    - mid-stream brushed G6 (vel 51, dur 2000ms) in Bar 2 -> must NOT trigger mordent or 2-note [A6,G6] grace!
    //    - Bar 1 also has lhTrack (track 1) extreme A5 (81) alongside A1 (33) -> A5 must route to Treble (no 7-ledger-line bass crash!)
    //    - Bar 2 continues into D5..G7 high register -> 8va must stay active across both bars!
    const qMs = 592;
    const barMs = qMs * 4; // 2368ms
    const repSong: ParsedMidiFile = {
      name: 'rapid-repeat-test.mid',
      durationMs: barMs * 2 + 500,
      tracks: 2,
      bpm: 60000 / qMs,
      timeSignature: [4, 4],
      pedalEvents: [{ startTimeMs: 0, endTimeMs: barMs * 2 }],
      notes: [
        // Bar 1 Treble (track 0): accent chord + steady 16th-note repeated A6 stream
        { note: 93, velocity: 110, startTimeMs: 0, durationMs: 260, startBeat: 0, durationBeats: 260 / qMs, channel: 0, track: 0 },
        { note: 105, velocity: 105, startTimeMs: 4, durationMs: 60, startBeat: 4 / qMs, durationBeats: 60 / qMs, channel: 0, track: 0 },
        // Repeated A6s across Beats 2-4 (including vel=55 bounce and slightly rushed Beat 4: 1772, 1888, 2026, 2135, 2263ms)
        ...[
          [592, 81],
          [888, 55],
          [1036, 69],
          [1184, 87],
          [1332, 75],
          [1480, 93],
          [1628, 76],
          [1772, 76],
          [1888, 87],
          [2026, 87],
          [2135, 76],
          [2263, 78],
        ].map(([t, vel]) => ({
          note: 93,
          velocity: vel,
          startTimeMs: t,
          durationMs: 118,
          startBeat: t / qMs,
          durationBeats: 118 / qMs,
          channel: 0,
          track: 0,
        })),
        // Faint brushed G6 just before Bar 2 downbeat
        { note: 91, velocity: 52, startTimeMs: barMs - 33, durationMs: 522, startBeat: (barMs - 33) / qMs, durationBeats: 522 / qMs, channel: 0, track: 0 },
        // Bar 2 Beat 1-2: A6 downbeat (+33ms), G7 chime (+103ms), repeated A6s with faint mid-stream G6 bleed (+495ms), then D5..G7
        { note: 93, velocity: 82, startTimeMs: barMs + 33, durationMs: 146, startBeat: (barMs + 33) / qMs, durationBeats: 146 / qMs, channel: 0, track: 0 },
        { note: 103, velocity: 68, startTimeMs: barMs + 103, durationMs: 656, startBeat: (barMs + 103) / qMs, durationBeats: 656 / qMs, channel: 0, track: 0 },
        { note: 93, velocity: 62, startTimeMs: barMs + 183, durationMs: 105, startBeat: (barMs + 183) / qMs, durationBeats: 105 / qMs, channel: 0, track: 0 },
        { note: 93, velocity: 71, startTimeMs: barMs + 295, durationMs: 124, startBeat: (barMs + 295) / qMs, durationBeats: 124 / qMs, channel: 0, track: 0 },
        { note: 93, velocity: 71, startTimeMs: barMs + 430, durationMs: 120, startBeat: (barMs + 430) / qMs, durationBeats: 120 / qMs, channel: 0, track: 0 },
        { note: 91, velocity: 51, startTimeMs: barMs + 495, durationMs: 2075, startBeat: (barMs + 495) / qMs, durationBeats: 2075 / qMs, channel: 0, track: 0 },
        { note: 93, velocity: 71, startTimeMs: barMs + 562, durationMs: 127, startBeat: (barMs + 562) / qMs, durationBeats: 127 / qMs, channel: 0, track: 0 },
        { note: 93, velocity: 68, startTimeMs: barMs + 693, durationMs: 125, startBeat: (barMs + 693) / qMs, durationBeats: 125 / qMs, channel: 0, track: 0 },
        // Low-end D5 (74) + high G7 (103) in Bar 2 -> 8va must stay active!
        { note: 74, velocity: 72, startTimeMs: barMs + 1184, durationMs: 450, startBeat: (barMs + 1184) / qMs, durationBeats: 450 / qMs, channel: 0, track: 0 },
        { note: 103, velocity: 76, startTimeMs: barMs + 1776, durationMs: 450, startBeat: (barMs + 1776) / qMs, durationBeats: 450 / qMs, channel: 0, track: 0 },

        // LH track (track 1): extreme crossover A5 (81) at Beat 1 + deep A1 (33) bass notes -> must keep Bass Clef free of >=C5!
        { note: 81, velocity: 108, startTimeMs: 0, durationMs: 1200, startBeat: 0, durationBeats: 2, channel: 0, track: 1 },
        { note: 33, velocity: 94, startTimeMs: 1184, durationMs: 1184, startBeat: 2, durationBeats: 2, channel: 0, track: 1 },
        { note: 33, velocity: 82, startTimeMs: barMs, durationMs: 1184, startBeat: 4, durationBeats: 2, channel: 0, track: 1 },
        { note: 33, velocity: 80, startTimeMs: barMs + 1184, durationMs: 1184, startBeat: 6, durationBeats: 2, channel: 0, track: 1 },
      ],
    };

    const repBars = quantizeMidiToMeasures(repSong, repSong.bpm, true, 'F');
    const bar1 = repBars[0];
    const bar2 = repBars[1];

    // 1) Zero fake mordents & zero fake 2-note grace swallowing in both bars
    expect(bar1.treble.some((e) => e.ornament !== undefined)).toBe(false);
    expect(bar2.treble.some((e) => e.ornament !== undefined)).toBe(false);
    expect(bar2.treble.some((e) => e.graceNotes && e.graceNotes.length > 0)).toBe(false);

    // 2) Bar 1 Beat 4 stays crisp 16ths (zero 32nd notes, zero 32r micro-rests!) and zero random cue blips on repeated A6!
    expect(bar1.treble.some((e) => e.duration === '32')).toBe(false);
    expect(bar1.treble.some((e) => e.isRest && e.duration === '32')).toBe(false);
    expect(bar1.treble.some((e) => e.isCue)).toBe(false);

    // 3) Bar 2 Beat 1 MUST NOT start with a fake 16th rest (downbeat A6 preserved!)
    expect(bar2.treble[0].isRest).toBe(false);

    // 4) Extreme A5 (81) on lhTrack routed to Treble (Bar 1 Beat 1 has 3-octave chord a/4+a/5+a/6 under 8va)
    //    and Bass Clef has ZERO >= C5 ledger-line crashes!
    expect(bar1.trebleOctaveShift).toBe(1);
    expect(bar2.trebleOctaveShift).toBe(1);
    expect(bar1.treble[0].keys).toEqual(['a/4', 'a/5', 'a/6']);
    expect(
      bar1.bass.some((e) => !e.isRest && e.keys.some((k) => parseInt(k.split('/')[1], 10) >= 5))
    ).toBe(false);
  });

  it('detects ascending white-key glissando even when AI skips 3 softly brushed keys, while still rejecting white-key arpeggios', () => {
    // 1) Bar 63 real-world ascending white-key glissando: A3->B3->(C4 skipped)->D4->E4->(F4 skipped)->G4->A4->(B4 skipped)->C5->D5
    const sparseGlissPitches = [57, 59, 62, 64, 67, 69, 72, 74];
    const sparseGlissTimes = [1000, 1032, 1095, 1171, 1224, 1245, 1318, 1329];
    const sparseGlissNotes = sparseGlissPitches.map((note, idx) => ({
      note,
      velocity: 68,
      startTimeMs: sparseGlissTimes[idx],
      durationMs: 360,
      startBeat: sparseGlissTimes[idx] / 500,
      durationBeats: 360 / 500,
      channel: 0,
      track: 0,
    }));
    const sgBar = quantizeMidiToMeasures(makeSong(sparseGlissNotes, [4, 4], 120, 2000), 120)[0].treble;
    const sgNonRest = sgBar.filter((e) => !e.isRest);
    const gsIdx = sgNonRest.findIndex((e) => e.glissStartId !== undefined);
    const geIdx = sgNonRest.findIndex((e) => e.glissEndId !== undefined);
    expect(gsIdx).toBeGreaterThanOrEqual(0);
    expect(geIdx).toBe(gsIdx + 1);
    expect(sgNonRest[gsIdx].glissStartId).toBe(sgNonRest[geIdx].glissEndId);
    expect(sgNonRest[gsIdx].glissStartKey).toBe('a/3');
    expect(sgNonRest[geIdx].glissEndKey).toBe('d/5');

    // 2) Fast white-key Cmaj7 arpeggio (only 4 pitch classes, mostly 3-4st skips) MUST NOT false-trigger glissando!
    const cmaj7Arp = [60, 64, 67, 71, 72, 76, 79, 83, 84].map((note, idx) => ({
      note,
      velocity: 80,
      startTimeMs: idx * 35,
      durationMs: 220,
      channel: 0,
      track: 0,
    }));
    const arpBar = quantizeMidiToMeasures(makeSong(cmaj7Arp, [4, 4], 120, 2000), 120)[0].treble;
    expect(arpBar.some((e) => e.glissStartId !== undefined)).toBe(false);
  });

  it('enforces 1-bar A-B loop under YouTube external clock (rejecting stale pre-seek frames) and keeps Metronome beats locked across tempo changes & loop wraps', () => {
    const engine = new MidiEngine();
    const metronome = new MetronomeEngine();
    metronome.enabled = true;
    metronome.beatsPerBar = 4;
    metronome.beatUnit = 4;

    const beatsFired: number[] = [];
    metronome.onBeat((b) => beatsFired.push(b));

    const player = new MidiPlayer(engine, undefined, metronome);
    const song: ParsedMidiFile = {
      name: 'loop-metronome-test.mid',
      durationMs: 60000,
      tracks: 1,
      bpm: 144,
      timeSignature: [4, 4],
      tempoChanges: [
        { beat: 0, bpm: 120, timeMs: 0 },
        { beat: 4, bpm: 150, timeMs: 2000 }, // Bar 2 switches to 150 BPM (400ms/beat)
      ],
      notes: [
        { note: 60, velocity: 85, startTimeMs: 0, durationMs: 400, channel: 0, track: 0 },
        { note: 64, velocity: 85, startTimeMs: 2000, durationMs: 400, channel: 0, track: 0 },
      ],
    };

    player.loadSong(song);
    player.setExternalClockMode(true);

    // 1) Metronome honors dynamic tempo map: Bar 1 @ 120 BPM (0, 500, 1000, 1500), Bar 2 @ 150 BPM (2000, 2400, 2800, 3200)
    metronome.syncToSongClock(10, 144, true, song.tempoChanges);
    metronome.syncToSongClock(510, 144, true, song.tempoChanges);
    metronome.syncToSongClock(1010, 144, true, song.tempoChanges);
    metronome.syncToSongClock(1510, 144, true, song.tempoChanges);
    metronome.syncToSongClock(2010, 144, true, song.tempoChanges);
    metronome.syncToSongClock(2410, 144, true, song.tempoChanges);
    expect(beatsFired).toEqual([0, 1, 2, 3, 0, 1]);

    // 2) Metronome resumes cleanly after backward A-B loop wrap (beat 5 -> beat 4)
    metronome.syncToSongClock(2010, 144, true, song.tempoChanges);
    expect(beatsFired[beatsFired.length - 1]).toBe(0);

    // 3) 1-bar A-B loop under YouTube external clock (2000ms..3600ms):
    const loopJumps: number[] = [];
    player.setOnLoopJump((ms) => loopJumps.push(ms));
    player.setLoopRange(2000, 3600);
    player.seek(3550);
    player.play();

    // External clock reaches loopEndMs (3620ms) -> jumps cleanly to 2000ms
    player.syncExternalClock(3620, 1000, false);
    expect(loopJumps).toEqual([2000]);
    expect(player.getCurrentTimeMs()).toBe(2000);

    // Stale YouTube frame still reporting 3640ms 80ms later MUST be ignored (never breaks loop!)
    player.syncExternalClock(3640, 1080, true);
    expect(player.getCurrentTimeMs()).toBe(2000);
    expect(loopJumps).toEqual([2000]);

    // Once YouTube actually lands at 2050ms, external clock re-locks smoothly
    player.syncExternalClock(2050, 1250, true);
    expect(player.getCurrentTimeMs()).toBe(2050);
  });

  it('expands compressed AI MIDI dynamics across full ppp..fff range and engraves subito/sfz contrasts accurately', () => {
    // Build a realistic AI-compressed 6-bar performance (p5 ~36, p95 ~91, climax peak 98):
    // Bars 0-1: whisper intro (vel 36-40), Bar 2-3: roaring climax (vel 86-96), Bar 4: subito whisper (vel 36), Bar 5: sfz slam (vel 104)
    const notes: ParsedMidiFile['notes'] = [];
    const barVels = [
      [36, 38, 37, 39],
      [38, 40, 39, 41],
      [84, 88, 91, 94],
      [90, 93, 95, 97],
      [36, 37, 36, 38],
      [48, 52, 50, 108],
    ];
    for (let b = 0; b < barVels.length; b++) {
      for (let beat = 0; beat < 4; beat++) {
        const t = (b * 4 + beat) * 500;
        notes.push({
          note: 60 + beat * 2,
          velocity: barVels[b][beat],
          startTimeMs: t,
          durationMs: 420,
          startBeat: b * 4 + beat,
          durationBeats: 0.84,
          channel: 0,
          track: 0,
        });
      }
    }

    const stats = computeSongVelocityStats(notes);
    expect(stats.needsCalibration).toBe(true);
    expect(calibrateSongVelocity(36, stats)).toBeLessThanOrEqual(24); // true ppp/pp whisper
    expect(calibrateSongVelocity(97, stats)).toBeGreaterThanOrEqual(116); // true fff climax
    expect(velocityToDynamicMark(18)).toBe('ppp');
    expect(velocityToDynamicMark(122)).toBe('fff');

    const measures = quantizeMidiToMeasures(makeSong(notes, [4, 4], 120, 13000), 120);
    // Bar 1 starts softly (ppp/pp), Bar 3 surges dramatically (ff/fff), Bar 5 drops subito back to ppp/pp!
    expect(['ppp', 'pp']).toContain(measures[0].dynamic);
    expect(['f', 'ff', 'fff']).toContain(measures[2].dynamic);
    expect(['ppp', 'pp', 'p']).toContain(measures[4].dynamic);
    expect(measures[5].dynamic).toBe('sfz');
  });

  it('masters decoded piano samples losslessly (DC removal, noise-safe linked-stereo normalization) and prevents WaveShaper hard-clipping up to +12 dBFS', () => {
    const sr = 48000;
    const len = sr; // 1.0s stereo sample
    const chL = new Float32Array(len);
    const chR = new Float32Array(len);
    const dcBias = 0.015;

    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (sr * 0.25));
      const wave = Math.sin((i / sr) * 2 * Math.PI * 261.63) * env;
      // Realistic Salamander melody sample peak (~0.28 L, ~0.22 R) + DC offset
      chL[i] = dcBias + wave * 0.28;
      chR[i] = dcBias + wave * 0.22;
    }

    const res = masterDecodedSampleChannels([chL, chR], sr, 60);
    // 1. Cleanly level-matched to 0.48 without exceeding 2.0x noise-safe cap
    expect(res.peakAfter).toBeCloseTo(computeRegisterTargetPeak(60), 2);
    expect(res.gainApplied).toBeGreaterThan(1.5);
    expect(res.gainApplied).toBeLessThanOrEqual(2.0);
    expect(res.trimOffsetSec).toBe(0);
    // 2. Preserves exact stereo L/R ratio (0.28 / 0.22)
    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < len; i++) {
      peakL = Math.max(peakL, Math.abs(chL[i]));
      peakR = Math.max(peakR, Math.abs(chR[i]));
    }
    expect(peakL / peakR).toBeCloseTo(0.28 / 0.22, 2);

    // 3. Very quiet asset is strictly capped at 2.0x so MP3 noise floor never gets over-amplified
    const quiet = new Float32Array(1000).fill(0);
    quiet[100] = 0.05;
    const quietRes = masterDecodedSampleChannels([quiet], sr, 60);
    expect(quietRes.gainApplied).toBeCloseTo(2.0, 3);

    // 4. Both ultra-deep bass (E1) and ultra-high treble (C8) stay tighter than singing midrange (C4)
    expect(computeRegisterTargetPeak(28)).toBeLessThan(computeRegisterTargetPeak(60));
    expect(computeRegisterTargetPeak(108)).toBeLessThan(computeRegisterTargetPeak(60));

    // 5. Extended-domain SoftClipper (pre-pad 0.25 => ±4.0 input domain):
    //    - Strictly bit-exact unity (y = u) at u = 0.5 (x = 0.125)
    //    - Smoothly saturates even at +12 dBFS overshoot (u = ±4.0, x = ±1.0) strictly below ±0.95
    const curve = createStudioSoftClipCurve(0.9, 0.95, 8192, 4.0);
    const midIdx = Math.floor(curve.length / 2);
    expect(Math.abs(curve[midIdx])).toBeLessThan(0.001);
    const unityU = 0.5;
    const unityIdx = Math.round(((unityU / 4.0 + 1) / 2) * (curve.length - 1));
    expect(curve[unityIdx]).toBeCloseTo(unityU, 3);
    const overshootU = 2.0;
    const overshootIdx = Math.round(((overshootU / 4.0 + 1) / 2) * (curve.length - 1));
    expect(curve[overshootIdx]).toBeGreaterThan(0.94);
    expect(curve[overshootIdx]).toBeLessThan(0.951);
    expect(curve[curve.length - 1]).toBeLessThan(0.951);
    expect(curve[0]).toBeGreaterThan(-0.951);

    // 6. Energy-weighted polyphony: ringing high treble (A5+A6) keeps a solo fff bass slam near 1.0 full impact,
    //    while 6 heavy low bass chord voices scale smoothly to protect Bars 69-74 from any clipping!
    expect(computeConcertVelocityGain(18)).toBeLessThan(0.18);
    expect(computeConcertVelocityGain(72)).toBeGreaterThan(0.5);
    expect(computeConcertVelocityGain(127)).toBeCloseTo(1.0, 3);
    const highTrebleLoad =
      computeVoiceAcousticWeight(81, 108, false) + computeVoiceAcousticWeight(93, 93, false);
    expect(computePolyphonyHeadroom(highTrebleLoad)).toBeGreaterThan(0.95);
    const heavyBassChordLoad = 6 * computeVoiceAcousticWeight(45, 118, false);
    expect(computePolyphonyHeadroom(heavyBassChordLoad)).toBeLessThan(0.38);
  });

  it('prevents Grand Staff ledger-line collisions on single-bar high LH passages, mixed-bar >=G4 crossovers, and 8va descents', () => {
    // Reproduces Bars 81-83 of high-register live piano solos:
    // - Bar 1 (0..2000ms): RH soaring A6/G7 (93..103), LH deep A1 (33) on Beat 1 then jumping to Bb4/C#5/E5 (70/73/76) on Beat 4
    //   -> Bar 1 stays Bass Clef, but >=G4 crossovers (Bb4/C#5/E5) route cleanly to Treble (ZERO 4-6 ledger-line crashes above Bass!)
    // - Bar 2 (2000..4000ms): RH A6/G6 down to A4 (69), LH ENTIRELY high A3..C#5 (57..73) for just THIS 1 bar!
    //   -> Bar 2 bottom staff MUST immediately switch to Treble Clef (even though Bar 3 returns low!) AND 8va MUST continue across Bar 2!
    // - Bar 3 (4000..6000ms): LH drops back to F3/E3/C#3/F2 (53..41) -> returns cleanly to Bass Clef
    const notes: ParsedMidiFile['notes'] = [
      // Track 0 (RH)
      { note: 93, velocity: 92, startTimeMs: 0, durationMs: 450, channel: 0, track: 0 },
      { note: 103, velocity: 96, startTimeMs: 500, durationMs: 450, channel: 0, track: 0 },
      { note: 93, velocity: 92, startTimeMs: 1000, durationMs: 450, channel: 0, track: 0 },
      { note: 91, velocity: 90, startTimeMs: 1500, durationMs: 450, channel: 0, track: 0 },
      // Bar 2 RH: high start A6/G6/F6 then descends to A4 (69)
      { note: 93, velocity: 94, startTimeMs: 2000, durationMs: 450, channel: 0, track: 0 },
      { note: 91, velocity: 92, startTimeMs: 2500, durationMs: 450, channel: 0, track: 0 },
      { note: 89, velocity: 88, startTimeMs: 3000, durationMs: 450, channel: 0, track: 0 },
      { note: 69, velocity: 84, startTimeMs: 3500, durationMs: 450, channel: 0, track: 0 },
      // Bar 3 RH
      { note: 72, velocity: 85, startTimeMs: 4000, durationMs: 450, channel: 0, track: 0 },
      { note: 74, velocity: 85, startTimeMs: 4500, durationMs: 450, channel: 0, track: 0 },
      // Track 1 (LH)
      { note: 33, velocity: 95, startTimeMs: 0, durationMs: 900, channel: 0, track: 1 },
      { note: 70, velocity: 84, startTimeMs: 1500, durationMs: 220, channel: 0, track: 1 },
      { note: 73, velocity: 86, startTimeMs: 1750, durationMs: 220, channel: 0, track: 1 },
      // Bar 2 LH: single soaring bar A3..C#5
      { note: 73, velocity: 86, startTimeMs: 2000, durationMs: 450, channel: 0, track: 1 },
      { note: 69, velocity: 84, startTimeMs: 2500, durationMs: 450, channel: 0, track: 1 },
      { note: 64, velocity: 82, startTimeMs: 3000, durationMs: 450, channel: 0, track: 1 },
      { note: 57, velocity: 80, startTimeMs: 3500, durationMs: 450, channel: 0, track: 1 },
      // Bar 3 LH: returns to low bass
      { note: 53, velocity: 86, startTimeMs: 4000, durationMs: 450, channel: 0, track: 1 },
      { note: 49, velocity: 86, startTimeMs: 4500, durationMs: 450, channel: 0, track: 1 },
      { note: 41, velocity: 90, startTimeMs: 5000, durationMs: 900, channel: 0, track: 1 },
    ];

    const bars = quantizeMidiToMeasures(
      { ...makeSong(notes, [4, 4], 120, 6000), tracks: 2 },
      120
    );
    expect(bars[0].bassClef).toBe('bass');
    // Bar 1 Bass staff must NOT contain Bb4 (70) or C#5 (73) — routed cleanly to Treble!
    const bar1BassKeys = bars[0].bass.flatMap((e) => (e.isRest ? [] : e.keys));
    expect(bar1BassKeys.some((k) => k.endsWith('/4') || k.endsWith('/5'))).toBe(false);
    // Bar 2 switches immediately to Treble Clef on the bottom staff AND continues 8va on Treble!
    expect(bars[1].bassClef).toBe('treble');
    expect(bars[0].trebleOctaveShift).toBe(1);
    expect(bars[1].trebleOctaveShift).toBe(1);
    // Bar 3 returns cleanly to Bass Clef
    expect(bars[2].bassClef).toBe('bass');
  });

  it('selects optimal multi-velocity piano layers cleanly and parses stereo multi-velocity SoundFont (.sf2) files', () => {
    // 1. Multi-velocity layer selection + graceful fallback while background waves load
    const partialLayers = [
      { maxVel: 34, targetVel: 20, map: new Map<number, string>() },
      { maxVel: 88, targetVel: 74, map: new Map<number, string>([[60, 'v9']]) },
      { maxVel: 127, targetVel: 122, map: new Map<number, string>() },
    ];
    const wave1 = selectVelocityLayer(20, partialLayers);
    expect(wave1?.layerIdx).toBe(1);
    expect(wave1?.isMultiLayer).toBe(false);

    partialLayers[0].map.set(60, 'v3');
    partialLayers[2].map.set(60, 'v16');
    expect(selectVelocityLayer(22, partialLayers)?.layerIdx).toBe(0);
    expect(selectVelocityLayer(75, partialLayers)?.layerIdx).toBe(1);
    expect(selectVelocityLayer(120, partialLayers)?.layerIdx).toBe(2);
    expect(selectVelocityLayer(120, partialLayers)?.isMultiLayer).toBe(true);

    // 2. Build a real binary RIFF/sfbk SoundFont 2.0 file with Stereo linked L/R samples + 2 velocity zones
    const encStr = (s: string, len: number): Uint8Array => {
      const out = new Uint8Array(len);
      for (let i = 0; i < Math.min(s.length, len - 1); i++) out[i] = s.charCodeAt(i);
      return out;
    };
    const chunk = (id: string, payload: Uint8Array): Uint8Array => {
      const pad = payload.length & 1;
      const out = new Uint8Array(8 + payload.length + pad);
      const dv = new DataView(out.buffer);
      for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i);
      dv.setUint32(4, payload.length, true);
      out.set(payload, 8);
      return out;
    };
    const listChunk = (type: string, children: Uint8Array[]): Uint8Array => {
      const bodyLen = 4 + children.reduce((a, b) => a + b.length, 0);
      const body = new Uint8Array(bodyLen);
      for (let i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
      let off = 4;
      for (const c of children) {
        body.set(c, off);
        off += c.length;
      }
      return chunk('LIST', body);
    };
    const concat = (arrs: Uint8Array[]): Uint8Array => {
      const total = arrs.reduce((a, b) => a + b.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const a of arrs) {
        out.set(a, off);
        off += a.length;
      }
      return out;
    };

    // 3 PCM samples: 0 = softL (64 frames), 1 = softR (64 frames), 2 = loudMono (64 frames)
    const pcm = new Int16Array(192);
    for (let i = 0; i < 64; i++) {
      pcm[i] = Math.round(Math.sin(i * 0.2) * 12000);
      pcm[64 + i] = Math.round(Math.cos(i * 0.2) * 10000);
      pcm[128 + i] = Math.round(Math.sin(i * 0.35) * 28000);
    }
    const smplPayload = new Uint8Array(pcm.buffer);

    // phdr: 1 preset ("Yamaha CFX Test", bank 0, preset 0) + EOP sentinel
    const phdr = new Uint8Array(38 * 2);
    const phdrDv = new DataView(phdr.buffer);
    phdr.set(encStr('Yamaha CFX Test', 20), 0);
    phdrDv.setUint16(20, 0, true); // preset
    phdrDv.setUint16(22, 0, true); // bank
    phdrDv.setUint16(24, 0, true); // bagIdx
    phdr.set(encStr('EOP', 20), 38);
    phdrDv.setUint16(38 + 24, 1, true);

    // pbag: 1 bag + sentinel
    const pbag = new Uint8Array(4 * 2);
    new DataView(pbag.buffer).setUint16(4, 1, true);

    // pgen: instrument = 0
    const pgen = new Uint8Array(4);
    const pgenDv = new DataView(pgen.buffer);
    pgenDv.setUint16(0, 41, true); // GEN_INSTRUMENT
    pgenDv.setUint16(2, 0, true);

    // inst: 1 instrument + EOI sentinel
    const inst = new Uint8Array(22 * 2);
    inst.set(encStr('CFX Grand', 20), 0);
    new DataView(inst.buffer).setUint16(22 + 20, 3, true); // 3 ibags (softL, softR, loudMono)

    // igen:
    //  bag 0 (softL): keyRange(0..127), velRange(1..70), sampleModes(1), sampleID(0)
    //  bag 1 (softR): keyRange(0..127), velRange(1..70), sampleModes(1), sampleID(1)
    //  bag 2 (loud):  keyRange(0..127), velRange(71..127), sampleID(2)
    const genRec = (op: number, val: number): Uint8Array => {
      const b = new Uint8Array(4);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, op, true);
      dv.setUint16(2, val & 0xffff, true);
      return b;
    };
    const igen = concat([
      genRec(43, (127 << 8) | 0),
      genRec(44, (70 << 8) | 1),
      genRec(54, 1),
      genRec(53, 0),
      genRec(43, (127 << 8) | 0),
      genRec(44, (70 << 8) | 1),
      genRec(54, 1),
      genRec(53, 1),
      genRec(43, (127 << 8) | 0),
      genRec(44, (127 << 8) | 71),
      genRec(53, 2),
    ]);
    const ibag = new Uint8Array(4 * 4);
    const ibagDv = new DataView(ibag.buffer);
    ibagDv.setUint16(0, 0, true);
    ibagDv.setUint16(4, 4, true);
    ibagDv.setUint16(8, 8, true);
    ibagDv.setUint16(12, 11, true);

    // shdr: 3 samples + EOS sentinel (46 bytes each)
    const makeShdr = (
      name: string,
      start: number,
      end: number,
      loopS: number,
      loopE: number,
      root: number,
      link: number,
      stype: number
    ) => {
      const b = new Uint8Array(46);
      const dv = new DataView(b.buffer);
      b.set(encStr(name, 20), 0);
      dv.setUint32(20, start, true);
      dv.setUint32(24, end, true);
      dv.setUint32(28, loopS, true);
      dv.setUint32(32, loopE, true);
      dv.setUint32(36, 44100, true);
      dv.setUint8(40, root);
      dv.setInt8(41, 0);
      dv.setUint16(42, link, true);
      dv.setUint16(44, stype, true);
      return b;
    };
    const shdr = concat([
      makeShdr('C4_soft_L', 0, 64, 10, 60, 60, 1, 4), // Left linked to 1
      makeShdr('C4_soft_R', 64, 128, 74, 124, 60, 0, 2), // Right linked to 0
      makeShdr('C4_loud', 128, 192, 128, 192, 60, 0, 1), // Mono
      makeShdr('EOS', 0, 0, 0, 0, 0, 0, 0),
    ]);

    const infoList = listChunk('INFO', [chunk('INAM', encStr('Yamaha CFX Studio', 18))]);
    const sdtaList = listChunk('sdta', [chunk('smpl', smplPayload)]);
    const pdtaList = listChunk('pdta', [
      chunk('phdr', phdr),
      chunk('pbag', pbag),
      chunk('pgen', pgen),
      chunk('inst', inst),
      chunk('ibag', ibag),
      chunk('igen', igen),
      chunk('shdr', shdr),
    ]);
    const sfbkBody = concat([encStr('sfbk', 4), infoList, sdtaList, pdtaList]);
    // Fix exact 4-byte 'sfbk' header (encStr leaves last byte 0)
    sfbkBody[0] = 's'.charCodeAt(0);
    sfbkBody[1] = 'f'.charCodeAt(0);
    sfbkBody[2] = 'b'.charCodeAt(0);
    sfbkBody[3] = 'k'.charCodeAt(0);
    const sf2Bytes = chunk('RIFF', sfbkBody);

    const parsedSf2 = parseSoundFont2(sf2Bytes.buffer as ArrayBuffer, 'yamaha_cfx.sf2');
    expect(parsedSf2.name).toBe('Yamaha CFX Studio');
    expect(parsedSf2.presets).toHaveLength(1);
    expect(parsedSf2.presets[0].name).toBe('Yamaha CFX Test');
    // Left+Right soft pair MUST merge into 1 true Stereo zone + 1 Mono loud zone = 2 total zones!
    const allZones = parsedSf2.getPresetZones(0);
    expect(allZones).toHaveLength(2);
    const softMatches = parsedSf2.matchZones(0, 60, 40);
    expect(softMatches).toHaveLength(1);
    expect(softMatches[0].rightStart).toBe(64);
    expect(softMatches[0].loopEnabled).toBe(true);
    const loudMatches = parsedSf2.matchZones(0, 60, 110);
    expect(loudMatches).toHaveLength(1);
    expect(loudMatches[0].leftStart).toBe(128);
    expect(loudMatches[0].rightStart).toBeNull();
  });

  it('keeps single-track monophonic vocal melodies unbroken on the Treble staff even in male vocal range (E3-G4)', () => {
    const maleVocalSong: ParsedMidiFile = {
      name: 'Test Song (Vocal Melody)',
      durationMs: 2000,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 1,
      notes: [
        { note: 52, velocity: 82, startTimeMs: 0, durationMs: 460, channel: 0, track: 0 }, // E3
        { note: 55, velocity: 86, startTimeMs: 500, durationMs: 460, channel: 0, track: 0 }, // G3
        { note: 60, velocity: 92, startTimeMs: 1000, durationMs: 460, channel: 0, track: 0 }, // C4
        { note: 67, velocity: 98, startTimeMs: 1500, durationMs: 460, channel: 0, track: 0 }, // G4
      ],
    };
    const measures = quantizeMidiToMeasures(maleVocalSong, 120);
    expect(measures.length).toBeGreaterThan(0);
    // Every note (including E3 & G3 below middle C) stays unbroken on Treble, leaving Bass empty!
    expect(measures[0].treble.filter((e) => !e.isRest)).toHaveLength(4);
    expect(measures[0].bass.every((e) => e.isRest)).toBe(true);

    // Single-staff Vocal Melody exports cleanly to valid 1-staff MusicXML 4.0
    const vocalXml = exportScoreToMusicXml(maleVocalSong, measures, detectSongKey(maleVocalSong));
    expect(vocalXml).toContain('<score-partwise version="4.0">');
    expect(vocalXml).toContain('<part-name>Vocal Melody</part-name>');
    expect(vocalXml).not.toContain('<staves>2</staves>');
  });

  it('engraves genuine 2-voice polyphony (sustained melody over moving inner notes & sustained bass under tenor) and exports Multi-Voice MusicXML', () => {
    const contrapuntalSong: ParsedMidiFile = {
      name: 'Polyphonic Ballad.mid',
      durationMs: 2000,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 2,
      notes: [
        // Right Hand (Track 1): Sustained G5 half note (beats 0..2) over moving inner 8th notes (C4, E4, G4, E4)
        { note: 79, velocity: 96, startTimeMs: 0, durationMs: 1000, channel: 0, track: 1 },
        { note: 60, velocity: 68, startTimeMs: 0, durationMs: 240, channel: 0, track: 1 },
        { note: 64, velocity: 68, startTimeMs: 250, durationMs: 240, channel: 0, track: 1 },
        { note: 67, velocity: 68, startTimeMs: 500, durationMs: 240, channel: 0, track: 1 },
        { note: 64, velocity: 68, startTimeMs: 750, durationMs: 240, channel: 0, track: 1 },
        // Beat 3-4: Sustained A5 half note over F4, A4
        { note: 81, velocity: 98, startTimeMs: 1000, durationMs: 1000, channel: 0, track: 1 },
        { note: 65, velocity: 68, startTimeMs: 1000, durationMs: 480, channel: 0, track: 1 },
        { note: 69, velocity: 68, startTimeMs: 1500, durationMs: 480, channel: 0, track: 1 },
        // Left Hand (Track 0): Sustained deep C2 whole note under moving tenor G2-C3-E3-G2
        { note: 36, velocity: 92, startTimeMs: 0, durationMs: 1950, channel: 0, track: 0 },
        { note: 43, velocity: 72, startTimeMs: 500, durationMs: 460, channel: 0, track: 0 },
        { note: 48, velocity: 72, startTimeMs: 1000, durationMs: 460, channel: 0, track: 0 },
        { note: 52, velocity: 72, startTimeMs: 1500, durationMs: 460, channel: 0, track: 0 },
      ],
    };

    const measures = quantizeMidiToMeasures(contrapuntalSong, 120);
    expect(measures.length).toBeGreaterThan(0);
    const bar1 = measures[0];

    // Treble splits cleanly into Voice 1 (sustained G5 + A5 half notes!) & Voice 2 (inner accompaniment)
    expect(bar1.trebleVoice2).toBeDefined();
    expect(bar1.treble.filter((e) => !e.isRest).every((e) => e.duration === 'h')).toBe(true);
    expect(bar1.treble.reduce((s, e) => s + e.slotCount, 0)).toBe(32);
    expect(bar1.trebleVoice2!.reduce((s, e) => s + e.slotCount, 0)).toBe(32);

    // Bass splits cleanly into Voice 1 (moving tenor) & Voice 2 (sustained C2 anchor)
    expect(bar1.bassVoice2).toBeDefined();
    expect(bar1.bass.reduce((s, e) => s + e.slotCount, 0)).toBe(32);
    expect(bar1.bassVoice2!.reduce((s, e) => s + e.slotCount, 0)).toBe(32);

    // MusicXML 4.0 preserves 2 staves, Voice 1 + Voice 2 backup, stem up/down, and final barline
    const xml = exportScoreToMusicXml(contrapuntalSong, measures, detectSongKey(contrapuntalSong));
    expect(xml).toContain('<staves>2</staves>');
    expect(xml).toContain('<voice>1</voice>');
    expect(xml).toContain('<voice>2</voice>');
    expect(xml).toContain('<voice>5</voice>');
    expect(xml).toContain('<voice>6</voice>');
    expect(xml).toContain('<backup><duration>96</duration></backup>');
    expect(xml).toContain('<bar-style>light-heavy</bar-style>');
  });

  it('detects 2-slash (//) 16th tremolos, 3-slash (///) fast tremolos, and paired 2-note octave/interval fingered tremolos', () => {
    const qMs = 540; // ~111 BPM
    const tremSong: ParsedMidiFile = {
      name: 'Tremolo Showcase.mid',
      durationMs: qMs * 8 + 400,
      bpm: 60000 / qMs,
      timeSignature: [4, 4],
      tracks: 2,
      notes: [
        // Bar 1 Treble (track 1): Alternating A4 (69) <-> A5 (81) octave fingered tremolo (16 hits @ 65ms = 3-slash ///)
        ...Array.from({ length: 16 }, (_, k) => ({
          note: k % 2 === 0 ? 69 : 81,
          velocity: 92,
          startTimeMs: k * 65,
          durationMs: 60,
          startBeat: (k * 65) / qMs,
          durationBeats: 60 / qMs,
          channel: 0,
          track: 1,
        })),
        // Bar 2 Bass (track 0): Sustained 16th-note driving F2 (41) repeated tremolo (12 hits @ 135ms = exact 16th -> 2-slash //)
        ...Array.from({ length: 12 }, (_, k) => ({
          note: 41,
          velocity: 88,
          startTimeMs: qMs * 4 + k * 135,
          durationMs: 110,
          startBeat: 4 + (k * 135) / qMs,
          durationBeats: 110 / qMs,
          channel: 0,
          track: 0,
        })),
      ],
    };

    const bars = quantizeMidiToMeasures(tremSong, tremSong.bpm);
    expect(bars.length).toBeGreaterThanOrEqual(2);

    // Bar 1 Treble: paired alternating octave tremolo (3 slashes `///`) with start + end pair roles!
    const pairedStarts = bars[0].treble.filter(
      (e) => !e.isRest && e.tremolo === 3 && e.tremoloPairRole === 'start'
    );
    const pairedEnds = bars[0].treble.filter(
      (e) => !e.isRest && e.tremolo === 3 && e.tremoloPairRole === 'end'
    );
    expect(pairedStarts.length).toBeGreaterThanOrEqual(1);
    expect(pairedEnds.length).toBeGreaterThanOrEqual(1);
    expect(pairedStarts[0].tremoloPairId).toBe(pairedEnds[0].tremoloPairId);

    // Bar 2 Bass: measured 16th-note repeated tremolo (2 slashes `//`)!
    const twoSlashBass = bars[1].bass.filter((e) => !e.isRest && e.tremolo === 2);
    expect(twoSlashBass.length).toBeGreaterThanOrEqual(1);

    // MusicXML exports start/stop for paired tremolo & single 2-slash tremolo cleanly
    const xml = exportScoreToMusicXml(tremSong, bars, detectSongKey(tremSong));
    expect(xml).toContain('<tremolo type="start">3</tremolo>');
    expect(xml).toContain('<tremolo type="stop">3</tremolo>');
    expect(xml).toContain('<tremolo type="single">2</tremolo>');
  });

  it('provides authentic Bravura SMuFL dynamics & classical AlternatingTremolo endpoint durations', () => {
    expect(SMUFL_DYNAMIC_GLYPHS.fp).toBe('\uE534');
    expect(SMUFL_DYNAMIC_GLYPHS.sfz).toBe('\uE539');
    expect(SMUFL_DYNAMIC_GLYPHS.fff).toBe('\uE530');

    const base = { clef: 'treble', keys: ['a/4'], duration: '4', stemDirection: -1, autoStem: false };
    const halfPair = toClassicalAlternatingTremoloConfig(base, 'q', 3);
    const wholePair = toClassicalAlternatingTremoloConfig(base, 'h', 3);
    const quarterPair = toClassicalAlternatingTremoloConfig(base, '8', 3);
    expect(halfPair?.duration).toBe('2');
    expect(wholePair?.duration).toBe('1');
    expect(quarterPair?.duration).toBe('4');
  });

  it('detects Legato Phrase Slurs, Fortepiano (fp), Tenor 8vb Vocal Clef, Breath Marks, Caesura & Section Double Barlines', () => {
    const qMs = 500; // 120 BPM
    // 1) Piano song: Bar 1 Fortepiano (`fp`) with smooth Legato melody phrase (slur!) + Bar 1..9 buildup -> Bar 9 silence Caesura + Double Bar -> Bar 10 loud entrance
    const notes: ParsedMidiFile['notes'] = [
      // Bar 1: strong Beat-1 chord (vel 110) dropping abruptly to soft legato C5->D5->E5->F5 (vel 45, 500ms overlap!)
      { note: 60, velocity: 112, startTimeMs: 0, durationMs: 495, channel: 0, track: 1 },
      { note: 48, velocity: 108, startTimeMs: 0, durationMs: 480, channel: 0, track: 0 },
      { note: 62, velocity: 46, startTimeMs: 500, durationMs: 510, channel: 0, track: 1 },
      { note: 64, velocity: 45, startTimeMs: 1000, durationMs: 510, channel: 0, track: 1 },
      { note: 65, velocity: 44, startTimeMs: 1500, durationMs: 480, channel: 0, track: 1 },
    ];
    // Bars 2..8: active music so Bar 9 qualifies for Caesura + Section Double Barline
    for (let bar = 1; bar <= 7; bar++) {
      const t0 = bar * 2000;
      notes.push(
        { note: 67, velocity: 72, startTimeMs: t0, durationMs: 950, channel: 0, track: 1 },
        { note: 64, velocity: 72, startTimeMs: t0 + 1000, durationMs: 950, channel: 0, track: 1 },
        { note: 48, velocity: 70, startTimeMs: t0, durationMs: 1900, channel: 0, track: 0 }
      );
    }
    // Bar 9 (idx 8): Half-note cadence followed by 2 full beats of complete silence (Caesura + Double Bar!)
    notes.push(
      { note: 60, velocity: 82, startTimeMs: 8 * 2000, durationMs: 900, channel: 0, track: 1 },
      { note: 48, velocity: 80, startTimeMs: 8 * 2000, durationMs: 900, channel: 0, track: 0 }
    );
    // Bars 10..14: Explosive climax entrance (`ff`/`fff`)
    for (let bar = 9; bar <= 13; bar++) {
      const t0 = bar * 2000;
      notes.push(
        { note: 72, velocity: 118, startTimeMs: t0, durationMs: 950, channel: 0, track: 1 },
        { note: 76, velocity: 118, startTimeMs: t0 + 1000, durationMs: 950, channel: 0, track: 1 },
        { note: 36, velocity: 115, startTimeMs: t0, durationMs: 1900, channel: 0, track: 0 }
      );
    }

    const exprSong: ParsedMidiFile = {
      name: 'Expressive Phrasing.mid',
      durationMs: 14 * 2000,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 2,
      notes,
    };
    const bars = quantizeMidiToMeasures(exprSong, 120);

    // Fortepiano (`fp`) on Bar 1 + Legato Slur across C4->D4->E4->F4!
    expect(bars[0].dynamic).toBe('fp');
    expect(bars[0].treble.some((e) => e.slurStartId !== undefined)).toBe(true);
    expect(bars[0].treble.some((e) => e.slurEndId !== undefined)).toBe(true);

    // Caesura & Section Double Barline at Bar 9 (index 8) before explosive Bar 10 entrance!
    expect(bars[8].caesuraAtEnd).toBe(true);
    expect(bars[8].sectionBarline).toBe('double');

    const exprXml = exportScoreToMusicXml(exprSong, bars, detectSongKey(exprSong));
    expect(exprXml).toContain('<fp/>');
    expect(exprXml).toContain('<slur type="start"');
    expect(exprXml).toContain('<slur type="stop"');
    expect(exprXml).toContain('<caesura/>');
    expect(exprXml).toContain('<bar-style>light-light</bar-style>');

    // 2) Single-track Male Tenor Vocal Melody -> Tenor G-clef 8vb + Breath Mark before breath rest!
    const tenorVocal: ParsedMidiFile = {
      name: 'Tenor Lead (Vocal Melody)',
      durationMs: qMs * 8,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 1,
      notes: [
        { note: 52, velocity: 82, startTimeMs: 0, durationMs: 470, channel: 0, track: 0 }, // E3
        { note: 55, velocity: 84, startTimeMs: 500, durationMs: 470, channel: 0, track: 0 }, // G3
        { note: 57, velocity: 86, startTimeMs: 1000, durationMs: 460, channel: 0, track: 0 }, // A3 -> breath before Beat 4 rest!
        // Beat 4 (1500..2000ms) is a 1-beat breath rest!
        { note: 60, velocity: 90, startTimeMs: 2000, durationMs: 470, channel: 0, track: 0 }, // C4
        { note: 59, velocity: 88, startTimeMs: 2500, durationMs: 470, channel: 0, track: 0 }, // B3
        { note: 55, velocity: 85, startTimeMs: 3000, durationMs: 900, channel: 0, track: 0 }, // G3
      ],
    };
    const vBars = quantizeMidiToMeasures(tenorVocal, 120);
    expect(vBars[0].trebleClef).toBe('treble_8vb');
    expect(vBars[0].treble.some((e) => e.breathMark)).toBe(true);
    const vXml = exportScoreToMusicXml(tenorVocal, vBars, detectSongKey(tenorVocal));
    expect(vXml).toContain('<clef-octave-change>-1</clef-octave-change>');
    expect(vXml).toContain('<breath-mark/>');
  });

  it('detects Quintuplets (5:4), Sextuplets (6:4), and Double Flat (bb) spelling with exact MusicXML divisions', () => {
    // Double Flat (`bb`) spelling in true harmonic flat minor keys (Ebb4 = MIDI 62 in Gbm, Bbb3 = MIDI 57 in Dbm)
    expect(midiToVexKey(62, true, 'Gbm')).toEqual({ key: 'ebb/4', accidental: 'bb' });
    expect(midiToVexKey(57, true, 'Dbm')).toEqual({ key: 'bbb/3', accidental: 'bb' });

    const qMs = 600; // 100 BPM
    // Beat 1: exact 16th Quintuplet (5 notes in 1 beat = 120ms each)
    // Beat 2: exact 16th Sextuplet (6 notes in 1 beat = 100ms each)
    const tupletSong: ParsedMidiFile = {
      name: 'Virtuoso Tuplets.mid',
      durationMs: qMs * 4,
      bpm: 100,
      timeSignature: [4, 4],
      tracks: 1,
      notes: [
        ...[60, 62, 64, 65, 67].map((note, k) => ({
          note,
          velocity: 88,
          startTimeMs: k * (qMs / 5),
          durationMs: qMs / 5 - 10,
          startBeat: k / 5,
          durationBeats: 0.18,
          channel: 0,
          track: 0,
        })),
        ...[69, 71, 72, 74, 76, 77].map((note, k) => ({
          note,
          velocity: 90,
          startTimeMs: qMs + k * (qMs / 6),
          durationMs: qMs / 6 - 10,
          startBeat: 1 + k / 6,
          durationBeats: 0.15,
          channel: 0,
          track: 0,
        })),
        { note: 79, velocity: 92, startTimeMs: qMs * 2, durationMs: qMs * 2, startBeat: 2, durationBeats: 2, channel: 0, track: 0 },
      ],
    };

    const bars = quantizeMidiToMeasures(tupletSong, 100);
    const quintNotes = bars[0].treble.filter((e) => e.tuplet?.numNotes === 5 && e.tuplet.notesOccupied === 4);
    const sextNotes = bars[0].treble.filter((e) => e.tuplet?.numNotes === 6 && e.tuplet.notesOccupied === 4);
    expect(quintNotes).toHaveLength(5);
    expect(sextNotes).toHaveLength(6);

    const xml = exportScoreToMusicXml(tupletSong, bars, detectSongKey(tupletSong));
    expect(xml).toContain('<divisions>120</divisions>');
    expect(xml).toContain('<actual-notes>5</actual-notes>');
    expect(xml).toContain('<actual-notes>6</actual-notes>');
  });

  it('analyzes Roman Numeral chord functions accurately in Major & Minor keys and builds Print Multi-Measure Rest & Simile layouts', () => {
    const keyC = { tonicPc: 0, mode: 'major' as const, vexKeySpec: 'C', displayName: 'C Major', sharpsOrFlats: 0, confidence: 1 };
    const keyAm = { tonicPc: 9, mode: 'minor' as const, vexKeySpec: 'Am', displayName: 'A Minor', sharpsOrFlats: 0, confidence: 1 };

    expect(chordToRomanNumeral('C', keyC)).toBe('I');
    expect(chordToRomanNumeral('Am7', keyC)).toBe('vi7');
    expect(chordToRomanNumeral('C/E', keyC)).toBe('I6');
    expect(chordToRomanNumeral('F/G', keyC)).toBe('IV/V');
    expect(chordToRomanNumeral('G7', keyC)).toBe('V7');
    expect(chordToRomanNumeral('F#m7b5', keyC)).toBe('♯ivø7');
    expect(chordToRomanNumeral('Bb', keyC)).toBe('♭VII');
    expect(chordToRomanNumeral('Am', keyAm)).toBe('i');
    expect(chordToRomanNumeral('F', keyAm)).toBe('VI');
    expect(chordToRomanNumeral('G#dim7', keyAm)).toBe('vii°7');

    // Print layout: 4 empty intro bars -> 1 MultiMeasureRest(4), followed by 4 identical bass-ostinato bars -> Simile (`𝄎`) on non-first system bars ONLY!
    const restBar = (idx: number) => ({
      measureIndex: idx,
      startTimeMs: idx * 2000,
      endTimeMs: (idx + 1) * 2000,
      treble: [{ keys: ['d/5'], accidentals: [null], duration: 'w' as const, isRest: true, isWholeBarRest: true, startSlot: 0, slotCount: 32 }],
      bass: [{ keys: ['f/3'], accidentals: [null], duration: 'w' as const, isRest: true, isWholeBarRest: true, startSlot: 0, slotCount: 32 }],
      bassClef: 'bass' as const,
    });
    const ostinatoBar = (idx: number) => ({
      measureIndex: idx,
      startTimeMs: idx * 2000,
      endTimeMs: (idx + 1) * 2000,
      treble: [{ keys: ['c/5'], accidentals: [null], duration: 'h' as const, isRest: false, startSlot: 0, slotCount: 16 }, { keys: ['e/5'], accidentals: [null], duration: 'h' as const, isRest: false, startSlot: 16, slotCount: 16 }],
      bass: [
        { keys: ['c/3'], accidentals: [null], duration: 'q' as const, isRest: false, startSlot: 0, slotCount: 8 },
        { keys: ['g/3'], accidentals: [null], duration: 'q' as const, isRest: false, startSlot: 8, slotCount: 8 },
        { keys: ['c/3'], accidentals: [null], duration: 'q' as const, isRest: false, startSlot: 16, slotCount: 8 },
        { keys: ['g/3'], accidentals: [null], duration: 'q' as const, isRest: false, startSlot: 24, slotCount: 8 },
      ],
      bassClef: 'bass' as const,
    });

    const layout = buildPrintLayoutItems(
      [restBar(0), restBar(1), restBar(2), restBar(3), ostinatoBar(4), ostinatoBar(5), ostinatoBar(6), ostinatoBar(7)],
      4
    );
    // 4 empty bars collapsed to 1 MultiMeasureRest + 4 ostinato bars = 5 layout items total
    expect(layout).toHaveLength(5);
    expect(layout[0].kind).toBe('multiRest');
    if (layout[0].kind === 'multiRest') expect(layout[0].count).toBe(4);
    // Item 1 = first ostinato bar (full notes); Item 2 & 3 = in-system repeats -> Simile; Item 4 = idx 4 (bar 1 of system 2!) -> NEVER simile!
    expect(layout[1].kind === 'measure' && !layout[1].bassSimile).toBe(true);
    expect(layout[2].kind === 'measure' && layout[2].bassSimile).toBe(true);
    expect(layout[3].kind === 'measure' && layout[3].bassSimile).toBe(true);
    expect(layout[4].kind === 'measure' && !layout[4].bassSimile).toBe(true);
  });

  it('replays CC64 sustain pedals (including mid-pedal seeks & quick repedals) with sub-frame glissando scheduling and non-crushing register headroom', () => {
    // 1. MidiFileParser preserves exact 25ms syncopated repedal in rawPedalChanges while keeping merged pedalEvents for notation
    // 480 TPQN @ 120 BPM => 1 tick = 500/480 ms (~1.0417ms). 24 ticks = 25ms quick repedal!
    const bytes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64,
      0x00, 0x00, 0x00, 0x06,
      0x00, 0x00,
      0x00, 0x01,
      0x01, 0xe0, // 480 TPQN
      0x4d, 0x54, 0x72, 0x6b,
      0x00, 0x00, 0x00, 0x1e, // length 30
      0x00, 0xb0, 0x40, 0x7f, // tick 0: CC64 DOWN
      0x00, 0x90, 0x3c, 0x64, // tick 0: C4 ON
      0x83, 0x60, 0xb0, 0x40, 0x00, // tick 480 (500ms): CC64 UP
      0x18, 0xb0, 0x40, 0x7f, // tick 504 (525ms, 25ms gap): CC64 DOWN
      0x83, 0x60, 0x80, 0x3c, 0x00, // tick 984 (1025ms): C4 OFF
      0x00, 0xb0, 0x40, 0x00, // tick 984: CC64 UP
      0x00, 0xff, 0x2f, 0x00,
    ]);
    const parsed = parseMidiFile(bytes.buffer, 'repedal.mid');
    // Notation merges <90ms gap into 1 clean Ped. bracket, while rawPedalChanges preserves all 4 transitions!
    expect(parsed.pedalEvents).toHaveLength(1);
    expect(parsed.rawPedalChanges).toHaveLength(4);
    expect(parsed.rawPedalChanges!.map((c) => c.down)).toEqual([true, false, true, false]);

    // 2. MidiPlayer replays sustain pedal, restores active sustain on mid-pedal seek, and schedules rapid glissando sub-frame offsets
    const engine = new MidiEngine();
    const player = new MidiPlayer(engine);
    const noteOnLog: { note: number; delaySec: number }[] = [];
    const sustainLog: { down: boolean; delaySec: number }[] = [];

    engine.onNoteOn((note, _vel, _ts, _src, delaySec = 0) => {
      noteOnLog.push({ note, delaySec });
    });
    engine.onSustain((pressed, _ts, _src, delaySec = 0) => {
      sustainLog.push({ down: pressed, delaySec });
    });

    const glissSong: ParsedMidiFile = {
      name: 'gliss-test.mid',
      durationMs: 2500,
      bpm: 120,
      timeSignature: [4, 4],
      tracks: 2,
      rawPedalChanges: [
        { timeMs: 100, down: true },
        { timeMs: 1200, down: false },
      ],
      notes: [
        // Held bass note + rapid 8ms descending high glissando inside one 32ms frame (1000..1032ms)
        { note: 34, velocity: 104, startTimeMs: 120, durationMs: 50, channel: 0, track: 1 },
        { note: 102, velocity: 108, startTimeMs: 1004, durationMs: 120, channel: 0, track: 0 },
        { note: 99, velocity: 105, startTimeMs: 1012, durationMs: 120, channel: 0, track: 0 },
        { note: 95, velocity: 100, startTimeMs: 1020, durationMs: 120, channel: 0, track: 0 },
        { note: 92, velocity: 96, startTimeMs: 1028, durationMs: 120, channel: 0, track: 0 },
      ],
    };

    player.loadSong(glissSong);
    // Seek directly into the sustained glissando at 1000ms (after pedal-down at 100ms!)
    player.seek(1000);
    player.play();
    // Sustain pedal MUST engage immediately because 1000ms is inside [100ms..1200ms]
    expect(engine.sustainPedal).toBe(true);
    expect(sustainLog[0]?.down).toBe(true);

    // Advance one 32ms frame covering all 4 rapid glissando notes (1004, 1012, 1020, 1028ms)
    const t0 = performance.now();
    (player as unknown as { lastTickPerfMs: number }).lastTickPerfMs = t0;
    player.tick(t0 + 32);

    expect(noteOnLog.map((e) => e.note)).toEqual([102, 99, 95, 92]);
    // Sub-frame delays preserve exact 8ms spacing instead of clumping to 0ms!
    expect(noteOnLog[0].delaySec).toBeCloseTo(0.004, 3);
    expect(noteOnLog[1].delaySec).toBeCloseTo(0.012, 3);
    expect(noteOnLog[2].delaySec).toBeCloseTo(0.020, 3);
    expect(noteOnLog[3].delaySec).toBeCloseTo(0.028, 3);

    // Pause releases sustain cleanly so pedal never sticks
    player.pause();
    expect(engine.sustainPedal).toBe(false);

    // 3. Acoustic string decay & register-aware headroom keep sustained glissandos full & luminous
    const freshBass = computeVoiceAcousticWeight(34, 108, false, 0);
    const agedBass = computeVoiceAcousticWeight(34, 108, false, 1.5);
    const agedTreble = computeVoiceAcousticWeight(96, 108, false, 0.5);
    expect(agedBass).toBeLessThan(freshBass * 0.5);
    expect(agedTreble).toBeLessThan(0.04);

    // Simulate 25 ringing glissando & bass voices under sustain: upper-register notes stay strong (>= 0.60)
    const ringingVoices = [
      { note: 34, velocity: 105, released: false, startedAt: 0.0 },
      { note: 46, velocity: 102, released: false, startedAt: 0.1 },
      { note: 53, velocity: 95, released: false, startedAt: 0.2 },
      ...Array.from({ length: 22 }, (_, i) => ({
        note: 72 + i,
        velocity: 95,
        released: false,
        startedAt: 0.4 + i * 0.02,
      })),
    ];
    const glissScaleHigh = computeRegisterPolyphonyScale(94, ringingVoices, 0, 1.1);
    const glissScaleMid = computeRegisterPolyphonyScale(75, ringingVoices, 0, 1.1);
    expect(glissScaleHigh).toBeGreaterThanOrEqual(0.65);
    // Smooth octave transition (no sudden 6dB cliff around E5/D#5!)
    expect(Math.abs(glissScaleHigh - glissScaleMid)).toBeLessThan(0.2);
    expect(computeTreblePresenceBoost(102)).toBeGreaterThan(1.25);
    expect(computeTreblePresenceBoost(60)).toBe(1.0);

    // 4. Dead MP3 encoder padding / leading silence trimming removes 12–30ms latency per keystroke
    //    while preserving a 1.0ms zero-click pre-roll before hammer onset
    const sr = 48000;
    const padded = new Float32Array(sr);
    const padSamples = Math.round(sr * 0.025); // 25ms LAME MP3 silence padding
    for (let i = padSamples; i < sr; i++) {
      const t = (i - padSamples) / sr;
      padded[i] = Math.sin(t * 2 * Math.PI * 440) * Math.exp(-t / 0.3) * 0.5;
    }
    const trimRes = masterDecodedSampleChannels([padded], sr, 69);
    expect(trimRes.trimOffsetSec).toBeGreaterThan(0.022);
    expect(trimRes.trimOffsetSec).toBeLessThan(0.025);
  });

  it('prevents engraving clutter (no chorus Tenuto spam, no LH bass-chord/mid-beam Grace Notes) and computes collision-free Dynamic/8va/Hairpin geometry', () => {
    // 1) Uniformly loud chorus chords (vel 94 across all 4 beats) MUST NOT spam Tenuto (`-`) on every chord!
    const chorusNotes: ParsedMidiFile['notes'] = [];
    for (let beat = 0; beat < 4; beat++) {
      const t = beat * 500;
      for (const p of [69, 72, 76]) {
        chorusNotes.push({ note: p, velocity: 94, startTimeMs: t, durationMs: 470, channel: 0, track: 1 });
      }
      // LH 3-note bass chord with a 45ms slightly early bass thumb -> MUST NOT attach a colliding LH grace note!
      chorusNotes.push({ note: 45, velocity: 82, startTimeMs: t, durationMs: 460, channel: 0, track: 0 });
      chorusNotes.push({ note: 52, velocity: 84, startTimeMs: t + 45, durationMs: 420, channel: 0, track: 0 });
      chorusNotes.push({ note: 57, velocity: 84, startTimeMs: t + 45, durationMs: 420, channel: 0, track: 0 });
    }
    const chorusBar = quantizeMidiToMeasures(
      { ...makeSong(chorusNotes, [4, 4], 120, 2000), tracks: 2 },
      120
    )[0];
    expect(chorusBar.treble.filter((e) => e.tenuto).length).toBeLessThanOrEqual(1);
    expect(chorusBar.bass.some((e) => e.graceNotes && e.graceNotes.length > 0)).toBe(false);

    // 2) Mid-beam 16th + dotted-8th in the same beat MUST NEVER attach a grace note wedged inside the beam!
    const midBeamNotes: ParsedMidiFile['notes'] = [
      { note: 52, velocity: 84, startTimeMs: 0, durationMs: 120, channel: 0, track: 0 }, // Beat 1: 16th
      { note: 54, velocity: 62, startTimeMs: 95, durationMs: 30, channel: 0, track: 0 }, // Flick before 2nd beamed note
      { note: 55, velocity: 88, startTimeMs: 125, durationMs: 360, channel: 0, track: 0 }, // Beat 1.25: 8d beamed to 16th
      { note: 52, velocity: 82, startTimeMs: 500, durationMs: 480, channel: 0, track: 0 },
    ];
    const midBeamBar = quantizeMidiToMeasures(makeSong(midBeamNotes, [4, 4], 120, 2000), 120)[0];
    const beamedGraces = midBeamBar.bass.filter(
      (e) => !e.isRest && e.slotCount <= 6 && e.graceNotes && e.graceNotes.length > 0
    );
    expect(beamedGraces).toHaveLength(0);

    // 3) Cross-bar tied Bass chord (E3/F3 carrying into a deep Bass bar) MUST NOT toggle 8vb mid-tie
    //    and launch E3/F3 up +12 semitones into E4/F4 (2-3 ledger lines stabbing into Treble!)
    const tiedCarryBass: ParsedMidiFile['notes'] = [
      { note: 48, velocity: 82, startTimeMs: 0, durationMs: 1400, channel: 0, track: 0 },
      { note: 52, velocity: 82, startTimeMs: 1500, durationMs: 1200, channel: 0, track: 0 }, // E3 tied across barline into Bar 2!
      { note: 53, velocity: 82, startTimeMs: 1500, durationMs: 1200, channel: 0, track: 0 }, // F3 tied across barline into Bar 2!
      { note: 34, velocity: 90, startTimeMs: 3000, durationMs: 900, channel: 0, track: 0 }, // Bb1 deep bass
      { note: 46, velocity: 88, startTimeMs: 3000, durationMs: 900, channel: 0, track: 0 }, // Bb2
    ];
    const tiedCarryBars = quantizeMidiToMeasures(makeSong(tiedCarryBass, [4, 4], 120, 4000), 120);
    expect(tiedCarryBars[1].bassOctaveShift).toBe(0);
    expect(tiedCarryBars[1].bass.flatMap((e) => (e.isRest ? [] : e.keys))).not.toContain('f/4');

    // 4) Slightly overlapped quarter-note chords MUST NOT trigger fake 2-voice split with dangling Beat-1 rest!
    const fakeV2Notes: ParsedMidiFile['notes'] = [
      { note: 64, velocity: 85, startTimeMs: 0, durationMs: 620, channel: 0, track: 1 }, // E4 held 1.24 beats (human legato)
      { note: 60, velocity: 80, startTimeMs: 500, durationMs: 420, channel: 0, track: 1 }, // C4 Beat 2
      { note: 65, velocity: 86, startTimeMs: 500, durationMs: 460, channel: 0, track: 1 }, // F4 Beat 2
      { note: 60, velocity: 80, startTimeMs: 1000, durationMs: 440, channel: 0, track: 1 }, // C4 Beat 3
      { note: 67, velocity: 86, startTimeMs: 1000, durationMs: 460, channel: 0, track: 1 }, // G4 Beat 3
      { note: 48, velocity: 80, startTimeMs: 0, durationMs: 1400, channel: 0, track: 0 },
    ];
    const fakeV2Bar = quantizeMidiToMeasures(
      { ...makeSong(fakeV2Notes, [3, 4], 120, 1500), tracks: 2 },
      120
    )[0];
    expect(fakeV2Bar.trebleVoice2).toBeUndefined();

    // 5) Collision-free engraving coordinates on concert-piano 84px Grand Staff (Treble 114..154, Bass 238..278):
    const trebleStave = new Stave(20, 74, 260);
    const bassStave = new Stave(20, 198, 260);
    expect(bassStave.getYForLine(0) - trebleStave.getYForLine(4)).toBe(84);

    // 5a) Low Treble chord (F3/A3/C4) tied to Beat 3 + double barline at start ->
    //     `pp` clears double barline AND clears BOTH the low F3 chord AND its horizontal tie arc!
    const lowTrebleChord = new StaveNote({ clef: 'treble', keys: ['f/3', 'a/3', 'c/4'], duration: 'h', stemDirection: 1 });
    const highTrebleStemUp = new StaveNote({ clef: 'treble', keys: ['c/5', 'g/5', 'c/6'], duration: 'h', stemDirection: 1 });
    const lowBassAnchor = new StaveNote({ clef: 'bass', keys: ['f/2'], duration: 'h', stemDirection: 1 });
    const tallBassUp = new StaveNote({ clef: 'bass', keys: ['f/2', 'c/3', 'a/3'], duration: 'h', stemDirection: 1 });
    lowTrebleChord.setStave(trebleStave);
    highTrebleStemUp.setStave(trebleStave);
    lowBassAnchor.setStave(bassStave);
    tallBassUp.setStave(bassStave);
    const tv = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([lowTrebleChord, highTrebleStemUp]);
    const bv = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([lowBassAnchor, tallBassUp]);
    new Formatter().joinVoices([tv]).joinVoices([bv]).format([tv, bv], 210);

    const dynPos = computeSafeDynamicPosition({
      dynamicMark: 'pp',
      measureX: 20,
      measureWidth: 260,
      trebleStave,
      bassStave,
      trebleEvents: [
        { keys: ['f/3', 'a/3', 'c/4'], accidentals: [null, null, null], duration: 'h', isRest: false, startSlot: 0, slotCount: 16, tieToNext: true },
        { keys: ['c/5', 'g/5', 'c/6'], accidentals: [null, null, null], duration: 'h', isRest: false, startSlot: 16, slotCount: 16 },
      ],
      trebleNotes: [lowTrebleChord, highTrebleStemUp],
      bassEvents: [
        { keys: ['f/2'], accidentals: [null], duration: 'h', isRest: false, startSlot: 0, slotCount: 16 },
        { keys: ['f/2', 'c/3', 'a/3'], accidentals: [null, null, null], duration: 'h', isRest: false, startSlot: 16, slotCount: 16 },
      ],
      bassNotes: [lowBassAnchor, tallBassUp],
      isMelodyOnly: false,
      hasDoubleBarAtStart: true,
    });
    const lowChordBounds = measureNoteInkBounds(lowTrebleChord)!;
    expect(dynPos.x).toBeGreaterThanOrEqual(38); // Strictly clear of left double barline at x=20!
    expect(dynPos.y - 14).toBeGreaterThanOrEqual(lowChordBounds.bottomY + 6); // Clears BOTH low F3 chord & its tie arc!
    expect(dynPos.y + 4).toBeLessThanOrEqual(bassStave.getYForLine(0)); // Bottom of `pp` strictly clears Bass staff!

    // 5b) High 8va chord with tall upward Voice-1 stem -> `8va` baseline clears strictly ABOVE highest stem tip!
    const highStemBounds = measureNoteInkBounds(highTrebleStemUp)!;
    const oct8vaY = computeSafeOctaveBracketBaselineY(
      [lowTrebleChord, highTrebleStemUp],
      trebleStave,
      'top',
      { minY: 48, maxY: 96 }
    );
    expect(oct8vaY).toBeLessThanOrEqual(highStemBounds.topY - 8);

    // 5c) Hairpin across a bar with dynamic & tall upward Bass stem clears BOTH dynamic & Bass stem!
    const hpLayout = computeSafeHairpinLayout({
      firstNote: lowBassAnchor,
      lastNote: tallBassUp,
      trebleStave,
      bassStave,
      allTrebleNotes: [lowTrebleChord, highTrebleStemUp],
      allBassNotes: [lowBassAnchor, tallBassUp],
      dynamicBox: dynPos,
      isMelodyOnly: false,
    });
    if (hpLayout) {
      expect(hpLayout.leftOffset).toBeGreaterThanOrEqual(20); // Starts strictly right of `pp`!
      expect(hpLayout.baselineY + hpLayout.height * 0.5).toBeLessThanOrEqual(bassStave.getYForLine(0));
    }
  });

  it('enforces Gardner Read Ch. 8 & 9 engraving rules (whole-note ties, cross-bar tied accidentals, system-break repeat & cautionary natural)', () => {
    // 1) Read Ch. 8 Ex. 8-4 (p. 111): Whole notes below middle line (3) curve DOWN (+1), on/above curve UP (-1)
    const lowWhole = new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'w' });
    const midWhole = new StaveNote({ clef: 'treble', keys: ['b/4'], duration: 'w' });
    const highWhole = new StaveNote({ clef: 'treble', keys: ['d/5'], duration: 'w' });
    expect(computeWholeNoteTieDirection(lowWhole)).toBe(1);
    expect(computeWholeNoteTieDirection(midWhole)).toBe(-1);
    expect(computeWholeNoteTieDirection(highWhole)).toBe(-1);

    // 2) Read Ch. 9 Ex. 9-14 & 9-15 (p. 131): Within same system, suppress duplicate `#` on tied F#4,
    //    AND insert cautionary (♮) when a subsequent note in the same bar returns to F natural!
    const prevEvents = [
      { keys: ['f#/4'], accidentals: ['#'], duration: 'h' as const, isRest: false, startSlot: 16, slotCount: 16, tieToNext: true },
    ];
    const curEvents = [
      { keys: ['f#/4'], accidentals: ['#'], duration: 'q' as const, isRest: false, startSlot: 0, slotCount: 8, tieFromPrev: true },
      { keys: ['f/4'], accidentals: [null], duration: 'q' as const, isRest: false, startSlot: 8, slotCount: 8 },
    ];
    const snTied = new StaveNote({ clef: 'treble', keys: ['f#/4'], duration: 'q' });
    const snReturnNat = new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'q' });
    const voice = new Voice({ numBeats: 2, beatValue: 4 }).setStrict(false).addTickables([snTied, snReturnNat]);
    Accidental.applyAccidentals([voice], 'C');
    // Before enforcement: VexFlow put `#` on snTied and `n` on snReturnNat (actually let's also test C major where snReturnNat has no acc if stripped)
    // Simulate bar where snReturnNat initially had no accidental (like returning to key-signature pitch)
    snReturnNat.getModifiers().length = 0;
    enforceCrossBarTiedAccidentals(prevEvents, curEvents, [snTied, snReturnNat], { isSystemStart: false });
    expect(snTied.getModifiers().filter((m) => m.getCategory() === Accidental.CATEGORY)).toHaveLength(0);
    const cautionAccs = snReturnNat.getModifiers().filter((m) => m.getCategory() === Accidental.CATEGORY) as Accidental[];
    expect(cautionAccs).toHaveLength(1);
    expect(cautionAccs[0].type).toBe('n');

    // 3) Read Ch. 9 Ex. 9-15 (p. 131) & Ex. 9-17 (p. 132): At new system start OR 8va shift, KEEP the accidental!
    const snSysBreak = new StaveNote({ clef: 'treble', keys: ['f#/4'], duration: 'q' });
    const vBreak = new Voice({ numBeats: 1, beatValue: 4 }).setStrict(false).addTickables([snSysBreak]);
    Accidental.applyAccidentals([vBreak], 'C');
    enforceCrossBarTiedAccidentals(prevEvents, [curEvents[0]], [snSysBreak], { isSystemStart: true });
    expect(snSysBreak.getModifiers().filter((m) => m.getCategory() === Accidental.CATEGORY)).toHaveLength(1);

    // 4) Complete Gardner Read 26-chapter curriculum integrity check
    expect(GARDNER_READ_MODULES).toHaveLength(6);
    expect(ALL_GARDNER_READ_LESSONS.length).toBeGreaterThanOrEqual(11);
    const uniqueFigures = new Set(ALL_GARDNER_READ_LESSONS.map((l) => l.figureId).filter(Boolean));
    expect(uniqueFigures.size).toBe(10);

    // 5) Multi-page hash router integrity
    expect(parsePageFromHash('')).toBe('play');
    expect(parsePageFromHash('#/')).toBe('play');
    expect(parsePageFromHash('#/library')).toBe('library');
    expect(parsePageFromHash('#/practice')).toBe('practice');
    expect(parsePageFromHash('#/notation')).toBe('notation');
    expect(parsePageFromHash('#/studio')).toBe('studio');
    expect(parsePageFromHash('#/unknown')).toBe('play');
    expect(pageToHash('play')).toBe('#/');
    expect(pageToHash('notation')).toBe('#/notation');
  });

  it('synthesizes zero-DC stereo Concert Hall IRs, equal-power dual-layer velocity crossfades, and sympathetic string harmonics', () => {
    // 1. All 4 Acoustic Spaces produce decorrelated stereo IRs with zero DC & L2-calibrated energy
    for (const space of Object.keys(ACOUSTIC_SPACES) as Array<keyof typeof ACOUSTIC_SPACES>) {
      const ir = synthesizeStereoHallIR(48000, space);
      expect(ir.length).toBeGreaterThan(48000);
      let meanL = 0;
      let meanR = 0;
      let sumSq = 0;
      let diffEnergy = 0;
      let nonFinite = 0;
      for (let i = 0; i < ir.length; i++) {
        const l = ir.left[i];
        const r = ir.right[i];
        if (!Number.isFinite(l) || !Number.isFinite(r)) nonFinite++;
        meanL += l;
        meanR += r;
        sumSq += l * l + r * r;
        const d = l - r;
        diffEnergy += d * d;
      }
      expect(nonFinite).toBe(0);
      meanL /= ir.length;
      meanR /= ir.length;
      const l2Norm = Math.sqrt(sumSq * 0.5);
      expect(Math.abs(meanL)).toBeLessThan(1e-4);
      expect(Math.abs(meanR)).toBeLessThan(1e-4);
      expect(l2Norm).toBeGreaterThan(0.68);
      expect(l2Norm).toBeLessThan(0.76);
      // Stereo decorrelation: Left & Right tails must genuinely differ
      expect(diffEnergy).toBeGreaterThan(sumSq * 0.25);
    }

    // 2. Dual-Layer Equal-Power Velocity Crossfading strictly conserves energy (g1^2 + g2^2 === 1)
    const layers = [
      { maxVel: 34, targetVel: 20, map: new Map([[60, 'v3']]) },
      { maxVel: 84, targetVel: 74, map: new Map([[60, 'v9']]) },
      { maxVel: 127, targetVel: 122, map: new Map([[60, 'v16']]) },
    ];
    const midBlend = selectDualVelocityLayers(47, layers)!;
    expect(midBlend.isMultiLayer).toBe(true);
    expect(midBlend.secondary).not.toBeNull();
    const powerSum =
      midBlend.primary.gain * midBlend.primary.gain +
      midBlend.secondary!.gain * midBlend.secondary!.gain;
    expect(powerSum).toBeCloseTo(1.0, 5);

    // Snapping near an exact velocity center avoids redundant dual voice
    const exactCenter = selectDualVelocityLayers(74, layers)!;
    expect(exactCenter.secondary).toBeNull();
    expect(exactCenter.primary.gain).toBe(1.0);

    // 3. Sympathetic string resonance excites octave/12th harmonics when open strings or sustain active
    const sympOpen = computeSympatheticHarmonics(48, [60, 67], false, 96);
    expect(sympOpen.length).toBeGreaterThanOrEqual(2);
    const sympPedal = computeSympatheticHarmonics(48, [], true, 96);
    expect(sympPedal.length).toBeGreaterThanOrEqual(2);

    // 4. Warm Studio Soft-Clipper stays strictly below ±0.95 ceiling (0.00% hard clipping)
    const clip = createWarmStudioClipCurve(0.84, 0.95, PIANO_VOICINGS.studio_ballad.warmDrive);
    expect(Math.max(...Array.from(clip))).toBeLessThanOrEqual(0.951);
    expect(Math.min(...Array.from(clip))).toBeGreaterThanOrEqual(-0.951);

    // 5. Humanized playback velocities tame erratic AI dropoffs (e.g. 106 -> 28 -> 98)
    //    while preserving genuine macro verse-vs-chorus dynamics and keeping notes audible (>= 40)
    const erraticAiNotes = [
      // Quiet intro phrase (natural p/mp ~48-56) with an erratic drop to 20
      ...[52, 54, 20, 50, 56, 48, 52, 50].map((v, i) => ({
        note: 64 + (i % 4),
        velocity: v,
        startTimeMs: i * 180,
        durationMs: 170,
        channel: 0,
        track: 1,
      })),
      // Expressive ballad phrase with severe AI jumpiness (106 -> 28 -> 98 -> 30 -> 92)
      ...[106, 28, 98, 30, 92, 95, 32, 90].map((v, i) => ({
        note: 69 + (i % 4),
        velocity: v,
        startTimeMs: 3000 + i * 150,
        durationMs: 140,
        channel: 0,
        track: 1,
      })),
    ];
    const aiStats = computeSongVelocityStats(erraticAiNotes);
    // Already-wide 76-spread AI song must NOT be double-expanded!
    expect(aiStats.needsCalibration).toBe(false);
    const smoothVels = buildHumanizedPlaybackVelocities(erraticAiNotes, aiStats);
    // Zero disappearing notes!
    expect(Math.min(...Array.from(smoothVels))).toBeGreaterThanOrEqual(42);
    // Erratic 28 drop between 106 & 98 is lifted smoothly into phrase contour (> 55), never vanishing
    expect(smoothVels[9]).toBeGreaterThanOrEqual(55);
    // Genuine macro contrast preserved: loud chorus avg > quiet intro avg by >= 20 velocity!
    const introAvg = (smoothVels[0] + smoothVels[1] + smoothVels[3] + smoothVels[4]) / 4;
    const chorusAvg = (smoothVels[8] + smoothVels[10] + smoothVels[12] + smoothVels[13]) / 4;
    expect(chorusAvg - introAvg).toBeGreaterThanOrEqual(20);
  });

  it('preserves uneven sustained quiet ballad chords (no fake grace note) and sequential 32nd pickups (no fake minor-2nd chord smash)', () => {
    // Real-world regression from ลมหนาว Bar 52 -> Bar 53 (81.63 BPM, quarterMs = 735ms):
    // 1) Beat 2.5 (Gm9): Bb3 (vel=33, dur=1501ms) struck 15ms before F4 (vel=31, dur=1579ms) under sustain pedal.
    //    MUST stay a sustained chord [bb/3, f/4], NEVER eat Bb3 as a slashed grace note!
    // 2) Beat 4.67 -> 4.78: sequential pickup A3 (113ms) followed 86ms later by Bb3 (86ms) into Bar 2 downbeat A3.
    //    MUST engrave sequentially as 30:32 [a/3] + 31:32 [bb/3] (beamed with 24:8d), NEVER smash into a fake [a/3, bb/3] chord!
    const qMs = 735; // 81.63 BPM
    const balladSong: ParsedMidiFile = {
      name: 'lom-nao-bar52-regression.mid',
      durationMs: qMs * 8,
      tracks: 2,
      bpm: 60000 / qMs,
      timeSignature: [4, 4],
      pedalEvents: [{ startTimeMs: 1150, endTimeMs: 2860 }],
      notes: [
        // Beat 1: Gm11/Bb
        { note: 65, velocity: 35, startTimeMs: 0, durationMs: 251, startBeat: 0.0, durationBeats: 251 / qMs, channel: 0, track: 0 },
        { note: 60, velocity: 37, startTimeMs: 13, durationMs: 100, startBeat: 13 / qMs, durationBeats: 100 / qMs, channel: 0, track: 0 },
        { note: 55, velocity: 28, startTimeMs: 19, durationMs: 466, startBeat: 19 / qMs, durationBeats: 466 / qMs, channel: 0, track: 1 },
        { note: 46, velocity: 42, startTimeMs: 31, durationMs: 449, startBeat: 31 / qMs, durationBeats: 449 / qMs, channel: 0, track: 1 },
        { note: 62, velocity: 53, startTimeMs: 116, durationMs: 371, startBeat: 0.11, durationBeats: 371 / qMs, channel: 0, track: 0 },
        // Beat 1.75: short chord
        { note: 45, velocity: 35, startTimeMs: 563, durationMs: 67, startBeat: 0.72, durationBeats: 67 / qMs, channel: 0, track: 1 },
        { note: 55, velocity: 26, startTimeMs: 574, durationMs: 67, startBeat: 0.74, durationBeats: 67 / qMs, channel: 0, track: 1 },
        { note: 65, velocity: 39, startTimeMs: 575, durationMs: 72, startBeat: 0.74, durationBeats: 72 / qMs, channel: 0, track: 0 },
        { note: 60, velocity: 36, startTimeMs: 578, durationMs: 47, startBeat: 0.74, durationBeats: 47 / qMs, channel: 0, track: 0 },
        // Beat 2.5: Gm9 (Bb3 struck 15ms before F4, BOTH held ~1.5s!)
        { note: 58, velocity: 33, startTimeMs: 1191, durationMs: 1501, startBeat: 1.57, durationBeats: 1501 / qMs, channel: 0, track: 0 },
        { note: 65, velocity: 31, startTimeMs: 1206, durationMs: 1579, startBeat: 1.60, durationBeats: 1579 / qMs, channel: 0, track: 0 },
        { note: 55, velocity: 27, startTimeMs: 1209, durationMs: 1528, startBeat: 1.60, durationBeats: 1528 / qMs, channel: 0, track: 1 },
        { note: 43, velocity: 24, startTimeMs: 1223, durationMs: 1700, startBeat: 1.62, durationBeats: 1700 / qMs, channel: 0, track: 1 },
        // Beat 4.67 -> 4.78: sequential pickup A3 (113ms) -> Bb3 (86ms), 86ms apart!
        { note: 57, velocity: 49, startTimeMs: 2728, durationMs: 113, startBeat: 3.67, durationBeats: 113 / qMs, channel: 0, track: 0 },
        { note: 58, velocity: 60, startTimeMs: 2814, durationMs: 86, startBeat: 3.78, durationBeats: 86 / qMs, channel: 0, track: 0 },
        // Bar 2 Beat 1: F major resolution
        { note: 53, velocity: 39, startTimeMs: 2945, durationMs: 2500, startBeat: 3.96, durationBeats: 3.5, channel: 0, track: 1 },
        { note: 57, velocity: 40, startTimeMs: 2948, durationMs: 1461, startBeat: 3.97, durationBeats: 2.0, channel: 0, track: 0 },
        { note: 41, velocity: 37, startTimeMs: 2962, durationMs: 2500, startBeat: 3.99, durationBeats: 3.5, channel: 0, track: 1 },
        { note: 48, velocity: 31, startTimeMs: 2964, durationMs: 1465, startBeat: 3.99, durationBeats: 2.0, channel: 0, track: 1 },
      ],
    };

    const bars = quantizeMidiToMeasures(balladSong, balladSong.bpm, true, 'F');
    const bar1Treble = bars[0].treble;

    // 1) Beat 2.5 Gm9 MUST be a sustained chord [bb/3, f/4] with ZERO fake grace note!
    const gm9Start = bar1Treble.find((e) => !e.isRest && e.startSlot === 12);
    expect(gm9Start).toBeDefined();
    expect(gm9Start!.graceNotes).toBeUndefined();
    expect(gm9Start!.keys).toEqual(['bb/3', 'f/4']);

    const gm9Beat4 = bar1Treble.find((e) => !e.isRest && e.startSlot === 24);
    expect(gm9Beat4).toBeDefined();
    expect(gm9Beat4!.duration).toBe('8d');
    expect(gm9Beat4!.keys).toEqual(['bb/3', 'f/4']);

    // 2) Sequential A3 -> Bb3 pickup MUST engrave as two distinct 32nd notes (30:32 [a/3], 31:32 [bb/3]),
    //    NEVER smashed together into a fake simultaneous minor-2nd chord!
    const pickupA = bar1Treble.find((e) => !e.isRest && e.startSlot === 30);
    const pickupBb = bar1Treble.find((e) => !e.isRest && e.startSlot === 31);
    expect(pickupA).toMatchObject({ startSlot: 30, duration: '32', keys: ['a/3'] });
    expect(pickupBb).toMatchObject({ startSlot: 31, duration: '32', keys: ['bb/3'] });

    // 3) Measure slot total stays exact (32 slots = 4/4)
    const totalSlots = bar1Treble.reduce((sum, e) => sum + e.slotCount, 0);
    expect(totalSlots).toBe(32);
  });

  it('engraves rapid 64th-note rubato cadenzas with zero fake chords, respects sustain-pedal Bass durations (no fake staccato/32nd blips), and exports 64th MusicXML', () => {
    // Real-world regression from ข้างๆ หัวใจ Bar 5 (40.82 BPM rubato cadenza, quarterMs = 1470ms):
    // 1) Beat 1 arpeggio E5 -> A5 -> E6 -> F#6 (must NOT vanish E5/A5 into stripped grace notes or chop 606ms F#6 into 32+32r!)
    // 2) Beat 2.5..4.0 rapid 22-note descending single-note cascade (~70-119ms/note = 64th notes @ 40.8 BPM):
    //    MUST upgrade to 64th-note sub-grid with ZERO fake dissonant chords!
    // 3) Bass under Ped.: G#3 (374ms), C4 (490ms), G1+G2 (178ms caught by Ped.), [G3,B3,D4] (343ms under Ped.),
    //    and Beat 4 walkdown G3 -> F#3 -> E3 (must resolve as 16 + 16 + 8 with ZERO fake staccato and ZERO 32nd bass blips!)
    const qMs = 1470; // 40.82 BPM
    const cadenzaSong: ParsedMidiFile = {
      name: 'khang-khang-bar5-regression.mid',
      durationMs: qMs * 4 + 200,
      tracks: 2,
      bpm: 60000 / qMs,
      timeSignature: [4, 4],
      pedalEvents: [
        { startTimeMs: 260, endTimeMs: 937 },
        { startTimeMs: 1170, endTimeMs: 2006 },
        { startTimeMs: 2089, endTimeMs: 5874 },
      ],
      notes: [
        // Beat 1: Bass G#3 + Treble ascending arpeggio E5 -> F#4 -> A5 -> E6 -> F#6
        { note: 56, velocity: 42, startTimeMs: 0, durationMs: 374, startBeat: 0.0, durationBeats: 374 / qMs, channel: 0, track: 1 },
        { note: 76, velocity: 55, startTimeMs: 52, durationMs: 150, startBeat: 0.04, durationBeats: 150 / qMs, channel: 0, track: 0 },
        { note: 66, velocity: 35, startTimeMs: 95, durationMs: 340, startBeat: 0.06, durationBeats: 340 / qMs, channel: 0, track: 1 },
        { note: 81, velocity: 52, startTimeMs: 126, durationMs: 98, startBeat: 0.09, durationBeats: 98 / qMs, channel: 0, track: 0 },
        { note: 88, velocity: 66, startTimeMs: 193, durationMs: 334, startBeat: 0.13, durationBeats: 334 / qMs, channel: 0, track: 0 },
        { note: 90, velocity: 64, startTimeMs: 502, durationMs: 606, startBeat: 0.34, durationBeats: 606 / qMs, channel: 0, track: 0 },
        // Beat 1.5: Bass C4 + Treble G#4 -> [C5,D#5] -> A5 -> D#6
        { note: 60, velocity: 37, startTimeMs: 778, durationMs: 490, startBeat: 0.53, durationBeats: 490 / qMs, channel: 0, track: 1 },
        { note: 68, velocity: 33, startTimeMs: 833, durationMs: 346, startBeat: 0.57, durationBeats: 346 / qMs, channel: 0, track: 0 },
        { note: 72, velocity: 42, startTimeMs: 916, durationMs: 122, startBeat: 0.62, durationBeats: 122 / qMs, channel: 0, track: 0 },
        { note: 75, velocity: 46, startTimeMs: 919, durationMs: 141, startBeat: 0.62, durationBeats: 141 / qMs, channel: 0, track: 0 },
        { note: 81, velocity: 45, startTimeMs: 974, durationMs: 110, startBeat: 0.66, durationBeats: 110 / qMs, channel: 0, track: 0 },
        { note: 87, velocity: 71, startTimeMs: 1047, durationMs: 478, startBeat: 0.71, durationBeats: 478 / qMs, channel: 0, track: 0 },
        // Beat 2: C#6 -> B5 + Bass G1/G2 -> A5 -> 22-note 64th descending cascade
        { note: 85, velocity: 41, startTimeMs: 1482, durationMs: 484, startBeat: 1.01, durationBeats: 484 / qMs, channel: 0, track: 0 },
        { note: 43, velocity: 45, startTimeMs: 1972, durationMs: 159, startBeat: 1.34, durationBeats: 159 / qMs, channel: 0, track: 1 },
        { note: 31, velocity: 41, startTimeMs: 1975, durationMs: 178, startBeat: 1.34, durationBeats: 178 / qMs, channel: 0, track: 1 },
        { note: 83, velocity: 70, startTimeMs: 1975, durationMs: 156, startBeat: 1.34, durationBeats: 156 / qMs, channel: 0, track: 0 },
        { note: 81, velocity: 62, startTimeMs: 2125, durationMs: 98, startBeat: 1.45, durationBeats: 98 / qMs, channel: 0, track: 0 },
        ...[
          [2254, 1.53, 86, 79, 65],
          [2358, 1.60, 199, 78, 62],
          [2444, 1.66, 80, 76, 63],
          [2563, 1.74, 101, 74, 47],
          [2674, 1.82, 129, 76, 65],
          [2750, 1.87, 98, 74, 48],
          [2824, 1.92, 95, 73, 61],
          [2879, 1.96, 107, 71, 58],
          [2992, 2.04, 126, 69, 69],
          [3111, 2.12, 86, 71, 72],
          [3213, 2.19, 110, 69, 39],
          [3283, 2.23, 132, 67, 61],
          [3390, 2.31, 86, 69, 52],
          [3504, 2.38, 89, 67, 46],
          [3601, 2.45, 83, 66, 50],
          [3712, 2.52, 64, 64, 53],
          [3801, 2.59, 67, 62, 45],
          [3932, 2.68, 202, 61, 40],
          [4012, 2.73, 107, 62, 44],
          [4116, 2.80, 77, 64, 55],
          [4190, 2.85, 199, 62, 64],
          [4346, 2.96, 104, 59, 65],
        ].map(([t, b, dur, note, vel]) => ({
          note,
          velocity: vel,
          startTimeMs: t,
          durationMs: dur,
          startBeat: b,
          durationBeats: dur / qMs,
          channel: 0,
          track: 0,
        })),
        // Beat 3 Bass chord [G3, B3, D4] under Ped.
        { note: 55, velocity: 54, startTimeMs: 2925, durationMs: 110, startBeat: 1.99, durationBeats: 110 / qMs, channel: 0, track: 1 },
        { note: 59, velocity: 55, startTimeMs: 2925, durationMs: 343, startBeat: 1.99, durationBeats: 343 / qMs, channel: 0, track: 1 },
        { note: 62, velocity: 53, startTimeMs: 2937, durationMs: 303, startBeat: 2.00, durationBeats: 303 / qMs, channel: 0, track: 1 },
        // Beat 4 Treble A3 + Bass walkdown G3 -> F#3 -> E3
        { note: 57, velocity: 62, startTimeMs: 4471, durationMs: 141, startBeat: 3.04, durationBeats: 141 / qMs, channel: 0, track: 0 },
        { note: 55, velocity: 54, startTimeMs: 4649, durationMs: 242, startBeat: 3.16, durationBeats: 242 / qMs, channel: 0, track: 1 },
        { note: 54, velocity: 47, startTimeMs: 4900, durationMs: 364, startBeat: 3.33, durationBeats: 364 / qMs, channel: 0, track: 1 },
        { note: 52, velocity: 40, startTimeMs: 5268, durationMs: 668, startBeat: 3.58, durationBeats: 668 / qMs, channel: 0, track: 1 },
      ],
    };

    const bars = quantizeMidiToMeasures(cadenzaSong, cadenzaSong.bpm, false, 'B');
    const bar = bars[0];

    // 1) Exact 32-slot total in both Treble & Bass (exact 4/4 meter with 64th notes!)
    expect(bar.treble.reduce((s, e) => s + e.slotCount, 0)).toBeCloseTo(32, 6);
    expect(bar.bass.reduce((s, e) => s + e.slotCount, 0)).toBeCloseTo(32, 6);

    // 2) ZERO fake chords across the entire 22-note descending run (slots 12..23.5)!
    const runEvents = bar.treble.filter((e) => !e.isRest && e.startSlot >= 12 && e.startSlot < 24);
    expect(runEvents.length).toBeGreaterThanOrEqual(22);
    expect(runEvents.every((e) => e.keys.length === 1)).toBe(true);
    expect(runEvents.some((e) => e.duration === '64')).toBe(true);

    // 3) Beat 1 arpeggio preserved (e/5 and a/5 NOT vanished into stripped grace notes!)
    const beat1Keys = bar.treble.filter((e) => !e.isRest && e.startSlot < 4).flatMap((e) => e.keys);
    expect(beat1Keys).toContain('e/5');
    expect(beat1Keys).toContain('a/5');
    expect(beat1Keys).toContain('e/6');
    expect(beat1Keys).toContain('f#/6');

    // 4) Bass under Ped.: ZERO fake staccato dots, ZERO 32nd-note bass blips, clean 16+16+8 Beat 4 walkdown!
    expect(bar.bass.some((e) => e.staccato || e.staccatissimo)).toBe(false);
    expect(bar.bass.some((e) => e.duration === '32')).toBe(false);
    const bassBeat3 = bar.bass.find((e) => !e.isRest && e.startSlot === 16);
    expect(bassBeat3).toMatchObject({ duration: 'q', keys: ['g/3', 'b/3', 'd/4'] });
    const bassBeat4 = bar.bass.filter((e) => !e.isRest && e.startSlot >= 24);
    expect(bassBeat4.map((e) => `${e.startSlot}:${e.duration}`)).toEqual(['24:16', '26:16', '28:8']);

    // 5) MusicXML export cleanly emits <type>64th</type> with integer divisions
    const xml = exportScoreToMusicXml(cadenzaSong, bars, null);
    expect(xml).toContain('<type>64th</type>');
    expect(xml).toContain('<divisions>48</divisions>');
  });
});
