import {
  Accidental,
  Articulation,
  Dot,
  Fraction,
  GraceNote,
  GraceNoteGroup,
  ModifierPosition,
  Ornament,
  StaveNote,
  Stroke,
  Tremolo,
  Tuplet,
} from 'vexflow';
import { QuantizedDuration, QuantizedNotationEvent } from './SheetMusicQuantizer';
import { toClassicalAlternatingTremoloConfig } from './SmuflEngraver';

export interface BuildVexStaveNotesOptions {
  mode: 'screen' | 'print';
  tsNum: number;
  tsDen: number;
  forcedStemDirection?: 1 | -1;
  showNoteAnchors?: boolean;
  voiceIndex?: 1 | 2;
}

export interface AttachVexArticulationsOptions {
  mode?: 'screen' | 'print';
}

export const CUE_NOTE_SCALE = 0.72; // Behind Bars p. 574: standard cue-size noteheads = 70-75%

export function countDurationDots(dur: QuantizedDuration): number {
  if (dur.endsWith('dd')) return 2;
  if (dur.endsWith('d')) return 1;
  return 0;
}

export function toVexNumericDuration(dur: QuantizedDuration, isRest: boolean): string {
  // Use canonical numeric VexFlow durations ('1', '2', '4', '8', '16', '32', '64') with 'd'/'dd' dots
  // so VexFlow's Beam.generateBeams (`parseInt(note.getDuration(), 10) < 8`) works in all meters.
  const dotCount = countDurationDots(dur);
  const dotSuffix = dotCount === 2 ? 'dd' : dotCount === 1 ? 'd' : '';
  const base = dotCount > 0 ? dur.slice(0, -dotCount) : dur;
  const numBase = base === 'w' ? '1' : base === 'h' ? '2' : base === 'q' ? '4' : base;
  return isRest ? `${numBase}${dotSuffix}r` : `${numBase}${dotSuffix}`;
}

/**
 * Authentic 72% cue-size StaveNote for whisper-soft ornamental fills & ghost accompaniment notes.
 * Scales noteheads, flags, dots, ledger lines, and stems cleanly while preserving full rhythmic meter.
 */
export class CueStaveNote extends StaveNote {
  readonly isCueNote = true;

  constructor(noteStruct: ConstructorParameters<typeof StaveNote>[0]) {
    super({ strokePx: 2, ...noteStruct });
    this.fontScale = CUE_NOTE_SCALE;
    const basePt = this.fontSizeInPoints || 30;
    this.setFontSize(basePt * CUE_NOTE_SCALE);
    this.reset();
    if (this.hasFlag()) {
      this.buildFlag();
    }
  }

  getStemExtension(): number {
    const ext = super.getStemExtension();
    if (this.beam) return ext;
    return Math.max(-10, ext - 7);
  }
}

export function scaleCueAccidentals(notes: StaveNote[]): void {
  for (const sn of notes) {
    if (!(sn instanceof CueStaveNote)) continue;
    for (const mod of sn.getModifiers()) {
      if (mod.getCategory() === Accidental.CATEGORY) {
        const basePt = mod.fontSizeInPoints || 30;
        mod.setFontSize(basePt * CUE_NOTE_SCALE);
      }
    }
  }
}

