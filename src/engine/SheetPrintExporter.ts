import {
  Accidental,
  Articulation,
  BarlineType,
  Beam,
  Dot,
  Formatter,
  Fraction,
  GraceNote,
  GraceNoteGroup,
  ModifierPosition,
  MultiMeasureRest,
  Ornament,
  Renderer,
  RepeatNote,
  Stave,
  StaveConnector,
  StaveNote,
  Stroke,
  TextBracket,
  Tremolo,
  Tuplet,
  Voice,
} from 'vexflow';
import { ParsedMidiFile } from '../types/midi';
import { DetectedKey } from './KeyDetector';
import { exportScoreToMusicXml } from './MusicXmlExporter';
import { chordToRomanNumeral } from './RomanNumeralAnalyzer';
import {
  QuantizedDuration,
  QuantizedMeasure,
  QuantizedNotationEvent,
  getEffectiveTimeSignature,
} from './SheetMusicQuantizer';
import {
  LogicalPedalSpan,
  computeSafeDynamicPosition,
  computeSafeOctaveBracketBaselineY,
  drawMeasureSlurs,
  drawNativeAlternatingTremolos,
  drawOpenSystemBreakTie,
  drawSafeHairpin,
  drawSmartEngravedTies,
  drawSmuflBreathMark,
  drawSmuflCaesura,
  drawSmuflDynamic,
  drawSmuflPedalBrackets,
  enforceCrossBarTiedAccidentals,
  findMatchingTieIndexes,
  measureNoteInkBounds,
  toClassicalAlternatingTremoloConfig,
} from './SmuflEngraver';

export interface PrintScoreOptions {
  showRomanNumerals?: boolean;
}

export type PrintLayoutItem =
  | {
      kind: 'measure';
      measure: QuantizedMeasure;
      trebleSimile?: boolean;
      bassSimile?: boolean;
    }
  | {
      kind: 'multiRest';
      startMeasureIndex: number;
      endMeasureIndex: number;
      count: number;
      firstMeasure: QuantizedMeasure;
      lastMeasure: QuantizedMeasure;
    };

function isMeasureCompletelyEmpty(m: QuantizedMeasure): boolean {
  return (
    m.treble.every((e) => e.isRest) &&
    (!m.trebleVoice2 || m.trebleVoice2.every((e) => e.isRest)) &&
    m.bass.every((e) => e.isRest) &&
    (!m.bassVoice2 || m.bassVoice2.every((e) => e.isRest))
  );
}

function staffPatternSignature(events: QuantizedNotationEvent[]): string | null {
  const nonRests = events.filter((e) => !e.isRest);
  if (nonRests.length < 2) return null;
  // Never replace tied bar-boundary continuations or ornamented/glissando bars with a simile mark
  if (
    events.some(
      (e) =>
        e.tieFromPrev ||
        e.tieToNext ||
        e.glissStartId !== undefined ||
        e.glissEndId !== undefined ||
        e.fermata
    )
  ) {
    return null;
  }
  return events
    .map(
      (e) =>
        `${e.isRest ? 'R' : e.keys.join('+')}:${e.duration}:${e.staccato ? '.' : ''}:${e.tremolo ?? ''}`
    )
    .join('|');
}

/**
 * Collapses >= 2 consecutive empty measures into authentic `MultiMeasureRest` blocks
 * and marks eligible in-system repeating accompaniment bars with 1-bar Simile (`𝄎`, U+E500)
 * strictly respecting Behind Bars p. 232 (never placing `%` on the first bar of a system!).
 */
export function buildPrintLayoutItems(
  measures: QuantizedMeasure[],
  barsPerSystem = 4
): PrintLayoutItem[] {
  const items: PrintLayoutItem[] = [];
  let i = 0;

  while (i < measures.length) {
    if (isMeasureCompletelyEmpty(measures[i])) {
      let j = i + 1;
      while (
        j < measures.length &&
        isMeasureCompletelyEmpty(measures[j]) &&
        measures[j - 1].sectionBarline !== 'double' &&
        !measures[j - 1].caesuraAtEnd
      ) {
        j++;
      }
      const count = j - i;
      if (count >= 2) {
        items.push({
          kind: 'multiRest',
          startMeasureIndex: measures[i].measureIndex,
          endMeasureIndex: measures[j - 1].measureIndex,
          count,
          firstMeasure: measures[i],
          lastMeasure: measures[j - 1],
        });
        i = j;
        continue;
      }
    }
    items.push({ kind: 'measure', measure: measures[i] });
    i++;
  }

  // Mark 1-bar Simile (`𝄎`) strictly for non-first bars within each printed system
  for (let idx = 1; idx < items.length; idx++) {
    if (idx % barsPerSystem === 0) continue; // Behind Bars p. 232: NEVER place simile on bar 1 of a new system!
    const prev = items[idx - 1];
    const cur = items[idx];
    if (prev.kind !== 'measure' || cur.kind !== 'measure') continue;
    const pm = prev.measure;
    const cm = cur.measure;
    if (pm.sectionBarline === 'double' || pm.caesuraAtEnd || cm.dynamic || cm.hairpin) continue;

    const prevBassSig =
      !pm.bassVoice2 && !cm.bassVoice2 && (pm.bassClef ?? 'bass') === (cm.bassClef ?? 'bass')
        ? staffPatternSignature(pm.bass)
        : null;
    const curBassSig =
      !pm.bassVoice2 && !cm.bassVoice2 ? staffPatternSignature(cm.bass) : null;
    const bassMatches = prevBassSig !== null && prevBassSig === curBassSig;

    const prevTrebleSig =
      !pm.trebleVoice2 && !cm.trebleVoice2 && (pm.trebleOctaveShift ?? 0) === (cm.trebleOctaveShift ?? 0)
        ? staffPatternSignature(pm.treble)
        : null;
    const curTrebleSig =
      !pm.trebleVoice2 && !cm.trebleVoice2 ? staffPatternSignature(cm.treble) : null;
    const trebleMatches = prevTrebleSig !== null && prevTrebleSig === curTrebleSig;

    if (bassMatches && !cm.bass.every((e) => e.isRest)) {
      cur.bassSimile = true;
      if (trebleMatches) {
        cur.trebleSimile = true;
      }
    }
  }

  return items;
}

