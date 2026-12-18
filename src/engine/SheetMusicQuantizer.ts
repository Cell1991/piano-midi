import { ParsedMidiFile, ParsedMidiNote, ParsedPedalEvent } from '../types/midi';
import { calibrateSongVelocity, computeSongVelocityStats } from './DynamicsEngine';
import {
  AnnotatedMidiNote,
  MeasureChord,
  QuantizedMeasure,
  QuantizedNotationEvent,
} from './quantizer/types';
import {
  WindowChordAnalysis,
  analyzeWindowChord,
  detectMeasureHairpin,
  velocityToDynamic,
} from './quantizer/dynamics';
import { preprocessOrnaments } from './quantizer/gestures';
import {
  beatToTimeMs,
  buildStaffEventsForMeasure,
  getEffectiveTimeSignature,
  splitStaffIntoPolyphonicVoices,
} from './quantizer/rhythm';

export type {
  QuantizedDuration,
  QuantizedGraceNote,
  QuantizedTupletInfo,
  QuantizedOrnamentType,
  MeasureHairpin,
  QuantizedNotationEvent,
  MeasureChord,
  QuantizedMeasure,
} from './quantizer/types';
export { midiToVexKey } from './quantizer/types';
export { getEffectiveTimeSignature } from './quantizer/rhythm';

function singleTrackNoteKey(n: ParsedMidiNote): string {
  return `${n.track}:${n.note}:${Math.round(n.startTimeMs)}:${Math.round(n.durationMs)}`;
}

/**
 * Cluster-aware dynamic hand splitter for single-track piano MIDI (when track-based RH/LH separation is unavailable).
 * Preserves unified LH accompaniment chords & broken chords (e.g. [C3, G3, C4, E4]) on the Bass staff
 * instead of rigidly slicing at A3 (MIDI 57), while keeping middle-register RH melodies/voices on Treble.
 */
function computeSingleTrackBassSet<T extends ParsedMidiNote>(
  notes: T[],
  localWindowMs: number
): Set<string> {
  const bassKeys = new Set<string>();
  const bassNotes = new Set<T>();
  for (const n of notes) {
    if (n.note < 57) {
      bassNotes.add(n);
      bassKeys.add(singleTrackNoteKey(n));
    }
  }
  if (bassNotes.size === 0) return bassKeys;

  const sortedMiddle = notes
    .filter((n) => n.note >= 57 && n.note <= 64)
    .sort((a, b) => a.note - b.note || a.startTimeMs - b.startTimeMs);

  for (const n of sortedMiddle) {
    let localBassAnchor = Infinity;
    let nearestLowerLhDist = Infinity;
    let nearestHigherRhDist = Infinity;
    let hasActiveHighRh = false;

    for (const other of notes) {
      if (other === n) continue;
      if (Math.abs(other.startTimeMs - n.startTimeMs) > localWindowMs) continue;
      if (bassNotes.has(other)) {
        if (other.note < 55 && other.note < localBassAnchor) {
          localBassAnchor = other.note;
        }
        if (other.note < n.note) {
          const d = n.note - other.note;
          if (d < nearestLowerLhDist) nearestLowerLhDist = d;
        }
      } else if (other.note >= 65 && other.note > n.note) {
        if (other.note >= 67) hasActiveHighRh = true;
        const d = other.note - n.note;
        if (d < nearestHigherRhDist) nearestHigherRhDist = d;
      }
    }

    if (!Number.isFinite(localBassAnchor)) continue;

    const withinOctaveOfAnchor = n.note <= localBassAnchor + 12;
    const smoothLhExtension = nearestLowerLhDist <= 7 && n.note <= localBassAnchor + 16;
    const clearGapFromRh =
      !Number.isFinite(nearestHigherRhDist) ||
      (nearestHigherRhDist >= 6 && nearestHigherRhDist > nearestLowerLhDist);

    if (
      (withinOctaveOfAnchor || smoothLhExtension) &&
      clearGapFromRh &&
      (hasActiveHighRh || !Number.isFinite(nearestHigherRhDist))
    ) {
      bassNotes.add(n);
      bassKeys.add(singleTrackNoteKey(n));
    }
  }

  return bassKeys;
}

/**
 * Quantizes a ParsedMidiFile into adaptive 32nd-note (เขบ็ตสามชั้น) precision Grand Staff measures
 * following classical music engraving rules (Behind Bars):
 * - 24-key true enharmonic spelling
 * - Adaptive per-eighth-note 32nd-note precision (captures 32nd runs & 16d+32 without jittering slow bars)
 * - Meter-exact simple (4/4, 3/4, 2/4) & compound (6/8, 9/8, 12/8) beat/rest/tie grouping
 * - Centered whole-bar rests, staccato 8th promotion, accents, arpeggios, glissandos
 * - Half-bar chord symbol detection with intro 2-note resolution
 */
