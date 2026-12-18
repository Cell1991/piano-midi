import {
  ParsedMidiFile,
  ParsedMidiNote,
  ParsedPedalEvent,
  ParsedTempoEvent,
} from '../../types/midi';
import {
  AnnotatedMidiNote,
  QuantizedDuration,
  QuantizedNotationEvent,
  QuantizedOrnamentType,
  midiToVexKey,
} from './types';

/**
 * Strict Behind Bars / Classical Music Engraving rhythmic spelling engine (32nd-note grid!).
 * 1 slot = 1/32 note (เขบ็ตสามชั้น):
 * - Simple Meters: 4/4 (32 slots, beat=8, halfBar=16), 3/4 (24 slots), 2/4 (16 slots)
 * - Compound Meters: 6/8 (24 slots, beat=12), 9/8 (36 slots), 12/8 (48 slots, halfBar=24)
 * Enforces:
 * - Invisible barline at the middle of 4/4 (slot 16) and 12/8 (slot 24)
 * - No cross-beat or cross-eighth rests
 * - No half rests in 3/4 (always two quarter rests)
 * - Clean standard syncopations (8-q-8, q-h-q, 16-8-16, 16d-32, 32-16-32)
 * - Full 32nd-note (เขบ็ตสามชั้น) & dotted-16th (16d) precision without cluttering slow passages
 */
export function pickDurationForSpan(
  idx: number,
  span: number,
  slotsPerMeasure: number,
  isRest: boolean,
  isCompound: boolean,
  isTiedContinuation = false,
  followedByRest = false
): { dur: QuantizedDuration; step: number } {
  const posInEighth = idx % 4;
  const distToNextEighth = 4 - posInEighth;

  if (isCompound) {
    // Compound meter: 6/8 (24), 9/8 (36), 12/8 (48). Compound beat = 12 thirty-seconds (dotted quarter).
    const beatSize = 12;
    const posInBeat = idx % beatSize;
    const distToNextBeat = beatSize - posInBeat;
    const halfBar = slotsPerMeasure === 48 ? 24 : slotsPerMeasure;
    const distToHalf = idx < halfBar ? halfBar - idx : slotsPerMeasure - idx;

    if (isRest) {
      if (idx % 24 === 0 && span >= 24 && slotsPerMeasure >= 48 && Math.min(span, distToHalf) >= 24) {
        return { dur: 'hd', step: 24 };
      }
      if (posInBeat === 0 && span >= 12) {
        return { dur: 'qd', step: 12 };
      }
      // In compound meter, a quarter rest (8) is ONLY valid on the first 2 eighths of a beat (posInBeat === 0)
      if (posInBeat === 0 && span >= 8) {
        return { dur: 'q', step: 8 };
      }
      if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
        return { dur: '8', step: 4 };
      }
      if (idx % 2 === 0 && Math.min(span, distToNextEighth) >= 2) {
        return { dur: '16', step: 2 };
      }
      return { dur: '32', step: 1 };
    }

    // Compound Notes
    if (idx % 24 === 0 && Math.min(span, distToHalf) >= 24) {
      return { dur: 'hd', step: 24 };
    }
    if (posInBeat === 0 && span >= 12) {
      return { dur: 'qd', step: 12 };
    }
    const maxInBeat = Math.min(span, distToNextBeat);
    if ((posInBeat === 0 || posInBeat === 4) && maxInBeat >= 8) {
      return { dur: 'q', step: 8 };
    }
    if (posInEighth === 0 && maxInBeat >= 6) {
      return { dur: '8d', step: 6 };
    }
    if (posInEighth === 0 && maxInBeat >= 4) {
      return { dur: '8', step: 4 };
    }
    if (posInBeat % 4 === 2 && maxInBeat === 4) {
      return { dur: '8', step: 4 };
    }
    const maxInEighth = Math.min(span, distToNextEighth);
    if (posInEighth === 0 && maxInEighth >= 3) {
      return { dur: '16d', step: 3 };
    }
    if (idx % 2 === 0 && maxInEighth >= 2) {
      return { dur: '16', step: 2 };
    }
    if (posInEighth === 1 && maxInEighth === 2) {
      return { dur: '16', step: 2 };
    }
    return { dur: '32', step: 1 };
  }

  // Simple meter: 4/4 (32), 3/4 (24), 2/4 (16). Beat = 8 thirty-seconds (quarter).
  const is44 = slotsPerMeasure === 32;
  const is34 = slotsPerMeasure === 24;
  const posInBeat = idx % 8;
  const distToNextBeat = 8 - posInBeat;
  const halfBar = is44 ? 16 : slotsPerMeasure;
  const maxBeforeHalf = idx < halfBar ? Math.min(span, halfBar - idx) : span;

  if (isRest) {
    // Half rest ONLY at beat 1 (slot 0) or beat 3 (slot 16) in 4/4 (NEVER beat 2, NEVER in 3/4!)
    if (is44 && (idx === 0 || idx === 16) && maxBeforeHalf >= 16) {
      return { dur: 'h', step: 16 };
    }
    // Quarter rest ONLY starting on a beat (posInBeat === 0)
    if (posInBeat === 0 && span >= 8) {
      return { dur: 'q', step: 8 };
    }
    // Eighth rest ONLY on an eighth boundary (posInEighth === 0) inside a beat
    if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
      return { dur: '8', step: 4 };
    }
    // Sixteenth rest ONLY on a 16th boundary (idx % 2 === 0) inside an eighth
    if (idx % 2 === 0 && Math.min(span, distToNextEighth) >= 2) {
      return { dur: '16', step: 2 };
    }
    return { dur: '32', step: 1 };
  }

  // Simple Notes (strict Behind Bars p. 154-158 invisible barline, double-dot, & beat clarity)
  if (idx === 0 && span >= 32 && is44) {
    return { dur: 'w', step: 32 };
  }
  // Behind Bars p. 154: Double-dotted half (28 slots = 3.5 beats) ONLY on clean untied attacks
  // paired with complementary 8th (hdd + 8 note, or 8r + hdd) — NEVER tied from a previous note!
  if (
    !isTiedContinuation &&
    is44 &&
    span === 28 &&
    ((idx === 0 && !followedByRest) || idx === 4)
  ) {
    return { dur: 'hdd', step: 28 };
  }
  // Dotted half ONLY from beat 1 (idx === 0); beats 2-3-4 in 4/4 tie q ~ h across beat 3!
  if (idx === 0 && span >= 24 && slotsPerMeasure >= 24) {
    return { dur: 'hd', step: 24 };
  }
  // Half note: beat 1 (0), beat 3 (16), exact q-h-q syncopation on beat 2 in 4/4 (span === 16), or beats 2-3 in 3/4
  if (
    (idx === 0 || idx === 16 || (idx === 8 && ((is44 && span === 16) || (is34 && span >= 16)))) &&
    span >= 16 &&
    slotsPerMeasure >= 16
  ) {
    return { dur: 'h', step: 16 };
  }
  // Behind Bars p. 154: Double-dotted quarter (14 slots = 1.75 beats) ONLY on clean untied attacks
  // followed directly by complementary 16th note (qdd + 16 or 16r + qdd) — NEVER on tieFromPrev (no 8 ~ qdd!)
  if (
    !isTiedContinuation &&
    !followedByRest &&
    maxBeforeHalf === 14 &&
    (idx === 0 || idx === 16 || idx === 2 || (is44 && idx === 18))
  ) {
    return { dur: 'qdd', step: 14 };
  }
  // Tied 14-slot half-bar continuation (e.g. 8 ~ [14 slots] + 16): spell cleanly as q ~ 8d (shows Beat 3 & Beat 4!)
  // instead of illegal 8 ~ qdd or awkward qd ~ 16!
  if (
    (isTiedContinuation || followedByRest) &&
    (idx === 0 || idx === 16) &&
    maxBeforeHalf === 14
  ) {
    return { dur: 'q', step: 8 };
  }
  // Dotted quarter: on a beat (posInBeat === 0) OR finishing a half-bar cleanly (8-qd, zero redundant tie!)
  if (posInBeat === 0 && maxBeforeHalf >= 12) {
    return { dur: 'qd', step: 12 };
  }
  if ((idx === 4 || (is44 && idx === 20)) && maxBeforeHalf === 12) {
    return { dur: 'qd', step: 12 };
  }
  // Quarter note: on a beat (posInBeat === 0) OR exact 8-q-8 syncopation inside half-bar (maxBeforeHalf === 8)
  if (posInBeat === 0 && maxBeforeHalf >= 8) {
    return { dur: 'q', step: 8 };
  }
  if (posInBeat === 4 && maxBeforeHalf === 8) {
    return { dur: 'q', step: 8 };
  }
  // Dotted eighth: on a beat (8d + 16) OR Lombardic finish of a beat (16 + 8d, zero redundant 16~8 tie!)
  if (posInBeat === 0 && Math.min(span, distToNextBeat) >= 6) {
    return { dur: '8d', step: 6 };
  }
  if (posInBeat === 2 && Math.min(span, distToNextBeat) === 6) {
    return { dur: '8d', step: 6 };
  }
  // Eighth note: on any eighth boundary (posInEighth === 0) OR intra-beat 16-8-16 syncopation (posInBeat === 2 && span === 4)
  if (posInEighth === 0 && Math.min(span, distToNextBeat) >= 4) {
    return { dur: '8', step: 4 };
  }
  if (posInBeat === 2 && Math.min(span, distToNextBeat) === 4) {
    return { dur: '8', step: 4 };
  }
  // Dotted sixteenth: on an eighth boundary (16d + 32) OR finishing an eighth cleanly (32 + 16d, zero redundant tie!)
  const maxInEighth = Math.min(span, distToNextEighth);
  if (posInEighth === 0 && maxInEighth >= 3) {
    return { dur: '16d', step: 3 };
  }
  if (posInEighth === 1 && maxInEighth === 3) {
    return { dur: '16d', step: 3 };
  }
  // Sixteenth note: on any 16th boundary (idx % 2 === 0) OR intra-eighth 32-16-32 syncopation
  if (idx % 2 === 0 && maxInEighth >= 2) {
    return { dur: '16', step: 2 };
  }
  if (posInEighth === 1 && maxInEighth === 2) {
    return { dur: '16', step: 2 };
  }
  return { dur: '32', step: 1 };
}

interface SlotItem {
  notes: number[];
  durationSlots: number;
  rawDurationMs: number;
  maxVelocity: number;
  isPedaled?: boolean;
  isTieContinuation?: boolean;
  arpeggio?: 'up' | 'down';
  ornament?: QuantizedOrnamentType;
  ornamentAccidental?: '#' | 'b' | 'n';
  tremolo?: 1 | 2 | 3;
  tremoloPairId?: number;
  tremoloPairRole?: 'start' | 'end';
  graceNotes?: number[];
  glissStartId?: number;
  glissStartNote?: number;
  glissEndId?: number;
  glissEndNote?: number;
}