function toVexNumDur(dur: QuantizedDuration, isRest: boolean): string {
  const s = isRest ? 'r' : '';
  switch (dur) {
    case 'w':
      return `1${s}`;
    case 'hdd':
      return `2dd${s}`;
    case 'hd':
      return `2d${s}`;
    case 'h':
      return `2${s}`;
    case 'qdd':
      return `4dd${s}`;
    case 'qd':
      return `4d${s}`;
    case 'q':
      return `4${s}`;
    case '8d':
      return `8d${s}`;
    case '8':
      return `8${s}`;
    case '16d':
      return `16d${s}`;
    case '16':
      return `16${s}`;
    case '32d':
      return `32d${s}`;
    case '32':
      return `32${s}`;
    case '64':
      return `64${s}`;
  }
}

function countDots(dur: QuantizedDuration): number {
  if (dur.endsWith('dd')) return 2;
  if (dur.endsWith('d')) return 1;
  return 0;
}

function buildPrintNotes(
  events: QuantizedNotationEvent[],
  clef: 'treble' | 'bass',
  tsNum: number,
  tsDen: number,
  forcedStem?: 1 | -1
): StaveNote[] {
  return events.map((ev, evIdx) => {
    const dots = countDots(ev.duration);
    if (ev.isRest) {
      if (ev.isWholeBarRest) {
        return new StaveNote({
          clef,
          keys: [clef === 'treble' ? 'd/5' : 'f/3'],
          duration: '1r',
          alignCenter: true,
          durationOverride: new Fraction(tsNum, tsDen),
        });
      }
      const restKey =
        forcedStem === 1
          ? clef === 'treble'
            ? 'e/5'
            : 'g/3'
          : forcedStem === -1
            ? clef === 'treble'
              ? 'g/4'
              : 'b/2'
            : clef === 'treble'
              ? 'b/4'
              : 'd/3';
      const rn = new StaveNote({
        clef,
        keys: [restKey],
        duration: toVexNumDur(ev.duration, true),
      });
      for (let d = 0; d < dots; d++) Dot.buildAndAttach([rn], { all: true });
      return rn;
    }

    const prevEv = evIdx > 0 ? events[evIdx - 1] : undefined;
    const nextEv = evIdx + 1 < events.length ? events[evIdx + 1] : undefined;
    const isPairedStart =
      ev.tremolo !== undefined &&
      ev.tremoloPairId !== undefined &&
      ev.tremoloPairRole === 'start' &&
      nextEv?.tremoloPairId === ev.tremoloPairId &&
      nextEv?.tremoloPairRole === 'end';
    const isPairedEnd =
      ev.tremolo !== undefined &&
      ev.tremoloPairId !== undefined &&
      ev.tremoloPairRole === 'end' &&
      prevEv?.tremoloPairId === ev.tremoloPairId &&
      prevEv?.tremoloPairRole === 'start';

    let effStem = forcedStem;
    if (!effStem && (isPairedStart || isPairedEnd)) {
      const partner = isPairedStart ? nextEv! : prevEv!;
      const rankOf = (k: string): number => {
        const m = /^([a-g])[#b]?\/(\d+)$/i.exec(k);
        if (!m) return 34;
        return Number(m[2]) * 7 + Math.max(0, 'cdefgab'.indexOf(m[1].toLowerCase()));
      };
      const allKeys = [...ev.keys, ...partner.keys];
      const avgRank = allKeys.reduce((acc, k) => acc + rankOf(k), 0) / Math.max(1, allKeys.length);
      effStem = avgRank >= (clef === 'treble' ? 34 : 22) ? -1 : 1;
    }

    const baseCfg = effStem
      ? {
          clef,
          keys: ev.keys,
          duration: toVexNumDur(ev.duration, false),
          stemDirection: effStem,
          autoStem: false,
        }
      : {
          clef,
          keys: ev.keys,
          duration: toVexNumDur(ev.duration, false),
          autoStem: true,
        };
    const altCfg =
      (isPairedStart || isPairedEnd) && ev.tremolo
        ? toClassicalAlternatingTremoloConfig(baseCfg, ev.duration, ev.tremolo)
        : null;
    const sn = new StaveNote(altCfg ?? baseCfg);

    for (let d = 0; d < dots; d++) Dot.buildAndAttach([sn], { all: true });
    if (ev.arpeggio && ev.keys.length >= 2) {
      sn.addModifier(
        new Stroke(ev.arpeggio === 'down' ? Stroke.Type.ROLL_UP : Stroke.Type.ARPEGGIO_DIRECTIONLESS)
      );
    }
    if (ev.ornament) {
      const orn = new Ornament(ev.ornament);
      if (ev.ornamentAccidental) orn.setUpperAccidental(ev.ornamentAccidental);
      sn.addModifier(orn);
    }
    if (ev.tremolo && !isPairedStart && !isPairedEnd) {
      sn.addModifier(new Tremolo(ev.tremolo));
    }
    if (ev.graceNotes && ev.graceNotes.length > 0) {
      const single = ev.graceNotes.length === 1;
      const gObjs = ev.graceNotes.map(
        (gn) => new GraceNote({ clef, keys: gn.keys, duration: single ? '8' : '16', slash: single })
      );
      const grp = new GraceNoteGroup(gObjs, true);
      if (!single) grp.beamNotes();
      sn.addModifier(grp);
    }
    return sn;
  });
}

function buildPrintTuplets(events: QuantizedNotationEvent[], notes: StaveNote[]): Tuplet[] {
  const out: Tuplet[] = [];
  let i = 0;
  while (i < events.length) {
    const t = events[i].tuplet;
    if (!t) {
      i++;
      continue;
    }
    const group: StaveNote[] = [];
    const gid = t.groupId;
    while (i < events.length && events[i].tuplet?.groupId === gid) {
      if (notes[i]) group.push(notes[i]);
      i++;
    }
    if (group.length >= 2) {
      out.push(
        new Tuplet(group, {
          numNotes: t.numNotes,
          notesOccupied: t.notesOccupied,
          bracketed: true,
          location: Tuplet.LOCATION_BOTTOM,
        })
      );
    }
  }
  return out;
}

function attachPrintArticulations(events: QuantizedNotationEvent[], notes: StaveNote[]): void {
  events.forEach((ev, i) => {
    if (ev.isRest) return;
    const sn = notes[i];
    if (!sn) return;
    const pos = sn.getStemDirection() === 1 ? ModifierPosition.BELOW : ModifierPosition.ABOVE;
    if (ev.staccatissimo) sn.addModifier(new Articulation('av').setPosition(pos));
    else if (ev.staccato) sn.addModifier(new Articulation('a.').setPosition(pos));
    if (ev.tenuto) sn.addModifier(new Articulation('a-').setPosition(pos));
    if (ev.marcato) sn.addModifier(new Articulation('a^').setPosition(ModifierPosition.ABOVE));
    else if (ev.accent) sn.addModifier(new Articulation('a>').setPosition(pos));
    if (ev.fermata) sn.addModifier(new Articulation('a@a').setPosition(ModifierPosition.ABOVE));
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Instant client-side MusicXML 4.0 (.musicxml) download compatible with MuseScore, Dorico, Sibelius & ForScore.
 */
export function downloadMusicXml(
  song: ParsedMidiFile,
  measures: QuantizedMeasure[],
  detectedKey: DetectedKey | null
): void {
  const xmlText = exportScoreToMusicXml(song, measures, detectedKey);
  const cleanName = song.name.replace(/\.mid$/i, '').replace(/[\\/:*?"<>|]+/g, '_');
  const blob = new Blob([xmlText], { type: 'application/vnd.recordare.musicxml+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${cleanName || 'PiaMid_Score'}.musicxml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Generates a crisp engraved multi-system A4 Print / Save-as-PDF sheet music view using vector VexFlow SVG,
 * complete with Bravura SMuFL dynamics/pedals, native AlternatingTremolo, Legato Slurs, Breath Marks,
 * Caesuras, Section Double Barlines, Tenor 8vb Clefs, Roman Numerals, Multi-Measure Rests, and 1-Bar Similes.
 */
export function printEngravedScorePdf(
  song: ParsedMidiFile,
  measures: QuantizedMeasure[],
  detectedKey: DetectedKey | null,
  options: PrintScoreOptions = {}
): void {
  if (measures.length === 0) return;

  const { tsNum, tsDen } = getEffectiveTimeSignature(song, song.bpm || 120);
  const vexKeySpec = detectedKey?.vexKeySpec ?? 'C';
  const beamGroups = Beam.getDefaultBeamGroups(`${tsNum}/${tsDen}`);
  const isMelodyOnly = measures.every(
    (m) =>
      m.bass.every((e) => e.isRest) &&
      (!m.bassVoice2 || m.bassVoice2.every((e) => e.isRest))
  );
  const isTenor8vb = measures[0]?.trebleClef === 'treble_8vb';

  const SYSTEM_LOGICAL_W = 1120;
  const BARS_PER_SYSTEM = 4;
  // Behind Bars p. 308 concert-piano 2-voice Grand Staff gap: 84px (8.4 staff spaces)
  // Treble lines 96..136, Bass lines 220..260 -> spacious center corridor for Voice-2 stems/ties/dynamics,
  // plus clean headroom for Chords/8va (top) & 8vb/Ped. (bottom) inside SYSTEM_H=346!
  const SYSTEM_H = isMelodyOnly ? 196 : 346;
  const TREBLE_Y = isMelodyOnly ? 52 : 56;
  const BASS_Y = 180;

  const layoutItems = buildPrintLayoutItems(measures, BARS_PER_SYSTEM);
  const systemSvgs: string[] = [];
  const scratchHost = document.createElement('div');
  scratchHost.style.position = 'fixed';
  scratchHost.style.left = '-99999px';
  scratchHost.style.top = '0';
  document.body.appendChild(scratchHost);

  try {
    for (let sStart = 0; sStart < layoutItems.length; sStart += BARS_PER_SYSTEM) {
      const slice = layoutItems.slice(sStart, Math.min(layoutItems.length, sStart + BARS_PER_SYSTEM));
      const box = document.createElement('div');
      scratchHost.appendChild(box);

      // Render cleanly at 1:1 logical pixels (NO ctx.scale viewBox mismatch -> zero right/bottom clipping!)
      const renderer = new Renderer(box, Renderer.Backends.SVG);
      renderer.resize(SYSTEM_LOGICAL_W, SYSTEM_H);
      const ctx = renderer.getContext();

      const leftPad = 18;
      const rightPad = 14;
      const usableW = SYSTEM_LOGICAL_W - leftPad - rightPad;
      const firstBarBonus = 74 + Math.abs(detectedKey?.sharpsOrFlats ?? 0) * 10;
      const baseBarW = (usableW - firstBarBonus) / Math.max(1, slice.length);

      interface PrintBarGeo {
        startTimeMs: number;
        endTimeMs: number;
        noteStartX: number;
        endX: number;
      }
      interface PrintOctaveBarRef {
        trebleOctaveShift?: 1 | 0;
        bassOctaveShift?: -1 | 0;
        trebleStave: Stave;
        bassStave: Stave | null;
        trebleEvents: QuantizedNotationEvent[];
        trebleNotes: StaveNote[];
        trebleNotes2: StaveNote[];
        bassEvents: QuantizedNotationEvent[];
        bassNotes: StaveNote[];
        bassNotes2: StaveNote[];
      }
      const sysBarGeos: PrintBarGeo[] = [];
      const sysOctaveRefs: (PrintOctaveBarRef | null)[] = [];
      let sysMaxBelowBassY = 260;
      let lastChordRightX = -Infinity;

      let x = leftPad;
      slice.forEach((item, localIdx) => {
        const isSysFirst = localIdx === 0;
        const isPieceFirst = sStart + localIdx === 0;
        const isPieceLast = sStart + localIdx === layoutItems.length - 1;
        const staveW = Math.round(isSysFirst ? baseBarW + firstBarBonus : baseBarW);

        if (item.kind === 'multiRest') {
          const bassClef = item.firstMeasure.bassClef ?? 'bass';
          const trebleStave = new Stave(x, TREBLE_Y, staveW);
          const bassStave = isMelodyOnly ? null : new Stave(x, BASS_Y, staveW);
          trebleStave.setMeasure(item.startMeasureIndex + 1);

          if (isSysFirst) {
            if (isTenor8vb) {
              trebleStave.addClef('treble', undefined, '8vb').addKeySignature(vexKeySpec);
            } else {
              trebleStave.addClef('treble').addKeySignature(vexKeySpec);
            }
            if (isPieceFirst) trebleStave.addTimeSignature(`${tsNum}/${tsDen}`);
            if (bassStave) {
              bassStave.addClef(bassClef).addKeySignature(vexKeySpec);
              if (isPieceFirst) bassStave.addTimeSignature(`${tsNum}/${tsDen}`);
            }
          }
          if (isPieceLast) {
            trebleStave.setEndBarType(BarlineType.END);
            bassStave?.setEndBarType(BarlineType.END);
          } else if (item.lastMeasure.sectionBarline === 'double') {
            trebleStave.setEndBarType(BarlineType.DOUBLE);
            bassStave?.setEndBarType(BarlineType.DOUBLE);
          }

          trebleStave.setContext(ctx).draw();
          bassStave?.setContext(ctx).draw();

          if (bassStave) {
            if (isSysFirst) {
              new StaveConnector(trebleStave, bassStave).setType('brace').setContext(ctx).draw();
            }
            new StaveConnector(trebleStave, bassStave).setType('singleLeft').setContext(ctx).draw();
            if (isPieceLast) {
              new StaveConnector(trebleStave, bassStave).setType('boldDoubleRight').setContext(ctx).draw();
            } else if (item.lastMeasure.sectionBarline === 'double') {
              new StaveConnector(trebleStave, bassStave).setType('thinDouble').setContext(ctx).draw();
            }
          }

          try {
            new MultiMeasureRest(item.count, {
              numberOfMeasures: item.count,
              showNumber: true,
              numberLine: -0.5,
            })
              .setStave(trebleStave)
              .setContext(ctx)
              .draw();
            if (bassStave) {
              new MultiMeasureRest(item.count, {
                numberOfMeasures: item.count,
                showNumber: true,
                numberLine: -0.5,
              })
                .setStave(bassStave)
                .setContext(ctx)
                .draw();
            }
          } catch {
            // Fallback safe ignore
          }

          sysOctaveRefs.push(null);
          x += staveW;
          return;
        }

        const m = item.measure;
        const bassClef = m.bassClef ?? 'bass';
        const nextItem = localIdx + 1 < slice.length ? slice[localIdx + 1] : null;
        const nextBassClef =
          nextItem?.kind === 'measure'
            ? (nextItem.measure.bassClef ?? 'bass')
            : nextItem?.kind === 'multiRest'
              ? (nextItem.firstMeasure.bassClef ?? 'bass')
              : bassClef;
        const hasEndClefChange = !isMelodyOnly && nextItem !== null && nextBassClef !== bassClef;

        const trebleStave = new Stave(x, TREBLE_Y, staveW);
        const bassStave = isMelodyOnly ? null : new Stave(x, BASS_Y, staveW);
        trebleStave.setMeasure(m.measureIndex + 1);

        if (isSysFirst) {
          if (isTenor8vb) {
            trebleStave.addClef('treble', undefined, '8vb').addKeySignature(vexKeySpec);
          } else {
            trebleStave.addClef('treble').addKeySignature(vexKeySpec);
          }
          if (isPieceFirst) trebleStave.addTimeSignature(`${tsNum}/${tsDen}`);
          if (bassStave) {
            bassStave.addClef(bassClef).addKeySignature(vexKeySpec);
            if (isPieceFirst) bassStave.addTimeSignature(`${tsNum}/${tsDen}`);
          }
        }
        if (hasEndClefChange && bassStave) {
          bassStave.addEndClef(nextBassClef, 'small');
        }
        if (isPieceLast) {
          trebleStave.setEndBarType(BarlineType.END);
          bassStave?.setEndBarType(BarlineType.END);
        } else if (m.sectionBarline === 'double') {
          trebleStave.setEndBarType(BarlineType.DOUBLE);
          bassStave?.setEndBarType(BarlineType.DOUBLE);
        }

        trebleStave.setContext(ctx).draw();
        bassStave?.setContext(ctx).draw();

        // Classical Tempo Marking above Bar 1 left clef margin (never collides with Beat 1 chord symbol!)
        if (isPieceFirst && song.bpm) {
          ctx.save();
          ctx.setFont('Georgia, "Times New Roman", serif', 13, 'bold');
          ctx.setFillStyle('#18181b');
          ctx.fillText(`♩ = ${Math.round(song.bpm)}`, x + 16, 20);
          ctx.restore();
          lastChordRightX = Math.max(lastChordRightX, x + 78);
        }

        sysBarGeos.push({
          startTimeMs: m.startTimeMs,
          endTimeMs: m.endTimeMs,
          noteStartX: trebleStave.getNoteStartX(),
          endX: x + staveW - 10,
        });

        if (bassStave) {
          if (isSysFirst) {
            new StaveConnector(trebleStave, bassStave).setType('brace').setContext(ctx).draw();
          }
          new StaveConnector(trebleStave, bassStave).setType('singleLeft').setContext(ctx).draw();
          if (isPieceLast) {
            new StaveConnector(trebleStave, bassStave).setType('boldDoubleRight').setContext(ctx).draw();
          } else if (m.sectionBarline === 'double') {
            new StaveConnector(trebleStave, bassStave).setType('thinDouble').setContext(ctx).draw();
          }
        }

        const hasTV2 = !item.trebleSimile && Boolean(m.trebleVoice2 && m.trebleVoice2.length > 0);
        const hasBV2 = !item.bassSimile && Boolean(m.bassVoice2 && m.bassVoice2.length > 0);

        const tN1: (StaveNote | RepeatNote)[] = item.trebleSimile
          ? [new RepeatNote('1', { duration: 'w', durationOverride: new Fraction(tsNum, tsDen) })]
          : buildPrintNotes(m.treble, 'treble', tsNum, tsDen, hasTV2 ? 1 : undefined);
        const tN2 =
          hasTV2 && m.trebleVoice2 ? buildPrintNotes(m.trebleVoice2, 'treble', tsNum, tsDen, -1) : [];
        const bN1: (StaveNote | RepeatNote)[] = item.bassSimile
          ? [new RepeatNote('1', { duration: 'w', durationOverride: new Fraction(tsNum, tsDen) })]
          : buildPrintNotes(m.bass, bassClef, tsNum, tsDen, hasBV2 ? 1 : undefined);
        const bN2 =
          hasBV2 && m.bassVoice2 ? buildPrintNotes(m.bassVoice2, bassClef, tsNum, tsDen, -1) : [];

        const tStaveN1 = item.trebleSimile ? [] : (tN1 as StaveNote[]);
        const bStaveN1 = item.bassSimile ? [] : (bN1 as StaveNote[]);

        const tTup1 = item.trebleSimile ? [] : buildPrintTuplets(m.treble, tStaveN1);
        const tTup2 = hasTV2 && m.trebleVoice2 ? buildPrintTuplets(m.trebleVoice2, tN2) : [];
        const bTup1 = item.bassSimile ? [] : buildPrintTuplets(m.bass, bStaveN1);
        const bTup2 = hasBV2 && m.bassVoice2 ? buildPrintTuplets(m.bassVoice2, bN2) : [];

        const tV1 = new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false).addTickables(tN1);
        const tV2 = hasTV2 ? new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false).addTickables(tN2) : null;
        const bV1 = new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false).addTickables(bN1);
        const bV2 = hasBV2 ? new Voice({ numBeats: tsNum, beatValue: tsDen }).setStrict(false).addTickables(bN2) : null;

        const tVoices = tV2 ? [tV1, tV2] : [tV1];
        const bVoices = bV2 ? [bV1, bV2] : [bV1];

        const prevGlobalItem = sStart + localIdx > 0 ? layoutItems[sStart + localIdx - 1] : null;
        const prevGlobalMeasure =
          prevGlobalItem?.kind === 'measure'
            ? prevGlobalItem.measure
            : prevGlobalItem?.kind === 'multiRest'
              ? prevGlobalItem.lastMeasure
              : undefined;
        const trebleShiftChanged = (prevGlobalMeasure?.trebleOctaveShift ?? 0) !== (m.trebleOctaveShift ?? 0);
        const bassShiftChanged = (prevGlobalMeasure?.bassOctaveShift ?? 0) !== (m.bassOctaveShift ?? 0);

        if (!item.trebleSimile) {
          Accidental.applyAccidentals(tVoices, vexKeySpec);
          // Gardner Read Ch. 9 Ex. 9-14/9-15 (p. 131) & Ex. 9-17 (p. 132):
          // Suppress duplicate accidental on same-system tied note, KEEP on new system (`isSysFirst`),
          // and insert cautionary (♮) if a later note returns to natural!
          enforceCrossBarTiedAccidentals(prevGlobalMeasure?.treble, m.treble, tStaveN1, {
            isSystemStart: isSysFirst,
            octaveShiftChanged: trebleShiftChanged,
          });
          if (hasTV2 && m.trebleVoice2 && tN2.length > 0) {
            enforceCrossBarTiedAccidentals(prevGlobalMeasure?.trebleVoice2, m.trebleVoice2, tN2, {
              isSystemStart: isSysFirst,
              octaveShiftChanged: trebleShiftChanged,
            });
          }
        }
        if (!isMelodyOnly && !item.bassSimile) {
          Accidental.applyAccidentals(bVoices, vexKeySpec);
          enforceCrossBarTiedAccidentals(prevGlobalMeasure?.bass, m.bass, bStaveN1, {
            isSystemStart: isSysFirst,
            octaveShiftChanged: bassShiftChanged,
          });
          if (hasBV2 && m.bassVoice2 && bN2.length > 0) {
            enforceCrossBarTiedAccidentals(prevGlobalMeasure?.bassVoice2, m.bassVoice2, bN2, {
              isSystemStart: isSysFirst,
              octaveShiftChanged: bassShiftChanged,
            });
          }
        }

        const tBeams1 = item.trebleSimile
          ? []
          : Beam.generateBeams(tStaveN1, {
              groups: beamGroups,
              beamRests: false,
              maintainStemDirections: hasTV2,
              stemDirection: hasTV2 ? 1 : undefined,
            });
        const tBeams2 =
          tN2.length > 0
            ? Beam.generateBeams(tN2, {
                groups: beamGroups,
                beamRests: false,
                maintainStemDirections: true,
                stemDirection: -1,
              })
            : [];
        const bBeams1 =
          !isMelodyOnly && !item.bassSimile
            ? Beam.generateBeams(bStaveN1, {
                groups: beamGroups,
                beamRests: false,
                maintainStemDirections: hasBV2,
                stemDirection: hasBV2 ? 1 : undefined,
              })
            : [];
        const bBeams2 =
          !isMelodyOnly && bN2.length > 0
            ? Beam.generateBeams(bN2, {
                groups: beamGroups,
                beamRests: false,
                maintainStemDirections: true,
                stemDirection: -1,
              })
            : [];

        if (!item.trebleSimile) attachPrintArticulations(m.treble, tStaveN1);
        if (m.trebleVoice2 && tN2.length > 0) attachPrintArticulations(m.trebleVoice2, tN2);
        if (!isMelodyOnly) {
          if (!item.bassSimile) attachPrintArticulations(m.bass, bStaveN1);
          if (m.bassVoice2 && bN2.length > 0) attachPrintArticulations(m.bassVoice2, bN2);
        }

        const rightEndMargin = hasEndClefChange ? 32 : 14;
        const noteAvailW = Math.max(80, staveW - (trebleStave.getNoteStartX() - x) - rightEndMargin);
        try {
          const fmt = new Formatter().joinVoices(tVoices);
          if (!isMelodyOnly && bassStave) {
            fmt.joinVoices(bVoices);
            fmt.format([...tVoices, ...bVoices], noteAvailW);
            tVoices.forEach((v) => v.draw(ctx, trebleStave));
            bVoices.forEach((v) => v.draw(ctx, bassStave));
          } else {
            fmt.format(tVoices, noteAvailW);
            tVoices.forEach((v) => v.draw(ctx, trebleStave));
          }
          [...tBeams1, ...tBeams2, ...bBeams1, ...bBeams2].forEach((b) => b.setContext(ctx).draw());
          [...tTup1, ...tTup2, ...bTup1, ...bTup2].forEach((t) => t.setContext(ctx).draw());

          if (!item.trebleSimile) {
            drawNativeAlternatingTremolos(ctx, m.treble, tStaveN1);
            drawMeasureSlurs(ctx, m.treble, tStaveN1, hasTV2);
            m.treble.forEach((ev, eIdx) => {
              if (ev.breathMark && tStaveN1[eIdx]) {
                const bx = Math.min(x + staveW - 10, tStaveN1[eIdx].getNoteHeadEndX() + 8);
                drawSmuflBreathMark(ctx, bx, trebleStave.getYForLine(0));
              }
            });
          }
          if (!isMelodyOnly && !item.bassSimile) {
            drawNativeAlternatingTremolos(ctx, m.bass, bStaveN1);
            for (const sn of [...bStaveN1, ...bN2]) {
              const b = measureNoteInkBounds(sn);
              if (b && b.bottomY > sysMaxBelowBassY) sysMaxBelowBassY = b.bottomY;
            }
          }

          sysOctaveRefs.push({
            trebleOctaveShift: !item.trebleSimile ? m.trebleOctaveShift : 0,
            bassOctaveShift: !isMelodyOnly && !item.bassSimile ? m.bassOctaveShift : 0,
            trebleStave,
            bassStave,
            trebleEvents: item.trebleSimile ? [] : m.treble,
            trebleNotes: tStaveN1,
            trebleNotes2: tN2,
            bassEvents: item.bassSimile ? [] : m.bass,
            bassNotes: bStaveN1,
            bassNotes2: bN2,
          });

          // Authentic Bravura SMuFL Dynamic marking (ppp..fff / fp / sfz) placed AFTER note formatting
          // so it strictly clears left barlines, double barlines, low Treble ledger lines, and high Bass stems!
          const prevItem = localIdx > 0 ? slice[localIdx - 1] : null;
          const prevHadDoubleBar =
            prevItem?.kind === 'measure'
              ? prevItem.measure.sectionBarline === 'double'
              : prevItem?.kind === 'multiRest'
                ? prevItem.lastMeasure.sectionBarline === 'double'
                : false;
          const dynPlacement = m.dynamic
            ? computeSafeDynamicPosition({
                dynamicMark: m.dynamic,
                measureX: x,
                measureWidth: staveW,
                trebleStave,
                bassStave,
                trebleEvents: item.trebleSimile ? [] : m.treble,
                trebleEvents2: hasTV2 ? m.trebleVoice2 : [],
                trebleNotes: tStaveN1,
                trebleNotes2: tN2,
                bassEvents: item.bassSimile ? [] : m.bass,
                bassEvents2: hasBV2 ? m.bassVoice2 : [],
                bassNotes: bStaveN1,
                bassNotes2: bN2,
                isMelodyOnly,
                hasDoubleBarAtStart: prevHadDoubleBar,
              })
            : null;
          if (m.dynamic && dynPlacement) {
            drawSmuflDynamic(ctx, m.dynamic, dynPlacement.x, dynPlacement.y, 28);
          }

          // Crescendo / Decrescendo Hairpins strictly collision-checked against BOTH staves & dynamics
          if (m.hairpin && !item.trebleSimile && !item.bassSimile) {
            const hpNotes = m.hairpin.staff === 'treble' ? tStaveN1 : bStaveN1;
            const firstHp = hpNotes[m.hairpin.startEventIdx];
            const lastHp = hpNotes[m.hairpin.endEventIdx];
            if (firstHp && lastHp && firstHp !== lastHp) {
              drawSafeHairpin(ctx, m.hairpin.type, {
                firstNote: firstHp,
                lastNote: lastHp,
                trebleStave,
                bassStave,
                allTrebleNotes: [...tStaveN1, ...tN2],
                allBassNotes: [...bStaveN1, ...bN2],
                dynamicBox: dynPlacement,
                isMelodyOnly,
              });
            }
          }

          if (m.caesuraAtEnd) {
            const cx = x + staveW - 14;
            drawSmuflCaesura(ctx, cx, trebleStave.getYForLine(0));
            if (bassStave) drawSmuflCaesura(ctx, cx, bassStave.getYForLine(0));
          }

          // Within-measure ties (Gardner Read Ex. 8-4 whole-note & Ex. 18-19 2-voice tie directions)
          if (!item.trebleSimile) {
            m.treble.forEach((ev, ti) => {
              if (ev.tieToNext && ti + 1 < tStaveN1.length && !m.treble[ti + 1].isRest) {
                const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.treble[ti + 1]);
                drawSmartEngravedTies(ctx, tStaveN1[ti], tStaveN1[ti + 1], firstIndexes, lastIndexes, hasTV2 ? -1 : undefined);
              }
            });
            if (hasTV2 && m.trebleVoice2 && tN2.length > 0) {
              m.trebleVoice2.forEach((ev, ti) => {
                if (ev.tieToNext && ti + 1 < tN2.length && !m.trebleVoice2![ti + 1].isRest) {
                  const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.trebleVoice2![ti + 1]);
                  drawSmartEngravedTies(ctx, tN2[ti], tN2[ti + 1], firstIndexes, lastIndexes, 1);
                }
              });
            }
          }
          if (!isMelodyOnly && !item.bassSimile) {
            m.bass.forEach((ev, bi) => {
              if (ev.tieToNext && bi + 1 < bStaveN1.length && !m.bass[bi + 1].isRest) {
                const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.bass[bi + 1]);
                drawSmartEngravedTies(ctx, bStaveN1[bi], bStaveN1[bi + 1], firstIndexes, lastIndexes, hasBV2 ? -1 : undefined);
              }
            });
            if (hasBV2 && m.bassVoice2 && bN2.length > 0) {
              m.bassVoice2.forEach((ev, bi) => {
                if (ev.tieToNext && bi + 1 < bN2.length && !m.bassVoice2![bi + 1].isRest) {
                  const { firstIndexes, lastIndexes } = findMatchingTieIndexes(ev, m.bassVoice2![bi + 1]);
                  drawSmartEngravedTies(ctx, bN2[bi], bN2[bi + 1], firstIndexes, lastIndexes, 1);
                }
              });
            }
          }

          // Chord label (+ optional Roman Numeral harmonic analysis) above Beat 1 with collision guard
          const chordLbl = m.chords?.[0]?.label ?? m.chordLabel;
          if (chordLbl) {
            const chordX = Math.max(trebleStave.getNoteStartX(), lastChordRightX + 12);
            ctx.save();
            ctx.setFont('Georgia, "Times New Roman", serif', 13, '600');
            ctx.setFillStyle('#111111');
            ctx.fillText(chordLbl, chordX, 18);
            if (options.showRomanNumerals) {
              const roman = chordToRomanNumeral(chordLbl, detectedKey);
              if (roman) {
                ctx.setFont('Georgia, "Times New Roman", serif', 11, '600');
                ctx.setFillStyle('#9a5b13');
                ctx.fillText(roman, chordX, 32);
              }
            }
            ctx.restore();
            lastChordRightX = chordX + chordLbl.length * 8.5;
          }
        } catch {
          sysOctaveRefs.push(null);
        }

        x += staveW;
      });

      // Cross-barline ties within this printed system + open outgoing/incoming ties at system breaks
      // (Gardner Read Ch. 8 & Ch. 9 Ex. 9-15, p. 131!)
      for (let localIdx = 0; localIdx < sysOctaveRefs.length; localIdx++) {
        const curRef = sysOctaveRefs[localIdx];
        if (!curRef) continue;
        const nextRef = localIdx + 1 < sysOctaveRefs.length ? sysOctaveRefs[localIdx + 1] : null;
        const prevGlobalItem = sStart + localIdx > 0 ? layoutItems[sStart + localIdx - 1] : null;
        const prevGlobalM = prevGlobalItem?.kind === 'measure' ? prevGlobalItem.measure : null;
        const nextGlobalItem = sStart + localIdx + 1 < layoutItems.length ? layoutItems[sStart + localIdx + 1] : null;
        const nextGlobalM = nextGlobalItem?.kind === 'measure' ? nextGlobalItem.measure : null;

        // Incoming open tie at the very start of a new system
        if (localIdx === 0 && prevGlobalM) {
          const prevLastT = prevGlobalM.treble[prevGlobalM.treble.length - 1];
          const curFirstT = curRef.trebleEvents[0];
          if (prevLastT?.tieToNext && curFirstT?.tieFromPrev && !curFirstT.isRest && curRef.trebleNotes[0]) {
            const { lastIndexes } = findMatchingTieIndexes(prevLastT, curFirstT);
            drawOpenSystemBreakTie(ctx, curRef.trebleNotes[0], lastIndexes, 'start', curRef.trebleNotes2.length > 0 ? -1 : undefined);
          }
          if (!isMelodyOnly) {
            const prevLastB = prevGlobalM.bass[prevGlobalM.bass.length - 1];
            const curFirstB = curRef.bassEvents[0];
            if (prevLastB?.tieToNext && curFirstB?.tieFromPrev && !curFirstB.isRest && curRef.bassNotes[0]) {
              const { lastIndexes } = findMatchingTieIndexes(prevLastB, curFirstB);
              drawOpenSystemBreakTie(ctx, curRef.bassNotes[0], lastIndexes, 'start', curRef.bassNotes2.length > 0 ? -1 : undefined);
            }
          }
        }

        // Cross-barline tie between consecutive bars inside this system
        if (nextRef) {
          const lastT = curRef.trebleEvents[curRef.trebleEvents.length - 1];
          const firstT = nextRef.trebleEvents[0];
          if (
            lastT?.tieToNext &&
            firstT?.tieFromPrev &&
            !firstT.isRest &&
            curRef.trebleNotes.length > 0 &&
            nextRef.trebleNotes[0]
          ) {
            const { firstIndexes, lastIndexes } = findMatchingTieIndexes(lastT, firstT);
            const hasV2 = curRef.trebleNotes2.length > 0 || nextRef.trebleNotes2.length > 0;
            drawSmartEngravedTies(
              ctx,
              curRef.trebleNotes[curRef.trebleNotes.length - 1],
              nextRef.trebleNotes[0],
              firstIndexes,
              lastIndexes,
              hasV2 ? -1 : undefined
            );
          }
          if (!isMelodyOnly) {
            const lastB = curRef.bassEvents[curRef.bassEvents.length - 1];
            const firstB = nextRef.bassEvents[0];
            if (
              lastB?.tieToNext &&
              firstB?.tieFromPrev &&
              !firstB.isRest &&
              curRef.bassNotes.length > 0 &&
              nextRef.bassNotes[0]
            ) {
              const { firstIndexes, lastIndexes } = findMatchingTieIndexes(lastB, firstB);
              const hasV2 = curRef.bassNotes2.length > 0 || nextRef.bassNotes2.length > 0;
              drawSmartEngravedTies(
                ctx,
                curRef.bassNotes[curRef.bassNotes.length - 1],
                nextRef.bassNotes[0],
                firstIndexes,
                lastIndexes,
                hasV2 ? -1 : undefined
              );
            }
          }
        } else if (localIdx === sysOctaveRefs.length - 1 && nextGlobalM) {
          // Outgoing open tie at the end of a printed system
          const lastT = curRef.trebleEvents[curRef.trebleEvents.length - 1];
          const nextFirstT = nextGlobalM.treble[0];
          if (lastT?.tieToNext && nextFirstT?.tieFromPrev && !nextFirstT.isRest && curRef.trebleNotes.length > 0) {
            const { firstIndexes } = findMatchingTieIndexes(lastT, nextFirstT);
            drawOpenSystemBreakTie(
              ctx,
              curRef.trebleNotes[curRef.trebleNotes.length - 1],
              firstIndexes,
              'end',
              curRef.trebleNotes2.length > 0 ? -1 : undefined
            );
          }
          if (!isMelodyOnly) {
            const lastB = curRef.bassEvents[curRef.bassEvents.length - 1];
            const nextFirstB = nextGlobalM.bass[0];
            if (lastB?.tieToNext && nextFirstB?.tieFromPrev && !nextFirstB.isRest && curRef.bassNotes.length > 0) {
              const { firstIndexes } = findMatchingTieIndexes(lastB, nextFirstB);
              drawOpenSystemBreakTie(
                ctx,
                curRef.bassNotes[curRef.bassNotes.length - 1],
                firstIndexes,
                'end',
                curRef.bassNotes2.length > 0 ? -1 : undefined
              );
            }
          }
        }
      }

      // Continuous per-system 8va / 8vb brackets dynamically cleared above highest stems / below lowest bass notes!
      const drawSysOctaveBrackets = (staff: 'treble' | 'bass') => {
        let runStart: StaveNote | null = null;
        let runEnd: StaveNote | null = null;
        let runStave: Stave | null = null;
        let runNotes: StaveNote[] = [];

        const flush = () => {
          if (!runStart || !runEnd || !runStave) return;
          try {
            const br = new TextBracket({
              start: runStart,
              stop: runEnd,
              text: '8',
              superscript: staff === 'treble' ? 'va' : 'vb',
              position: staff === 'treble' ? TextBracket.Position.TOP : TextBracket.Position.BOTTOM,
            });
            br.setDashed(true, [4, 4]);
            const safeY = computeSafeOctaveBracketBaselineY(
              runNotes,
              runStave,
              staff === 'treble' ? 'top' : 'bottom',
              staff === 'treble'
                ? { minY: isMelodyOnly ? 44 : 46, maxY: isMelodyOnly ? 74 : 78 }
                : { minY: 284, maxY: 306 }
            );
            br.setLayoutBaseline(safeY);
            br.setContext(ctx).draw();
            if (staff === 'bass') {
              sysMaxBelowBassY = Math.max(sysMaxBelowBassY, safeY + 2);
            }
          } catch {
            // Ignore narrow bar bracket fallback
          }
          runStart = null;
          runEnd = null;
          runStave = null;
          runNotes = [];
        };

        for (const ref of sysOctaveRefs) {
          const active =
            ref !== null &&
            (staff === 'treble' ? ref.trebleOctaveShift === 1 : !isMelodyOnly && ref.bassOctaveShift === -1);
          if (active && ref) {
            const evs = staff === 'treble' ? ref.trebleEvents : ref.bassEvents;
            const n1 = staff === 'treble' ? ref.trebleNotes : ref.bassNotes;
            const n2 = staff === 'treble' ? ref.trebleNotes2 : ref.bassNotes2;
            const st = staff === 'treble' ? ref.trebleStave : ref.bassStave;
            const firstIdx = evs.findIndex((e) => !e.isRest);
            let lastIdx = -1;
            for (let k = evs.length - 1; k >= 0; k--) {
              if (!evs[k].isRest) {
                lastIdx = k;
                break;
              }
            }
            if (firstIdx >= 0 && lastIdx >= firstIdx && n1[firstIdx] && n1[lastIdx] && st) {
              if (!runStart) {
                runStart = n1[firstIdx];
                runStave = st;
              }
              runEnd = n1[lastIdx];
              runNotes.push(...n1, ...n2);
            }
          } else {
            flush();
          }
        }
        flush();
      };
      drawSysOctaveBrackets('treble');
      if (!isMelodyOnly) drawSysOctaveBrackets('bass');

      // Authentic Bravura SMuFL Mixed Sustain Pedal Brackets seated cleanly below Bass & 8vb with 18-24px bottom margin
      if (!isMelodyOnly && song.pedalEvents && song.pedalEvents.length > 0 && sysBarGeos.length > 0) {
        const sysStartMs = sysBarGeos[0].startTimeMs;
        const sysEndMs = sysBarGeos[sysBarGeos.length - 1].endTimeMs;
        const mapMsToSysX = (tMs: number): number | null => {
          for (const g of sysBarGeos) {
            if (tMs >= g.startTimeMs && tMs <= g.endTimeMs) {
              const ratio = (tMs - g.startTimeMs) / Math.max(1, g.endTimeMs - g.startTimeMs);
              return g.noteStartX + ratio * Math.max(12, g.endX - g.noteStartX);
            }
          }
          return null;
        };
        const sysPedals: LogicalPedalSpan[] = [];
        let lastPx = -999;
        for (const pe of song.pedalEvents) {
          if (pe.endTimeMs < sysStartMs || pe.startTimeMs > sysEndMs) continue;
          if (pe.endTimeMs - pe.startTimeMs < 240) continue;
          const clampedStart = Math.max(sysStartMs, pe.startTimeMs);
          const clampedEnd = Math.min(sysEndMs, pe.endTimeMs);
          const px = mapMsToSysX(clampedStart);
          const rx = mapMsToSysX(clampedEnd);
          if (px !== null && rx !== null && rx - px >= 20 && px - lastPx >= 24) {
            sysPedals.push({ pressX: px, releaseX: rx });
            lastPx = px;
          }
        }
        if (sysPedals.length > 0) {
          const pedalY = Math.max(308, Math.min(SYSTEM_H - 18, sysMaxBelowBassY + 20));
          drawSmuflPedalBrackets(ctx, sysPedals, pedalY);
        }
      }

      const svgEl = box.querySelector('svg');
      if (svgEl) {
        // VexFlow 5 sets inline `style="width: 1120px; height: 318px"` which overrides CSS width:100%!
        svgEl.removeAttribute('style');
        svgEl.setAttribute('width', '100%');
        svgEl.removeAttribute('height');
        svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        svgEl.setAttribute('viewBox', `0 0 ${SYSTEM_LOGICAL_W} ${SYSTEM_H}`);
        systemSvgs.push(svgEl.outerHTML);
      }
    }
  } finally {
    document.body.removeChild(scratchHost);
  }

  const cleanTitle = song.name.replace(/\.mid$/i, '');
  const metaSubtitle = [
    detectedKey?.displayName,
    `♩ = ${Math.round(song.bpm || 120)}`,
    `${tsNum}/${tsDen}`,
    `${measures.length} bars`,
  ]
    .filter(Boolean)
    .join('  ·  ');

  const origin = window.location.origin;
  const printWin = window.open('', '_blank', 'width=1020,height=1100');
  if (!printWin) return;

  printWin.document.open();
  printWin.document.write(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <base href="${origin}/" />
  <title>${escapeHtml(cleanTitle)} — PiaMid Score</title>
  <style>
    @font-face {
      font-family: 'Bravura';
      src: url('${origin}/fonts/bravura.woff2') format('woff2');
      font-weight: 400;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Academico';
      src: url('${origin}/fonts/academico.woff2') format('woff2');
      font-weight: 400;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Academico';
      src: url('${origin}/fonts/academico-bold.woff2') format('woff2');
      font-weight: 700;
      font-style: normal;
      font-display: block;
    }
    @page { size: A4 portrait; margin: 12mm 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 24px 48px;
      background: #f4f4f5;
      color: #111111;
      font-family: 'Academico', Georgia, "Times New Roman", "IBM Plex Sans Thai", sans-serif;
    }
    .page-sheet {
      max-width: 920px;
      margin: 0 auto;
      padding: 28px 32px 36px;
      background: #ffffff;
      border-radius: 8px;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.08);
    }
    .score-header {
      text-align: center;
      margin-bottom: 18px;
      padding-bottom: 12px;
      border-bottom: 1px solid #e4e4e7;
    }
    .score-title {
      margin: 0;
      font-size: 21px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .score-meta {
      margin: 6px 0 0;
      font-size: 12.5px;
      color: #52525b;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .system {
      width: 100%;
      margin-bottom: 6px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .system svg {
      display: block;
      width: 100% !important;
      max-width: 100%;
      height: auto !important;
      overflow: visible;
    }
    .print-bar {
      position: sticky;
      top: 0;
      z-index: 10;
      max-width: 920px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 8px 0;
      background: rgba(244, 244, 245, 0.92);
      backdrop-filter: blur(8px);
    }
    .print-btn {
      padding: 8px 16px;
      border-radius: 7px;
      border: 1px solid #d4d4d8;
      background: #18181b;
      color: #fafafa;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .print-btn:hover { background: #27272a; }
    @media print {
      body { padding: 0; background: #ffffff; }
      .page-sheet { max-width: none; padding: 0; border-radius: 0; box-shadow: none; }
      .print-bar { display: none; }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" id="print-pdf-btn" onclick="triggerPrint()">Print / Save PDF</button>
  </div>
  <div class="page-sheet">
    <header class="score-header">
      <h1 class="score-title">${escapeHtml(cleanTitle)}</h1>
      <p class="score-meta">${escapeHtml(metaSubtitle)}</p>
    </header>
    ${systemSvgs.map((svg) => `<div class="system">${svg}</div>`).join('\n')}
  </div>
  <script>
    function triggerPrint() {
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () { window.print(); });
      } else {
        window.print();
      }
    }
  </script>
</body>
</html>`);
  printWin.document.close();
}