export function quantizeMidiToMeasures(
  song: ParsedMidiFile,
  bpm = 120,
  preferFlats = false,
  keySpec?: string
): QuantizedMeasure[] {
  if (song.notes.length === 0) return [];

  const { slotsPerMeasure, isCompound } = getEffectiveTimeSignature(song, bpm);
  const quarterMs = 60000 / bpm;
  const sixteenthMs = quarterMs / 4;
  const beatsPerMeasure = slotsPerMeasure / 8; // 8 thirty-second slots = 1 quarter beat
  const useBeatTicks = song.notes.every(
    (n) => n.startBeat !== undefined && n.durationBeats !== undefined
  );
  const tempoChanges = useBeatTicks ? song.tempoChanges : undefined;
  const sortedPedalEvents: ParsedPedalEvent[] = song.pedalEvents
    ? [...song.pedalEvents].sort((a, b) => a.startTimeMs - b.startTimeMs)
    : [];

  const getBeat = (n: ParsedMidiNote): number =>
    useBeatTicks && n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
  const getEndBeat = (n: ParsedMidiNote): number =>
    useBeatTicks && n.startBeat !== undefined && n.durationBeats !== undefined
      ? n.startBeat + n.durationBeats
      : (n.startTimeMs + n.durationMs) / quarterMs;

  const maxNoteEndBeat = song.notes.reduce((mx, n) => Math.max(mx, getEndBeat(n)), beatsPerMeasure);
  const totalBeats = Math.max(beatsPerMeasure, useBeatTicks ? maxNoteEndBeat : song.durationMs / quarterMs);
  const numMeasures = Math.min(320, Math.max(1, Math.ceil(totalBeats / beatsPerMeasure)));
  // Determine track-based Right Hand (Treble) vs Left Hand (Bass) assignment BEFORE ornament preprocessing
  // so rolled chords & grace notes isolate RH and LH cleanly!
  const trackPitchSum = new Map<number, { sum: number; count: number }>();
  for (const n of song.notes) {
    const entry = trackPitchSum.get(n.track) ?? { sum: 0, count: 0 };
    entry.sum += n.note;
    entry.count += 1;
    trackPitchSum.set(n.track, entry);
  }

  let rhTrack: number | null = null;
  let lhTrack: number | null = null;
  if (trackPitchSum.size >= 2) {
    const sortedTracks = Array.from(trackPitchSum.entries())
      .map(([track, stat]) => ({ track, avg: stat.sum / stat.count, count: stat.count }))
      .filter((t) => t.count >= 4)
      .sort((a, b) => b.avg - a.avg);
    if (sortedTracks.length >= 2 && sortedTracks[0].avg - sortedTracks[1].avg >= 5) {
      rhTrack = sortedTracks[0].track;
      lhTrack = sortedTracks[1].track;
    }
  }

  // Detect single-track monophonic vocal/lead melody so male & female vocal lines stay unbroken on one staff.
  // Recordings with CC64 sustain pedal events are piano performances, never monophonic vocal leads.
  let isSingleTrackMelody = false;
  let singleMelodyToTreble = true;
  let singleMelodyTenor8vb = false;
  if (trackPitchSum.size === 1 && song.notes.length >= 4 && sortedPedalEvents.length === 0) {
    const sortedByStart = [...song.notes].sort((a, b) => a.startTimeMs - b.startTimeMs);
    let overlapCount = 0;
    let minP = 127;
    let maxP = 0;
    let sumP = 0;
    for (let i = 0; i < sortedByStart.length; i++) {
      const n = sortedByStart[i];
      if (n.note < minP) minP = n.note;
      if (n.note > maxP) maxP = n.note;
      sumP += n.note;
      if (
        i > 0 &&
        n.startTimeMs < sortedByStart[i - 1].startTimeMs + sortedByStart[i - 1].durationMs - 25
      ) {
        overlapCount++;
      }
    }
    if (overlapCount / sortedByStart.length < 0.04 && maxP - minP <= 32) {
      isSingleTrackMelody = true;
      const avgP = sumP / sortedByStart.length;
      singleMelodyToTreble = !(avgP < 50 && maxP <= 60);
      // Male Tenor / Baritone vocal range (e.g. E3..G4): use authentic SMuFL G-clef 8vb (U+E052)
      // displaying notes 1 octave higher so vocal line stays cleanly inside the 5 staff lines!
      singleMelodyTenor8vb = singleMelodyToTreble && minP < 55 && maxP <= 74 && avgP <= 59.5;
    }
  }

  const singleTrackWindowMs = Math.max(550, quarterMs * 1.1);
  const preSplitBassSet =
    !isSingleTrackMelody && (rhTrack === null || lhTrack === null)
      ? computeSingleTrackBassSet(song.notes, singleTrackWindowMs)
      : null;

  const isTrebleHand = (n: ParsedMidiNote): boolean =>
    isSingleTrackMelody
      ? singleMelodyToTreble
      : rhTrack !== null && lhTrack !== null
        ? n.track === rhTrack || (n.track !== lhTrack && n.note >= 60)
        : preSplitBassSet
          ? n.note >= 57 && !preSplitBassSet.has(singleTrackNoteKey(n))
          : n.note >= 57;

  const notationNotes = preprocessOrnaments(
    song.notes,
    quarterMs,
    song.pedalEvents,
    preferFlats,
    keySpec,
    isTrebleHand,
    beatsPerMeasure
  );

  const measures: QuantizedMeasure[] = [];
  const lhStats: { min: number; max: number; avg: number; count: number }[] = [];
  const barCalAvgs: number[] = [];
  const barLocalQuarterMs: number[] = [];
  const rawWindowAnalyses: WindowChordAnalysis[][] = [];
  let trebleCarryNotes: number[] = [];
  let trebleCarrySlots = 0;
  let bassCarryNotes: number[] = [];
  let bassCarrySlots = 0;
  // Auto Beat-Phase Calibration:
  // Live AI beat trackers (e.g. librosa) can carry a systematic ~35-65ms phase bias relative to piano onsets,
  // causing every Beat-1 chord to fall into the previous bar's final 16th note and misaligning the playhead!
  // Detect a clear consistent phase offset (0.035..0.16 beats with >= 55% onset consensus) and align the bar grid cleanly.
  let gridShiftBeats = 0;
  if (song.notes.length >= 24) {
    const phaseResiduals: number[] = [];
    for (const n of song.notes) {
      if (n.velocity < 52) continue;
      const b = getBeat(n);
      const err = b - Math.round(b * 2) / 2; // wrapped residual in [-0.25, +0.25] beats
      phaseResiduals.push(err);
    }
    if (phaseResiduals.length >= 20) {
      phaseResiduals.sort((a, b) => a - b);
      const med = phaseResiduals[Math.floor(phaseResiduals.length / 2)];
      if (Math.abs(med) >= 0.035 && Math.abs(med) <= 0.16) {
        let withinBand = 0;
        for (const r of phaseResiduals) {
          if (Math.abs(r - med) <= 0.085) withinBand++;
        }
        if (withinBand / phaseResiduals.length >= 0.55) {
          gridShiftBeats = med;
        }
      }
    }
  }

  const songVelStats = computeSongVelocityStats(song.notes);
  let lastDynVel = -1;
  let lastDynMark = '';
  let lastDynMeasure = -99;
  let lastSfzMeasure = -99;
  let prevBarCalAvg = -1;
  const beatEdgeTol = 0.085; // captures slightly early downbeats (~45ms) cleanly onto Beat 1 without stealing real 16th anticipations

  for (let m = 0; m < numMeasures; m++) {
    const mStartBeat = m === 0 ? Math.max(0, gridShiftBeats) : m * beatsPerMeasure + gridShiftBeats;
    const mEndBeat = (m + 1) * beatsPerMeasure + gridShiftBeats;
    const mStart = beatToTimeMs(mStartBeat, tempoChanges, bpm);
    const mEnd = beatToTimeMs(mEndBeat, tempoChanges, bpm);
    const localQuarterMs = Math.max(180, (mEnd - mStart) / Math.max(1, mEndBeat - mStartBeat));

    const inMeasure = notationNotes.filter((n) => {
      const nb = getBeat(n);
      return nb >= mStartBeat - beatEdgeTol && nb < mEndBeat - beatEdgeTol;
    });

    const avgVel =
      inMeasure.length > 0
        ? inMeasure.reduce((acc, n) => acc + n.velocity, 0) / inMeasure.length
        : 72;

    let trebleNotes: AnnotatedMidiNote[];
    let bassNotes: AnnotatedMidiNote[];

    if (isSingleTrackMelody) {
      trebleNotes = singleMelodyToTreble ? inMeasure : [];
      bassNotes = singleMelodyToTreble ? [] : inMeasure;
    } else if (rhTrack !== null && lhTrack !== null) {
      trebleNotes = inMeasure.filter(
        (n) => n.track === rhTrack || (n.track !== lhTrack && n.note >= 60)
      );
      bassNotes = inMeasure.filter(
        (n) => n.track === lhTrack || (n.track !== rhTrack && n.note < 60)
      );
      // Behind Bars / Pro Piano Engraving:
      // 1) When a bar's LH requires Bass Clef (contains or carries low notes < G3 / MIDI 55),
      //    any high crossover note >= G4 (MIDI 67, 3+ ledger lines above Bass clef) on lhTrack
      //    would stab up into the Treble staff! Route those >= G4 notes cleanly to Treble.
      // 2) Even in high Treble-clef LH bars, any extreme outlier >= E6 (MIDI 88, 3+ ledger lines
      //    above Treble on the bottom staff) routes cleanly to Treble to prevent center-gap crashes.
      const hasLowBass =
        bassNotes.some((n) => n.note < 55) || bassCarryNotes.some((p) => p < 55);
      const crossoverLimit = hasLowBass ? 64 : 88;
      const extremeHighBass = bassNotes.filter((n) => n.note >= crossoverLimit);
      if (extremeHighBass.length > 0) {
        trebleNotes = [...trebleNotes, ...extremeHighBass];
        bassNotes = bassNotes.filter((n) => n.note < crossoverLimit);
      }
      if (bassCarryNotes.length > 0 && bassCarryNotes.some((p) => p >= crossoverLimit)) {
        bassCarryNotes = bassCarryNotes.filter((p) => p < crossoverLimit);
        if (bassCarryNotes.length === 0) bassCarrySlots = 0;
      }
    } else {
      const barBassKeys = computeSingleTrackBassSet(inMeasure, Math.max(550, localQuarterMs * 1.1));
      trebleNotes = inMeasure.filter((n) => n.note >= 57 && !barBassKeys.has(singleTrackNoteKey(n)));
      bassNotes = inMeasure.filter((n) => n.note < 57 || barBassKeys.has(singleTrackNoteKey(n)));
    }

    if (bassNotes.length > 0) {
      let minP = 127;
      let maxP = 0;
      let sumP = 0;
      for (const bn of bassNotes) {
        if (bn.note < minP) minP = bn.note;
        if (bn.note > maxP) maxP = bn.note;
        sumP += bn.note;
      }
      lhStats.push({ min: minP, max: maxP, avg: sumP / bassNotes.length, count: bassNotes.length });
    } else {
      lhStats.push({ min: 0, max: 0, avg: 0, count: 0 });
    }

    // Detect 8va (Treble high register: min >= G5 & max >= E6, OR extreme >= A6 / continued 8va with min >= C5,
    // OR soaring high bars max >= G6 / continued >= E6 with high average >= E5-F#5 and min >= G4)
    // & 8vb (Bass ultra-low <= C2 with max <= Bb2 so +12 shift NEVER pokes ledger lines up into Treble!).
    // Behind Bars p. 319: Always include cross-bar tied carry notes in range checks AND never toggle 8va/8vb mid-tie!
    let trebleOctaveShift: 1 | 0 = 0;
    const prevHad8va = m > 0 && measures[m - 1].trebleOctaveShift === 1;
    const canStart8va = trebleCarrySlots === 0 || prevHad8va;
    if (canStart8va && trebleNotes.length + trebleCarryNotes.length >= 3) {
      let minT = 127;
      let maxT = 0;
      let sumT = 0;
      let cntT = 0;
      for (const tn of trebleNotes) {
        if (tn.note < minT) minT = tn.note;
        if (tn.note > maxT) maxT = tn.note;
        sumT += tn.note;
        cntT++;
      }
      for (const cp of trebleCarryNotes) {
        if (cp < minT) minT = cp;
        if (cp > maxT) maxT = cp;
        sumT += cp;
        cntT++;
      }
      const avgT = sumT / Math.max(1, cntT);
      if (
        (minT >= 79 && maxT >= 88) ||
        (minT >= 72 && maxT >= (prevHad8va ? 88 : 93)) ||
        (minT >= 67 && maxT >= (prevHad8va ? 88 : 93) && avgT >= (prevHad8va ? 76 : 79))
      ) {
        trebleOctaveShift = 1;
      }
    }

    let bassOctaveShift: -1 | 0 = 0;
    const prevHad8vb = m > 0 && measures[m - 1].bassOctaveShift === -1;
    const canStart8vb = bassCarrySlots === 0 || prevHad8vb;
    if (canStart8vb && bassNotes.length + bassCarryNotes.length >= 2) {
      let minB = 127;
      let maxB = 0;
      for (const bn of bassNotes) {
        if (bn.note < minB) minB = bn.note;
        if (bn.note > maxB) maxB = bn.note;
      }
      for (const cp of bassCarryNotes) {
        if (cp < minB) minB = cp;
        if (cp > maxB) maxB = cp;
      }
      // Strict <= 46 (Bb2 -> displayed Bb3, ZERO ledger lines above Bass!) prevents 8vb from launching notes into Treble!
      if (minB <= 36 && maxB <= 46) {
        bassOctaveShift = -1;
      }
    }

    // Detect tempo-map fermata (sudden tempo drop <= 62% of song/previous tempo inside this bar)
    let tempoFermata = false;
    if (tempoChanges && tempoChanges.length >= 2) {
      for (let t = 1; t < tempoChanges.length; t++) {
        const tc = tempoChanges[t];
        if (tc.beat >= mStartBeat - 0.1 && tc.beat < mEndBeat - 0.1) {
          if (tc.bpm <= tempoChanges[t - 1].bpm * 0.62) {
            tempoFermata = true;
            break;
          }
        }
      }
    }
    const isFinalMeasure = m === numMeasures - 1;

    const trebleDisplayShift =
      trebleOctaveShift === 1 ? -12 : singleMelodyTenor8vb ? 12 : 0;

    // Post-quantization 2-voice polyphony verifier:
    // Rejects fake splits where raw MIDI finger-overlap quantized into plain identical-rhythm notes + dangling rests,
    // OR where tuplets would tangle with Voice-2 rests (Behind Bars p. 305-307).
    const isGenuineQuantizedPolyphony = (
      anchorEvents: QuantizedNotationEvent[],
      movingEvents: QuantizedNotationEvent[]
    ): boolean => {
      if (
        anchorEvents.some((e) => e.tuplet || e.duration === '64') ||
        movingEvents.some((e) => e.tuplet || e.duration === '64')
      ) {
        return false;
      }
      const movingNotes = movingEvents.filter((e) => !e.isRest);
      const anchorNotes = anchorEvents.filter((e) => !e.isRest);
      if (movingNotes.length === 0 || anchorNotes.length === 0) return false;
      const movingRestSlots = movingEvents
        .filter((e) => e.isRest)
        .reduce((sum, e) => sum + e.slotCount, 0);
      if (movingNotes.length < 2 && movingRestSlots >= slotsPerMeasure * 0.65) return false;
      // Require at least one quantized anchor note to genuinely sustain across a strictly-later moving note attack
      for (const a of anchorNotes) {
        const aEnd = a.startSlot + a.slotCount;
        for (const b of movingNotes) {
          if (b.startSlot > a.startSlot && b.startSlot < aEnd) {
            return true;
          }
        }
      }
      return false;
    };

    // Detect genuine 2-voice polyphony (sustained melody over moving inner notes / sustained bass under tenor)
    const trebleSplit =
      !isSingleTrackMelody && trebleCarrySlots === 0
        ? splitStaffIntoPolyphonicVoices(trebleNotes, mStartBeat, localQuarterMs, 'treble', getBeat)
        : null;
    let trebleRes = buildStaffEventsForMeasure(
      trebleSplit ? trebleSplit.voice1 : trebleNotes,
      trebleCarryNotes,
      trebleCarrySlots,
      mStartBeat,
      localQuarterMs,
      slotsPerMeasure,
      preferFlats,
      isCompound,
      avgVel,
      keySpec,
      trebleDisplayShift,
      tempoFermata,
      isFinalMeasure,
      true,
      isSingleTrackMelody,
      sortedPedalEvents,
      false
    );

    let trebleVoice2: QuantizedNotationEvent[] | undefined;
    if (trebleSplit) {
      const t2Res = buildStaffEventsForMeasure(
        trebleSplit.voice2,
        [],
        0,
        mStartBeat,
        localQuarterMs,
        slotsPerMeasure,
        preferFlats,
        isCompound,
        avgVel,
        keySpec,
        trebleDisplayShift,
        false,
        isFinalMeasure,
        false,
        false,
        sortedPedalEvents,
        false
      );
      if (isGenuineQuantizedPolyphony(trebleRes.events, t2Res.events)) {
        trebleVoice2 = t2Res.events;
      } else {
        // Fake post-quantization split (no real rhythmic overlap or tuplet tangle) -> rebuild clean 1-voice!
        trebleRes = buildStaffEventsForMeasure(
          trebleNotes,
          trebleCarryNotes,
          trebleCarrySlots,
          mStartBeat,
          localQuarterMs,
          slotsPerMeasure,
          preferFlats,
          isCompound,
          avgVel,
          keySpec,
          trebleDisplayShift,
          tempoFermata,
          isFinalMeasure,
          true,
          isSingleTrackMelody,
          sortedPedalEvents,
          false
        );
      }
    }
    trebleCarryNotes = trebleRes.nextCarryNotes;
    trebleCarrySlots = trebleRes.nextCarrySlots;

    const bassSplit =
      !isSingleTrackMelody && bassCarrySlots === 0
        ? splitStaffIntoPolyphonicVoices(bassNotes, mStartBeat, localQuarterMs, 'bass', getBeat)
        : null;
    let bassRes = buildStaffEventsForMeasure(
      bassSplit ? bassSplit.voice1 : bassNotes,
      bassCarryNotes,
      bassCarrySlots,
      mStartBeat,
      localQuarterMs,
      slotsPerMeasure,
      preferFlats,
      isCompound,
      avgVel,
      keySpec,
      bassOctaveShift === -1 ? 12 : 0,
      tempoFermata,
      isFinalMeasure,
      false,
      false,
      sortedPedalEvents,
      true
    );

    let bassVoice2: QuantizedNotationEvent[] | undefined;
    if (bassSplit) {
      const b2Res = buildStaffEventsForMeasure(
        bassSplit.voice2,
        [],
        0,
        mStartBeat,
        localQuarterMs,
        slotsPerMeasure,
        preferFlats,
        isCompound,
        avgVel,
        keySpec,
        bassOctaveShift === -1 ? 12 : 0,
        false,
        isFinalMeasure,
        false,
        false,
        sortedPedalEvents,
        true
      );
      if (isGenuineQuantizedPolyphony(b2Res.events, bassRes.events)) {
        bassVoice2 = b2Res.events;
      } else {
        bassRes = buildStaffEventsForMeasure(
          bassNotes,
          bassCarryNotes,
          bassCarrySlots,
          mStartBeat,
          localQuarterMs,
          slotsPerMeasure,
          preferFlats,
          isCompound,
          avgVel,
          keySpec,
          bassOctaveShift === -1 ? 12 : 0,
          tempoFermata,
          isFinalMeasure,
          false,
          false,
          sortedPedalEvents,
          true
        );
      }
    }
    bassCarryNotes = bassRes.nextCarryNotes;
    bassCarrySlots = bassRes.nextCarrySlots;

    const hairpin = detectMeasureHairpin(
      trebleRes.eventVelocities,
      bassRes.eventVelocities,
      songVelStats
    );

    // Analyze harmonic chord windows (2 windows in 4/4, 2/2, 6/8, 12/8, 2/4; 1 window in 3/4)
    const mMid = (mStart + mEnd) * 0.5;
    const windowDefs =
      slotsPerMeasure >= 16 && !(slotsPerMeasure === 24 && !isCompound)
        ? [
            { fraction: 0, start: mStart, end: mMid },
            { fraction: 0.5, start: mMid, end: mEnd },
          ]
        : [{ fraction: 0, start: mStart, end: mEnd }];

    const measureWindows: WindowChordAnalysis[] = windowDefs.map((w) => {
      const wNotes = song.notes.filter(
        (n) =>
          (n.startTimeMs >= w.start - sixteenthMs * 0.45 && n.startTimeMs < w.end - sixteenthMs * 0.45) ||
          (n.startTimeMs < w.start && n.startTimeMs + n.durationMs > w.start + sixteenthMs * 1.5)
      );
      return analyzeWindowChord(wNotes, sixteenthMs, m, w.fraction, preferFlats, keySpec);
    });
    rawWindowAnalyses.push(measureWindows);

    // Full Concert-Grand Dynamic Markings (ppp..fff + fp + sfz + subito sudden contrasts):
    // Captures delicate whispers, fortepiano attacks, sudden subito drops/explosions, and climax peaks cleanly.
    let dynamic: string | undefined;
    let barCalAvg = -1;
    if (inMeasure.length > 0) {
      let calSum = 0;
      let calPeak = 0;
      let beat1CalPeak = 0;
      let tailCalSum = 0;
      let tailCalCount = 0;
      for (const n of inMeasure) {
        const cv = calibrateSongVelocity(n.velocity, songVelStats);
        calSum += cv;
        if (cv > calPeak) calPeak = cv;
        const relB = getBeat(n) - mStartBeat;
        if (relB <= 0.6) {
          if (cv > beat1CalPeak) beat1CalPeak = cv;
        } else if (relB >= 0.75) {
          tailCalSum += cv;
          tailCalCount++;
        }
      }
      const calAvg = calSum / inMeasure.length;
      barCalAvg = calAvg;
      // Blend bar mean with upper intensity so roaring climax chords register true f/ff/fff
      const effectiveDynVel = calAvg * 0.72 + calPeak * 0.28;
      const dyn = velocityToDynamic(effectiveDynVel);
      const tailAvg = tailCalCount >= 2 ? tailCalSum / tailCalCount : 999;
      // Fortepiano (fp): strong Beat-1 attack (>= f) immediately dropping abruptly into quiet piano (<= p/soft mp)
      const isFortepiano =
        beat1CalPeak >= 96 &&
        tailCalCount >= 2 &&
        tailAvg <= 58 &&
        beat1CalPeak - tailAvg >= 34 &&
        lastDynMark !== 'fp' &&
        m - lastDynMeasure >= 2;
      const isSfz =
        prevBarCalAvg >= 0 &&
        calPeak >= 120 &&
        calPeak >= calAvg + 30 &&
        calPeak >= prevBarCalAvg + 32 &&
        lastDynMark !== 'sfz' &&
        m - lastDynMeasure >= 1 &&
        m - lastSfzMeasure >= 6;
      const isSubito =
        lastDynVel >= 0 &&
        Math.abs(effectiveDynVel - lastDynVel) >= 26 &&
        dyn !== lastDynMark &&
        m - lastDynMeasure >= 1;
      const isPhraseShift =
        lastDynVel >= 0 &&
        Math.abs(effectiveDynVel - lastDynVel) >= 16 &&
        dyn !== lastDynMark &&
        m - lastDynMeasure >= 3;

      if (lastDynVel < 0) {
        dynamic = isFortepiano ? 'fp' : dyn;
        lastDynVel = isFortepiano ? tailAvg : effectiveDynVel;
        lastDynMark = dynamic;
        lastDynMeasure = m;
      } else if (isFortepiano) {
        dynamic = 'fp';
        lastDynVel = tailAvg;
        lastDynMark = 'fp';
        lastDynMeasure = m;
      } else if (isSfz) {
        dynamic = 'sfz';
        lastDynVel = calPeak;
        lastDynMark = 'sfz';
        lastDynMeasure = m;
        lastSfzMeasure = m;
      } else if (isSubito || isPhraseShift) {
        dynamic = dyn;
        lastDynVel = effectiveDynVel;
        lastDynMark = dyn;
        lastDynMeasure = m;
      }
      prevBarCalAvg = calAvg;
    }
    barCalAvgs.push(barCalAvg);
    barLocalQuarterMs.push(localQuarterMs);

    measures.push({
      measureIndex: m,
      startTimeMs: mStart,
      endTimeMs: mEnd,
      treble: trebleRes.events,
      trebleVoice2,
      bass: bassRes.events,
      bassVoice2,
      trebleClef: singleMelodyTenor8vb ? 'treble_8vb' : 'treble',
      bassClef: 'bass',
      trebleOctaveShift,
      bassOctaveShift,
      hairpin,
      dynamic,
    });
  }

  // Pass 1B: Dynamic Left-Hand Clef Assignment with Hysteresis (like pro piano transcriptions:
  // use Treble Clef on bottom staff when LH plays high >= G3, avoiding 3-6 ledger-line crashes!)
  const isHighLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && st.min >= 55 && st.avg >= 60;
  // Single-bar immediate Treble switch when LH stays >= G3 and reaches G4+ (3+ ledger lines above Bass) or avg >= D4
  const isExtremeHighLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && st.min >= 55 && (st.max >= 67 || st.avg >= 62);
  const isLowLhBar = (st: { min: number; max: number; avg: number; count: number }) =>
    st.count > 0 && (st.min < 54 || st.avg < 57);

  let curLhClef: 'bass' | 'treble' = 'bass';
  // Check if opening non-empty stretch starts high (e.g. Cinderella intro Bars 1-8!)
  const firstNonEmpty = lhStats.findIndex((s) => s.count > 0);
  if (firstNonEmpty >= 0 && isHighLhBar(lhStats[firstNonEmpty])) {
    const nextNonEmpty = lhStats.findIndex((s, i) => i > firstNonEmpty && s.count > 0);
    if (
      isExtremeHighLhBar(lhStats[firstNonEmpty]) ||
      nextNonEmpty < 0 ||
      isHighLhBar(lhStats[nextNonEmpty])
    ) {
      curLhClef = 'treble';
    }
  }

  for (let m = 0; m < measures.length; m++) {
    const st = lhStats[m];
    if (curLhClef === 'bass') {
      if (isExtremeHighLhBar(st)) {
        // Immediate switch even for a single soaring LH bar (eliminates 3-6 ledger-line collisions!)
        curLhClef = 'treble';
      } else if (isHighLhBar(st)) {
        // Moderate high range: require >= 2 consecutive high non-empty bars before switching bass -> treble
        let nextNe = -1;
        for (let k = m + 1; k < lhStats.length; k++) {
          if (lhStats[k].count > 0) {
            nextNe = k;
            break;
          }
        }
        if (nextNe >= 0 && isHighLhBar(lhStats[nextNe])) {
          curLhClef = 'treble';
        }
      }
    } else if (isLowLhBar(st)) {
      curLhClef = 'bass';
    }
    measures[m].bassClef = curLhClef;
  }

  // Pass 2: Resolve 2-note / partial windows (e.g. intro bassline B2-F#3) using nearest matching full chord in song
  const fullChords = rawWindowAnalyses
    .flat()
    .filter(
      (w): w is WindowChordAnalysis & { label: string; rootPc: number } =>
        w.label !== null && w.rootPc !== null
    );

  let lastChordLabel = '';
  for (let m = 0; m < measures.length; m++) {
    const windows = rawWindowAnalyses[m];
    const measureChords: MeasureChord[] = [];

    for (const w of windows) {
      let resolvedLabel = w.label;
      if (!resolvedLabel && w.distinctCount >= 2 && w.downbeatBassPc !== null && fullChords.length > 0) {
        let bestCandidate: (typeof fullChords)[number] | null = null;
        let bestDist = Infinity;
        for (const fc of fullChords) {
          if (fc.rootPc === w.downbeatBassPc && (fc.pitchMask & w.pitchMask) === w.pitchMask) {
            const dist = Math.abs(fc.measureIndex - w.measureIndex);
            if (dist < bestDist) {
              bestDist = dist;
              bestCandidate = fc;
            }
          }
        }
        if (bestCandidate) {
          resolvedLabel = bestCandidate.label;
        }
      }

      if (resolvedLabel && resolvedLabel !== lastChordLabel) {
        measureChords.push({ fraction: w.fraction, label: resolvedLabel });
        lastChordLabel = resolvedLabel;
      }
    }

    if (measureChords.length > 0) {
      measures[m].chords = measureChords;
      measures[m].chordLabel = measureChords[0].label;
    }
  }

  // Pass 3: Structural & Phrasing Polish — Cross-bar Vocal Breath Marks (`,`), Dramatic Caesuras (`//`),
  // and Section Double Barlines (`‖`, SMuFL barlineDouble U+E031) on clear musical transitions.
  let lastCaesuraBar = -99;
  let lastDoubleBar = -99;
  let activeBarsSeen = 0;

  for (let m = 0; m < measures.length - 1; m++) {
    const cur = measures[m];
    const next = measures[m + 1];
    const curTrebleNotes = cur.treble.filter((e) => !e.isRest);
    const curBassNotes = cur.bass.filter((e) => !e.isRest);
    const curHasSound = curTrebleNotes.length > 0 || curBassNotes.length > 0;
    const nextHasSound =
      next.treble.some((e) => !e.isRest) || next.bass.some((e) => !e.isRest);
    if (curHasSound) activeBarsSeen++;

    // 3A) Cross-bar Vocal Breath Mark (`,`):
    //   Case 1: vocal phrase ends near bar end, followed by brief breath rest at start of next bar
    //   Case 2: vocal phrase ends before trailing breath rest (4..12 slots) at end of this bar, followed by new phrase in next bar
    if (isSingleTrackMelody && curTrebleNotes.length >= 2) {
      const lastEv = cur.treble[cur.treble.length - 1];
      const nextFirst = next.treble[0];
      if (
        lastEv &&
        !lastEv.isRest &&
        !lastEv.tieToNext &&
        !lastEv.breathMark &&
        nextFirst?.isRest &&
        !nextFirst.isWholeBarRest &&
        nextFirst.slotCount >= 4 &&
        nextFirst.slotCount <= 12 &&
        next.treble.some((e) => !e.isRest)
      ) {
        lastEv.breathMark = true;
      } else if (
        lastEv?.isRest &&
        !lastEv.isWholeBarRest &&
        nextFirst &&
        !nextFirst.isRest
      ) {
        // Sum trailing rest slots at end of `cur` and locate the final vocal note before the breath
        let trailingRestSlots = 0;
        let lastNoteIdx = -1;
        for (let k = cur.treble.length - 1; k >= 0; k--) {
          if (cur.treble[k].isRest) {
            trailingRestSlots += cur.treble[k].slotCount;
          } else {
            lastNoteIdx = k;
            break;
          }
        }
        if (
          lastNoteIdx >= 0 &&
          trailingRestSlots >= 4 &&
          trailingRestSlots <= 12 &&
          !cur.treble[lastNoteIdx].tieToNext &&
          !cur.treble[lastNoteIdx].breathMark
        ) {
          cur.treble[lastNoteIdx].breathMark = true;
        }
      }
    }

    // 3B) Dramatic Caesura (`//`): full-ensemble silence break (>= 1 full beat empty at bar end or whole-bar silence)
    // after >= 4 active bars, immediately before a forceful entrance (next bar >= f or dramatic dynamic surge)
    if (activeBarsSeen >= 4 && nextHasSound && m - lastCaesuraBar >= 16) {
      const lastSoundEnd = Math.max(
        curTrebleNotes.length > 0
          ? curTrebleNotes[curTrebleNotes.length - 1].startSlot +
              curTrebleNotes[curTrebleNotes.length - 1].slotCount
          : 0,
        curBassNotes.length > 0
          ? curBassNotes[curBassNotes.length - 1].startSlot +
              curBassNotes[curBassNotes.length - 1].slotCount
          : 0
      );
      const trailingSilenceSlots = slotsPerMeasure - lastSoundEnd;
      const nextAvgVel = barCalAvgs[m + 1] ?? -1;
      const prevActiveVel = barCalAvgs[m] >= 0 ? barCalAvgs[m] : barCalAvgs[m - 1] ?? -1;
      const hasSuddenClimax =
        nextAvgVel >= 92 ||
        (prevActiveVel > 0 && nextAvgVel >= prevActiveVel + 22 && nextAvgVel >= 82);
      const hasFermataCadence =
        curTrebleNotes.some((e) => e.fermata) || curBassNotes.some((e) => e.fermata);

      if (
        (!curHasSound && barCalAvgs[m - 1] > 0 && hasSuddenClimax) ||
        (curHasSound && trailingSilenceSlots >= 8 && (hasSuddenClimax || hasFermataCadence))
      ) {
        cur.caesuraAtEnd = true;
        lastCaesuraBar = m;
      }
    }

    // 3C) Section Double Barline (`‖`): rare, meaningful structural transition (2-5 per song; >= 16 bars apart)
    if (m >= 7 && m <= measures.length - 5 && m - lastDoubleBar >= 16 && nextHasSound) {
      const curQ = barLocalQuarterMs[m] || quarterMs;
      const nextQ = barLocalQuarterMs[m + 1] || quarterMs;
      const tempoShiftRatio = Math.abs(nextQ - curQ) / Math.max(1, curQ);
      const curVel = barCalAvgs[m] ?? -1;
      const nextVel = barCalAvgs[m + 1] ?? -1;
      const isCadentialRest = !curHasSound && (barCalAvgs[m - 1] ?? -1) > 0;
      const endsWithLongCadence =
        curTrebleNotes.length > 0 &&
        curTrebleNotes[curTrebleNotes.length - 1].slotCount >= 16;
      const isMajorSectionContrast =
        endsWithLongCadence &&
        curVel > 0 &&
        nextVel > 0 &&
        Math.abs(nextVel - curVel) >= 32 &&
        Boolean(next.dynamic);

      if (
        cur.caesuraAtEnd ||
        tempoShiftRatio >= 0.18 ||
        (isCadentialRest && nextVel >= 76) ||
        isMajorSectionContrast
      ) {
        cur.sectionBarline = 'double';
        lastDoubleBar = m;
      }
    }
  }

  return measures;
}