export function beatToTimeMs(
  beat: number,
  tempoChanges: ParsedTempoEvent[] | undefined,
  fallbackBpm: number
): number {
  const defaultQuarterMs = 60000 / Math.max(30, Math.min(300, fallbackBpm));
  if (!tempoChanges || tempoChanges.length === 0) {
    return beat * defaultQuarterMs;
  }
  let seg = tempoChanges[0];
  for (let i = 1; i < tempoChanges.length; i++) {
    if (tempoChanges[i].beat <= beat + 1e-6) {
      seg = tempoChanges[i];
    } else {
      break;
    }
  }
  const segQuarterMs = 60000 / Math.max(30, Math.min(300, seg.bpm));
  return seg.timeMs + (beat - seg.beat) * segQuarterMs;
}

export function buildStaffEventsForMeasure(
  notesInMeasure: AnnotatedMidiNote[],
  carryOverNotes: number[],
  carryOverSlots: number,
  measureStartBeat: number,
  quarterMs: number,
  slotsPerMeasure: number,
  preferFlats: boolean,
  isCompound: boolean,
  measureAvgVel: number,
  keySpec?: string,
  octaveDisplayShift = 0,
  tempoFermata = false,
  isFinalMeasure = false,
  detectLegatoSlurs = false,
  isVocalMelody = false,
  pedalEvents: ParsedPedalEvent[] = [],
  isBassStaff = false
): {
  events: QuantizedNotationEvent[];
  nextCarryNotes: number[];
  nextCarrySlots: number;
  eventVelocities: (number | null)[];
} {
  const sixteenthMs = quarterMs / 4;
  const thirtySecondMs = quarterMs / 8;
  const beatsPerMeasureLocal = slotsPerMeasure / 8;
  const slots: (SlotItem | null)[] = Array.from({ length: slotsPerMeasure }, () => null);

  // Sustain-pedal acoustic tail lookup (supports syncopated catch-pedaling within 85ms of release)
  const getPedalHoldEndMs = (n: AnnotatedMidiNote): number | null => {
    if (pedalEvents.length === 0) return null;
    const noteEndMs = n.startTimeMs + n.durationMs;
    for (let i = 0; i < pedalEvents.length; i++) {
      const p = pedalEvents[i];
      if (p.startTimeMs > noteEndMs + 85) break;
      if (p.endTimeMs >= noteEndMs + 110 && p.startTimeMs <= noteEndMs + 85) {
        return p.endTimeMs;
      }
    }
    return null;
  };

  if (carryOverNotes.length > 0 && carryOverSlots > 0) {
    slots[0] = {
      notes: [...carryOverNotes],
      durationSlots: Math.min(slotsPerMeasure, carryOverSlots),
      rawDurationMs: carryOverSlots * thirtySecondMs,
      maxVelocity: 0,
      isTieContinuation: true,
    };
  }

  const getNoteBeat = (n: AnnotatedMidiNote): number =>
    n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
  const getNoteDurBeats = (n: AnnotatedMidiNote): number =>
    n.durationBeats !== undefined ? n.durationBeats : n.durationMs / quarterMs;
  // Pre-detect rapid single-note sequential 16th-scale bass figures (Alberti bass / written-out ballad arpeggios)
  // so their final note under Ped. preserves its rhythmic 16th value instead of inflating into a fake `16 ~ q` tie!
  const rapidSingleBassTailNotes = new Set<AnnotatedMidiNote>();
  if (isBassStaff && notesInMeasure.length >= 3) {
    const bassSorted = [...notesInMeasure].sort(
      (a, b) => getNoteBeat(a) - getNoteBeat(b) || a.note - b.note
    );
    let runLen = 1;
    for (let i = 1; i < bassSorted.length; i++) {
      const prev = bassSorted[i - 1];
      const cur = bassSorted[i];
      const dtB = getNoteBeat(cur) - getNoteBeat(prev);
      const prevDurB = getNoteDurBeats(prev);
      const curDurB = getNoteDurBeats(cur);
      if (dtB >= 0.14 && dtB <= 0.32 && prevDurB <= 0.32 && curDurB <= 0.32) {
        runLen++;
        if (runLen >= 3) {
          rapidSingleBassTailNotes.add(cur);
        }
      } else if (dtB >= 0.05) {
        runLen = 1;
      }
    }
  }

  const getMusicalDurBeats = (n: AnnotatedMidiNote): { durBeats: number; isPedaled: boolean } => {
    const rawDurBeats = getNoteDurBeats(n);
    const pedalEndMs = getPedalHoldEndMs(n);
    if (pedalEndMs === null) {
      return { durBeats: rawDurBeats, isPedaled: false };
    }
    const relBeat = Math.max(0, getNoteBeat(n) - measureStartBeat);
    const maxInBarBeats = Math.max(rawDurBeats, beatsPerMeasureLocal - relBeat);
    const pedalTotalBeats = Math.max(rawDurBeats, (pedalEndMs - n.startTimeMs) / quarterMs);
    if (isBassStaff) {
      // Keep written-out 16th Alberti/arpeggio tails at their clean rhythmic value (isPedaled still suppresses fake staccato)
      if (rapidSingleBassTailNotes.has(n)) {
        return { durBeats: rawDurBeats, isPedaled: true };
      }
      // Behind Bars p. 338: pedaled bass leaps & chord foundations ring cleanly to the next bass event / pedal lift
      // instead of fragmenting into 3-flag 32nd blips or fake staccato 16ths!
      return { durBeats: Math.min(pedalTotalBeats, maxInBarBeats), isPedaled: true };
    }
    // On Treble, preserve clean melodic phrasing under Ped. without forcing cross-bar ties from pedal alone
    const trebleCap = Math.min(pedalTotalBeats, maxInBarBeats, Math.max(rawDurBeats * 2.0, 1.0));
    return { durBeats: Math.max(rawDurBeats, trebleCap), isPedaled: true };
  };

  // Step 1: Cluster true simultaneous chord attacks using physically accurate concert-piano windows
  // (tightChordMs <= 20ms, chordWindowMs <= 32ms with strict raw finger overlap, matched release, and anti-2nd guard)
  // so legato melodies, broken chords, and fast 32nd/64th runs NEVER collapse into fake vertical chords!
  const sortedInBar = [...notesInMeasure].sort(
    (a, b) => getNoteBeat(a) - getNoteBeat(b) || a.note - b.note
  );
  const tightChordMs = Math.min(20, thirtySecondMs * 0.25);
  const chordWindowMs = Math.min(32, thirtySecondMs * 0.38);
  const chordWindowBeats = chordWindowMs / quarterMs;
  const multiNoteChordWindowMs = Math.min(38, thirtySecondMs * 0.42);
  const multiNoteChordWindowBeats = multiNoteChordWindowMs / quarterMs;
  interface AttackCluster {
    onsetBeat: number; // relative to measureStartBeat (clamped >= 0)
    rawOnsetBeat: number; // unclamped relative beat so barline pre-beats never artificially merge with post-beats!
    onsetMs: number;
    notes: AnnotatedMidiNote[];
  }
  const clusters: AttackCluster[] = [];
  for (const n of sortedInBar) {
    const rawRelBeat = getNoteBeat(n) - measureStartBeat;
    const relBeat = Math.max(0, rawRelBeat);
    const prev = clusters[clusters.length - 1];
    let shouldMergeIntoPrev = false;
    const maxWindowBeats = prev && prev.notes.length >= 2 ? multiNoteChordWindowBeats : chordWindowBeats;
    if (prev && rawRelBeat - prev.rawOnsetBeat <= maxWindowBeats) {
      const dtMs = n.startTimeMs - prev.onsetMs;
      const isNewPitch = prev.notes.every((pn) => pn.note !== n.note);
      if (dtMs <= chordWindowMs) {
        const minInterval = Math.min(...prev.notes.map((pn) => Math.abs(pn.note - n.note)));
        const failsAntiSecondGuard = prev.notes.length === 1 && minInterval <= 2 && dtMs > 16;
        if (dtMs <= tightChordMs) {
          shouldMergeIntoPrev = (dtMs <= 14 || isNewPitch) && !failsAntiSecondGuard;
        } else {
          // Raw physical finger overlap strictly from n.durationMs (NEVER pedal-extended)
          const prevMaxDurMs = Math.max(...prev.notes.map((pn) => pn.durationMs));
          const prevMaxEndMs = Math.max(...prev.notes.map((pn) => pn.startTimeMs + pn.durationMs));
          const nEndMs = n.startTimeMs + n.durationMs;
          const overlapMs = Math.max(0, Math.min(prevMaxEndMs, nEndMs) - n.startTimeMs);
          const shorterDurMs = Math.min(n.durationMs, prevMaxDurMs);
          const hasStrongFingerOverlap = shorterDurMs >= 160 && overlapMs >= shorterDurMs * 0.75;
          const hasMatchedReleaseOrHarmony =
            Math.abs(nEndMs - prevMaxEndMs) <= Math.max(85, shorterDurMs * 0.35) ||
            (minInterval >= 3 && overlapMs >= shorterDurMs * 0.82);
          shouldMergeIntoPrev =
            isNewPitch &&
            hasStrongFingerOverlap &&
            hasMatchedReleaseOrHarmony &&
            !failsAntiSecondGuard;
        }
      } else if (prev.notes.length >= 2 && dtMs <= multiNoteChordWindowMs) {
        // Pianist Option A adjudication: allow a trailing note joining an already-formed multi-note chord
        // up to 38ms (0.42 * 32nd) ONLY with tight matched finger release (<= 20ms) and >= 88% raw finger overlap.
        const prevMaxDurMs = Math.max(...prev.notes.map((pn) => pn.durationMs));
        const prevMaxEndMs = Math.max(...prev.notes.map((pn) => pn.startTimeMs + pn.durationMs));
        const nEndMs = n.startTimeMs + n.durationMs;
        const overlapMs = Math.max(0, Math.min(prevMaxEndMs, nEndMs) - n.startTimeMs);
        const shorterDurMs = Math.min(n.durationMs, prevMaxDurMs);
        shouldMergeIntoPrev =
          isNewPitch &&
          shorterDurMs >= 160 &&
          overlapMs >= shorterDurMs * 0.88 &&
          Math.abs(nEndMs - prevMaxEndMs) <= 20;
      }
    }
    if (shouldMergeIntoPrev && prev) {
      prev.notes.push(n);
    } else {
      clusters.push({ onsetBeat: relBeat, rawOnsetBeat: rawRelBeat, onsetMs: n.startTimeMs, notes: [n] });
    }
  }

  // Step 1B: Detect True Musical Triplets (Quarter-Note Triplets in 2 beats & Eighth-Note Triplets in 1 beat)
  // strictly in Simple Meters (!isCompound) ONLY when timing is unmistakably ternary vs binary!
  interface TripletRegion {
    startSlot: number;
    totalSlots: number;
    events: QuantizedNotationEvent[];
  }
  const tripletRegions = new Map<number, TripletRegion>();
  const claimedClusterIndices = new Set<number>();
  const claimedSlots = new Set<number>();
  let nextTupletGroupId = 1;

  const tryDetectTripletWindow = (
    winStartSlot: number,
    winBeats: number,
    dur: QuantizedDuration,
    slotSplit: [number, number, number],
    maxErrBeats: number
  ) => {
    const totalSlots = slotSplit[0] + slotSplit[1] + slotSplit[2];
    if (winStartSlot + totalSlots > slotsPerMeasure) return;
    if (winStartSlot === 0 && slots[0]?.isTieContinuation) return;
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      if (claimedSlots.has(s)) return;
    }

    const winStartBeat = winStartSlot / 8;
    const winEndBeat = winStartBeat + winBeats;
    const tolEdge = winBeats * 0.045;
    const winClusterIdxs: number[] = [];
    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const ob = clusters[c].onsetBeat;
      if (ob >= winStartBeat - tolEdge && ob < winEndBeat - tolEdge) {
        // NEVER swallow glissando endpoints or tremolos into a triplet (preserves gliss/tremolo pairs cleanly!)
        if (
          clusters[c].notes.some(
            (n) => n.glissStartId !== undefined || n.glissEndId !== undefined || n.tremolo !== undefined
          )
        ) {
          return;
        }
        winClusterIdxs.push(c);
      }
    }
    // 16th-note triplets require all 3 attacks present (prevents false partial 16r-16-16 triplets in rubato playing!)
    const minClusters = dur === '16' ? 3 : 2;
    if (winClusterIdxs.length < minClusters || winClusterIdxs.length > 3) return;

    const stepBeat = winBeats / 3;
    const assigned = new Map<number, number>(); // triplet slot 0|1|2 -> cluster index
    let sumTripletErr = 0;
    let sumBinaryErr = 0;
    let hasOffBinaryTriplet = false;

    for (const cIdx of winClusterIdxs) {
      const localBeat = clusters[cIdx].onsetBeat - winStartBeat;
      const k = Math.max(0, Math.min(2, Math.round(localBeat / stepBeat)));
      if (assigned.has(k)) return; // two clusters mapped to same triplet slot -> not a clean triplet
      const tripTarget = k * stepBeat;
      const tripErr = Math.abs(localBeat - tripTarget);
      if (tripErr > maxErrBeats) return;
      // Compare against binary 16th-note grid (0.25-beat steps)
      const binErr = Math.abs(localBeat - Math.round(localBeat * 4) / 4);
      sumTripletErr += tripErr;
      sumBinaryErr += binErr;
      if (k === 1 || k === 2) hasOffBinaryTriplet = true;
      assigned.set(k, cIdx);
    }

    // Require genuine ternary advantage (binary rhythms have sumBinaryErr ≈ 0 so they NEVER false-trigger!)
    if (!hasOffBinaryTriplet || sumBinaryErr < 0.05 || sumTripletErr >= sumBinaryErr * 0.52) {
      return;
    }

    const groupId = nextTupletGroupId++;
    const regionEvents: QuantizedNotationEvent[] = [];
    let cursor = winStartSlot;
    for (let k = 0; k < 3; k++) {
      const cIdx = assigned.get(k);
      const sc = slotSplit[k];
      if (cIdx === undefined) {
        regionEvents.push({
          keys: ['b/4'],
          accidentals: [null],
          duration: dur,
          isRest: true,
          startSlot: cursor,
          slotCount: sc,
          tuplet: { groupId, numNotes: 3, notesOccupied: 2 },
        });
      } else {
        const cl = clusters[cIdx];
        const sortedNotes = Array.from(new Set(cl.notes.map((n) => n.note)))
          .sort((a, b) => a - b)
          .slice(0, 5);
        const mapped = sortedNotes.map((p) =>
          midiToVexKey(p + octaveDisplayShift, preferFlats, keySpec)
        );
        const maxVel = Math.max(...cl.notes.map((n) => n.velocity));
        const maxDurMs = Math.max(...cl.notes.map((n) => n.durationMs));
        const idealMs = stepBeat * quarterMs;
        const firstGrace = cl.notes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;
        const firstArp = cl.notes.find((n) => n.arpeggio)?.arpeggio;
        const firstOrn = cl.notes.find((n) => n.ornament);
        const firstTrem = cl.notes.find((n) => n.tremolo)?.tremolo;
        const isMarc =
          maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);
        regionEvents.push({
          keys: mapped.map((m) => m.key),
          accidentals: mapped.map((m) => m.accidental),
          duration: dur,
          isRest: false,
          startSlot: cursor,
          slotCount: sc,
          staccato: maxDurMs <= idealMs * 0.52,
          accent: !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20,
          marcato: isMarc,
          ornament: firstOrn?.ornament,
          ornamentAccidental: firstOrn?.ornamentAccidental,
          tremolo: firstTrem,
          arpeggio: firstArp,
          graceNotes: firstGrace
            ? firstGrace.map((gp) => {
                const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
                return { keys: [gm.key], accidentals: [gm.accidental] };
              })
            : undefined,
          tuplet: { groupId, numNotes: 3, notesOccupied: 2 },
        });
        claimedClusterIndices.add(cIdx);
      }
      cursor += sc;
    }

    tripletRegions.set(winStartSlot, { startSlot: winStartSlot, totalSlots, events: regionEvents });
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      claimedSlots.add(s);
    }
  };

  // Detect authentic Quintuplets (5:4) & Sextuplets (6:4) in Simple Meters (Behind Bars p. 204-209):
  // Requires ALL 5 or 6 attacks present, strict 1-to-1 subdivision fit clearly superior to binary 16th/32nd grid,
  // and zero glissando/tremolo endpoints inside so normal rapid runs never turn into false tuplets!
  const tryDetectHigherTupletWindow = (
    winStartSlot: number,
    winBeats: number,
    numNotes: 5 | 6,
    dur: QuantizedDuration,
    slotSplit: number[],
    maxErrBeats: number
  ) => {
    const totalSlots = slotSplit.reduce((a, b) => a + b, 0);
    if (winStartSlot + totalSlots > slotsPerMeasure) return;
    if (winStartSlot === 0 && slots[0]?.isTieContinuation) return;
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      if (claimedSlots.has(s)) return;
    }

    const winStartBeat = winStartSlot / 8;
    const winEndBeat = winStartBeat + winBeats;
    const tolEdge = winBeats * 0.032;
    const winClusterIdxs: number[] = [];
    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const ob = clusters[c].onsetBeat;
      if (ob >= winStartBeat - tolEdge && ob < winEndBeat - tolEdge) {
        if (
          clusters[c].notes.some(
            (n) => n.glissStartId !== undefined || n.glissEndId !== undefined || n.tremolo !== undefined
          )
        ) {
          return;
        }
        winClusterIdxs.push(c);
      }
    }
    // Strict: ALL 5 or 6 attacks must be present (no partial rest-filled quintuplets/sextuplets)
    if (winClusterIdxs.length !== numNotes) return;

    const stepBeat = winBeats / numNotes;
    const binaryDiv = dur === '16' ? 4 : 2; // 16th grid for 1-beat 5/6-tuplets; 8th grid for 2-beat 5/6-tuplets
    const assigned = new Map<number, number>();
    let sumTupletErr = 0;
    let sumBinaryErr = 0;
    let offBinaryCount = 0;

    for (const cIdx of winClusterIdxs) {
      const relB = clusters[cIdx].onsetBeat - winStartBeat;
      const slotK = Math.round(relB / stepBeat);
      if (slotK < 0 || slotK >= numNotes || assigned.has(slotK)) return;
      const tErr = Math.abs(relB - slotK * stepBeat);
      if (tErr > maxErrBeats) return;
      const binErr = Math.abs(relB - Math.round(relB * binaryDiv) / binaryDiv);
      if (binErr >= (dur === '16' ? 0.038 : 0.065)) offBinaryCount++;
      sumTupletErr += tErr;
      sumBinaryErr += binErr;
      assigned.set(slotK, cIdx);
    }

    if (assigned.size !== numNotes) return;
    if (offBinaryCount < 3) return;
    if (sumTupletErr >= sumBinaryErr * 0.48) return;

    // Verify uniform inter-onset rhythm (reject uneven rubato bursts masquerading as 5/6-tuplets)
    const stepDts: number[] = [];
    for (let k = 1; k < numNotes; k++) {
      const a = clusters[assigned.get(k - 1)!].onsetBeat;
      const b = clusters[assigned.get(k)!].onsetBeat;
      stepDts.push(b - a);
    }
    const avgDt = stepDts.reduce((a, b) => a + b, 0) / stepDts.length;
    for (const dt of stepDts) {
      if (Math.abs(dt - avgDt) > stepBeat * 0.34) return;
    }

    const groupId = nextTupletGroupId++;
    const regionEvents: QuantizedNotationEvent[] = [];
    const idealMs = stepBeat * quarterMs;
    let cursor = winStartSlot;

    for (let k = 0; k < numNotes; k++) {
      const sc = slotSplit[k];
      const cIdx = assigned.get(k)!;
      const cl = clusters[cIdx];
      const allSorted = Array.from(new Set(cl.notes.map((n) => n.note))).sort((a, b) => a - b);
      const sortedNotes =
        allSorted.length <= 4 ? allSorted : [allSorted[0], ...allSorted.slice(-3)];
      const mapped = sortedNotes.map((n) =>
        midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
      );
      const maxVel = Math.max(...cl.notes.map((n) => n.velocity));
      const maxDurMs = Math.max(...cl.notes.map((n) => n.durationMs));
      const firstArp = cl.notes.find((n) => n.arpeggio)?.arpeggio;
      const firstGrace = cl.notes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;
      const firstOrn = cl.notes.find((n) => n.ornament);
      const isMarc = maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);

      regionEvents.push({
        keys: mapped.map((m) => m.key),
        accidentals: mapped.map((m) => m.accidental),
        duration: dur,
        isRest: false,
        startSlot: cursor,
        slotCount: sc,
        staccato: maxDurMs <= idealMs * 0.48,
        accent: !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20,
        marcato: isMarc,
        ornament: firstOrn?.ornament,
        ornamentAccidental: firstOrn?.ornamentAccidental,
        arpeggio: firstArp,
        graceNotes: firstGrace
          ? firstGrace.map((gp) => {
              const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
              return { keys: [gm.key], accidentals: [gm.accidental] };
            })
          : undefined,
        tuplet: { groupId, numNotes, notesOccupied: 4 },
      });
      claimedClusterIndices.add(cIdx);
      cursor += sc;
    }

    tripletRegions.set(winStartSlot, { startSlot: winStartSlot, totalSlots, events: regionEvents });
    for (let s = winStartSlot; s < winStartSlot + totalSlots; s++) {
      claimedSlots.add(s);
    }
  };

  if (!isCompound && clusters.length >= 2) {
    // 1) Quarter-note triplets (3 quarters in 2 beats: e.g. Beat 1-2 or Beat 3-4 in 4/4)
    for (let s = 0; s + 16 <= slotsPerMeasure; s += 16) {
      tryDetectTripletWindow(s, 2.0, 'q', [5, 6, 5], 0.11);
    }
    // 2) Eighth-note triplets (3 eighths in 1 beat: Beat 1, 2, 3, 4)
    for (let s = 0; s + 8 <= slotsPerMeasure; s += 8) {
      tryDetectTripletWindow(s, 1.0, '8', [3, 2, 3], 0.085);
    }
    // 3) Eighth-note Sextuplets (6:4 in 2 beats) & Quintuplets (5:4 in 2 beats)
    for (let s = 0; s + 16 <= slotsPerMeasure; s += 16) {
      tryDetectHigherTupletWindow(s, 2.0, 6, '8', [3, 3, 2, 3, 3, 2], 0.055);
      tryDetectHigherTupletWindow(s, 2.0, 5, '8', [3, 3, 4, 3, 3], 0.055);
    }
    // 4) Sixteenth-note Sextuplets (6:4 in 1 beat) & Quintuplets (5:4 in 1 beat) BEFORE split 16th triplets
    for (let s = 0; s + 8 <= slotsPerMeasure; s += 8) {
      tryDetectHigherTupletWindow(s, 1.0, 6, '16', [2, 1, 1, 2, 1, 1], 0.038);
      tryDetectHigherTupletWindow(s, 1.0, 5, '16', [2, 2, 1, 2, 1], 0.038);
    }
    // 5) Sixteenth-note triplets (3 sixteenths in 1 eighth = 0.5 beat, strict tolerance)
    for (let s = 0; s + 4 <= slotsPerMeasure; s += 4) {
      tryDetectTripletWindow(s, 0.5, '16', [1, 2, 1], 0.048);
    }
  }

  // Step 1C: 64th-Note Dense Run Detector & Monotonic Anti-Collision Builder (Behind Bars / Dorico):
  // Slow rubato cadenzas & rapid arpeggio/scale runs (> 4 sequential attacks per 8th-note bin, or
  // sub-32nd sequential steps < 0.095 beats that would overflow/collide on the 32nd-note grid) MUST
  // upgrade to a 64th-note sub-grid (8 sub-slots per 8th bin) with monotonic non-colliding placement
  // so sequential melodic notes NEVER smash into fake dissonant minor-2nd chords!
  {
    const numEighthBins = Math.floor(slotsPerMeasure / 4);
    const binClusters64: number[][] = Array.from({ length: numEighthBins }, () => []);
    const binBlocked64: boolean[] = Array.from({ length: numEighthBins }, (_, b) => {
      if (b === 0 && slots[0]?.isTieContinuation) return true;
      for (let s = b * 4; s < b * 4 + 4; s++) {
        if (claimedSlots.has(s)) return true;
      }
      return false;
    });

    for (let c = 0; c < clusters.length; c++) {
      if (claimedClusterIndices.has(c)) continue;
      const rawSub = Math.max(0, Math.min(slotsPerMeasure * 2 - 1, Math.round(clusters[c].onsetBeat * 16)));
      const b = Math.floor(rawSub / 8);
      if (b < 0 || b >= numEighthBins) continue;
      if (
        clusters[c].notes.some(
          (n) =>
            n.glissStartId !== undefined ||
            n.glissEndId !== undefined ||
            n.tremolo !== undefined ||
            n.ornament !== undefined
        )
      ) {
        binBlocked64[b] = true;
      }
      binClusters64[b].push(c);
    }

    const active64Bins = new Set<number>();
    for (let b = 0; b < numEighthBins; b++) {
      if (binBlocked64[b]) continue;
      const idxs = binClusters64[b];
      if (idxs.length >= 5) {
        // Pigeonhole guarantee: >= 5 distinct sequential attacks cannot fit in 4 thirty-second slots!
        active64Bins.add(b);
        continue;
      }
      if (idxs.length >= 3) {
        let hasSub32NewPitchStep = false;
        let has32Collision = false;
        const seen32 = new Set<number>();
        for (let k = 0; k < idxs.length; k++) {
          const cur = clusters[idxs[k]];
          const s32 = Math.round(cur.onsetBeat * 8);
          if (seen32.has(s32)) has32Collision = true;
          seen32.add(s32);
          if (k > 0) {
            const prev = clusters[idxs[k - 1]];
            const dtB = cur.onsetBeat - prev.onsetBeat;
            const hasDiffPitch = cur.notes.some((n) => !prev.notes.some((pn) => pn.note === n.note));
            if (dtB < 0.095 && hasDiffPitch) {
              hasSub32NewPitchStep = true;
            }
          }
        }
        const allShortInBin = idxs.every(
          (ci) => Math.max(...clusters[ci].notes.map(getNoteDurBeats)) <= 0.25
        );
        if (hasSub32NewPitchStep && (idxs.length >= 4 || (has32Collision && allShortInBin))) {
          active64Bins.add(b);
        }
      }
    }

    // Helper: split a span inside a 64th sub-grid cleanly along 8th (8), 16th (4), 32nd (2) boundaries
    const pick64Duration = (
      subIdx: number,
      spanSubs: number,
      isRest: boolean
    ): { dur: QuantizedDuration; subs: number } => {
      const posInEighth = subIdx % 8;
      const availInEighth = Math.min(spanSubs, 8 - posInEighth);
      if (posInEighth === 0) {
        if (availInEighth === 8) return { dur: '8', subs: 8 };
        if (availInEighth >= 6) return { dur: '16d', subs: 6 };
        if (availInEighth >= 4) return { dur: '16', subs: 4 };
        if (availInEighth === 3 && !isRest) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      if (posInEighth === 4) {
        if (availInEighth === 4) return { dur: '16', subs: 4 };
        if (availInEighth === 3 && !isRest) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      if (posInEighth % 2 === 0) {
        const capped = Math.min(availInEighth, 4 - (posInEighth % 4));
        if (capped >= 2) return { dur: '32', subs: 2 };
        return { dur: '64', subs: 1 };
      }
      // Clean syncopated `64 + 32d` / `64 + 32 + 64` inside a 16th group instead of awkward `64 ~ 64` micro-ties!
      if (!isRest && (posInEighth === 1 || posInEighth === 5)) {
        if (availInEighth === 3) return { dur: '32d', subs: 3 };
        if (availInEighth >= 2) return { dur: '32', subs: 2 };
      }
      return { dur: '64', subs: 1 };
    };

    // Group adjacent active64Bins into contiguous regions so rapid runs flow smoothly across 8th boundaries
    let b = 0;
    while (b < numEighthBins) {
      if (!active64Bins.has(b)) {
        b++;
        continue;
      }
      const runStartBin = b;
      while (b + 1 < numEighthBins && active64Bins.has(b + 1)) {
        b++;
      }
      const runEndBin = b;
      b++;

      const runStartSlot = runStartBin * 4;
      const runTotalSlots = (runEndBin - runStartBin + 1) * 4;
      const totalSubSlots = runTotalSlots * 2;
      const runStartBeat = runStartSlot / 8;

      const runClusterIdxs: number[] = [];
      for (let rb = runStartBin; rb <= runEndBin; rb++) {
        runClusterIdxs.push(...binClusters64[rb]);
      }
      runClusterIdxs.sort((a, cIdx) => clusters[a].onsetBeat - clusters[cIdx].onsetBeat);

      // Monotonic non-colliding placement with back-shift compaction -> 0 fake chords!
      const subClusters: (number[] | null)[] = Array.from({ length: totalSubSlots }, () => null);
      let lastSub = -1;
      for (const cIdx of runClusterIdxs) {
        const rawSub = (clusters[cIdx].onsetBeat - runStartBeat) * 16;
        let target = Math.max(0, Math.min(totalSubSlots - 1, Math.round(rawSub)));
        if (target <= lastSub) {
          if (lastSub + 1 < totalSubSlots) {
            target = lastSub + 1;
          } else {
            // Back-shift compaction: pull the packed suffix left by 1 into the nearest free gap
            let freeIdx = -1;
            for (let k = totalSubSlots - 1; k >= 0; k--) {
              if (subClusters[k] === null) {
                freeIdx = k;
                break;
              }
            }
            if (freeIdx >= 0) {
              for (let k = freeIdx; k < totalSubSlots - 1; k++) {
                subClusters[k] = subClusters[k + 1];
              }
              subClusters[totalSubSlots - 1] = null;
              target = totalSubSlots - 1;
            } else {
              // Extreme > 16 notes/beat burst: fallback to last sub-slot
              target = totalSubSlots - 1;
            }
          }
        }
        if (subClusters[target] === null) {
          subClusters[target] = [cIdx];
          lastSub = target;
        } else {
          subClusters[target]!.push(cIdx);
        }
      }

      // Snap slightly late 8th-boundary 64th entries (`8*k + 1` with empty `8*k`, rawOffset <= 1.35 subs)
      // cleanly onto `8*k` so arpeggios start squarely on the 8th beat without leading `64r` or `~ 64` overhang ties!
      for (let edge = 0; edge < totalSubSlots; edge += 8) {
        if (
          subClusters[edge] === null &&
          edge + 1 < totalSubSlots &&
          subClusters[edge + 1] !== null &&
          (edge === 0 || subClusters[edge - 1] === null)
        ) {
          const edgeC = clusters[subClusters[edge + 1]![0]];
          const edgeRawSub = (edgeC.onsetBeat - (runStartBeat + (edge / 8) * 0.5)) * 16;
          if (edgeRawSub <= 1.35) {
            subClusters[edge] = subClusters[edge + 1];
            subClusters[edge + 1] = null;
          }
        }
      }

      const regionEvents: QuantizedNotationEvent[] = [];
      let subIdx = 0;
      const sixtyFourthMs = thirtySecondMs * 0.5;
      while (subIdx < totalSubSlots) {
        const bucket = subClusters[subIdx];
        if (!bucket || bucket.length === 0) {
          let emptySubs = 0;
          while (subIdx + emptySubs < totalSubSlots && !subClusters[subIdx + emptySubs]) {
            emptySubs++;
          }
          const { dur, subs } = pick64Duration(subIdx, emptySubs, true);
          regionEvents.push({
            keys: ['b/4'],
            accidentals: [null],
            duration: dur,
            isRest: true,
            startSlot: runStartSlot + subIdx / 2,
            slotCount: subs / 2,
          });
          subIdx += subs;
        } else {
          let freeSubUntil = 1;
          while (subIdx + freeSubUntil < totalSubSlots && !subClusters[subIdx + freeSubUntil]) {
            freeSubUntil++;
          }

          const bucketNotes = bucket.flatMap((cIdx) => clusters[cIdx].notes);
          const allSorted = Array.from(new Set(bucketNotes.map((n) => n.note))).sort((a, z) => a - z);
          const sortedNotes =
            allSorted.length <= 5 ? allSorted : [allSorted[0], ...allSorted.slice(-4)];
          const mapped = sortedNotes.map((n) =>
            midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
          );
          const maxVel = Math.max(...bucketNotes.map((n) => n.velocity));
          const maxRawDurMs = Math.max(...bucketNotes.map((n) => n.durationMs));
          const anyPedaled = bucketNotes.some((n) => getPedalHoldEndMs(n) !== null);
          const firstArp = bucketNotes.find((n) => n.arpeggio)?.arpeggio;
          const firstGrace = bucketNotes.find((n) => n.graceNotes && n.graceNotes.length > 0)?.graceNotes;

          // Keep flowing cadenza/run legato without ugly `64r`/`32r` micro-rests between consecutive notes!
          let remainingSubs = freeSubUntil;
          if (
            freeSubUntil >= 4 &&
            !anyPedaled &&
            maxRawDurMs < freeSubUntil * sixtyFourthMs * 0.45
          ) {
            const rawSubs = Math.max(1, Math.round(maxRawDurMs / Math.max(1, sixtyFourthMs)));
            remainingSubs = Math.min(freeSubUntil, Math.max(2, rawSubs));
          }

          const isMarc = maxVel >= 114 && (maxVel >= measureAvgVel + 22 || maxVel >= 118);
          const isAcc = !isMarc && maxVel >= 96 && maxVel >= measureAvgVel + 20;
          const mappedGraces = firstGrace
            ? firstGrace.map((gp) => {
                const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
                return { keys: [gm.key], accidentals: [gm.accidental] };
              })
            : undefined;

          let isFirstChunk = true;
          while (remainingSubs > 0 && subIdx < totalSubSlots) {
            const { dur, subs } = pick64Duration(subIdx, remainingSubs, false);
            const leftover = remainingSubs - subs;
            regionEvents.push({
              keys: mapped.map((m) => m.key),
              accidentals: mapped.map((m) => m.accidental),
              duration: dur,
              isRest: false,
              startSlot: runStartSlot + subIdx / 2,
              slotCount: subs / 2,
              tieToNext: leftover > 0,
              tieFromPrev: !isFirstChunk,
              accent: isFirstChunk && isAcc ? true : undefined,
              marcato: isFirstChunk && isMarc ? true : undefined,
              arpeggio: isFirstChunk ? firstArp : undefined,
              graceNotes: isFirstChunk ? mappedGraces : undefined,
            });
            subIdx += subs;
            remainingSubs -= subs;
            isFirstChunk = false;
          }
        }
      }

      for (const cIdx of runClusterIdxs) {
        claimedClusterIndices.add(cIdx);
      }
      tripletRegions.set(runStartSlot, {
        startSlot: runStartSlot,
        totalSlots: runTotalSlots,
        events: regionEvents,
      });
      for (let s = runStartSlot; s < runStartSlot + runTotalSlots; s++) {
        claimedSlots.add(s);
      }
    }
  }

  const remainingClusters = clusters.filter((_, idx) => !claimedClusterIndices.has(idx));

  // Step 2: Strict Adaptive Per-Eighth-Note 32nd-Note Detection (Behind Bars / Dorico style):
  // Normal passages snap cleanly to the 16th grid (even 32nd slots);
  // 32nd-note (เขบ็ดสามชั้น) resolution ONLY unlocks for genuine 32nd passages — NEVER for a single rushed pair!
  // Criteria:
  //   A) >= 3 distinct attacks inside one 8th-note bin (unmistakable 32nd burst), OR
  //   B) >= 4 consecutive rapid attacks (>= 3 consecutive steps < 0.185 beats) spanning adjacent bins, OR
  //   C) Crisp dotted-16th + 32nd (16d + 32) figure cleanly framed by 8th boundaries with short 32nd duration.
  const active32Bins = new Set<number>();
  const binClusterIdxs = new Map<number, number[]>();
  const clusterBins: number[] = [];
  for (let c = 0; c < remainingClusters.length; c++) {
    const raw32 = remainingClusters[c].onsetBeat * 8;
    const bin = Math.floor(Math.max(0, Math.round(raw32)) / 4);
    clusterBins.push(bin);
    const list = binClusterIdxs.get(bin);
    if (list) list.push(c);
    else binClusterIdxs.set(bin, [c]);
  }
  for (const [bin, idxs] of binClusterIdxs.entries()) {
    if (idxs.length >= 3) {
      // Require at least ONE genuine 32nd-speed step (< 0.178 beats = 71% of a 16th) inside the bin
      // so three slightly rushed 16th notes (0.19-0.23 beats apart) NEVER shatter into `32 + 32r + 32 + 32`!
      let hasFast32Step = false;
      for (let k = 1; k < idxs.length; k++) {
        const dtBeats =
          remainingClusters[idxs[k]].onsetBeat - remainingClusters[idxs[k - 1]].onsetBeat;
        if (dtBeats < 0.25 * 0.71) {
          hasFast32Step = true;
          break;
        }
      }
      if (hasFast32Step) {
        active32Bins.add(bin);
      }
    }
  }

  // B) Continuous rapid 32nd run (>= 4 attacks in a row with dtBeats < 0.185)
  let runStart = 0;
  for (let c = 1; c <= remainingClusters.length; c++) {
    const isRapidStep =
      c < remainingClusters.length &&
      remainingClusters[c].onsetBeat - remainingClusters[c - 1].onsetBeat < 0.25 * 0.74;
    if (!isRapidStep) {
      const runLen = c - runStart;
      if (runLen >= 4) {
        for (let k = runStart; k < c; k++) {
          active32Bins.add(clusterBins[k]);
        }
      }
      runStart = c;
    }
  }

  // C) Crisp 16d + 32 figure: slot 0 -> slot 3 (short 32nd <= 0.22 beat) -> next 8th slot 4
  for (let c = 1; c < remainingClusters.length - 1; c++) {
    const raw32 = remainingClusters[c].onsetBeat * 8;
    const bin = clusterBins[c];
    const targetSlot = bin * 4 + 3;
    if (Math.abs(raw32 - targetSlot) <= 0.13) {
      const prevRaw32 = remainingClusters[c - 1].onsetBeat * 8;
      const nextRaw32 = remainingClusters[c + 1].onsetBeat * 8;
      const maxClusterDurBeats = Math.max(...remainingClusters[c].notes.map(getNoteDurBeats));
      if (
        Math.abs(prevRaw32 - bin * 4) <= 0.18 &&
        Math.abs(nextRaw32 - (bin + 1) * 4) <= 0.18 &&
        maxClusterDurBeats <= 0.22
      ) {
        active32Bins.add(bin);
      }
    }
  }

  const slotOriginOnsetMs: (number | null)[] = Array.from({ length: slotsPerMeasure }, () => null);
  const slotOriginBeat: (number | null)[] = Array.from({ length: slotsPerMeasure }, () => null);

  const isSlotFree = (s: number): boolean =>
    s >= 0 &&
    s < slotsPerMeasure &&
    !claimedSlots.has(s) &&
    (!slots[s] || slots[s]!.isTieContinuation === true);

  const moveSlot = (from: number, to: number) => {
    slots[to] = slots[from];
    slotOriginOnsetMs[to] = slotOriginOnsetMs[from];
    slotOriginBeat[to] = slotOriginBeat[from];
    slots[from] = null;
    slotOriginOnsetMs[from] = null;
    slotOriginBeat[from] = null;
  };

  const placeIntoSlot = (
    slot: number,
    n: AnnotatedMidiNote,
    durSlots: number,
    isPedaled = false,
    clusterOnsetMs?: number
  ) => {
    if (claimedSlots.has(slot)) return;
    const existing = slots[slot];
    if (!existing || existing.isTieContinuation) {
      slots[slot] = {
        notes: [n.note],
        durationSlots: durSlots,
        rawDurationMs: n.durationMs,
        maxVelocity: n.velocity,
        isPedaled,
        isTieContinuation: false,
        arpeggio: n.arpeggio,
        ornament: n.ornament,
        ornamentAccidental: n.ornamentAccidental,
        tremolo: n.tremolo,
        tremoloPairId: n.tremoloPairId,
        tremoloPairRole: n.tremoloPairRole,
        graceNotes: n.graceNotes,
        glissStartId: n.glissStartId,
        glissStartNote: n.glissStartId ? n.note : undefined,
        glissEndId: n.glissEndId,
        glissEndNote: n.glissEndId ? n.note : undefined,
      };
    } else if (!existing.notes.includes(n.note)) {
      // Hard Guard (Behind Bars): NEVER merge a distinct sequential cluster into an existing vertical chord
      const prevOnsetMs = slotOriginOnsetMs[slot];
      if (
        prevOnsetMs !== null &&
        clusterOnsetMs !== undefined &&
        Math.abs(clusterOnsetMs - prevOnsetMs) > chordWindowMs
      ) {
        return;
      }
      existing.notes.push(n.note);
      existing.durationSlots = Math.max(existing.durationSlots, durSlots);
      existing.rawDurationMs = Math.max(existing.rawDurationMs, n.durationMs);
      existing.maxVelocity = Math.max(existing.maxVelocity, n.velocity);
      if (isPedaled) existing.isPedaled = true;
      if (n.arpeggio && !existing.arpeggio) existing.arpeggio = n.arpeggio;
      if (n.ornament && !existing.ornament) {
        existing.ornament = n.ornament;
        existing.ornamentAccidental = n.ornamentAccidental;
      }
      if (n.tremolo && !existing.tremolo) existing.tremolo = n.tremolo;
      if (n.tremoloPairId && !existing.tremoloPairId) {
        existing.tremoloPairId = n.tremoloPairId;
        existing.tremoloPairRole = n.tremoloPairRole;
      }
      if (n.graceNotes && !existing.graceNotes) existing.graceNotes = n.graceNotes;
      if (n.glissStartId && !existing.glissStartId) {
        existing.glissStartId = n.glissStartId;
        existing.glissStartNote = n.note;
      }
      if (n.glissEndId && !existing.glissEndId) {
        existing.glissEndId = n.glissEndId;
        existing.glissEndNote = n.note;
      }
    }
  };

  for (let ci = 0; ci < remainingClusters.length; ci++) {
    const cluster = remainingClusters[ci];
    const raw32 = cluster.onsetBeat * 8;
    const bin = Math.floor(Math.max(0, Math.round(raw32)) / 4);
    const use32 = active32Bins.has(bin);

    let slot: number;
    let placedAs32 = use32;
    if (use32) {
      slot = Math.min(slotsPerMeasure - 1, Math.max(0, Math.round(raw32)));
      // Clamp away from claimed 64th/tuplet regions so boundary notes (e.g. A5 right before a 64th cascade) never drop!
      if (claimedSlots.has(slot)) {
        if (slot - 1 >= 0 && !claimedSlots.has(slot - 1)) {
          slot = slot - 1;
        } else if (slot + 1 < slotsPerMeasure && !claimedSlots.has(slot + 1)) {
          slot = slot + 1;
        }
      }
      // Preserve sequential 32nd-note attacks in fast rubato runs (never smash onto an already occupied 32nd slot)
      const existingAt32 = slots[slot];
      const prevOnset32 = slotOriginOnsetMs[slot];
      if (
        existingAt32 &&
        !existingAt32.isTieContinuation &&
        (prevOnset32 === null || Math.abs(cluster.onsetMs - prevOnset32) > chordWindowMs)
      ) {
        if (isSlotFree(slot + 1)) {
          slot = slot + 1;
        } else if (isSlotFree(slot - 1)) {
          // Shift the earlier occupied slot back by 1 into the free 32nd slot to preserve strict sequential order!
          moveSlot(slot, slot - 1);
        } else if (isSlotFree(slot + 2)) {
          slot = slot + 2;
        } else if (
          isSlotFree(slot - 2) &&
          slot - 1 >= 0 &&
          !claimedSlots.has(slot - 1) &&
          slots[slot - 1] &&
          !slots[slot - 1]!.isTieContinuation
        ) {
          moveSlot(slot - 1, slot - 2);
          moveSlot(slot, slot - 1);
        }
      }
    } else {
      slot = Math.min(slotsPerMeasure - 2, Math.max(0, Math.round(cluster.onsetBeat * 4) * 2));
      if (claimedSlots.has(slot)) {
        if (slot - 1 >= 0 && !claimedSlots.has(slot - 1)) {
          slot = slot - 1;
          placedAs32 = true;
          active32Bins.add(Math.floor(slot / 4));
        } else if (slot + 2 < slotsPerMeasure && !claimedSlots.has(slot + 2)) {
          slot = slot + 2;
        }
      }
      const existingAt16 = slots[slot];
      if (existingAt16 && !existingAt16.isTieContinuation) {
        const hasNewPitch = cluster.notes.some((n) => !existingAt16.notes.includes(n.note));
        const prevOnsetMs = slotOriginOnsetMs[slot];
        const prevBeat = slotOriginBeat[slot];
        const dtBeats = prevBeat !== null ? cluster.onsetBeat - prevBeat : 0;
        const isDistinctSequential =
          prevOnsetMs !== null && Math.abs(cluster.onsetMs - prevOnsetMs) > chordWindowMs;

        if (hasNewPitch && isDistinctSequential) {
          let resolved = false;
          // Step A (16th-grid neighbor): For 16th-scale sequential gaps (dtBeats >= 0.14),
          // resolve onto an adjacent free 16th slot (slot-2 or slot+2) before escalating to 32nd precision.
          if (dtBeats >= 0.14 && slot % 2 === 0) {
            if (isSlotFree(slot - 2) && prevBeat !== null && prevBeat * 4 < slot / 2) {
              moveSlot(slot, slot - 2);
              resolved = true;
            } else if (isSlotFree(slot + 2)) {
              slot = slot + 2;
              resolved = true;
            }
          }

          // Step B (32nd-grid neighbor): Activate 32nd precision for this bin and place at slot + 1
          // or shift existingAt16 to slot - 1 — NO duration barrier so held/legato/pedaled notes never smash into chords!
          if (!resolved) {
            if (isSlotFree(slot + 1)) {
              active32Bins.add(Math.floor(slot / 4));
              slot = slot + 1;
              placedAs32 = true;
              active32Bins.add(Math.floor(slot / 4));
              resolved = true;
            } else if (isSlotFree(slot - 1)) {
              moveSlot(slot, slot - 1);
              placedAs32 = true;
              active32Bins.add(Math.floor((slot - 1) / 4));
              active32Bins.add(Math.floor(slot / 4));
              resolved = true;
            }
          }

          // Step C (Local ripple search within ±2 slots): Preserve strict chronological order in dense rubato
          if (!resolved) {
            if (isSlotFree(slot + 2)) {
              slot = slot + 2;
              resolved = true;
            } else if (
              isSlotFree(slot - 2) &&
              slot - 1 >= 0 &&
              !claimedSlots.has(slot - 1) &&
              slots[slot - 1] &&
              !slots[slot - 1]!.isTieContinuation
            ) {
              moveSlot(slot - 1, slot - 2);
              moveSlot(slot, slot - 1);
              placedAs32 = true;
              active32Bins.add(Math.floor((slot - 2) / 4));
              active32Bins.add(Math.floor((slot - 1) / 4));
              active32Bins.add(Math.floor(slot / 4));
              resolved = true;
            }
          }
          // Step D: Natural legato truncation of existingAt16 happens automatically via `freeUntil` during emission.
        }
      }
    }

    if (slotOriginOnsetMs[slot] === null) {
      slotOriginOnsetMs[slot] = cluster.onsetMs;
      slotOriginBeat[slot] = cluster.onsetBeat;
    }
    for (const n of cluster.notes) {
      const { durBeats, isPedaled } = getMusicalDurBeats(n);
      const durSlots = placedAs32
        ? Math.max(1, Math.round(durBeats * 8))
        : Math.max(2, Math.round(durBeats * 4) * 2);
      placeIntoSlot(slot, n, durSlots, isPedaled, cluster.onsetMs);
    }
  }

  // Rule (Behind Bars p. 160): Completely empty bar in ANY time signature -> single centered Whole-Bar Rest!
  const hasAnyNote =
    tripletRegions.size > 0 || slots.some((s) => s !== null && s.notes.length > 0);
  if (!hasAnyNote) {
    return {
      events: [
        {
          keys: ['b/4'],
          accidentals: [null],
          duration: 'w',
          isRest: true,
          isWholeBarRest: true,
          startSlot: 0,
          slotCount: slotsPerMeasure,
        },
      ],
      nextCarryNotes: [],
      nextCarrySlots: 0,
      eventVelocities: [null],
    };
  }

  const events: QuantizedNotationEvent[] = [];
  const eventVelocities: (number | null)[] = [];
  const eventMeta: ({ topMidi: number; rawDurMs: number; keyCount: number } | null)[] = [];
  let idx = 0;
  let nextCarryNotes: number[] = [];
  let nextCarrySlots = 0;
  const beatSize = isCompound ? 12 : 8;

  while (idx < slotsPerMeasure) {
    // Emit pre-built Triplet / Quintuplet / Sextuplet region cleanly when cursor reaches it
    const tripRegion = tripletRegions.get(idx);
    if (tripRegion) {
      events.push(...tripRegion.events);
      for (const te of tripRegion.events) {
        eventVelocities.push(te.isRest ? null : measureAvgVel);
        eventMeta.push(null);
      }
      idx += tripRegion.totalSlots;
      continue;
    }

    const group = slots[idx];

    if (!group || group.notes.length === 0) {
      let emptyLen = 0;
      while (
        idx + emptyLen < slotsPerMeasure &&
        !claimedSlots.has(idx + emptyLen) &&
        (!slots[idx + emptyLen] || slots[idx + emptyLen]!.notes.length === 0)
      ) {
        emptyLen++;
      }

      // Snap partial rests strictly to beat boundaries (never obscure beat starts)
      const nextBeat = Math.min(slotsPerMeasure, Math.floor(idx / beatSize) * beatSize + beatSize);
      const restSpan = idx % beatSize === 0 ? emptyLen : Math.min(emptyLen, nextBeat - idx);
      const { dur, step } = pickDurationForSpan(idx, restSpan, slotsPerMeasure, true, isCompound);

      events.push({
        keys: ['b/4'],
        accidentals: [null],
        duration: dur,
        isRest: true,
        startSlot: idx,
        slotCount: step,
      });
      eventVelocities.push(null);
      eventMeta.push(null);
      idx += step;
    } else {
      let freeUntil = 1;
      while (
        idx + freeUntil < slotsPerMeasure &&
        !claimedSlots.has(idx + freeUntil) &&
        (!slots[idx + freeUntil] || slots[idx + freeUntil]!.notes.length === 0)
      ) {
        freeUntil++;
      }

      const allSorted = [...group.notes].sort((a, b) => a - b);
      const maxChordNotes = group.arpeggio ? 6 : 5;
      // Preserve lowest bass tone, highest melody tone, and unique pitch classes (3rd/7th/extensions)
      // before keeping interior octave doublings when pruning dense chords!
      let sortedNotes: number[];
      if (allSorted.length <= maxChordNotes) {
        sortedNotes = allSorted;
      } else {
        const lowest = allSorted[0];
        const highest = allSorted[allSorted.length - 1];
        const seenPcs = new Set<number>([((lowest % 12) + 12) % 12, ((highest % 12) + 12) % 12]);
        const uniqueInterior: number[] = [];
        const doubledInterior: number[] = [];
        for (let k = allSorted.length - 2; k >= 1; k--) {
          const pitch = allSorted[k];
          const pc = ((pitch % 12) + 12) % 12;
          if (!seenPcs.has(pc)) {
            seenPcs.add(pc);
            uniqueInterior.push(pitch);
          } else {
            doubledInterior.push(pitch);
          }
        }
        const interiorBudget = maxChordNotes - 2;
        const keptInterior = [
          ...uniqueInterior.slice(0, interiorBudget),
          ...doubledInterior.slice(0, Math.max(0, interiorBudget - uniqueInterior.length)),
        ];
        sortedNotes = [lowest, ...keptInterior, highest].sort((a, b) => a - b);
      }
      const mapped = sortedNotes.map((n) =>
        midiToVexKey(n + octaveDisplayShift, preferFlats, keySpec)
      );
      const in32Bin = active32Bins.has(Math.floor(idx / 4));

      // Staccato / Staccatissimo Eighth-Note Promotion (Behind Bars — ONLY in non-32nd, UNPEDALED passages
      // with physically short acoustic duration <= 220ms; never mark 350-500ms slow-rubato notes staccato!)
      let effDurationSlots = group.durationSlots;
      let isStaccato = false;
      let isStaccatissimo = false;
      const canMarkStaccato =
        !in32Bin &&
        !group.isTieContinuation &&
        !group.isPedaled &&
        !group.ornament &&
        !group.tremolo &&
        group.rawDurationMs <= 220;
      if (
        canMarkStaccato &&
        idx % 4 === 0 &&
        freeUntil >= 4 &&
        effDurationSlots === 2 &&
        group.rawDurationMs <= sixteenthMs * 1.35
      ) {
        effDurationSlots = 4;
        if (group.rawDurationMs <= 55 && group.maxVelocity >= 72) {
          isStaccatissimo = true;
        } else {
          isStaccato = true;
        }
      } else if (
        canMarkStaccato &&
        effDurationSlots >= 4 &&
        effDurationSlots <= 8 &&
        group.rawDurationMs <= effDurationSlots * thirtySecondMs * 0.52
      ) {
        if (
          group.rawDurationMs <= 55 &&
          group.rawDurationMs <= effDurationSlots * thirtySecondMs * 0.28 &&
          group.maxVelocity >= 72
        ) {
          isStaccatissimo = true;
        } else {
          isStaccato = true;
        }
      }

      const isMarcato =
        !group.isTieContinuation &&
        group.maxVelocity >= 114 &&
        (group.maxVelocity >= measureAvgVel + 22 || group.maxVelocity >= 118);
      const isAccent =
        !isMarcato &&
        !group.isTieContinuation &&
        group.maxVelocity >= 96 &&
        group.maxVelocity >= measureAvgVel + 20;

      const groupStartIdx = idx;
      const reachesBarEnd = groupStartIdx + freeUntil === slotsPerMeasure;
      let remaining = Math.min(freeUntil, effDurationSlots);

      // Behind Bars Engraving Cleanup: Eliminate phantom micro-ties caused by warm human finger-lift / pedal tail!
      if (!in32Bin && remaining < freeUntil) {
        const endSlot = groupStartIdx + remaining;
        const overhangPastBeat = endSlot % beatSize;
        if (overhangPastBeat > 0 && overhangPastBeat <= 2 && remaining > overhangPastBeat) {
          remaining -= overhangPastBeat;
          effDurationSlots = remaining;
        } else if (
          overhangPastBeat === beatSize - 2 &&
          remaining >= beatSize + 4 &&
          remaining + 2 <= freeUntil
        ) {
          remaining += 2;
          effDurationSlots = remaining;
        }
      }
      // Close microscopic 1-slot (32nd) legato/re-strike gap before the next note (e.g. `32 + 32 + [32 + 32r] -> 32 + 32 + 16`)
      // when the note actually holds >= 60% of the full gap (piano key re-strike release time, NOT a real rest!).
      if (
        in32Bin &&
        !group.isTieContinuation &&
        freeUntil >= 2 &&
        freeUntil <= 4 &&
        remaining === freeUntil - 1 &&
        group.rawDurationMs >= freeUntil * thirtySecondMs * 0.6
      ) {
        remaining = freeUntil;
        effDurationSlots = Math.max(effDurationSlots, freeUntil);
      }
      // Universal Zero-32nd-Overhang Rule: NEVER split a chord/note into a microscopic `16 ~ 32`, `8 ~ 32`, or `q ~ 32`
      // tail crossing an 8th-note boundary by just 1 thirty-second slot!
      // Guard: never chop a genuinely sustained 2-slot singing note (e.g. 600ms F#6) down to `32 + 32r`!
      {
        const endSlotAfterClean = groupStartIdx + remaining;
        const crossesEighth =
          Math.floor(groupStartIdx / 4) < Math.floor((endSlotAfterClean - 1) / 4);
        const wouldChopLongNoteTo32 =
          remaining === 2 &&
          (group.isPedaled || group.rawDurationMs >= thirtySecondMs * 1.6);
        if (
          crossesEighth &&
          endSlotAfterClean % 4 === 1 &&
          remaining >= 2 &&
          !wouldChopLongNoteTo32
        ) {
          remaining -= 1;
          effDurationSlots = remaining;
        }
      }

      // Expressive Tenuto (—): genuinely leaned-into isolated warm weight clearly emphasized above bar average
      const isTenuto =
        !isStaccato &&
        !isStaccatissimo &&
        !isAccent &&
        !isMarcato &&
        !in32Bin &&
        !group.isTieContinuation &&
        !group.ornament &&
        !group.tremolo &&
        remaining >= 4 &&
        remaining <= 8 &&
        sortedNotes.length >= 2 &&
        group.maxVelocity >= 90 &&
        group.maxVelocity >= measureAvgVel + 10 &&
        group.rawDurationMs >= remaining * thirtySecondMs * 0.88 &&
        group.rawDurationMs <= remaining * thirtySecondMs * 1.15;

      const mappedGraces = group.graceNotes
        ? group.graceNotes.map((gp) => {
            const gm = midiToVexKey(gp + octaveDisplayShift, preferFlats, keySpec);
            return { keys: [gm.key], accidentals: [gm.accidental] };
          })
        : undefined;

      let isFirstChunk = true;
      const endsBeforeNextNote = groupStartIdx + remaining < groupStartIdx + freeUntil;

      // Split cleanly across beats / invisible barline / barlines with explicit ties ONLY where musically required
      while (remaining > 0 && idx < slotsPerMeasure) {
        const isTiedChunk = isFirstChunk ? Boolean(group.isTieContinuation) : true;
        // Behind Bars p. 226: Split whole-bar stem tremolos into two tied half notes so `//` / `///` always sit crisply on stems!
        const chunkCap =
          group.tremolo && !group.tremoloPairId && remaining >= 32 && idx === 0 ? 16 : remaining;
        const { dur, step } = pickDurationForSpan(
          idx,
          chunkCap,
          slotsPerMeasure,
          false,
          isCompound,
          isTiedChunk,
          endsBeforeNextNote
        );
        const leftoverInMeasure = remaining - step;
        const carryOverAmt = effDurationSlots - freeUntil;
        const crossesBar =
          !isFinalMeasure &&
          !group.tremoloPairId &&
          idx + step >= slotsPerMeasure &&
          reachesBarEnd &&
          carryOverAmt >= 4;

        // Cue-Size Ornamental / Ghost Fill Note (Behind Bars p. 574):
        // Whisper-soft rapid ornamental 16th/32nd fill clearly softer than the measure's main voice.
        // Never randomly shrink a single bounce hit inside a continuous same-pitch repeated-note ostinato!
        const topPitch = sortedNotes[sortedNotes.length - 1];
        let isRepeatedSamePitch = false;
        if (step <= 2 && group.maxVelocity > 44) {
          for (let s = Math.max(0, groupStartIdx - 4); s < groupStartIdx; s++) {
            const prevS = slots[s];
            if (prevS && prevS.notes.length > 0 && prevS.notes.includes(topPitch)) {
              isRepeatedSamePitch = true;
              break;
            }
          }
          if (!isRepeatedSamePitch) {
            for (let s = groupStartIdx + 1; s <= Math.min(slotsPerMeasure - 1, groupStartIdx + 4); s++) {
              const nextS = slots[s];
              if (nextS && nextS.notes.length > 0 && nextS.notes.includes(topPitch)) {
                isRepeatedSamePitch = true;
                break;
              }
            }
          }
        }
        const isCueNote =
          isFirstChunk &&
          !group.isTieContinuation &&
          !isRepeatedSamePitch &&
          !isAccent &&
          !isMarcato &&
          !group.ornament &&
          !group.tremolo &&
          !group.arpeggio &&
          !mappedGraces &&
          leftoverInMeasure === 0 &&
          !crossesBar &&
          step <= 2 &&
          group.maxVelocity > 0 &&
          group.maxVelocity <= 62 &&
          group.maxVelocity <= measureAvgVel - 14;

        const isFinalBarFermata =
          isFinalMeasure &&
          reachesBarEnd &&
          leftoverInMeasure === 0 &&
          !crossesBar &&
          step >= 8 &&
          group.rawDurationMs >= step * thirtySecondMs * 1.35;
        const isTempoDipFermata =
          tempoFermata &&
          isFirstChunk &&
          !group.isTieContinuation &&
          remaining >= 8 &&
          group.rawDurationMs >= remaining * thirtySecondMs * 0.9;

        events.push({
          keys: mapped.map((m) => m.key),
          accidentals: mapped.map((m) => m.accidental),
          duration: dur,
          isRest: false,
          isCue: isCueNote || undefined,
          startSlot: idx,
          slotCount: step,
          tieFromPrev: isFirstChunk ? group.isTieContinuation : true,
          tieToNext: leftoverInMeasure > 0 || crossesBar,
          staccato:
            isFirstChunk &&
            isStaccato &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar &&
            step <= 8,
          staccatissimo:
            isFirstChunk &&
            isStaccatissimo &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar &&
            step <= 8,
          tenuto:
            isFirstChunk &&
            isTenuto &&
            !isCueNote &&
            !group.isTieContinuation &&
            !leftoverInMeasure &&
            !crossesBar,
          accent: isFirstChunk && isAccent && !group.isTieContinuation,
          marcato: isFirstChunk && isMarcato && !group.isTieContinuation,
          fermata: isFinalBarFermata || isTempoDipFermata,
          ornament: isFirstChunk ? group.ornament : undefined,
          ornamentAccidental: isFirstChunk ? group.ornamentAccidental : undefined,
          tremolo: group.tremolo,
          tremoloPairId: isFirstChunk ? group.tremoloPairId : undefined,
          tremoloPairRole: isFirstChunk ? group.tremoloPairRole : undefined,
          arpeggio: isFirstChunk ? group.arpeggio : undefined,
          graceNotes: isFirstChunk ? mappedGraces : undefined,
          glissStartId: leftoverInMeasure === 0 ? group.glissStartId : undefined,
          glissStartKey:
            leftoverInMeasure === 0 && group.glissStartNote !== undefined
              ? midiToVexKey(group.glissStartNote + octaveDisplayShift, preferFlats, keySpec).key
              : undefined,
          glissEndId: isFirstChunk ? group.glissEndId : undefined,
          glissEndKey:
            isFirstChunk && group.glissEndNote !== undefined
              ? midiToVexKey(group.glissEndNote + octaveDisplayShift, preferFlats, keySpec).key
              : undefined,
        });
        eventVelocities.push(isFirstChunk && !group.isTieContinuation ? group.maxVelocity : null);
        eventMeta.push(
          isFirstChunk && !group.isTieContinuation
            ? {
                topMidi: sortedNotes[sortedNotes.length - 1],
                rawDurMs: group.rawDurationMs,
                keyCount: sortedNotes.length,
              }
            : null
        );

        if (crossesBar) {
          nextCarryNotes = sortedNotes;
          const cleanCarry = Math.max(4, Math.round(carryOverAmt / 4) * 4);
          nextCarrySlots = Math.min(slotsPerMeasure, cleanCarry);
        }

        idx += step;
        remaining -= step;
        isFirstChunk = false;
      }
    }
  }

  // Behind Bars p. 224-228 Engraving Invariants for Tremolos:
  // 1) `//` (16th-note tremolo) MUST sit on quarter note or longer (`slotCount >= 8`, never 8th/16th/32nd).
  // 2) `///` (32nd-note tremolo) MUST sit on eighth note or longer (`slotCount >= 4`, never 16th/32nd).
  // 3) Paired 2-note fingered tremolos (`start` + `end`) MUST be adjacent within the same measure;
  //    any orphaned half cleanly strips its broken pair metadata.
  for (const ev of events) {
    if (!ev.tremolo) continue;
    const minSlots = ev.tremolo === 2 ? 8 : 4;
    if (ev.isRest || ev.slotCount < minSlots) {
      delete ev.tremolo;
      delete ev.tremoloPairId;
      delete ev.tremoloPairRole;
    }
  }

  // Behind Bars Engraving Invariants for Grace Notes & Tenuto:
  // 1) Never wedge a grace note inside a 16th/32nd note OR on a mid-beam note (prevents grace-inside-beam crashes),
  //    nor onto a dense heavily-accidentalized chord where it would collide with stacked accidentals.
  // 2) Keep at most one emphasized Tenuto (`—`) per measure per staff so loud passages never spam `-` on every beat.
  let bestTenutoIdx = -1;
  let bestTenutoVel = -1;
  let tenutoCount = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.graceNotes && ev.graceNotes.length > 0) {
      const prev = i > 0 ? events[i - 1] : undefined;
      const isMidBeam =
        ev.slotCount <= 6 &&
        prev !== undefined &&
        !prev.isRest &&
        prev.slotCount <= 6 &&
        Math.floor(prev.startSlot / beatSize) === Math.floor(ev.startSlot / beatSize);
      const denseAccidentalChord =
        ev.keys.length >= 3 && ev.accidentals.filter((a) => a !== null).length >= 2;
      if (ev.isRest || ev.slotCount < 4 || isMidBeam || denseAccidentalChord) {
        delete ev.graceNotes;
      }
    }
    if (ev.tenuto) {
      tenutoCount++;
      const v = eventVelocities[i] ?? 0;
      if (v > bestTenutoVel) {
        bestTenutoVel = v;
        bestTenutoIdx = i;
      }
    }
  }
  if (tenutoCount > 1) {
    for (let i = 0; i < events.length; i++) {
      if (i !== bestTenutoIdx && events[i].tenuto) {
        events[i].tenuto = false;
      }
    }
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.tremoloPairId === undefined) continue;
    if (ev.tremoloPairRole === 'start') {
      const next = events[i + 1];
      const validPair =
        next !== undefined &&
        !next.isRest &&
        next.tremoloPairId === ev.tremoloPairId &&
        next.tremoloPairRole === 'end' &&
        next.tremolo === ev.tremolo;
      if (!validPair) {
        delete ev.tremoloPairId;
        delete ev.tremoloPairRole;
        if (ev.slotCount < 8) delete ev.tremolo;
      }
    } else if (ev.tremoloPairRole === 'end') {
      const prev = events[i - 1];
      const validPair =
        prev !== undefined &&
        !prev.isRest &&
        prev.tremoloPairId === ev.tremoloPairId &&
        prev.tremoloPairRole === 'start' &&
        prev.tremolo === ev.tremolo;
      if (!validPair) {
        delete ev.tremoloPairId;
        delete ev.tremoloPairRole;
        if (ev.slotCount < 8) delete ev.tremolo;
      }
    }
  }

  // Behind Bars p. 110-115: Detect Genuine Legato Phrase Slurs (distinct from same-pitch Ties!)
  // Strictly on Treble melody / Vocal Lead Sheets when consecutive different-pitch notes overlap smoothly.
  if (detectLegatoSlurs && events.length >= 2) {
    const isSlurEligible = (k: number): boolean => {
      const ev = events[k];
      const meta = eventMeta[k];
      if (!ev || !meta || ev.isRest) return false;
      if (
        ev.staccato ||
        ev.staccatissimo ||
        ev.marcato ||
        ev.tremolo ||
        ev.glissStartId !== undefined ||
        ev.glissEndId !== undefined ||
        ev.isCue ||
        ev.tieFromPrev ||
        ev.tieToNext ||
        ev.ornament ||
        (ev.graceNotes && ev.graceNotes.length > 0)
      ) {
        return false;
      }
      return meta.keyCount <= (isVocalMelody ? 1 : 2);
    };

    let nextSlurId = 1;
    let i = 0;
    while (i < events.length - 1) {
      if (!isSlurEligible(i)) {
        i++;
        continue;
      }
      let endIdx = i;
      while (endIdx + 1 < events.length && endIdx - i < 5) {
        if (!isSlurEligible(endIdx + 1)) break;
        const mCur = eventMeta[endIdx]!;
        const mNext = eventMeta[endIdx + 1]!;
        const pitchDiff = Math.abs(mNext.topMidi - mCur.topMidi);
        // Must connect DIFFERENT pitches smoothly (1..9 semitones; same pitch = repeated articulation/tie, not slur!)
        if (pitchDiff < 1 || pitchDiff > 9) break;
        const gapSlots = events[endIdx + 1].startSlot - events[endIdx].startSlot;
        const gapMs = gapSlots * thirtySecondMs;
        // True legato overlap/connection (94%+ on piano; 86%+ on vocal syllables)
        const minRatio = isVocalMelody ? 0.86 : 0.94;
        if (mCur.rawDurMs < gapMs * minRatio) break;
        endIdx++;
      }

      const noteCount = endIdx - i + 1;
      const totalSpanSlots =
        events[endIdx].startSlot + events[endIdx].slotCount - events[i].startSlot;
      if (noteCount >= (isVocalMelody ? 2 : 3) && totalSpanSlots >= 8) {
        const sid = nextSlurId++;
        events[i].slurStartId = sid;
        events[endIdx].slurEndId = sid;
        i = endIdx + 1;
      } else {
        i++;
      }
    }
  }

  // Breath Mark (SMuFL comma U+E4CE): mark clean phrase-end breath pauses on Vocal Melody lead sheets
  // (and conservative cantabile monophonic pauses) right before a short breath rest followed by a new phrase.
  if (isVocalMelody && events.length >= 3) {
    let phraseNotes = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.isRest) {
        phraseNotes++;
        const next = events[i + 1];
        const afterNext = events[i + 2];
        if (
          phraseNotes >= 2 &&
          !ev.tieToNext &&
          next?.isRest &&
          next.slotCount >= 4 &&
          next.slotCount <= 12 &&
          afterNext &&
          !afterNext.isRest
        ) {
          ev.breathMark = true;
          phraseNotes = 0;
        }
      } else {
        phraseNotes = 0;
      }
    }
  }

  return { events, nextCarryNotes, nextCarrySlots, eventVelocities };
}

