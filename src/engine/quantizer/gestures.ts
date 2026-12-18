import { ParsedMidiNote, ParsedPedalEvent } from '../../types/midi';
import { AnnotatedMidiNote, QuantizedOrnamentType, midiToVexKey } from './types';

const KEY_DIATONIC_PCS: Record<string, Set<number>> = {
  C: new Set([0, 2, 4, 5, 7, 9, 11]),
  G: new Set([7, 9, 11, 0, 2, 4, 6]),
  D: new Set([2, 4, 6, 7, 9, 11, 1]),
  A: new Set([9, 11, 1, 2, 4, 6, 8]),
  E: new Set([4, 6, 8, 9, 11, 1, 3]),
  B: new Set([11, 1, 3, 4, 6, 8, 10]),
  'F#': new Set([6, 8, 10, 11, 1, 3, 5]),
  'C#': new Set([1, 3, 5, 6, 8, 10, 0]),
  F: new Set([5, 7, 9, 10, 0, 2, 4]),
  Bb: new Set([10, 0, 2, 3, 5, 7, 9]),
  Eb: new Set([3, 5, 7, 8, 10, 0, 2]),
  Ab: new Set([8, 10, 0, 1, 3, 5, 7]),
  Db: new Set([1, 3, 5, 6, 8, 10, 0]),
  Gb: new Set([6, 8, 10, 11, 1, 3, 5]),
  Cb: new Set([11, 1, 3, 4, 6, 8, 10]),
  Am: new Set([9, 11, 0, 2, 4, 5, 7]),
  Em: new Set([4, 6, 7, 9, 11, 0, 2]),
  Bm: new Set([11, 1, 2, 4, 6, 7, 9]),
  'F#m': new Set([6, 8, 9, 11, 1, 2, 4]),
  'C#m': new Set([1, 3, 4, 6, 8, 9, 11]),
  'G#m': new Set([8, 10, 11, 1, 3, 4, 6]),
  'D#m': new Set([3, 5, 6, 8, 10, 11, 1]),
  'A#m': new Set([10, 0, 1, 3, 5, 6, 8]),
  Dm: new Set([2, 4, 5, 7, 9, 10, 0]),
  Gm: new Set([7, 9, 10, 0, 2, 3, 5]),
  Cm: new Set([0, 2, 3, 5, 7, 8, 10]),
  Fm: new Set([5, 7, 8, 10, 0, 1, 3]),
  Bbm: new Set([10, 0, 1, 3, 5, 6, 8]),
  Ebm: new Set([3, 5, 6, 8, 10, 11, 1]),
  Abm: new Set([8, 10, 11, 1, 3, 4, 6]),
};

function getTrillUpperAccidental(
  upperMidi: number,
  preferFlats: boolean,
  keySpec?: string
): '#' | 'b' | 'n' | undefined {
  const pc = ((upperMidi % 12) + 12) % 12;
  const diatonic = keySpec ? KEY_DIATONIC_PCS[keySpec] : undefined;
  if (diatonic && diatonic.has(pc)) return undefined;
  const spelled = midiToVexKey(upperMidi, preferFlats, keySpec);
  if (spelled.accidental === '#') return '#';
  if (spelled.accidental === 'b') return 'b';
  if (diatonic && !diatonic.has(pc)) return 'n';
  return undefined;
}

/**
 * Pre-processes raw MIDI notes using strict music-engraving rules (Behind Bars / MuseScore):
 * 1) True Glissando runs (>= 8 rapid monotonic scale steps <= 70ms apart, span >= 12 semitones / 1 octave):
 *    merges adjacent same-direction fragments into ONE unbroken glissando and suppresses intermediate clusters.
 * 2) True Rolled / Arpeggiated Chords vs. 32nd-note (เขบ็ด 3 ชั้น) passages:
 *    - Tempo-aware & Sustain-Pedal-aware (CC64) acoustic overlap check
 *    - Micro-slice grouping (<= 14ms) so dyads inside a rolled chord never fracture the roll
 *    - Harmonic chord-tone check (distinct PCs <= 5, chordal spacing, rejects scalar 32nd runs)
 *    - Roll-and-Land termination check (must land & hold after the top note, never steals from continuous 32nd runs!)
 *    - Smart on-beat / before-the-beat anchor snapping
 * 3) True Grace Notes / Acciaccatura (1-3 short stepwise pickup notes leading into a held landing note).
 */