export function buildVexStaveNotes(
  events: QuantizedNotationEvent[],
  clef: 'treble' | 'bass',
  options: BuildVexStaveNotesOptions
): StaveNote[] {
  const { mode, tsNum, tsDen, voiceIndex } = options;
  const forcedStemDirection =
    options.forcedStemDirection ?? (voiceIndex === 2 ? -1 : undefined);

  return events.map((ev, evIdx) => {
    const dotCount = countDurationDots(ev.duration);
    if (ev.isRest) {
      if (ev.isWholeBarRest) {
        // Behind Bars p. 160: whole-bar rest hangs from 4th line, centered in measure,
        // with exact meter durationOverride so Formatter aligns voices cleanly in 3/4, 6/8, etc.
        return new StaveNote({
          clef,
          keys: [clef === 'treble' ? 'd/5' : 'f/3'],
          duration: '1r',
          alignCenter: true,
          durationOverride: new Fraction(tsNum, tsDen),
        });
      }
      const baseDur = dotCount > 0 ? ev.duration.slice(0, -dotCount) : ev.duration;
      // Behind Bars p. 51: Separate rest vertical heights cleanly in 2-voice bars (V1 high, V2 low)
      const restKey =
        forcedStemDirection === 1
          ? clef === 'treble'
            ? 'e/5'
            : 'g/3'
          : forcedStemDirection === -1
            ? clef === 'treble'
              ? 'g/4'
              : 'b/2'
            : mode === 'screen' && baseDur === 'w'
              ? clef === 'treble'
                ? 'd/5'
                : 'f/3'
              : clef === 'treble'
                ? 'b/4'
                : 'd/3';
      const restNote = new StaveNote({
        clef,
        keys: [restKey],
        duration: toVexNumericDuration(ev.duration, true),
      });
      for (let d = 0; d < dotCount; d++) {
        Dot.buildAndAttach([restNote], { all: true });
      }
      return restNote;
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

    // Behind Bars p. 229: Both halves of a 2-note fingered tremolo share the same stem direction.
    let effectiveStemDir = forcedStemDirection;
    if (!effectiveStemDir && (isPairedStart || isPairedEnd)) {
      const partner = isPairedStart ? nextEv! : prevEv!;
      const rankOf = (k: string): number => {
        const m = /^([a-g])[#b]?\/(\d+)$/i.exec(k);
        if (!m) return 34;
        return Number(m[2]) * 7 + Math.max(0, 'cdefgab'.indexOf(m[1].toLowerCase()));
      };
      const allKeys = [...ev.keys, ...partner.keys];
      const avgRank = allKeys.reduce((acc, k) => acc + rankOf(k), 0) / Math.max(1, allKeys.length);
      const midLineRank = clef === 'treble' ? 34 : 22; // B4 treble / D3 bass
      effectiveStemDir = avgRank >= midLineRank ? -1 : 1;
    }

    const baseNoteCfg = effectiveStemDir
      ? {
          clef,
          keys: ev.keys,
          duration: toVexNumericDuration(ev.duration, false),
          stemDirection: effectiveStemDir,
          autoStem: false,
        }
      : {
          clef,
          keys: ev.keys,
          duration: toVexNumericDuration(ev.duration, false),
          autoStem: true,
        };

    const useCue = mode === 'screen' && Boolean(ev.isCue);
    const altTremCfg =
      (isPairedStart || isPairedEnd) && ev.tremolo && !useCue
        ? toClassicalAlternatingTremoloConfig(baseNoteCfg, ev.duration, ev.tremolo)
        : null;
    const noteCfg = altTremCfg ?? baseNoteCfg;
    const staveNote = useCue ? new CueStaveNote(noteCfg) : new StaveNote(noteCfg);

    for (let d = 0; d < dotCount; d++) {
      Dot.buildAndAttach([staveNote], { all: true });
    }
    if (ev.arpeggio && ev.keys.length >= 2) {
      staveNote.addModifier(
        new Stroke(
          ev.arpeggio === 'down'
            ? Stroke.Type.ROLL_UP
            : Stroke.Type.ARPEGGIO_DIRECTIONLESS
        )
      );
    }
    if (ev.ornament) {
      const orn = new Ornament(ev.ornament);
      if (ev.ornamentAccidental) {
        orn.setUpperAccidental(ev.ornamentAccidental);
      }
      staveNote.addModifier(orn);
    }
    if (ev.tremolo && !isPairedStart && !isPairedEnd) {
      staveNote.addModifier(new Tremolo(ev.tremolo));
    }
    if (ev.graceNotes && ev.graceNotes.length > 0) {
      const isSingle = ev.graceNotes.length === 1;
      const graceObjs = ev.graceNotes.map(
        (gn) =>
          new GraceNote({
            clef,
            keys: gn.keys,
            duration: isSingle ? '8' : '16',
            slash: isSingle,
          })
      );
      const graceGroup = new GraceNoteGroup(graceObjs, true);
      if (!isSingle) {
        graceGroup.beamNotes();
      }
      staveNote.addModifier(graceGroup);
    }
    return staveNote;
  });
}

/**
 * Builds VexFlow Tuplet brackets ('3') BEFORE Voice.addTickables & Beam.generateBeams
 * so VexFlow automatically scales triplet ticks (2/3) and beams eighth-note triplets cleanly.
 */
export function buildVexTuplets(
  events: QuantizedNotationEvent[],
  notes: StaveNote[]
): Tuplet[] {
  const tuplets: Tuplet[] = [];
  let i = 0;
  while (i < events.length) {
    const tInfo = events[i].tuplet;
    if (!tInfo) {
      i++;
      continue;
    }
    const groupNotes: StaveNote[] = [];
    const groupId = tInfo.groupId;
    while (i < events.length && events[i].tuplet?.groupId === groupId) {
      if (notes[i]) groupNotes.push(notes[i]);
      i++;
    }
    if (groupNotes.length >= 2) {
      tuplets.push(
        new Tuplet(groupNotes, {
          numNotes: tInfo.numNotes,
          notesOccupied: tInfo.notesOccupied,
          bracketed: true,
          location: Tuplet.LOCATION_BOTTOM,
        })
      );
    }
  }
  return tuplets;
}

/**
 * Attaches Staccato (a.), Tenuto (a-), Accent (a>), Marcato (a^), and Fermata (a@a)
 * AFTER Beam.generateBeams has finalized stem directions so marks sit on the notehead side.
 */
export function attachVexArticulations(
  events: QuantizedNotationEvent[],
  notes: StaveNote[],
  _options?: AttachVexArticulationsOptions
): void {
  events.forEach((ev, i) => {
    if (
      ev.isRest ||
      (!ev.staccato &&
        !ev.staccatissimo &&
        !ev.tenuto &&
        !ev.accent &&
        !ev.marcato &&
        !ev.fermata)
    ) {
      return;
    }
    const sn = notes[i];
    if (!sn) return;
    const artPos =
      sn.getStemDirection() === 1 ? ModifierPosition.BELOW : ModifierPosition.ABOVE;
    if (ev.staccatissimo) {
      sn.addModifier(new Articulation('av').setPosition(artPos));
    } else if (ev.staccato) {
      sn.addModifier(new Articulation('a.').setPosition(artPos));
    }
    if (ev.tenuto) {
      sn.addModifier(new Articulation('a-').setPosition(artPos));
    }
    if (ev.marcato) {
      sn.addModifier(new Articulation('a^').setPosition(ModifierPosition.ABOVE));
    } else if (ev.accent) {
      sn.addModifier(new Articulation('a>').setPosition(artPos));
    }
    if (ev.fermata) {
      sn.addModifier(new Articulation('a@a').setPosition(ModifierPosition.ABOVE));
    }
  });
}