export function getEffectiveTimeSignature(
  song: Pick<ParsedMidiFile, 'timeSignature' | 'bpm'>,
  bpmOverride?: number
): { tsNum: number; tsDen: number; slotsPerMeasure: number; isCompound: boolean } {
  const [rawNum, rawDen] = song.timeSignature ?? [4, 4];
  const bpm = bpmOverride ?? song.bpm ?? 120;
  let tsNum = rawNum;
  let tsDen = rawDen;
  // 32nd-note internal grid: 4/4 = 32 slots, 3/4 = 24 slots, 2/4 = 16 slots, 6/8 = 24 slots, 12/8 = 48 slots
  let slotsPerMeasure = Math.max(8, Math.min(48, Math.round(tsNum * (32 / tsDen))));
  if (slotsPerMeasure <= 12 && bpm >= 130) {
    // Fast 3/8 or 2/8 notation reads cleanly as compound 6/8 (24 thirty-second slots)
    tsNum = 6;
    tsDen = 8;
    slotsPerMeasure = 24;
  }
  const isCompound = tsDen === 8 && tsNum >= 6 && tsNum % 3 === 0;
  return { tsNum, tsDen, slotsPerMeasure, isCompound };
}

/**
 * Published-Score Multi-Voice Polyphonic Splitter (Behind Bars p. 49-53):
 * Detects genuine contrapuntal texture inside a single hand/measure — e.g. a sustained top melody
 * note ringing OVER shorter inner accompaniment notes (Treble), or a sustained deep bass anchor
 * ringing UNDER moving upper tenor chords (Bass).
 *
 * Returns `{ voice1, voice2 }` ONLY when unmistakable sustained-vs-moving polyphony with ZERO
 * voice crossings exists; returns `null` for normal block chords, arpeggios, runs, or ornaments!
 */