export function preprocessOrnaments(
  rawNotes: ParsedMidiNote[],
  quarterMs = 500,
  pedalEvents?: ParsedPedalEvent[],
  preferFlats = false,
  keySpec?: string,
  isTrebleHand?: (n: ParsedMidiNote) => boolean,
  beatsPerMeasure = 4
): AnnotatedMidiNote[] {
  if (rawNotes.length === 0) return [];
  const sorted = [...rawNotes].sort((a, b) => a.startTimeMs - b.startTimeMs || a.note - b.note);
  const handOf = (n: ParsedMidiNote): 'rh' | 'lh' =>
    isTrebleHand ? (isTrebleHand(n) ? 'rh' : 'lh') : n.note >= 57 ? 'rh' : 'lh';
  const hasPedalAt = (timeMs: number): boolean => {
    if (!pedalEvents || pedalEvents.length === 0) return false;
    for (const p of pedalEvents) {
      if (p.startTimeMs > timeMs + 20) break;
      if (p.startTimeMs <= timeMs + 20 && p.endTimeMs >= timeMs + 60) return true;
    }
    return false;
  };
  const suppressed = new Set<number>();
  const glissStarts = new Map<number, number>();
  const glissEnds = new Map<number, number>();
  const glissStartDurationMs = new Map<number, number>();
  const ornamentAt = new Map<
    number,
    {
      ornament?: QuantizedOrnamentType;
      ornamentAccidental?: '#' | 'b' | 'n';
      tremolo?: 1 | 2 | 3;
      tremoloPairId?: number;
      tremoloPairRole?: 'start' | 'end';
      pitchOverride?: number;
      startOverrideMs?: number;
      startBeatOverride?: number;
      durationOverrideMs: number;
      durationBeatOverride?: number;
    }
  >();

  const getAcousticEndMs = (n: ParsedMidiNote): number => {
    let end = n.startTimeMs + n.durationMs;
    if (pedalEvents && pedalEvents.length > 0) {
      for (const p of pedalEvents) {
        if (p.startTimeMs > end + 20) break;
        if (p.startTimeMs <= end + 20 && p.endTimeMs > end) {
          end = Math.max(end, p.endTimeMs);
        }
      }
    }
    return end;
  };

  // Helper: collect nearby same-hand, same-register sequence starting at `startIdx`, skipping accompaniment hands!
  const collectLocalVoice = (startIdx: number, maxPitchDelta: number, maxStepMs: number, maxLen: number): number[] => {
    const base = sorted[startIdx];
    const baseHand = handOf(base);
    const seq = [startIdx];
    let last = base;
    for (let j = startIdx + 1; j < sorted.length && seq.length < maxLen; j++) {
      if (suppressed.has(j) || ornamentAt.has(j)) continue;
      const cur = sorted[j];
      const dt = cur.startTimeMs - last.startTimeMs;
      if (dt > maxStepMs) break;
      if (handOf(cur) !== baseHand) continue;
      if (Math.abs(cur.note - base.note) > maxPitchDelta) continue;
      if (dt < 10) continue; // ignore simultaneous chord partner
      seq.push(j);
      last = cur;
    }
    return seq;
  };

  const findPrevSameHand = (idx: number): number => {
    const base = sorted[idx];
    const baseHand = handOf(base);
    for (let j = idx - 1; j >= 0; j--) {
      if (suppressed.has(j)) continue;
      const cur = sorted[j];
      if (handOf(cur) !== baseHand) continue;
      if (base.startTimeMs - cur.startTimeMs < 14) continue;
      return j;
    }
    return -1;
  };

  const findNextSameHand = (idx: number): number => {
    const base = sorted[idx];
    const baseHand = handOf(base);
    for (let j = idx + 1; j < sorted.length; j++) {
      if (suppressed.has(j)) continue;
      const cur = sorted[j];
      if (handOf(cur) !== baseHand) continue;
      if (cur.startTimeMs - base.startTimeMs < 14) continue;
      return j;
    }
    return -1;
  };

  // Pass 0A: Detect True Trills (`tr` — >= 5 rapid strict alternations between P and P+1/P+2, even with LH accompaniment!)
  const claimedOrnament = new Set<number>();
  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i)) continue;
    const seq = collectLocalVoice(i, 2, 105, 48);
    if (seq.length < 5) continue;

    // Determine the two alternating pitches from seq[0] and seq[1]
    const p0 = sorted[seq[0]].note;
    const p1 = sorted[seq[1]].note;
    const diff = Math.abs(p1 - p0);
    if (diff !== 1 && diff !== 2) continue;

    const mainPitch = Math.min(p0, p1);
    const upperPitch = Math.max(p0, p1);
    const trillIndices = [seq[0], seq[1]];
    let expected = p0;
    for (let k = 2; k < seq.length; k++) {
      const idx = seq[k];
      if (claimedOrnament.has(idx)) break;
      const curNote = sorted[idx].note;
      if (curNote === expected) {
        trillIndices.push(idx);
        expected = expected === p0 ? p1 : p0;
      } else {
        break;
      }
    }

    if (trillIndices.length >= 5) {
      const first = sorted[trillIndices[0]];
      const last = sorted[trillIndices[trillIndices.length - 1]];
      const totalSpanMs = last.startTimeMs - first.startTimeMs;
      const avgDt = totalSpanMs / (trillIndices.length - 1);
      if (avgDt <= 88 && totalSpanMs >= 160) {
        const fullEndMs = Math.max(
          ...trillIndices.map((ti) => sorted[ti].startTimeMs + sorted[ti].durationMs)
        );
        const fullDurMs = Math.max(200, fullEndMs - first.startTimeMs);
        ornamentAt.set(trillIndices[0], {
          ornament: 'tr',
          ornamentAccidental: getTrillUpperAccidental(upperPitch, preferFlats, keySpec),
          pitchOverride: mainPitch,
          startOverrideMs: first.startTimeMs,
          startBeatOverride: first.startBeat,
          durationOverrideMs: fullDurMs,
          durationBeatOverride: first.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
        });
        claimedOrnament.add(trillIndices[0]);
        for (let k = 1; k < trillIndices.length; k++) {
          suppressed.add(trillIndices[k]);
          claimedOrnament.add(trillIndices[k]);
        }
      }
    }
  }

  // Pass 0B: Detect Turns / Gruppetti (`turn`: U-P-L-P or P-U-P-L-P; `turnInverted`: L-P-U-P or P-L-P-U-P)
  const isQuickOrnStep = (cur: ParsedMidiNote, next: ParsedMidiNote): boolean =>
    cur.durationMs <= 115 || (hasPedalAt(cur.startTimeMs) && next.startTimeMs - cur.startTimeMs <= 82);

  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i) || suppressed.has(i)) continue;
    const seq = collectLocalVoice(i, 4, 95, 6);
    if (seq.length < 4) continue;

    // Check 5-note [P, A, P, B, P] first, then 4-note [A, P, B, P]
    let matchedIdxs: number[] | null = null;
    let principal = 0;
    let turnKind: 'turn' | 'turnInverted' | null = null;

    if (seq.length >= 5) {
      const [n0, n1, n2, n3, n4] = seq.map((idx) => sorted[idx]);
      if (
        n0.note === n2.note &&
        n2.note === n4.note &&
        isQuickOrnStep(n0, n1) &&
        isQuickOrnStep(n1, n2) &&
        isQuickOrnStep(n2, n3) &&
        isQuickOrnStep(n3, n4) &&
        Math.max(n4.durationMs, getAcousticEndMs(n4) - n4.startTimeMs) >= 170
      ) {
        const d1 = n1.note - n0.note;
        const d3 = n3.note - n0.note;
        if (d1 >= 1 && d1 <= 2 && d3 <= -1 && d3 >= -2) {
          matchedIdxs = seq.slice(0, 5);
          principal = n0.note;
          turnKind = 'turn';
        } else if (d1 <= -1 && d1 >= -2 && d3 >= 1 && d3 <= 2) {
          matchedIdxs = seq.slice(0, 5);
          principal = n0.note;
          turnKind = 'turnInverted';
        }
      }
    }

    if (!matchedIdxs && seq.length >= 4) {
      const [n0, n1, n2, n3] = seq.map((idx) => sorted[idx]);
      if (
        n1.note === n3.note &&
        isQuickOrnStep(n0, n1) &&
        isQuickOrnStep(n1, n2) &&
        isQuickOrnStep(n2, n3) &&
        Math.max(n3.durationMs, getAcousticEndMs(n3) - n3.startTimeMs) >= 170
      ) {
        const d0 = n0.note - n1.note;
        const d2 = n2.note - n1.note;
        if (d0 >= 1 && d0 <= 2 && d2 <= -1 && d2 >= -2) {
          matchedIdxs = seq.slice(0, 4);
          principal = n1.note;
          turnKind = 'turn';
        } else if (d0 <= -1 && d0 >= -2 && d2 >= 1 && d2 <= 2) {
          matchedIdxs = seq.slice(0, 4);
          principal = n1.note;
          turnKind = 'turnInverted';
        }
      }
    }

    if (matchedIdxs && turnKind) {
      const first = sorted[matchedIdxs[0]];
      const lastIdx = matchedIdxs[matchedIdxs.length - 1];
      const last = sorted[lastIdx];
      // Ensure turn genuinely lands and holds (never triggers mid-stream inside a 16th/32nd run under sustain pedal!)
      const nextSameIdx = findNextSameHand(lastIdx);
      if (
        nextSameIdx !== -1 &&
        sorted[nextSameIdx].startTimeMs - last.startTimeMs < Math.max(165, quarterMs * 0.3)
      ) {
        continue;
      }
      const fullDurMs = Math.max(200, last.startTimeMs + last.durationMs - first.startTimeMs);
      ornamentAt.set(matchedIdxs[0], {
        ornament: turnKind,
        pitchOverride: principal,
        startOverrideMs: first.startTimeMs,
        startBeatOverride: first.startBeat,
        durationOverrideMs: fullDurMs,
        durationBeatOverride: first.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
      });
      claimedOrnament.add(matchedIdxs[0]);
      for (let k = 1; k < matchedIdxs.length; k++) {
        suppressed.add(matchedIdxs[k]);
        claimedOrnament.add(matchedIdxs[k]);
      }
    }
  }

  // Pass 0C: Detect Mordents (exact 3-note rapid P -> X -> P landing on held P, |X-P| in {1,2})
  // Strict Behind Bars guards:
  // - Never fires inside a continuous rapid same-pitch repetition (prev same-pitch <= 165ms)
  // - Never swallows a barline downbeat from the next measure (leaves a fake 16th rest on Beat 1!)
  // - Auxiliary X must be intentionally articulated (never whisper-soft sustained sympathetic bleed!)
  // - Must truly land & breathe on n2 (next same-hand attack >= 175ms / 0.34 beat away, not a 16th-note stream!)
  for (let i = 0; i < sorted.length; i++) {
    if (claimedOrnament.has(i) || suppressed.has(i)) continue;
    const seq = collectLocalVoice(i, 2, 92, 4);
    if (seq.length < 3) continue;
    const [n0, n1, n2] = [sorted[seq[0]], sorted[seq[1]], sorted[seq[2]]];
    const d1 = n1.note - n0.note;
    if (
      n0.note === n2.note &&
      (Math.abs(d1) === 1 || Math.abs(d1) === 2) &&
      isQuickOrnStep(n0, n1) &&
      isQuickOrnStep(n1, n2) &&
      Math.max(n2.durationMs, getAcousticEndMs(n2) - n2.startTimeMs) >=
        Math.max(180, (n2.startTimeMs - n0.startTimeMs) * 1.35)
    ) {
      // 1) Auxiliary must be clearly articulated (reject whisper-soft/sustained bleed note brushed mid-run)
      if (n1.velocity < 60 && (n1.velocity < Math.min(n0.velocity, n2.velocity) * 0.72 || n1.durationMs > 300)) {
        continue;
      }
      // 2) Never cross a measure boundary (prevents swallowing Beat 1 of the next bar into a fake downbeat rest!)
      if (n0.startBeat !== undefined && n2.startBeat !== undefined && beatsPerMeasure > 0) {
        const bar0 = Math.floor((n0.startBeat + 0.085) / beatsPerMeasure);
        const bar2 = Math.floor((n2.startBeat + 0.085) / beatsPerMeasure);
        if (bar0 !== bar2) continue;
      }
      // 3) Never trigger mid-stream inside a rapid same-pitch repetition
      const prevSameIdx = findPrevSameHand(seq[0]);
      if (
        prevSameIdx !== -1 &&
        sorted[prevSameIdx].note === n0.note &&
        n0.startTimeMs - sorted[prevSameIdx].startTimeMs <= Math.max(165, quarterMs * 0.32)
      ) {
        continue;
      }
      // 4) Must genuinely land on n2 (next same-hand attack must wait at least ~an 8th note, never a 16th-note stream!)
      const nextSameIdx = findNextSameHand(seq[2]);
      if (
        nextSameIdx !== -1 &&
        sorted[nextSameIdx].startTimeMs - n2.startTimeMs < Math.max(175, quarterMs * 0.34)
      ) {
        continue;
      }
      const fullDurMs = Math.max(200, n2.startTimeMs + n2.durationMs - n0.startTimeMs);
      ornamentAt.set(seq[0], {
        ornament: d1 > 0 ? 'mordent' : 'mordentInverted',
        pitchOverride: n0.note,
        startOverrideMs: n0.startTimeMs,
        startBeatOverride: n0.startBeat,
        durationOverrideMs: fullDurMs,
        durationBeatOverride: n0.durationBeats !== undefined ? fullDurMs / quarterMs : undefined,
      });
      claimedOrnament.add(seq[0]);
      suppressed.add(seq[1]);
      suppressed.add(seq[2]);
      claimedOrnament.add(seq[1]);
      claimedOrnament.add(seq[2]);
    }
  }

  // Build same-hand attack slices (grouping simultaneous chord notes <= 36ms) for accurate Tremolo detection
  // so repeated chords/octaves AND alternating 2-note/chord fingered tremolos are recognized cleanly
  // WITHOUT ever swallowing moving ostinato/alberti lines into fake single-note tremolos!
  interface TremSlice {
    noteIdxs: number[];
    pitches: number[];
    startMs: number;
    endMs: number;
    startBeat: number;
    hasBeatGrid: boolean;
    maxVel: number;
  }

  const buildHandTremSlices = (hand: 'rh' | 'lh'): TremSlice[] => {
    const slices: TremSlice[] = [];
    for (let i = 0; i < sorted.length; i++) {
      if (claimedOrnament.has(i) || suppressed.has(i)) continue;
      const n = sorted[i];
      if (handOf(n) !== hand) continue;
      const nBeat = n.startBeat !== undefined ? n.startBeat : n.startTimeMs / quarterMs;
      const nEnd = n.startTimeMs + Math.min(n.durationMs, quarterMs * 0.5);
      const prev = slices[slices.length - 1];
      if (prev && n.startTimeMs - prev.startMs <= 36) {
        prev.noteIdxs.push(i);
        if (!prev.pitches.includes(n.note)) {
          prev.pitches.push(n.note);
          prev.pitches.sort((a, b) => a - b);
        }
        if (nEnd > prev.endMs) prev.endMs = nEnd;
        if (n.velocity > prev.maxVel) prev.maxVel = n.velocity;
      } else {
        slices.push({
          noteIdxs: [i],
          pitches: [n.note],
          startMs: n.startTimeMs,
          endMs: nEnd,
          startBeat: nBeat,
          hasBeatGrid: n.startBeat !== undefined,
          maxVel: n.velocity,
        });
      }
    }
    return slices;
  };

  const slicePitchesMatch = (a: number[], b: number[]): boolean => {
    if (a.length === 1 && b.length === 1) return a[0] === b[0];
    const setB = new Set(b);
    let shared = 0;
    for (const p of a) if (setB.has(p)) shared++;
    const union = a.length + b.length - shared;
    if (shared === union) return true;
    // Live piano/AI tolerance: allow 1 dropped inner tone on a rapid 3+ note repeated chord/octave
    return union >= 2 && shared >= union - 1 && shared / union >= 0.66;
  };

  const snapTremoloBeatSpan = (
    rawStartB: number,
    rawEndB: number,
    prevNeighborBeat: number,
    nextNeighborBeat: number
  ): { startB: number; endB: number } => {
    // Snap cleanly to 8th-note (0.5 beat) boundaries when safe so pairs & stem tremolos align to real beats
    let startB = Math.round(rawStartB * 2) / 2;
    let endB = Math.round(rawEndB * 2) / 2;
    if (startB <= prevNeighborBeat + 0.08) {
      startB = Math.ceil((prevNeighborBeat + 0.125) * 2) / 2;
    }
    if (endB >= nextNeighborBeat - 0.08) {
      endB = Math.floor((nextNeighborBeat - 0.125) * 2) / 2;
    }
    if (endB <= startB) {
      startB = Math.round(rawStartB * 4) / 4;
      endB = Math.round(rawEndB * 4) / 4;
    }
    return { startB, endB };
  };

  const partitionByMeasure = (
    startB: number,
    endB: number
  ): { barStart: number; segStart: number; segEnd: number }[] => {
    const out: { barStart: number; segStart: number; segEnd: number }[] = [];
    const barLen = Math.max(1, beatsPerMeasure);
    let cur = startB;
    while (cur < endB - 1e-4) {
      const barIdx = Math.floor((cur + 1e-4) / barLen);
      const barStart = barIdx * barLen;
      const barEnd = (barIdx + 1) * barLen;
      const segEnd = Math.min(endB, barEnd);
      if (segEnd - cur > 1e-4) {
        out.push({ barStart, segStart: cur, segEnd });
      }
      cur = segEnd;
    }
    return out;
  };

  // Pass 0D-Alt: Detect Two-Note / Octave / Chord Alternating Fingered Tremolos (`//` 16th & `///` 32nd/unmeasured)
  // Measure-aligned emission guarantees every (start, end) pair stays strictly inside the same bar with clean durations
  // (`h + h`, `q + q`, or `8 + 8` for 1-beat `///`) — zero broken barlines and zero illegal 16th-note tremolo slashes!
  let nextTremoloPairId = 1;
  const maxAltGapMs = Math.min(185, quarterMs * 0.35);
  const fastAltAvgLimit = Math.min(102, quarterMs / 4.7);
  const measuredAltAvgLimit = Math.min(168, quarterMs * 0.31);

  for (const hand of ['rh', 'lh'] as const) {
    const slices = buildHandTremSlices(hand);
    const usedSlice = new Set<number>();

    for (let s = 0; s + 1 < slices.length; s++) {
      if (usedSlice.has(s) || usedSlice.has(s + 1)) continue;
      const sA = slices[s];
      const sB = slices[s + 1];
      const dt0 = sB.startMs - sA.startMs;
      if (dt0 > maxAltGapMs || dt0 < 20) continue;
      if (slicePitchesMatch(sA.pitches, sB.pitches)) continue;

      const loDiff = Math.abs(sA.pitches[0] - sB.pitches[0]);
      const hiDiff = Math.abs(
        sA.pitches[sA.pitches.length - 1] - sB.pitches[sB.pitches.length - 1]
      );
      const spanInterval = Math.max(loDiff, hiDiff);
      // 1-2 semitones is a Trill (handled by Pass 0A); fingered tremolo covers 3rds through 10ths+ (3..19st)
      if (spanInterval < 3 || spanInterval > 19) continue;

      let canonA = [...sA.pitches];
      let canonB = [...sB.pitches];
      const runSlices: number[] = [s, s + 1];
      const ghostSlices: number[] = [];
      const altDts: number[] = [dt0];
      let lastSIdx = s + 1;
      let expectA = true;
      let velSum = sA.maxVel + sB.maxVel;

      for (let j = s + 2; j < slices.length && runSlices.length < 64; j++) {
        if (usedSlice.has(j)) break;
        const cur = slices[j];
        const dt = cur.startMs - slices[lastSIdx].startMs;
        if (dt > maxAltGapMs) break;
        if (dt < 18) continue;
        const target = expectA ? canonA : canonB;
        if (slicePitchesMatch(target, cur.pitches)) {
          runSlices.push(j);
          altDts.push(dt);
          velSum += cur.maxVel;
          if (cur.pitches.length > target.length) {
            if (expectA) canonA = [...cur.pitches];
            else canonB = [...cur.pitches];
          }
          lastSIdx = j;
          expectA = !expectA;
        } else {
          // Tolerate at most 1 isolated soft crosstalk ghost if the immediately following slice resumes alternation
          const avgVel = velSum / runSlices.length;
          const nextS = slices[j + 1];
          if (
            cur.pitches.length === 1 &&
            cur.maxVel <= avgVel - 16 &&
            nextS &&
            !usedSlice.has(j + 1) &&
            nextS.startMs - slices[lastSIdx].startMs <= maxAltGapMs * 1.35 &&
            slicePitchesMatch(target, nextS.pitches)
          ) {
            ghostSlices.push(j);
            continue;
          }
          break;
        }
      }

      if (runSlices.length < 6) continue;
      const firstSl = slices[runSlices[0]];
      const lastSl = slices[runSlices[runSlices.length - 1]];
      const totalSpanMs = lastSl.startMs - firstSl.startMs;
      const avgDt = altDts.reduce((a, b) => a + b, 0) / altDts.length;
      const variance =
        altDts.reduce((acc, d) => acc + (d - avgDt) * (d - avgDt), 0) / Math.max(1, altDts.length);
      const cv = Math.sqrt(variance) / Math.max(1, avgDt);

      let slashes: 2 | 3 | null = null;
      if (runSlices.length >= 6 && avgDt <= fastAltAvgLimit && totalSpanMs >= 240) {
        slashes = 3;
      } else if (
        runSlices.length >= 8 &&
        avgDt <= measuredAltAvgLimit &&
        totalSpanMs >= quarterMs * 1.4 &&
        cv <= 0.28
      ) {
        slashes = 2;
      }
      if (!slashes) continue;

      const rawStartB = firstSl.startBeat;
      const rawEndB = lastSl.startBeat + avgDt / quarterMs;
      const prevNeighborBeat = runSlices[0] > 0 ? slices[runSlices[0] - 1].startBeat : -Infinity;
      const nextAfterIdx = runSlices[runSlices.length - 1] + 1;
      const nextNeighborBeat =
        nextAfterIdx < slices.length ? slices[nextAfterIdx].startBeat : Infinity;
      const { startB, endB } = snapTremoloBeatSpan(
        rawStartB,
        rawEndB,
        prevNeighborBeat,
        nextNeighborBeat
      );

      const minPairBeats = slashes === 3 ? 1.0 : 2.0;
      const measureSegs = partitionByMeasure(startB, endB);

      // Build clean symmetric pairs strictly within each measure (never crossing barlines or invisible half-bar)
      interface PlannedPair {
        pairStartB: number;
        halfDurB: number;
      }
      const plannedPairs: PlannedPair[] = [];
      for (const seg of measureSegs) {
        let curB = seg.segStart;
        const barLen = Math.max(1, beatsPerMeasure);
        const halfBarB = seg.barStart + barLen / 2;
        while (seg.segEnd - curB >= minPairBeats - 1e-4) {
          const rem = seg.segEnd - curB;
          const relInBar = curB - seg.barStart;
          if (Math.abs(relInBar) < 1e-3 && rem >= barLen - 1e-3 && barLen >= 3.9 && barLen <= 4.1) {
            // Iconic full-bar 4/4 fingered tremolo: h <-> h
            plannedPairs.push({ pairStartB: curB, halfDurB: 2.0 });
            curB += 4.0;
          } else if (rem >= 2.0 - 1e-3) {
            // Clean 2-beat fingered tremolo pair: q <-> q
            // If starting on an odd half-beat (e.g. 0.5 or 2.5) with room, still keep clean 1.0+1.0 or trim 0.5
            const crossesHalf =
              curB < halfBarB - 1e-3 && curB + 2.0 > halfBarB + 1e-3 && Math.abs(curB + 1.0 - halfBarB) > 1e-3;
            if (crossesHalf && slashes === 3 && halfBarB - curB >= 1.0 - 1e-3) {
              plannedPairs.push({ pairStartB: curB, halfDurB: 0.5 });
              curB += 1.0;
            } else {
              plannedPairs.push({ pairStartB: curB, halfDurB: 1.0 });
              curB += 2.0;
            }
          } else if (slashes === 3 && rem >= 1.0 - 1e-3) {
            // Clean 1-beat 32nd-note fingered tremolo pair: 8 <-> 8
            plannedPairs.push({ pairStartB: curB, halfDurB: 0.5 });
            curB += 1.0;
          } else {
            break;
          }
        }
      }

      if (plannedPairs.length === 0) continue;

      // Only suppress strokes actually covered by emitted pairs (never erase an uncovered downbeat in an adjacent bar!)
      const coveredBars = new Set<number>(
        plannedPairs.map((p) => Math.floor((p.pairStartB + 1e-4) / Math.max(1, beatsPerMeasure)))
      );
      const emittedMinB = plannedPairs[0].pairStartB;
      const lastPair = plannedPairs[plannedPairs.length - 1];
      const emittedMaxB = lastPair.pairStartB + lastPair.halfDurB * 2;
      const isSliceCovered = (sl: TremSlice): boolean => {
        const slBar = Math.floor((sl.startBeat + 0.04) / Math.max(1, beatsPerMeasure));
        return (
          coveredBars.has(slBar) &&
          sl.startBeat >= emittedMinB - 0.28 &&
          sl.startBeat < emittedMaxB + 0.12
        );
      };

      // Pool all covered note indices so every planned pair reuses existing MIDI note slots cleanly
      const poolIdxs: number[] = [];
      for (const si of runSlices) {
        if (!isSliceCovered(slices[si])) continue;
        usedSlice.add(si);
        for (const nIdx of slices[si].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
          poolIdxs.push(nIdx);
        }
      }
      for (const gi of ghostSlices) {
        if (!isSliceCovered(slices[gi])) continue;
        usedSlice.add(gi);
        for (const nIdx of slices[gi].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
        }
      }

      let poolCursor = 0;
      const useBeatGrid = firstSl.hasBeatGrid;
      const beatToMsLocal = (b: number): number =>
        useBeatGrid ? firstSl.startMs + (b - rawStartB) * quarterMs : b * quarterMs;

      for (const pair of plannedPairs) {
        if (poolCursor + canonA.length + canonB.length > poolIdxs.length) break;
        const pairId = nextTremoloPairId++;
        const startMsA = Math.max(0, beatToMsLocal(pair.pairStartB));
        const halfMs = pair.halfDurB * quarterMs;
        const startBeatB = pair.pairStartB + pair.halfDurB;
        const startMsB = Math.max(0, beatToMsLocal(startBeatB));

        for (const pitch of canonA) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            tremoloPairId: pairId,
            tremoloPairRole: 'start',
            pitchOverride: pitch,
            startOverrideMs: startMsA,
            startBeatOverride: useBeatGrid ? pair.pairStartB : undefined,
            durationOverrideMs: halfMs,
            durationBeatOverride: useBeatGrid ? pair.halfDurB : undefined,
          });
        }
        for (const pitch of canonB) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            tremoloPairId: pairId,
            tremoloPairRole: 'end',
            pitchOverride: pitch,
            startOverrideMs: startMsB,
            startBeatOverride: useBeatGrid ? startBeatB : undefined,
            durationOverrideMs: halfMs,
            durationBeatOverride: useBeatGrid ? pair.halfDurB : undefined,
          });
        }
      }
    }
  }

  // Pass 0D: Slice-Based Single-Note & Repeated-Chord/Octave Stem Tremolos (`//` 16th & `///` 32nd/unmeasured)
  // Operates strictly on uninterrupted same-hand chord/note repetitions so moving ostinatos NEVER turn into fake 16th tremolos!
  const maxSameGapMs = Math.min(188, quarterMs * 0.35);
  const fastSameAvgLimit = Math.min(102, quarterMs / 4.8);
  const measuredSameAvgLimit = Math.min(172, quarterMs * 0.315);

  for (const hand of ['rh', 'lh'] as const) {
    const slices = buildHandTremSlices(hand);
    const usedSlice = new Set<number>();

    for (let s = 0; s < slices.length; s++) {
      if (usedSlice.has(s)) continue;
      let anchor = [...slices[s].pitches];
      const runSlices: number[] = [s];
      const ghostSlices: number[] = [];
      const tremDts: number[] = [];
      let lastSIdx = s;
      let velSum = slices[s].maxVel;

      for (let j = s + 1; j < slices.length && runSlices.length < 48; j++) {
        if (usedSlice.has(j)) break;
        const cur = slices[j];
        const dt = cur.startMs - slices[lastSIdx].startMs;
        if (dt > maxSameGapMs) break;
        if (dt < 18) continue;
        if (slicePitchesMatch(anchor, cur.pitches)) {
          runSlices.push(j);
          tremDts.push(dt);
          velSum += cur.maxVel;
          if (cur.pitches.length > anchor.length) anchor = [...cur.pitches];
          lastSIdx = j;
        } else {
          // Allow bridging an isolated soft crosstalk ghost inside a strong repeated-note tremolo
          // (e.g. faint harmonic bleed while hammering high A6 in live piano recordings)
          const avgVel = velSum / runSlices.length;
          const nextS = slices[j + 1];
          if (
            cur.pitches.length === 1 &&
            cur.maxVel <= avgVel - 12 &&
            nextS &&
            !usedSlice.has(j + 1) &&
            nextS.startMs - slices[lastSIdx].startMs <= maxSameGapMs * 1.45 &&
            slicePitchesMatch(anchor, nextS.pitches)
          ) {
            ghostSlices.push(j);
            continue;
          }
          break;
        }
      }

      if (runSlices.length < 4) continue;
      const firstSl = slices[runSlices[0]];
      const lastSl = slices[runSlices[runSlices.length - 1]];
      const totalSpanMs = lastSl.startMs - firstSl.startMs;
      const avgDt = tremDts.reduce((a, b) => a + b, 0) / tremDts.length;
      const variance =
        tremDts.reduce((acc, d) => acc + (d - avgDt) * (d - avgDt), 0) / Math.max(1, tremDts.length);
      const cv = Math.sqrt(variance) / Math.max(1, avgDt);

      let slashes: 2 | 3 | null = null;
      if (runSlices.length >= 4 && avgDt <= fastSameAvgLimit && totalSpanMs >= 165) {
        slashes = 3;
      } else if (avgDt <= measuredSameAvgLimit && cv <= 0.28) {
        const isChordOrOctave = anchor.length >= 2;
        if (
          (isChordOrOctave && runSlices.length >= 5 && totalSpanMs >= quarterMs * 0.85) ||
          (!isChordOrOctave && runSlices.length >= 6 && totalSpanMs >= quarterMs * 1.05)
        ) {
          slashes = 2;
        }
      }
      if (!slashes) continue;

      const rawStartB = firstSl.startBeat;
      const rawEndB = lastSl.startBeat + avgDt / quarterMs;
      const prevNeighborBeat = runSlices[0] > 0 ? slices[runSlices[0] - 1].startBeat : -Infinity;
      const nextAfterIdx = runSlices[runSlices.length - 1] + 1;
      const nextNeighborBeat =
        nextAfterIdx < slices.length ? slices[nextAfterIdx].startBeat : Infinity;
      const { startB, endB } = snapTremoloBeatSpan(
        rawStartB,
        rawEndB,
        prevNeighborBeat,
        nextNeighborBeat
      );

      // Behind Bars p. 224: `//` (16th stem tremolo) requires >= 1 beat (`q` or longer);
      // `///` (32nd stem tremolo) requires >= 0.5 beat (`8` or longer).
      const minStemBeats = slashes === 2 ? 1.0 : 0.5;
      const measureSegs = partitionByMeasure(startB, endB).filter(
        (seg) => seg.segEnd - seg.segStart >= minStemBeats - 1e-4
      );
      if (measureSegs.length === 0) continue;

      // Only suppress strokes actually covered by emitted segments (never erase an uncovered downbeat in the next bar!)
      const isSegCovered = (sl: TremSlice): boolean =>
        measureSegs.some((seg) => {
          const segBar = Math.floor((seg.barStart + 1e-4) / Math.max(1, beatsPerMeasure));
          const slBar = Math.floor((sl.startBeat + 0.04) / Math.max(1, beatsPerMeasure));
          return (
            slBar === segBar &&
            sl.startBeat >= seg.segStart - 0.28 &&
            sl.startBeat < seg.segEnd + 0.08
          );
        });

      const poolIdxs: number[] = [];
      for (const si of runSlices) {
        if (!isSegCovered(slices[si])) continue;
        usedSlice.add(si);
        for (const nIdx of slices[si].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
          poolIdxs.push(nIdx);
        }
      }
      for (const gi of ghostSlices) {
        if (!isSegCovered(slices[gi])) continue;
        usedSlice.add(gi);
        for (const nIdx of slices[gi].noteIdxs) {
          claimedOrnament.add(nIdx);
          suppressed.add(nIdx);
        }
      }

      let poolCursor = 0;
      const useBeatGrid = firstSl.hasBeatGrid;
      const beatToMsLocal = (b: number): number =>
        useBeatGrid ? firstSl.startMs + (b - rawStartB) * quarterMs : b * quarterMs;

      for (const seg of measureSegs) {
        if (poolCursor + anchor.length > poolIdxs.length) break;
        const durB = seg.segEnd - seg.segStart;
        const durMs = durB * quarterMs;
        const startMs = Math.max(0, beatToMsLocal(seg.segStart));
        for (const pitch of anchor) {
          const nIdx = poolIdxs[poolCursor++];
          suppressed.delete(nIdx);
          ornamentAt.set(nIdx, {
            tremolo: slashes,
            pitchOverride: pitch,
            startOverrideMs: startMs,
            startBeatOverride: useBeatGrid ? seg.segStart : undefined,
            durationOverrideMs: durMs,
            durationBeatOverride: useBeatGrid ? durB : undefined,
          });
        }
      }
    }
  }

  interface GlissCandidate {
    startIdx: number;
    endIdx: number;
    dir: 1 | -1;
    indices: number[];
  }
  const candidates: GlissCandidate[] = [];
  const claimed = new Set<number>();

  for (let i = 0; i < sorted.length; i++) {
    if (claimed.has(i) || claimedOrnament.has(i) || suppressed.has(i)) continue;
    const iHand = handOf(sorted[i]);

    let bestRun: number[] = [];
    let bestDir: 1 | -1 = 1;
    for (const dir of [1, -1] as const) {
      const run = [i];
      let lastIdx = i;
      for (let j = i + 1; j < sorted.length; j++) {
        if (claimed.has(j) || handOf(sorted[j]) !== iHand) continue;
        const dt = sorted[j].startTimeMs - sorted[lastIdx].startTimeMs;
        // Allow brief finger-skim / AI-missed-key gaps up to 78-88ms (a 35ms/key gliss skipping 1 soft key = ~70ms),
        // while still strictly enforcing fast avgDt across the entire sweep below!
        const maxGap = run.length >= 3 ? 88 : 78;
        if (dt > maxGap) break;
        if (dt < 3) continue;
        const diff = sorted[j].note - sorted[lastIdx].note;
        const maxStep = run.length >= 3 ? 4 : 3;
        if (dir > 0 ? diff >= 1 && diff <= maxStep : diff <= -1 && diff >= -maxStep) {
          run.push(j);
          lastIdx = j;
        }
      }
      if (run.length > bestRun.length) {
        bestRun = run;
        bestDir = dir;
      }
    }

    if (bestRun.length >= 5) {
      const span = Math.abs(sorted[bestRun[bestRun.length - 1]].note - sorted[bestRun[0]].note);
      if (span >= 7) {
        candidates.push({
          startIdx: bestRun[0],
          endIdx: bestRun[bestRun.length - 1],
          dir: bestDir,
          indices: bestRun,
        });
        for (const idx of bestRun) claimed.add(idx);
      }
    }
  }

  // Merge consecutive same-direction glissando fragments on the same hand separated by <= 140ms
  const mergedGliss: GlissCandidate[] = [];
  for (const cand of candidates) {
    const prev = mergedGliss[mergedGliss.length - 1];
    if (
      prev &&
      prev.dir === cand.dir &&
      handOf(sorted[prev.startIdx]) === handOf(sorted[cand.startIdx]) &&
      sorted[cand.startIdx].startTimeMs - sorted[prev.endIdx].startTimeMs <= 140 &&
      (cand.dir > 0
        ? sorted[cand.startIdx].note >= sorted[prev.endIdx].note - 2
        : sorted[cand.startIdx].note <= sorted[prev.endIdx].note + 2)
    ) {
      prev.endIdx = cand.endIdx;
      prev.indices = [...prev.indices, ...cand.indices];
    } else {
      mergedGliss.push({ ...cand, indices: [...cand.indices] });
    }
  }

  // Absorb short trailing tail sweep notes (e.g. D5->C5->B4 within 95ms of F5) that broke off due to a skipped key
  for (const g of mergedGliss) {
    const gHand = handOf(sorted[g.startIdx]);
    let lastIdx = g.endIdx;
    for (let j = g.endIdx + 1; j < sorted.length; j++) {
      if (claimed.has(j) || handOf(sorted[j]) !== gHand) continue;
      const dt = sorted[j].startTimeMs - sorted[lastIdx].startTimeMs;
      if (dt > 95) break;
      const diff = sorted[j].note - sorted[lastIdx].note;
      if (g.dir > 0 ? diff >= 1 && diff <= 3 : diff <= -1 && diff >= -3) {
        g.indices.push(j);
        g.endIdx = j;
        lastIdx = j;
        claimed.add(j);
      }
    }
  }

  const WHITE_KEY_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
  const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

  let nextGlissId = 1;
  for (const g of mergedGliss) {
    const startNote = sorted[g.startIdx];
    const endNote = sorted[g.endIdx];
    const gHand = handOf(startNote);
    const totalSpan = Math.abs(endNote.note - startNote.note);
    const totalMs = endNote.startTimeMs - startNote.startTimeMs;
    const stepCount = Math.max(1, g.indices.length - 1);
    const avgDt = totalMs / stepCount;

    // Strict real-glissando verification:
    // 1) Dense chromatic/diatonic sweep (scalewise >= 72%, avgDt <= 46ms), OR
    // 2) Pure white-key or black-key piano glissando where AI skipped 2-3 softly brushed keys
    //    (requires >= 5 distinct white-key PCs / >= 4 black-key PCs & small avg pitch step,
    //    strictly rejecting 3-4 pitch-class broken-chord arpeggios!).
    let scalewiseSteps = 0;
    let allWhite = true;
    let allBlack = true;
    const glissPcs = new Set<number>();
    for (let k = 0; k < g.indices.length; k++) {
      const p = sorted[g.indices[k]].note;
      const pc = ((p % 12) + 12) % 12;
      glissPcs.add(pc);
      if (!WHITE_KEY_PCS.has(pc)) allWhite = false;
      if (!BLACK_KEY_PCS.has(pc)) allBlack = false;
      if (k > 0) {
        const stepDiff = Math.abs(p - sorted[g.indices[k - 1]].note);
        if (stepDiff >= 1 && stepDiff <= 2) scalewiseSteps++;
      }
    }
    const scalewiseRatio = scalewiseSteps / stepCount;
    const avgStepSemitones = totalSpan / stepCount;
    const isDenseScaleGliss = avgDt <= 46 && scalewiseRatio >= 0.72;
    const isKeyColorGliss =
      (allWhite &&
        glissPcs.size >= 5 &&
        scalewiseRatio >= 0.45 &&
        avgStepSemitones <= 2.65 &&
        avgDt <= 52) ||
      (allBlack &&
        glissPcs.size >= 4 &&
        avgStepSemitones <= 3.1 &&
        avgDt <= 48);

    if (
      g.indices.length >= 8 &&
      totalSpan >= 12 &&
      totalMs >= 90 &&
      (isDenseScaleGliss || isKeyColorGliss)
    ) {
      const gid = nextGlissId++;
      glissStarts.set(g.startIdx, gid);
      glissEnds.set(g.endIdx, gid);
      // Extend start note cleanly to bridge across the sweep up to endNote (no awkward rests/16th beams)
      glissStartDurationMs.set(g.startIdx, Math.max(startNote.durationMs, totalMs));

      for (let k = 1; k < g.indices.length - 1; k++) {
        suppressed.add(g.indices[k]);
      }
      // Suppress ALL intermediate same-hand sweep notes in the glissando pitch corridor (even when Sustain Pedal extends durationMs!)
      const loPitch = Math.min(startNote.note, endNote.note);
      const hiPitch = Math.max(startNote.note, endNote.note);
      for (let m = g.startIdx + 1; m < g.endIdx; m++) {
        if (m === g.startIdx || m === g.endIdx) continue;
        const mn = sorted[m];
        if (
          handOf(mn) === gHand &&
          mn.startTimeMs > startNote.startTimeMs + 10 &&
          mn.startTimeMs < endNote.startTimeMs - 10 &&
          mn.note >= loPitch - 2 &&
          mn.note <= hiPitch + 2
        ) {
          suppressed.add(m);
        }
      }
    }
  }

  const annotated: AnnotatedMidiNote[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (suppressed.has(i)) continue;
    const orn = ornamentAt.get(i);
    const glissDurMs = glissStartDurationMs.get(i);
    const durOverride = orn?.durationOverrideMs ?? glissDurMs;
    const glissDurBeats =
      glissDurMs !== undefined && sorted[i].durationBeats !== undefined
        ? Math.max(sorted[i].durationBeats!, glissDurMs / quarterMs)
        : undefined;
    annotated.push({
      ...sorted[i],
      note: orn?.pitchOverride ?? sorted[i].note,
      startTimeMs: orn?.startOverrideMs ?? sorted[i].startTimeMs,
      startBeat: orn?.startBeatOverride ?? sorted[i].startBeat,
      durationMs: durOverride !== undefined ? durOverride : sorted[i].durationMs,
      durationBeats: orn?.durationBeatOverride ?? glissDurBeats ?? sorted[i].durationBeats,
      ornament: orn?.ornament,
      ornamentAccidental: orn?.ornamentAccidental,
      tremolo: orn?.tremolo,
      tremoloPairId: orn?.tremoloPairId,
      tremoloPairRole: orn?.tremoloPairRole,
      glissStartId: glissStarts.get(i),
      glissEndId: glissEnds.get(i),
    });
  }

  // Pass 2: Discriminate True Rolled / Arpeggiated Chords (𝆃) from Genuine 32nd-Note (เขบ็ด 3 ชั้น) Runs!
  // Step 2A: Group near-simultaneous same-hand attacks (<= 14ms) into micro-slices so dyads inside a rolled chord stay intact.
  interface RollSlice {
    indices: number[];
    hand: 'rh' | 'lh';
    startTimeMs: number;
    startBeat?: number;
    minNote: number;
    maxNote: number;
    maxEndMs: number;
    maxAcousticEndMs: number;
    minAcousticEndMs: number;
    hasGliss: boolean;
  }
  const rollSlices: RollSlice[] = [];
  for (let i = 0; i < annotated.length; i++) {
    const n = annotated[i];
    const hand = handOf(n);
    const acEnd = getAcousticEndMs(n);
    const rawEnd = n.startTimeMs + n.durationMs;
    const isGliss = Boolean(n.glissStartId || n.glissEndId || n.ornament || n.tremolo);
    const prev = rollSlices[rollSlices.length - 1];
    if (
      prev &&
      prev.hand === hand &&
      !prev.hasGliss &&
      !isGliss &&
      n.startTimeMs - prev.startTimeMs <= 14
    ) {
      prev.indices.push(i);
      if (n.note < prev.minNote) prev.minNote = n.note;
      if (n.note > prev.maxNote) prev.maxNote = n.note;
      if (rawEnd > prev.maxEndMs) prev.maxEndMs = rawEnd;
      if (acEnd > prev.maxAcousticEndMs) prev.maxAcousticEndMs = acEnd;
      if (acEnd < prev.minAcousticEndMs) prev.minAcousticEndMs = acEnd;
    } else {
      rollSlices.push({
        indices: [i],
        hand,
        startTimeMs: n.startTimeMs,
        startBeat: n.startBeat,
        minNote: n.note,
        maxNote: n.note,
        maxEndMs: rawEnd,
        maxAcousticEndMs: acEnd,
        minAcousticEndMs: acEnd,
        hasGliss: isGliss,
      });
    }
  }

  const thirtySecondMs = quarterMs / 8;
  const sixteenthMs = quarterMs / 4;
  const maxStepMs = Math.min(65, Math.max(38, thirtySecondMs * 0.85));
  const maxTotalRollMs = Math.min(210, quarterMs * 0.35);

  const usedSliceIdx = new Set<number>();
  const usedInArp = new Set<number>();

  for (let s = 0; s < rollSlices.length; s++) {
    if (usedSliceIdx.has(s) || rollSlices[s].hasGliss) continue;
    const curHand = rollSlices[s].hand;

    // Guard: Do NOT steal the tail end of an already-streaming rapid 32nd-note passage OR a stepwise grace pickup!
    const prevSameSlices: number[] = [];
    for (let k = s - 1; k >= 0 && prevSameSlices.length < 2; k--) {
      if (rollSlices[k].hand === curHand) prevSameSlices.push(k);
    }
    if (
      prevSameSlices.length === 2 &&
      !usedSliceIdx.has(prevSameSlices[0]) &&
      rollSlices[s].startTimeMs - rollSlices[prevSameSlices[0]].startTimeMs <= maxStepMs * 1.15 &&
      rollSlices[prevSameSlices[0]].startTimeMs - rollSlices[prevSameSlices[1]].startTimeMs <= maxStepMs * 1.15
    ) {
      continue;
    }
    // Never steal the 2nd note of a stepwise ornamental pickup (e.g. E4 -> F#4 -> [G#4, D#5])!
    if (
      prevSameSlices.length >= 1 &&
      !usedSliceIdx.has(prevSameSlices[0]) &&
      rollSlices[prevSameSlices[0]].indices.length === 1 &&
      rollSlices[s].indices.length === 1 &&
      rollSlices[s].startTimeMs - rollSlices[prevSameSlices[0]].startTimeMs <= maxStepMs * 1.15 &&
      Math.abs(rollSlices[s].minNote - rollSlices[prevSameSlices[0]].minNote) >= 1 &&
      Math.abs(rollSlices[s].minNote - rollSlices[prevSameSlices[0]].minNote) <= 2
    ) {
      continue;
    }

    for (const dir of [1, -1] as const) {
      const sliceGroup = [s];
      let lastS = s;
      let totalNoteCount = rollSlices[s].indices.length;

      for (let j = s + 1; j < rollSlices.length && sliceGroup.length < 6; j++) {
        if (rollSlices[j].hand !== curHand) continue;
        if (usedSliceIdx.has(j) || rollSlices[j].hasGliss) break;
        const dt = rollSlices[j].startTimeMs - rollSlices[lastS].startTimeMs;
        if (dt > maxStepMs) break;
        if (rollSlices[j].startTimeMs - rollSlices[s].startTimeMs > maxTotalRollMs) break;
        if (totalNoteCount + rollSlices[j].indices.length > 7) break;

        const prevSlice = rollSlices[lastS];
        const curSlice = rollSlices[j];
        const monotonicOk =
          dir > 0
            ? curSlice.minNote >= prevSlice.minNote + 1 &&
              curSlice.maxNote >= prevSlice.maxNote + 1 &&
              curSlice.minNote - prevSlice.maxNote <= 14
            : curSlice.maxNote <= prevSlice.maxNote - 1 &&
              curSlice.minNote <= prevSlice.minNote - 1 &&
              prevSlice.minNote - curSlice.maxNote <= 14;

        if (!monotonicOk) break;

        sliceGroup.push(j);
        totalNoteCount += curSlice.indices.length;
        lastS = j;
      }

      if (sliceGroup.length >= 2 && totalNoteCount >= 3) {
        const firstSlice = rollSlices[sliceGroup[0]];
        const lastSlice = rollSlices[sliceGroup[sliceGroup.length - 1]];
        const totalRollMs = lastSlice.startTimeMs - firstSlice.startTimeMs;
        const avgStepMs = totalRollMs / Math.max(1, sliceGroup.length - 1);

        // 1) Intentional roll spread:
        //    - Upward rolls (𝆃): 2-slice roll needs >= 42ms AND must NOT be a single stepwise grace note into a chord!
        //    - Behind Bars p. 129: Downward arpeggio arrow (↓) is rare and ONLY used for unmistakable
        //      deliberate 3+ slice top-to-bottom rolls (>= 65ms, avgStep >= 22ms) — NEVER 2-slice uneven hand landings!
        if (dir < 0) {
          if (sliceGroup.length < 3 || totalRollMs < 65 || avgStepMs < 22) continue;
        } else {
          if (totalRollMs < (sliceGroup.length === 2 ? 42 : 30) || avgStepMs < 14) continue;
          if (
            sliceGroup.length === 2 &&
            firstSlice.indices.length === 1 &&
            lastSlice.minNote - firstSlice.maxNote <= 2
          ) {
            continue;
          }
        }

        // Gather all note pitches & acoustic durations
        const allIndices = sliceGroup.flatMap((si) => rollSlices[si].indices);
        const uniquePitches = Array.from(new Set(allIndices.map((idx) => annotated[idx].note))).sort(
          (a, b) => a - b
        );
        if (uniquePitches.length < 3 || uniquePitches.length > 7) continue;

        const pitchSpan = uniquePitches[uniquePitches.length - 1] - uniquePitches[0];
        if (pitchSpan < (dir < 0 ? 10 : 7) || pitchSpan > 28) continue;

        // 2) Harmonic chord cohesion (rejects 32nd-note scale runs!)
        const pcSet = new Set(uniquePitches.map((p) => ((p % 12) + 12) % 12));
        if (pcSet.size > 5) continue;

        let chordSkipSteps = 0;
        let totalAdjacentSteps = 0;
        let consecStepwise = 0;
        let hasScalarChain = false;
        for (let k = 1; k < uniquePitches.length; k++) {
          const step = uniquePitches[k] - uniquePitches[k - 1];
          totalAdjacentSteps++;
          if (step >= 3) {
            chordSkipSteps++;
            consecStepwise = 0;
          } else {
            consecStepwise++;
            if (consecStepwise >= 2) hasScalarChain = true;
          }
        }
        const avgAdjInterval = pitchSpan / Math.max(1, totalAdjacentSteps);
        const isChordal =
          !hasScalarChain &&
          chordSkipSteps >= 1 &&
          (avgAdjInterval >= 2.6 || chordSkipSteps / Math.max(1, totalAdjacentSteps) >= 0.6);
        if (!isChordal) continue;

        // 3) Sustain overlap (physical finger vs pedal-only guard):
        //    All chord tones must ring together acoustically past top-note arrival.
        //    When pitchSpan <= 12 (playable within one hand), require physical finger overlap
        //    for at least half the slices so written-out pedaled arpeggios never collapse into 𝆃!
        //    Allow pure pedal-sustained rolls only when pitchSpan > 12 (wide 10th/11th/12th chords).
        const minOverlapAfterLast = Math.max(115, thirtySecondMs * 1.45);
        const allRingTogether = sliceGroup.every(
          (si) => rollSlices[si].minAcousticEndMs >= lastSlice.startTimeMs + minOverlapAfterLast
        );
        const topNoteRings =
          lastSlice.maxAcousticEndMs - lastSlice.startTimeMs >= Math.max(180, thirtySecondMs * 2.1);
        if (!allRingTogether || !topNoteRings) continue;

        if (pitchSpan <= 12) {
          let physicalOverlapCount = 0;
          for (const si of sliceGroup) {
            if (rollSlices[si].maxEndMs >= lastSlice.startTimeMs + 35) {
              physicalOverlapCount++;
            }
          }
          if (physicalOverlapCount * 2 < sliceGroup.length) continue;
        }

        // 4) Roll-and-Land termination: roll MUST arrive and hold (NOT continue into an ongoing broken-chord run!)
        let nextSlice: RollSlice | undefined;
        for (let k = sliceGroup[sliceGroup.length - 1] + 1; k < rollSlices.length; k++) {
          if (rollSlices[k].hand === curHand) {
            nextSlice = rollSlices[k];
            break;
          }
        }
        const holdAfterMs = nextSlice ? nextSlice.startTimeMs - lastSlice.startTimeMs : Infinity;
        const requiredHoldMs = Math.max(140, avgStepMs * 2.2, thirtySecondMs * 1.8);
        if (holdAfterMs < requiredHoldMs) continue;

        // 5) Metrical grid-lock rejection:
        //    - 3+ singleton notes near 16th/8th grid spacing with steady IOI -> written-out broken chord / ballad arpeggio
        //    - 5-6 singleton notes locked metronomically to 32nd grid -> written-out 32nd-note arpeggio
        const allSingletons = sliceGroup.every((si) => rollSlices[si].indices.length === 1);
        if (allSingletons && sliceGroup.length >= 3) {
          let minStep = Infinity;
          let maxStep = 0;
          for (let k = 1; k < sliceGroup.length; k++) {
            const st = rollSlices[sliceGroup[k]].startTimeMs - rollSlices[sliceGroup[k - 1]].startTimeMs;
            if (st < minStep) minStep = st;
            if (st > maxStep) maxStep = st;
          }
          if (
            avgStepMs >= sixteenthMs * 0.72 &&
            maxStep - minStep <= Math.max(18, avgStepMs * 0.22)
          ) {
            continue;
          }
          if (sliceGroup.length >= 5 && avgStepMs >= thirtySecondMs * 0.85 && maxStep - minStep <= 10) {
            continue;
          }
        }

        // 6) Smart Beat-Snapped Alignment (on-the-beat vs before-the-beat piano roll!)
        let anchorStartMs = firstSlice.startTimeMs;
        let anchorStartBeat = firstSlice.startBeat;
        const firstBeat =
          firstSlice.startBeat !== undefined ? firstSlice.startBeat : firstSlice.startTimeMs / quarterMs;
        const lastBeat =
          lastSlice.startBeat !== undefined ? lastSlice.startBeat : lastSlice.startTimeMs / quarterMs;
        const errFirstToEighth = Math.abs(firstBeat - Math.round(firstBeat * 2) / 2);
        const errLastToEighth = Math.abs(lastBeat - Math.round(lastBeat * 2) / 2);
        if (errLastToEighth <= 0.12 && errFirstToEighth > errLastToEighth + 0.08) {
          anchorStartMs = lastSlice.startTimeMs;
          anchorStartBeat = lastSlice.startBeat;
        }

        // Preserve musical chord hold duration (avoid truncating early-lifted lower fingers when pedaled!)
        const chordVisualEndMs = Math.max(
          lastSlice.maxEndMs,
          nextSlice
            ? Math.min(lastSlice.maxAcousticEndMs, nextSlice.startTimeMs)
            : lastSlice.maxAcousticEndMs
        );
        const chordDurMs = Math.max(180, chordVisualEndMs - anchorStartMs);
        const arpDir: 'up' | 'down' = dir > 0 ? 'up' : 'down';

        for (const si of sliceGroup) {
          usedSliceIdx.add(si);
        }
        for (const idx of allIndices) {
          usedInArp.add(idx);
          const cur = annotated[idx];
          cur.startTimeMs = anchorStartMs;
          if (anchorStartBeat !== undefined) {
            cur.startBeat = anchorStartBeat;
          }
          cur.durationMs = Math.max(cur.durationMs, chordDurMs);
          if (cur.durationBeats !== undefined) {
            cur.durationBeats = Math.max(cur.durationBeats, chordDurMs / quarterMs);
          }
          cur.arpeggio = arpDir;
        }
        break;
      }
    }
  }

  // Pass 3: Per-Hand, Sustain-Pedal-Aware Grace Notes (Single Acciaccatura & 2-3 Note Beamed Ornamental Pickups)
  // Handles:
  // - Dry & pedaled crushed acciaccaturas (e.g. C6 -> D6 held under Ped., never turns into 32 ~ q!)
  // - Landing on single notes OR multi-note chords (micro-clustered <= 14ms per hand)
  // - Multi-note ornamental pickups (stepwise & broken-chord up to 7st, while strictly protecting 16th triplets & 5+ note 32nd runs)
  // - Smart beat-snap on the landing note so slightly rushed grace-flick landings align cleanly to beats (zero 32 ~ q ties!)
  const graceSuppressed = new Set<number>();
  const graceMaxStepMs = Math.min(112, Math.max(60, thirtySecondMs * 1.48));
  const graceMaxSpanMs = Math.min(220, quarterMs * 0.38);
  const graceMinPrevGapMs = Math.max(115, thirtySecondMs * 1.55);
  const graceMinAfterGapMs = Math.max(155, thirtySecondMs * 2.15);
  const graceDryMaxDurMs = Math.max(105, thirtySecondMs * 1.55);
  const graceLandingMinDurMs = Math.max(150, thirtySecondMs * 2.2);

  interface HandSlice {
    indices: number[];
    startTimeMs: number;
    startBeat?: number;
    minNote: number;
    maxNote: number;
    maxVelocity: number;
    maxAcousticEndMs: number;
    maxRawDurMs: number;
    blocked: boolean;
  }

  for (const targetHand of ['rh', 'lh'] as const) {
    const handSlices: HandSlice[] = [];
    for (let i = 0; i < annotated.length; i++) {
      const n = annotated[i];
      if (handOf(n) !== targetHand) continue;
      const acEnd = getAcousticEndMs(n);
      const blocked = Boolean(
        usedInArp.has(i) || n.glissStartId || n.glissEndId || n.ornament || n.tremolo
      );
      const prev = handSlices[handSlices.length - 1];
      if (prev && !prev.blocked && !blocked && n.startTimeMs - prev.startTimeMs <= 14) {
        prev.indices.push(i);
        if (n.note < prev.minNote) prev.minNote = n.note;
        if (n.note > prev.maxNote) prev.maxNote = n.note;
        if (n.velocity > prev.maxVelocity) prev.maxVelocity = n.velocity;
        if (acEnd > prev.maxAcousticEndMs) prev.maxAcousticEndMs = acEnd;
        if (n.durationMs > prev.maxRawDurMs) prev.maxRawDurMs = n.durationMs;
      } else {
        handSlices.push({
          indices: [i],
          startTimeMs: n.startTimeMs,
          startBeat: n.startBeat,
          minNote: n.note,
          maxNote: n.note,
          maxVelocity: n.velocity,
          maxAcousticEndMs: acEnd,
          maxRawDurMs: n.durationMs,
          blocked,
        });
      }
    }

    const usedHandSlice = new Set<number>();
    for (let s = 0; s < handSlices.length - 1; s++) {
      if (usedHandSlice.has(s)) continue;
      const s0 = handSlices[s];
      // Grace notes must be clean monophonic ornamental flicks, not chords/gliss/trills
      if (s0.blocked || s0.indices.length !== 1) continue;
      // Preceding isolation guard: NEVER chop the middle of a fast 32nd-note scale/arpeggio run!
      if (s > 0 && s0.startTimeMs - handSlices[s - 1].startTimeMs <= graceMinPrevGapMs) continue;

      const chainSlices = [s];
      let dir = 0;
      let landingSliceIdx = -1;

      for (let j = s + 1; j < handSlices.length && chainSlices.length <= 3; j++) {
        const prevSlice = handSlices[chainSlices[chainSlices.length - 1]];
        const curSlice = handSlices[j];
        if (usedHandSlice.has(j) || curSlice.blocked) break;

        const dt = curSlice.startTimeMs - prevSlice.startTimeMs;
        if (dt < 14 || dt > graceMaxStepMs) break;
        if (curSlice.startTimeMs - s0.startTimeMs > graceMaxSpanMs) break;

        const prevPitch = annotated[prevSlice.indices[0]].note;
        // For a chord landing, match against the chord tone closest in melodic motion (or top melody tone)
        let targetPitch = curSlice.minNote;
        if (curSlice.indices.length > 1) {
          let bestDist = Infinity;
          for (const idx of curSlice.indices) {
            const p = annotated[idx].note;
            const d = Math.abs(p - prevPitch);
            if (d > 0 && d < bestDist && (dir === 0 || Math.sign(p - prevPitch) === dir)) {
              bestDist = d;
              targetPitch = p;
            }
          }
          if (!Number.isFinite(bestDist)) {
            targetPitch = curSlice.maxNote;
          }
        }
        const diff = targetPitch - prevPitch;
        const absDiff = Math.abs(diff);
        if (absDiff < 1 || absDiff > 12) break;

        // Check if `curSlice` is a strong held landing slice (NOT continuing into a rapid 32nd run!)
        const afterCur = handSlices[j + 1];
        const continuesRun =
          afterCur !== undefined && afterCur.startTimeMs - curSlice.startTimeMs <= graceMinAfterGapMs;
        const curAcousticDur = Math.max(
          curSlice.maxRawDurMs,
          curSlice.maxAcousticEndMs - curSlice.startTimeMs
        );
        // Never attach grace notes onto a landing slice that has < 0.40 beats before the next attack
        // (such notes quantize to <= 16th and later have graceNotes stripped, which would vanish the pickup notes!).
        const curBeatGap =
          curSlice.startBeat !== undefined && afterCur?.startBeat !== undefined
            ? afterCur.startBeat - curSlice.startBeat
            : Infinity;
        const isLandingCandidate =
          curAcousticDur >= graceLandingMinDurMs && !continuesRun && curBeatGap >= 0.4;

        if (isLandingCandidate) {
          // On LH/Bass, a single slightly early key before a multi-note chord is an uneven chord attack/roll,
          // NOT a grace note colliding with stacked bass chord accidentals!
          if (targetHand === 'lh' && curSlice.indices.length >= 2) break;
          const isSingleGrace = chainSlices.length === 1;
          if (isSingleGrace) {
            const gNote = annotated[s0.indices[0]];
            const isDry = gNote.durationMs <= graceDryMaxDurMs;
            // Guard against uneven simultaneous human chord strikes (e.g. Bb3 + F4 struck 15ms apart
            // and both held 1.5s together in a quiet `p` ballad) being swallowed as fake grace notes!
            const chordStrikeWindowMs = Math.min(38, Math.max(24, thirtySecondMs * 0.44));
            const gEndMs = gNote.startTimeMs + gNote.durationMs;
            const landEndMs = curSlice.startTimeMs + curSlice.maxRawDurMs;
            const overlapMs = Math.max(0, Math.min(gEndMs, landEndMs) - curSlice.startTimeMs);
            const isSustainedTogether =
              !isDry &&
              curSlice.maxRawDurMs >= 160 &&
              overlapMs >= Math.min(gNote.durationMs, curSlice.maxRawDurMs) * 0.65;
            const isSimultaneousChordSpread = dt <= chordStrikeWindowMs && isSustainedTogether;
            const isTightOrnament =
              !isSimultaneousChordSpread &&
              (absDiff <= 2 || (absDiff <= 4 && gNote.velocity <= curSlice.maxVelocity - 4));
            const isSoftOrnament =
              !isSimultaneousChordSpread &&
              absDiff <= 7 &&
              gNote.velocity <= curSlice.maxVelocity - 8 &&
              (hasPedalAt(gNote.startTimeMs) || !isSustainedTogether);
            if (isDry || isTightOrnament || isSoftOrnament) {
              landingSliceIdx = j;
              break;
            }
            break;
          } else {
            // Multi-note grace group (2-3 notes): check melodic direction & protect 16th triplets!
            if (absDiff > 7) break;
            if (dir !== 0 && Math.sign(diff) !== dir) {
              // Allow classic 2-note tight stepwise turn-in (e.g. upper/lower neighbor <= 3st),
              // EXCEPT never disguise a repeated-note P -> X -> P passage as a 2-note grace group!
              const g0Pitch = annotated[handSlices[chainSlices[0]].indices[0]].note;
              if (chainSlices.length > 2 || absDiff > 3 || g0Pitch === targetPitch) break;
            }
            // Protect metronomic 3-note 16th triplets starting squarely on an 8th boundary
            if (chainSlices.length === 3) {
              const b0 = s0.startBeat !== undefined ? s0.startBeat : s0.startTimeMs / quarterMs;
              const bLand =
                curSlice.startBeat !== undefined
                  ? curSlice.startBeat
                  : curSlice.startTimeMs / quarterMs;
              const startsOnEighth = Math.abs(b0 - Math.round(b0 * 2) / 2) <= 0.045;
              if (startsOnEighth && Math.abs(bLand - b0 - 0.5) <= 0.07) {
                break;
              }
            }
            // Verify all grace notes in multi-note pickup are genuinely ornamental (dry, pedaled, or brisk)
            const avgStep = (curSlice.startTimeMs - s0.startTimeMs) / chainSlices.length;
            const allGraceValid = chainSlices.every((si) => {
              const gn = annotated[handSlices[si].indices[0]];
              return (
                gn.durationMs <= Math.max(115, graceDryMaxDurMs) ||
                hasPedalAt(gn.startTimeMs) ||
                (avgStep <= Math.min(98, thirtySecondMs * 1.28) &&
                  (gn.velocity <= curSlice.maxVelocity - 6 || gn.velocity <= 78))
              );
            });
            if (allGraceValid) {
              landingSliceIdx = j;
            }
            break;
          }
        }

        // Not landing yet -> can `curSlice` extend the monophonic grace chain?
        if (curSlice.indices.length === 1 && chainSlices.length < 3 && absDiff <= 7) {
          if (dir !== 0 && Math.sign(diff) !== dir) break;
          const curNote = annotated[curSlice.indices[0]];
          const canExtend =
            curNote.durationMs <= Math.max(115, graceDryMaxDurMs) ||
            hasPedalAt(curNote.startTimeMs) ||
            dt <= Math.min(98, thirtySecondMs * 1.28);
          if (!canExtend) break;
          dir = Math.sign(diff);
          chainSlices.push(j);
        } else {
          break;
        }
      }

      if (landingSliceIdx > s && chainSlices.length >= 1 && chainSlices.length <= 3) {
        const landingSlice = handSlices[landingSliceIdx];
        const primaryLanding = annotated[landingSlice.indices[0]];
        if (!primaryLanding.graceNotes) {
          primaryLanding.graceNotes = chainSlices.map(
            (si) => annotated[handSlices[si].indices[0]].note
          );

          // Smart Beat-Snap on landing slice: prevents rushed grace-flick landings from creating `32 ~ q`!
          const landBeat =
            landingSlice.startBeat !== undefined
              ? landingSlice.startBeat
              : landingSlice.startTimeMs / quarterMs;
          const snapBeat = Math.round(landBeat * 2) / 2;
          const deltaBeat = snapBeat - landBeat;
          const prevBeforeChain = s > 0 ? handSlices[s - 1] : undefined;
          const nextAfterLand = handSlices[landingSliceIdx + 1];
          const prevBeat = prevBeforeChain
            ? prevBeforeChain.startBeat !== undefined
              ? prevBeforeChain.startBeat
              : prevBeforeChain.startTimeMs / quarterMs
            : -Infinity;
          const nextBeat = nextAfterLand
            ? nextAfterLand.startBeat !== undefined
              ? nextAfterLand.startBeat
              : nextAfterLand.startTimeMs / quarterMs
            : Infinity;
          const landEndBeat =
            landBeat +
            Math.max(
              primaryLanding.durationBeats !== undefined
                ? primaryLanding.durationBeats
                : primaryLanding.durationMs / quarterMs,
              (landingSlice.maxAcousticEndMs - landingSlice.startTimeMs) / quarterMs
            );

          const shouldSnapForward =
            deltaBeat > 0.015 &&
            deltaBeat <= 0.17 &&
            landEndBeat - snapBeat >= 0.35 &&
            nextBeat - snapBeat >= 0.18;
          const shouldSnapBackward =
            deltaBeat < -0.015 &&
            deltaBeat >= -0.14 &&
            snapBeat - prevBeat >= 0.18;

          if (shouldSnapForward || shouldSnapBackward) {
            const deltaMs = deltaBeat * quarterMs;
            for (const li of landingSlice.indices) {
              const ln = annotated[li];
              ln.startTimeMs = Math.max(0, ln.startTimeMs + deltaMs);
              if (ln.startBeat !== undefined) {
                ln.startBeat = Math.max(0, snapBeat);
              }
              ln.durationMs = Math.max(150, ln.durationMs - deltaMs);
              if (ln.durationBeats !== undefined) {
                ln.durationBeats = Math.max(0.25, ln.durationBeats - deltaBeat);
              }
            }
          }

          for (const si of chainSlices) {
            usedHandSlice.add(si);
            for (const ci of handSlices[si].indices) {
              graceSuppressed.add(ci);
            }
          }
          usedHandSlice.add(landingSliceIdx);
        }
      }
    }
  }

  return graceSuppressed.size > 0
    ? annotated.filter((_, idx) => !graceSuppressed.has(idx))
    : annotated;
}