export function splitStaffIntoPolyphonicVoices(
  notes: AnnotatedMidiNote[],
  measureStartBeat: number,
  localQuarterMs: number,
  staff: 'treble' | 'bass',
  getBeat: (n: ParsedMidiNote) => number
): { voice1: AnnotatedMidiNote[]; voice2: AnnotatedMidiNote[] } | null {
  if (notes.length < 3 || localQuarterMs <= 0) return null;
  for (const n of notes) {
    if (
      n.glissStartId !== undefined ||
      n.glissEndId !== undefined ||
      n.tremolo !== undefined
    ) {
      return null;
    }
  }

  const items = notes.map((n) => {
    const startB = Math.max(0, getBeat(n) - measureStartBeat);
    // Use raw physical finger duration (never pedal-extended) so pedaled arpeggios never fake polyphony
    const durB =
      n.durationBeats !== undefined
        ? Math.max(0.08, n.durationBeats)
        : Math.max(0.08, n.durationMs / localQuarterMs);
    return { n, startB, durB, endB: startB + durB };
  });

  const minAnchorDur = staff === 'treble' ? 0.90 : 0.95;
  const minPitchSep = staff === 'treble' ? 2 : 3;

  const anchorSet = new Set<number>();
  const underOrOverSet = new Set<number>();

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (a.durB < minAnchorDur) continue;
    let coveredCount = 0;
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const b = items[j];
      const startsStrictlyAfter = b.startB >= a.startB + 0.22;
      const insideAnchorHold = b.startB < a.endB - 0.15;
      const clearlyShorter = a.durB >= b.durB * 1.35;
      const pitchMatchesRole =
        staff === 'treble' ? a.n.note >= b.n.note + minPitchSep : b.n.note >= a.n.note + minPitchSep;
      if (startsStrictlyAfter && insideAnchorHold && clearlyShorter && pitchMatchesRole) {
        coveredCount++;
        underOrOverSet.add(j);
      }
    }
    if (coveredCount >= 1) {
      anchorSet.add(i);
    }
  }

  if (anchorSet.size === 0 || underOrOverSet.size === 0) return null;

  const voice1Indices = new Set<number>();
  const voice2Indices = new Set<number>();

  if (staff === 'treble') {
    for (const idx of anchorSet) voice1Indices.add(idx);
    for (const idx of underOrOverSet) {
      if (!voice1Indices.has(idx)) voice2Indices.add(idx);
    }
  } else {
    for (const idx of anchorSet) voice2Indices.add(idx);
    for (const idx of underOrOverSet) {
      if (!voice2Indices.has(idx)) voice1Indices.add(idx);
    }
  }

  const v1Pitches = Array.from(voice1Indices).map((idx) => items[idx].n.note);
  const v2Pitches = Array.from(voice2Indices).map((idx) => items[idx].n.note);
  const v1Min = Math.min(...v1Pitches);
  const v2Max = Math.max(...v2Pitches);
  const splitPitch = (v1Min + v2Max) * 0.5;

  for (let i = 0; i < items.length; i++) {
    if (voice1Indices.has(i) || voice2Indices.has(i)) continue;
    const it = items[i];
    let pairedWithAnchor = false;
    for (const aIdx of anchorSet) {
      const a = items[aIdx];
      if (Math.abs(it.startB - a.startB) <= 0.14) {
        if (staff === 'treble') {
          if (it.n.note <= a.n.note - minPitchSep && a.durB >= it.durB * 1.35) {
            voice2Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
          if (it.n.note >= a.n.note - 12 && Math.abs(it.durB - a.durB) <= 0.35 && it.n.note > v2Max + 1) {
            voice1Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
        } else {
          if (it.n.note >= a.n.note + minPitchSep && a.durB >= it.durB * 1.35) {
            voice1Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
          if (it.n.note <= a.n.note + 12 && Math.abs(it.durB - a.durB) <= 0.35 && it.n.note < v1Min - 1) {
            voice2Indices.add(i);
            pairedWithAnchor = true;
            break;
          }
        }
      }
    }
    if (pairedWithAnchor) continue;
    if (it.n.note >= splitPitch) {
      voice1Indices.add(i);
    } else {
      voice2Indices.add(i);
    }
  }

  if (voice1Indices.size === 0 || voice2Indices.size === 0) return null;

  for (const i1 of voice1Indices) {
    const a = items[i1];
    for (const i2 of voice2Indices) {
      const b = items[i2];
      const overlaps = a.startB < b.endB - 0.08 && b.startB < a.endB - 0.08;
      if (overlaps && a.n.note <= b.n.note) {
        return null;
      }
    }
  }

  return {
    voice1: Array.from(voice1Indices)
      .sort((a, b) => a - b)
      .map((idx) => items[idx].n),
    voice2: Array.from(voice2Indices)
      .sort((a, b) => a - b)
      .map((idx) => items[idx].n),
  };
}
