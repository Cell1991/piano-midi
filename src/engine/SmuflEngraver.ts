/// <reference types="vite/client" />
import {
  Accidental,
  AlternatingTremolo,
  Articulation,
  Curve,
  Element as VfElement,
  ModifierPosition,
  Ornament,
  RenderContext,
  Stave,
  StaveHairpin,
  StaveNote,
  StaveNoteStruct,
  StaveTie,
} from 'vexflow';
import { QuantizedDuration, QuantizedNotationEvent } from './SheetMusicQuantizer';

// Official SMuFL / Bravura Unicode codepoints (verified against VexFlow 5 Bravura font)
const SMUFL_BREATH_MARK_COMMA = '\uE4CE';
const SMUFL_CAESURA = '\uE4D1';
const SMUFL_PEDAL_PED = '\uE650';
const SMUFL_PEDAL_UP = '\uE655';

/**
 * Official Bravura SMuFL pre-kerned ligature map for all classical dynamic markings.
 * Replaces generic CSS serif text with authentic publisher-grade music typography (Henle / Dorico).
 */
export const SMUFL_DYNAMIC_GLYPHS: Record<string, string> = {
  ppp: '\uE52A',
  pp: '\uE52B',
  p: '\uE520',
  mp: '\uE52C',
  mf: '\uE52D',
  f: '\uE522',
  ff: '\uE52F',
  fff: '\uE530',
  fp: '\uE534',
  sfz: '\uE539',
  rfz: '\uE53D',
};

/**
 * Renders an authentic Bravura SMuFL dynamic marking (ppp..fff, fp, sfz) onto a VexFlow RenderContext.
 */
export function drawSmuflDynamic(
  context: RenderContext,
  dynamicMark: string,
  x: number,
  y: number,
  fontSize = 30
): void {
  const glyph = SMUFL_DYNAMIC_GLYPHS[dynamicMark.toLowerCase()];
  const isWhisper = dynamicMark === 'ppp' || dynamicMark === 'pp' || dynamicMark === 'p';
  const isExplosive =
    dynamicMark === 'fff' || dynamicMark === 'sfz' || dynamicMark === 'fp';
  const color = isExplosive
    ? '#09090b'
    : dynamicMark === 'ff' || dynamicMark === 'f'
      ? '#18181b'
      : isWhisper
        ? '#3f3f46'
        : '#27272a';

  context.save();
  context.setFillStyle(color);
  if (glyph) {
    try {
      const el = new VfElement().setText(glyph);
      el.setFontSize(isExplosive ? fontSize + 1 : isWhisper ? fontSize - 2 : fontSize);
      el.renderText(context, x, y);
      context.restore();
      return;
    } catch (err) {
      if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
      // Fallback below if glyph measurement fails in headless tests
    }
  }
  context.setFont('Georgia, "Times New Roman", serif', 14, 'italic bold');
  context.fillText(dynamicMark, x, y);
  context.restore();
}

/**
 * Renders an authentic Bravura SMuFL Breath Mark (comma, U+E4CE) perched cleanly above the top staff line.
 */
export function drawSmuflBreathMark(
  context: RenderContext,
  x: number,
  topLineY: number
): void {
  context.save();
  context.setFillStyle('#18181b');
  try {
    const el = new VfElement().setText(SMUFL_BREATH_MARK_COMMA);
    el.setFontSize(34);
    el.renderText(context, x, topLineY - 2);
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    context.setFont('Georgia, "Times New Roman", serif', 18, 'bold');
    context.fillText(',', x, topLineY - 4);
  }
  context.restore();
}

/**
 * Renders an authentic Bravura SMuFL Caesura ("railroad tracks" //, U+E4D1) straddling the top staff line.
 */
export function drawSmuflCaesura(
  context: RenderContext,
  x: number,
  topLineY: number
): void {
  context.save();
  context.setFillStyle('#18181b');
  try {
    const el = new VfElement().setText(SMUFL_CAESURA);
    el.setFontSize(36);
    el.renderText(context, x, topLineY + 6);
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    context.setFont('Georgia, "Times New Roman", serif', 16, 'bold');
    context.fillText('//', x, topLineY + 2);
  }
  context.restore();
}

export interface LogicalPedalSpan {
  pressX: number;
  releaseX: number;
}

/**
 * Renders authentic Behind Bars p. 338-340 Mixed Piano Sustain Pedal engraving:
 * - Bravura SMuFL `Ped.` (U+E650) at chain onset
 * - Crisp horizontal bracket line with exact `∧` re-pedaling notches when released & re-depressed smoothly
 * - Classic Bravura `✻` (U+E655) for short standalone holds or crisp upward release hook `┘` for extended holds
 */
export function drawSmuflPedalBrackets(
  context: RenderContext,
  spans: LogicalPedalSpan[],
  baselineY: number
): void {
  if (spans.length === 0) return;

  // Group adjacent pedal holds whose release->re-depress gap is < 26 logical px into continuous bracket chains
  const chains: LogicalPedalSpan[][] = [];
  for (const sp of spans) {
    if (sp.releaseX <= sp.pressX + 8) continue;
    const prevChain = chains[chains.length - 1];
    const prevSpan = prevChain ? prevChain[prevChain.length - 1] : null;
    if (prevSpan && sp.pressX - prevSpan.releaseX < 26) {
      prevChain.push(sp);
    } else {
      chains.push([sp]);
    }
  }

  const hookH = 7;
  const notchW = 5.5;
  const lineY = baselineY;
  const pedFontSize = 26;
  const starFontSize = 24;

  context.save();
  context.setFillStyle('#18181b');
  context.setStrokeStyle('#18181b');
  context.setLineWidth(1.1);

  let pedGlyphW = 24;
  try {
    const probe = new VfElement().setText(SMUFL_PEDAL_PED);
    probe.setFontSize(pedFontSize);
    const w = probe.getWidth();
    if (w > 10 && w < 56) pedGlyphW = w;
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    pedGlyphW = 24;
  }

  let lastRenderedRightX = -Infinity;

  for (const chain of chains) {
    const first = chain[0];
    const last = chain[chain.length - 1];
    const pedX = Math.max(first.pressX - 4, lastRenderedRightX + 8);
    const totalSpan = last.releaseX - pedX;
    if (totalSpan < pedGlyphW + 6) continue;

    // Draw Bravura `Ped.` glyph (U+E650) at chain start
    try {
      const pedEl = new VfElement().setText(SMUFL_PEDAL_PED);
      pedEl.setFontSize(pedFontSize);
      pedEl.renderText(context, pedX, lineY + 0.5);
    } catch (err) {
      if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
      context.setFont('Georgia, "Times New Roman", serif', 12, 'italic bold');
      context.fillText('Ped.', pedX, lineY);
    }

    // Short isolated single pedal hold -> classic Bravura `Ped.` ... `✻` (U+E655)
    if (chain.length === 1 && totalSpan < 90) {
      const starX = Math.max(pedX + pedGlyphW + 6, last.releaseX - 8);
      try {
        const starEl = new VfElement().setText(SMUFL_PEDAL_UP);
        starEl.setFontSize(starFontSize);
        starEl.renderText(context, starX, lineY + 0.5);
      } catch (err) {
        if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
        context.setFont('Georgia, "Times New Roman", serif', 13, 'normal');
        context.fillText('✻', starX, lineY);
      }
      lastRenderedRightX = starX + 14;
      continue;
    }

    // Modern Mixed Pedal Bracket: `Ped. ──────∧──────┘`
    const lineStartX = pedX + pedGlyphW + 3;
    const lineEndX = Math.max(lineStartX + 12, last.releaseX - 2);

    context.beginPath();
    context.moveTo(lineStartX, lineY);

    for (let i = 0; i < chain.length - 1; i++) {
      const curEnd = chain[i].releaseX;
      const nextStart = chain[i + 1].pressX;
      const notchX = Math.max(
        lineStartX + notchW + 2,
        Math.min(lineEndX - notchW - 2, (curEnd + nextStart) * 0.5)
      );
      context.lineTo(notchX - notchW, lineY);
      context.lineTo(notchX, lineY - hookH);
      context.lineTo(notchX + notchW, lineY);
    }

    context.lineTo(lineEndX, lineY);
    context.lineTo(lineEndX, lineY - hookH);
    context.stroke();
    lastRenderedRightX = lineEndX + 2;
  }

  context.restore();
}

/**
 * Behind Bars p. 227 Classical Alternating Tremolo Notation:
 * Each note of a 2-note alternating tremolo displays DOUBLE its fractional rhythmic duration
 * (`8+8` -> `q <-> q` filling 1 beat; `q+q` -> `h <-> h` filling 2 beats; `h+h` -> `w <-> w` filling 4 beats)
 * using VexFlow 5's native `AlternatingTremolo.endpoint()` so tick totals remain exact while engraving matches Henle/Liszt!
 */
export function toClassicalAlternatingTremoloConfig(
  baseCfg: StaveNoteStruct,
  storedDuration: QuantizedDuration,
  slashes: 1 | 2 | 3
): StaveNoteStruct | null {
  const classicalMap: Partial<Record<QuantizedDuration, string>> = {
    '8': '4',
    q: '2',
    h: '1',
  };
  const displayDur = classicalMap[storedDuration];
  if (!displayDur) return null;

  try {
    return AlternatingTremolo.endpoint(
      {
        ...baseCfg,
        duration: displayDur,
      },
      slashes
    );
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    return null;
  }
}

/**
 * Draws VexFlow 5 native `AlternatingTremolo` bars between adjacent paired alternating tremolo endpoints
 * (`q <-> q`, `h <-> h`, or whole-note `w <-> w`), with safe graceful fallback.
 */
export function drawNativeAlternatingTremolos(
  context: RenderContext,
  events: QuantizedNotationEvent[],
  vexNotes: StaveNote[]
): void {
  for (let i = 0; i < events.length - 1; i++) {
    const a = events[i];
    const b = events[i + 1];
    if (
      a.isRest ||
      b.isRest ||
      !a.tremolo ||
      a.tremoloPairId === undefined ||
      a.tremoloPairRole !== 'start' ||
      b.tremoloPairId !== a.tremoloPairId ||
      b.tremoloPairRole !== 'end'
    ) {
      continue;
    }
    const snA = vexNotes[i];
    const snB = vexNotes[i + 1];
    if (!snA || !snB) continue;

    try {
      new AlternatingTremolo(snA, snB, a.tremolo).setContext(context).draw();
    } catch (err) {
      if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
      // Safe fallback for any non-standard dotted or narrow endpoint spacing
      const x1 = snA.getStemX();
      const x2 = snB.getStemX();
      const gap = x2 - x1;
      if (gap < 10) continue;
      const padX = Math.min(6, gap * 0.22);
      const bx1 = x1 + padX;
      const bx2 = x2 - padX;
      const extA = snA.getStemExtents();
      const extB = snB.getStemExtents();
      const midYA = (extA.topY + extA.baseY) * 0.5;
      const midYB = (extB.topY + extB.baseY) * 0.5;
      const clampedSlope = Math.max(-9, Math.min(9, (midYB - midYA) * 0.45));
      const centerY = (midYA + midYB) * 0.5;
      const yL = centerY - clampedSlope * 0.5;
      const yR = centerY + clampedSlope * 0.5;
      const thickness = 3.8;
      const spacing = 6.2;
      const startOff = -((a.tremolo - 1) * spacing) * 0.5;
      context.save();
      context.setFillStyle('#18181b');
      for (let s = 0; s < a.tremolo; s++) {
        const dy = startOff + s * spacing;
        context.beginPath();
        context.moveTo(bx1, yL + dy - thickness * 0.5);
        context.lineTo(bx2, yR + dy - thickness * 0.5);
        context.lineTo(bx2, yR + dy + thickness * 0.5);
        context.lineTo(bx1, yL + dy + thickness * 0.5);
        context.closePath();
        context.fill();
      }
      context.restore();
    }
  }
}

/**
 * Draws authentic Behind Bars p. 111-112 Legato Phrase Slurs using VexFlow 5's native `Curve`:
 * - Single voice: gracefully arched on the notehead side opposite stems.
 * - Two voices sharing a staff (`hasSecondVoice = true`): Voice 1 slurs ALWAYS arch ABOVE (`openingDirection='down'`)
 *   so they never slash downward across Voice 2's noteheads or ledger lines!
 */
export function drawMeasureSlurs(
  context: RenderContext,
  events: QuantizedNotationEvent[],
  vexNotes: StaveNote[],
  hasSecondVoice = false
): void {
  const startMap = new Map<number, number>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.isRest) continue;
    if (ev.slurStartId !== undefined) {
      startMap.set(ev.slurStartId, i);
    }
    if (ev.slurEndId !== undefined) {
      const sIdx = startMap.get(ev.slurEndId);
      if (sIdx !== undefined && i > sIdx) {
        const firstNote = vexNotes[sIdx];
        const lastNote = vexNotes[i];
        if (firstNote && lastNote) {
          try {
            let placeAbove = hasSecondVoice;
            if (!placeAbove) {
              let allStemUp = true;
              for (let k = sIdx; k <= i; k++) {
                const sn = vexNotes[k];
                if (sn && !events[k].isRest && sn.getStemDirection() !== 1) {
                  allStemUp = false;
                  break;
                }
              }
              placeAbove = !allStemUp;
            }
            let hasInnerArticulation = false;
            for (let k = sIdx; k <= i; k++) {
              const e = events[k];
              if (!e.isRest && (e.staccato || e.staccatissimo || e.tenuto || e.accent)) {
                hasInnerArticulation = true;
                break;
              }
            }
            // Gardner Read Ch. 15 Ex. 15-23 (p. 270): Slurs MUST arch cleanly OUTSIDE staccato dots and tenuto dashes!
            const baseYShift = hasSecondVoice ? 10 : 12;
            const slurYShift = hasInnerArticulation ? baseYShift + 7 : baseYShift;
            const cpDepth = hasInnerArticulation ? 18 : 14;
            const curve = new Curve(firstNote, lastNote, {
              thickness: 1.8,
              xShift: 1,
              yShift: slurYShift,
              openingDirection: placeAbove ? 'down' : 'up',
              position: hasSecondVoice ? Curve.Position.NEAR_TOP : 'auto',
              positionEnd: hasSecondVoice ? Curve.Position.NEAR_TOP : 'auto',
              cps: [
                { x: 0, y: cpDepth },
                { x: 0, y: cpDepth },
              ],
            });
            curve.setContext(context).draw();
          } catch (err) {
            if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
            // Ignore curve edge case on narrow or malformed measure
          }
        }
        startMap.delete(ev.slurEndId);
      }
    }
  }
}

export interface NoteInkBounds {
  x: number;
  leftX: number;
  rightX: number;
  topY: number;
  bottomY: number;
}

/**
 * Measures the true rendered vertical & horizontal ink bounds of a formatted VexFlow `StaveNote`,
 * capturing noteheads, stems, ledger lines, accidentals, articulations (`-`, `>`, `.`), and ornaments (`tr`, fermata).
 */
export function measureNoteInkBounds(note: StaveNote, includeRests = false): NoteInkBounds | null {
  try {
    const x = note.getAbsoluteX();
    if (!Number.isFinite(x)) return null;
    const ys = note.getYs();
    if (!ys || ys.length === 0) return null;

    if (note.isRest()) {
      if (!includeRests) return null;
      const cy = ys[0];
      if (!Number.isFinite(cy)) return null;
      const dur = note.getDuration();
      const halfH = dur === '1' || dur === 'w' || dur === '2' || dur === 'h' ? 7 : 15;
      let topY = cy - halfH;
      let bottomY = cy + halfH;
      let leftX = x - 4;
      let rightX = x + 14;
      const bb = note.getBoundingBox();
      if (bb && bb.getH() > 0 && Number.isFinite(bb.getY())) {
        topY = Math.min(topY, bb.getY());
        bottomY = Math.max(bottomY, bb.getY() + bb.getH());
        if (Number.isFinite(bb.getX()) && bb.getW() > 0) {
          leftX = Math.min(leftX, bb.getX());
          rightX = Math.max(rightX, bb.getX() + bb.getW());
        }
      }
      return { x, leftX, rightX, topY, bottomY };
    }

    let topY = Infinity;
    let bottomY = -Infinity;
    for (const y of ys) {
      if (Number.isFinite(y)) {
        if (y - 6 < topY) topY = y - 6;
        if (y + 6 > bottomY) bottomY = y + 6;
      }
    }

    if (note.hasStem()) {
      const ext = note.getStemExtents();
      if (ext && Number.isFinite(ext.topY) && Number.isFinite(ext.baseY)) {
        topY = Math.min(topY, ext.topY - 2, ext.baseY - 2);
        bottomY = Math.max(bottomY, ext.topY + 2, ext.baseY + 2);
      }
    }

    const glyphW = Math.max(10, note.getGlyphWidth() || 11);
    let leftX = x - 3;
    let rightX = x + glyphW + 3;

    const bb = note.getBoundingBox();
    if (bb && bb.getH() > 0 && Number.isFinite(bb.getY())) {
      topY = Math.min(topY, bb.getY());
      bottomY = Math.max(bottomY, bb.getY() + bb.getH());
      if (Number.isFinite(bb.getX()) && bb.getW() > 0) {
        leftX = Math.min(leftX, bb.getX());
        rightX = Math.max(rightX, bb.getX() + bb.getW());
      }
    }

    // Reserve guaranteed headroom for Articulations / Ornaments (e.g., Tenuto, Accent, Fermata, Trill)
    // in case VexFlow's pre-draw bounding box omits modifier overhang.
    let hasTopMod = false;
    let hasBottomMod = false;
    for (const mod of note.getModifiers()) {
      const cat = mod.getCategory();
      if (cat === Articulation.CATEGORY || cat === Ornament.CATEGORY) {
        const pos = mod.getPosition();
        if (pos === ModifierPosition.BELOW) hasBottomMod = true;
        else hasTopMod = true;
      }
    }
    if (hasTopMod) topY -= 10;
    if (hasBottomMod) bottomY += 10;

    if (!Number.isFinite(topY) || !Number.isFinite(bottomY)) return null;
    return { x, leftX, rightX, topY, bottomY };
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    return null;
  }
}

/**
 * Computes an exact collision-free baseline Y for VexFlow 5 `TextBracket.setLayoutBaseline(y)`:
 * - For `8va` (`position = 'top'`): clears EVERY high stem tip, ledger line, tenuto/accent, and ornament across all voices!
 * - For `8vb` (`position = 'bottom'`): clears EVERY low Bass notehead, downward stem, and articulation without hitting Ped. below!
 */
export function computeSafeOctaveBracketBaselineY(
  notesInSpan: StaveNote[],
  stave: Stave,
  position: 'top' | 'bottom',
  clamp: { minY: number; maxY: number }
): number {
  if (position === 'top') {
    const defaultY = stave.getYForLine(0) - 20;
    let highestInkY = Infinity;
    for (const sn of notesInSpan) {
      const b = measureNoteInkBounds(sn);
      if (b && b.topY < highestInkY) highestInkY = b.topY;
    }
    // TextBracket(TOP) lowest ink (baseline of "8" & downward end-hook tip) sits at `baselineY`
    const desired = Number.isFinite(highestInkY) ? Math.min(defaultY, highestInkY - 12) : defaultY;
    return Math.max(clamp.minY, Math.min(clamp.maxY, desired));
  } else {
    const defaultY = stave.getYForLine(4) + 26;
    let lowestInkY = -Infinity;
    for (const sn of notesInSpan) {
      const b = measureNoteInkBounds(sn);
      if (b && b.bottomY > lowestInkY) lowestInkY = b.bottomY;
    }
    // TextBracket(BOTTOM) highest ink (top of "8" & upward hook) sits around `baselineY - 13`
    const desired = Number.isFinite(lowestInkY) ? Math.max(defaultY, lowestInkY + 21) : defaultY;
    return Math.max(clamp.minY, Math.min(clamp.maxY, desired));
  }
}

export interface SafeDynamicPlacement {
  x: number;
  y: number;
  width: number;
}

export function estimateDynamicGlyphWidth(dynamicMark: string): number {
  const m = dynamicMark.toLowerCase();
  if (m === 'ppp' || m === 'fff' || m === 'sfz' || m === 'rfz') return 33;
  if (m === 'p' || m === 'f') return 16;
  return 25;
}

/**
 * Computes an exact collision-free `(x, y)` for a Bravura SMuFL dynamic marking (`ppp..fff`, `fp`, `sfz`):
 * - NEVER touches the left barline (`|`) or section double barline (`||`), aligning cleanly under Beat 1's first sounding note.
 * - Dynamically measures actual Treble low ink (ledger lines / downward stems) & Bass high ink (upward stems / ledger lines)
 *   in the horizontal footprint of the marking, centering it cleanly in the open corridor between staves!
 */
export function computeSafeDynamicPosition(params: {
  dynamicMark: string;
  measureX: number;
  measureWidth: number;
  trebleStave: Stave;
  bassStave: Stave | null;
  trebleEvents: QuantizedNotationEvent[];
  trebleEvents2?: QuantizedNotationEvent[];
  trebleNotes: StaveNote[];
  trebleNotes2?: StaveNote[];
  bassEvents: QuantizedNotationEvent[];
  bassEvents2?: QuantizedNotationEvent[];
  bassNotes: StaveNote[];
  bassNotes2?: StaveNote[];
  isMelodyOnly: boolean;
  hasDoubleBarAtStart?: boolean;
}): SafeDynamicPlacement {
  const {
    dynamicMark,
    measureX,
    measureWidth,
    trebleStave,
    bassStave,
    trebleEvents,
    trebleEvents2 = [],
    trebleNotes,
    trebleNotes2 = [],
    bassEvents,
    bassEvents2 = [],
    bassNotes,
    bassNotes2 = [],
    isMelodyOnly,
    hasDoubleBarAtStart = false,
  } = params;

  const glyphW = estimateDynamicGlyphWidth(dynamicMark);

  // 1) Anchor X to the earliest actual sounding note (non-rest), strictly clear of left barline / clef / key sig
  const findEarliestSounding = (
    evs: QuantizedNotationEvent[],
    notes: StaveNote[]
  ): { slot: number; x: number } | null => {
    for (let i = 0; i < evs.length; i++) {
      if (!evs[i].isRest && notes[i]) {
        const ax = notes[i].getAbsoluteX();
        if (Number.isFinite(ax)) return { slot: evs[i].startSlot, x: ax };
      }
    }
    return null;
  };
  const firstT = findEarliestSounding(trebleEvents, trebleNotes);
  const firstB = isMelodyOnly ? null : findEarliestSounding(bassEvents, bassNotes);
  let anchorX = trebleStave.getNoteStartX() + 6;
  if (firstT && firstB) {
    anchorX = firstT.slot <= firstB.slot ? firstT.x : firstB.x;
  } else if (firstT) {
    anchorX = firstT.x;
  } else if (firstB) {
    anchorX = firstB.x;
  }

  const barlinePad = hasDoubleBarAtStart ? 18 : 14;
  const minSafeX = Math.max(measureX + barlinePad, trebleStave.getNoteStartX() + 2);
  const maxSafeX = Math.max(minSafeX, measureX + measureWidth - glyphW - 6);
  let x = Math.max(minSafeX, Math.min(maxSafeX, anchorX - 2));

  const allTreble = [...trebleNotes, ...trebleNotes2];
  const allBass = [...bassNotes, ...bassNotes2];

  // Collect horizontal Tie arc spans so dynamics NEVER sit inside or on top of low Treble / high Bass ties!
  interface TieObstacle {
    leftX: number;
    rightX: number;
    bottomY: number;
    topY: number;
  }
  const collectTieObstacles = (
    evs: QuantizedNotationEvent[],
    notes: StaveNote[]
  ): TieObstacle[] => {
    const out: TieObstacle[] = [];
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      const sn = notes[i];
      if (!sn || ev.isRest) continue;
      const ys = sn.getYs();
      if (!ys || ys.length === 0) continue;
      const minNoteY = Math.min(...ys);
      const maxNoteY = Math.max(...ys);
      const sx = sn.getAbsoluteX();
      if (!Number.isFinite(sx)) continue;
      if (i === 0 && ev.tieFromPrev) {
        out.push({
          leftX: measureX,
          rightX: sx + 8,
          topY: minNoteY - 12,
          bottomY: maxNoteY + 12,
        });
      }
      if (ev.tieToNext) {
        const nextNote = notes[i + 1];
        const ex = nextNote && Number.isFinite(nextNote.getAbsoluteX())
          ? nextNote.getAbsoluteX() + 6
          : measureX + measureWidth;
        out.push({
          leftX: sx,
          rightX: Math.max(sx + 16, ex),
          topY: minNoteY - 12,
          bottomY: maxNoteY + 12,
        });
      }
    }
    return out;
  };
  const trebleTies = [
    ...collectTieObstacles(trebleEvents, trebleNotes),
    ...collectTieObstacles(trebleEvents2, trebleNotes2),
  ];
  const bassTies = [
    ...collectTieObstacles(bassEvents, bassNotes),
    ...collectTieObstacles(bassEvents2, bassNotes2),
  ];

  const trebleFloor = trebleStave.getYForLine(4);

  if (isMelodyOnly || !bassStave) {
    let lowestTreble = trebleFloor;
    for (const sn of allTreble) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= x - 6 && b.leftX <= x + glyphW + 6) {
        if (b.bottomY > lowestTreble) lowestTreble = b.bottomY;
      }
    }
    for (const t of trebleTies) {
      if (t.rightX >= x - 4 && t.leftX <= x + glyphW + 4 && t.bottomY > lowestTreble) {
        lowestTreble = t.bottomY;
      }
    }
    return { x, y: Math.max(trebleFloor + 28, lowestTreble + 20), width: glyphW };
  }

  const bassCeil = bassStave.getYForLine(0);
  // Visual vertical center of Bravura dynamic glyph sits ~5px above baseline (14px ascent, 4px descent)
  const defaultY = (trebleFloor + bassCeil) * 0.5 + 5;

  const measureCorridor = (testX: number) => {
    let trebleMaxY = trebleFloor;
    let bassMinY = bassCeil;
    for (const sn of allTreble) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= testX - 6 && b.leftX <= testX + glyphW + 6) {
        if (b.bottomY > trebleMaxY) trebleMaxY = b.bottomY;
      }
    }
    for (const t of trebleTies) {
      if (t.rightX >= testX - 4 && t.leftX <= testX + glyphW + 4) {
        if (t.bottomY > trebleMaxY) trebleMaxY = t.bottomY;
      }
    }
    for (const sn of allBass) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= testX - 6 && b.leftX <= testX + glyphW + 6) {
        if (b.topY < bassMinY) bassMinY = b.topY;
      }
    }
    for (const t of bassTies) {
      if (t.rightX >= testX - 4 && t.leftX <= testX + glyphW + 4) {
        if (t.topY < bassMinY) bassMinY = t.topY;
      }
    }
    return {
      minBaselineY: trebleMaxY + 17, // clears top of glyph (~14px above baseline) + 3px margin
      maxBaselineY: bassMinY - 7, // clears bottom of glyph (~4px below baseline) + 3px margin
      clearance: bassMinY - trebleMaxY,
    };
  };

  let corr = measureCorridor(x);
  // If Beat 1 is pinched simultaneously by low Treble ledger lines AND high Bass stems,
  // probe progressive right offsets past Beat 1's ink footprint to find an open corridor!
  if (corr.minBaselineY > corr.maxBaselineY) {
    let bestX = x;
    let bestCorr = corr;
    for (const dx of [22, 34, 48]) {
      const candX = x + dx;
      if (candX > maxSafeX) break;
      const cand = measureCorridor(candX);
      if (cand.minBaselineY <= cand.maxBaselineY) {
        bestX = candX;
        bestCorr = cand;
        break;
      }
      if (cand.clearance > bestCorr.clearance + 6) {
        bestX = candX;
        bestCorr = cand;
      }
    }
    x = bestX;
    corr = bestCorr;
  }

  let y: number;
  if (corr.minBaselineY <= corr.maxBaselineY) {
    y = Math.max(corr.minBaselineY, Math.min(corr.maxBaselineY, defaultY));
  } else {
    // Extremely tight spot: stay balanced inside the Grand Staff corridor, never overlapping staff lines
    y = Math.max(trebleFloor + 16, Math.min(bassCeil - 5, (corr.minBaselineY + corr.maxBaselineY) * 0.5));
  }

  return { x, y, width: glyphW };
}

export interface SafeHairpinLayout {
  baselineY: number;
  leftOffset: number;
  rightOffset: number;
  height: number;
}

/**
 * Computes a guaranteed collision-free layout for VexFlow 5 `StaveHairpin.setLayoutBaseline(y, left, right)`:
 * - Clears any opening dynamic (`mf`, `pp`, `sfz`) cleanly to the right.
 * - Inspects actual rendered ink (including tall upward Bass stems & low Treble chords!) across the hairpin span
 *   and centers the hairpin strictly inside the unobstructed Grand Staff corridor; shifts past a Beat-1 tall stem
 *   or cleanly skips if the measure is genuinely too crowded (< 15px vertical corridor).
 */
export function computeSafeHairpinLayout(params: {
  firstNote: StaveNote;
  lastNote: StaveNote;
  trebleStave: Stave;
  bassStave: Stave | null;
  allTrebleNotes: StaveNote[];
  allBassNotes: StaveNote[];
  dynamicBox?: SafeDynamicPlacement | null;
  isMelodyOnly: boolean;
}): SafeHairpinLayout | null {
  const {
    firstNote,
    lastNote,
    trebleStave,
    bassStave,
    allTrebleNotes,
    allBassNotes,
    dynamicBox,
    isMelodyOnly,
  } = params;

  const height = 9;
  const firstModX = firstNote.getModifierStartXY(ModifierPosition.BELOW, 0).x;
  const lastModX = lastNote.getModifierStartXY(ModifierPosition.BELOW, 0).x;
  if (!Number.isFinite(firstModX) || !Number.isFinite(lastModX)) return null;

  let leftOffset = 2;
  if (dynamicBox) {
    const dynRightEdge = dynamicBox.x + dynamicBox.width + 8;
    leftOffset = Math.max(leftOffset, dynRightEdge - firstModX);
  }
  const rightOffset = 0;

  let xLeft = firstModX + leftOffset;
  const xRight = lastModX - rightOffset;
  if (xRight - xLeft < 24) return null;

  const trebleFloor = trebleStave.getYForLine(4);
  if (isMelodyOnly || !bassStave) {
    let lowestTreble = trebleFloor;
    for (const sn of allTrebleNotes) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= xLeft - 4 && b.leftX <= xRight + 4) {
        if (b.bottomY > lowestTreble) lowestTreble = b.bottomY;
      }
    }
    return {
      baselineY: Math.max(trebleFloor + 24, lowestTreble + 12),
      leftOffset,
      rightOffset,
      height,
    };
  }

  const bassCeil = bassStave.getYForLine(0);

  const measureBand = (lx: number, rx: number) => {
    let trebleMaxY = trebleFloor;
    let bassMinY = bassCeil;
    for (const sn of allTrebleNotes) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= lx - 4 && b.leftX <= rx + 4) {
        if (b.bottomY > trebleMaxY) trebleMaxY = b.bottomY;
      }
    }
    for (const sn of allBassNotes) {
      const b = measureNoteInkBounds(sn, true);
      if (b && b.rightX >= lx - 4 && b.leftX <= rx + 4) {
        if (b.topY < bassMinY) bassMinY = b.topY;
      }
    }
    return { trebleMaxY, bassMinY, gap: bassMinY - trebleMaxY };
  };

  let band = measureBand(xLeft, xRight);
  // If Beat 1's tall Bass upward stem (or low Treble chord) pinches ONLY the left tip of the hairpin,
  // shift the hairpin start 14px past Beat 1's stem so it opens cleanly in the unobstructed gap!
  if (band.gap < height + 10 && xRight - (xLeft + 14) >= 24) {
    const shifted = measureBand(xLeft + 14, xRight);
    if (shifted.gap > band.gap + 6) {
      leftOffset += 14;
      xLeft += 14;
      band = shifted;
    }
  }

  // Never draw a hairpin slashing across colliding noteheads or upward stems!
  if (band.gap < height + 6) return null;

  const minCenterY = band.trebleMaxY + height * 0.5 + 4;
  const maxCenterY = band.bassMinY - height * 0.5 - 4;
  const idealCenterY = (trebleFloor + bassCeil) * 0.5;
  const baselineY =
    minCenterY <= maxCenterY
      ? Math.max(minCenterY, Math.min(maxCenterY, idealCenterY))
      : (band.trebleMaxY + band.bassMinY) * 0.5;

  return { baselineY, leftOffset, rightOffset, height };
}

/**
 * Draws a collision-checked VexFlow 5 `StaveHairpin` cleanly between staves (or below melody staff).
 */
export function drawSafeHairpin(
  context: RenderContext,
  type: 'cresc' | 'decresc',
  params: Parameters<typeof computeSafeHairpinLayout>[0]
): boolean {
  const layout = computeSafeHairpinLayout(params);
  if (!layout) return false;
  try {
    const hp = new StaveHairpin(
      { firstNote: params.firstNote, lastNote: params.lastNote },
      type === 'cresc' ? StaveHairpin.type.CRESC : StaveHairpin.type.DECRESC
    );
    hp.setContext(context);
    hp.setPosition(ModifierPosition.BELOW);
    hp.setLayoutBaseline(layout.baselineY, layout.leftOffset, layout.rightOffset);
    hp.setRenderOptions({
      height: layout.height,
      yShift: 0,
      leftShiftPx: 0,
      rightShiftPx: 0,
    });
    hp.draw();
    return true;
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    return false;
  }
}

/**
 * Strips the accidental from a VexFlow key string (`f#/4` -> `f/4`, `bb/3` -> `b/3`) to obtain
 * its staff letter+octave position.
 */
function keyToStaffLetterOctave(keyStr: string): { letterOct: string; accidental: string } | null {
  const m = /^([a-g])(#{1,2}|b{1,2}|n)?\/(\d+)$/i.exec(keyStr.trim());
  if (!m) return null;
  return {
    letterOct: `${m[1].toLowerCase()}/${m[3]}`,
    accidental: m[2] ?? 'n',
  };
}

/**
 * Gardner Read Ch. 9 Ex. 9-14, 9-15 (p. 131) & Ex. 9-17 (p. 132) Cross-Bar Tied Accidentals:
 * 1. Within the same system (`isSystemStart = false`), suppresses redundant accidentals on tied
 *    continuation notes immediately following a barline (the tie carries the accidental across).
 * 2. At the start of a new system/line break (`isSystemStart = true`) or across an 8va/8vb shift
 *    (Ex. 9-17), KEEPS the accidental printed so the reader never loses pitch context.
 * 3. If a later non-tied note in the same bar re-attacks the altered pitch, restores the explicit accidental.
 * 4. If a later non-tied note in the same bar returns to the key-signature spelling on the same
 *    letter+octave (e.g. `F♮` after tied `F♯`), attaches a cautionary accidental `(♮)` per Read Ex. 9-14!
 */
export function enforceCrossBarTiedAccidentals(
  prevEvents: QuantizedNotationEvent[] | undefined,
  curEvents: QuantizedNotationEvent[],
  curNotes: StaveNote[],
  options?: { isSystemStart?: boolean; octaveShiftChanged?: boolean }
): void {
  if (!prevEvents || prevEvents.length === 0 || curEvents.length === 0 || curNotes.length === 0) return;
  if (options?.isSystemStart || options?.octaveShiftChanged) return;

  const prevLast = prevEvents[prevEvents.length - 1];
  const curFirst = curEvents[0];
  if (!prevLast?.tieToNext || !curFirst?.tieFromPrev || curFirst.isRest) return;

  const firstNote = curNotes[0];
  const modifiers = firstNote.getModifiers();
  const suppressedByPitch = new Map<string, string>();
  const suppressedByStaffPos = new Map<string, { alteredKey: string; accType: string }>();

  curFirst.keys.forEach((keyStr, keyIndex) => {
    if (!prevLast.keys.includes(keyStr)) return;
    for (let mIdx = modifiers.length - 1; mIdx >= 0; mIdx--) {
      const mod = modifiers[mIdx];
      if (mod.getCategory() === Accidental.CATEGORY && mod.getIndex() === keyIndex) {
        const accType = (mod as Accidental).type;
        modifiers.splice(mIdx, 1);
        suppressedByPitch.set(keyStr, accType);
        const parsed = keyToStaffLetterOctave(keyStr);
        if (parsed) {
          suppressedByStaffPos.set(parsed.letterOct, { alteredKey: keyStr, accType });
        }
        break;
      }
    }
  });

  if (suppressedByPitch.size === 0) return;

  for (let i = 1; i < curEvents.length && suppressedByStaffPos.size > 0; i++) {
    const ev = curEvents[i];
    if (ev.isRest) continue;
    const sn = curNotes[i];
    if (!sn) continue;

    ev.keys.forEach((keyStr, keyIndex) => {
      const parsed = keyToStaffLetterOctave(keyStr);
      if (!parsed) return;
      const entry = suppressedByStaffPos.get(parsed.letterOct);
      if (!entry) return;
      if (ev.tieFromPrev && keyStr === entry.alteredKey) return;

      const alreadyHasAcc = sn
        .getModifiers()
        .some((mod) => mod.getCategory() === Accidental.CATEGORY && mod.getIndex() === keyIndex);

      if (keyStr === entry.alteredKey) {
        // Re-attacked same altered pitch after barline tie -> restore required accidental
        if (!alreadyHasAcc) {
          sn.addModifier(new Accidental(entry.accType), keyIndex);
        }
      } else {
        // Returned to key-signature pitch on same letter/octave after tied accidental -> Read Ex. 9-14 cautionary (♮)/(♯)/(♭)
        if (!alreadyHasAcc) {
          const cautionType = parsed.accidental === 'n' ? 'n' : parsed.accidental;
          sn.addModifier(new Accidental(cautionType).setAsCautionary(), keyIndex);
        }
      }

      suppressedByPitch.delete(entry.alteredKey);
      suppressedByStaffPos.delete(parsed.letterOct);
    });
  }
}

/**
 * Matches identical written pitch keys between two adjacent events for accurate partial & full chord ties.
 */
export function findMatchingTieIndexes(
  a: QuantizedNotationEvent,
  b: QuantizedNotationEvent
): { firstIndexes: number[]; lastIndexes: number[] } {
  const firstIndexes: number[] = [];
  const lastIndexes: number[] = [];
  a.keys.forEach((k, i) => {
    const j = b.keys.indexOf(k);
    if (j >= 0) {
      firstIndexes.push(i);
      lastIndexes.push(j);
    }
  });
  return { firstIndexes, lastIndexes };
}

/**
 * Gardner Read Ch. 8 Ex. 8-4 (p. 111): Unstemmed whole notes loop ties as if stemmed —
 * below 3rd line curves DOWN (+1), on or above 3rd line curves UP (-1).
 */
export function computeWholeNoteTieDirection(note: StaveNote): number {
  const line = note.getKeyLine(0);
  // VexFlow staff lines: bottom line = 1, middle (3rd) line = 3, top line = 5
  return line < 3 ? 1 : -1;
}

function drawStyledEngravedTie(
  context: RenderContext,
  tie: StaveTie,
  direction?: number,
  compact = false
): void {
  if (direction !== undefined) {
    tie.setDirection(direction);
  }
  tie.renderOptions.cp1 = compact ? 4.8 : 6.2;
  tie.renderOptions.cp2 = compact ? 6.8 : 8.6;
  tie.renderOptions.cp1Short = 4.2;
  tie.renderOptions.cp2Short = 6.2;
  tie.renderOptions.shortTieCutoff = 32;
  tie.renderOptions.yShift = compact ? 3.5 : 4.5;
  tie.renderOptions.firstXShift = 1;
  tie.renderOptions.lastXShift = -1;
  tie.setStyle({
    fillStyle: '#18181b',
    strokeStyle: '#18181b',
    lineWidth: 0.2,
  });
  tie.setContext(context).draw();
}

/**
 * Gardner Read Ch. 8 Ex. 8-2 & 8-4 (p. 111) + Ch. 18 Ex. 18-19 (p. 311) Smart Engraved Ties:
 * - Two-voice staff (`forcedVoiceDirection`): Voice 1 always curves UP (-1), Voice 2 always curves DOWN (+1).
 * - Single whole note (`w`/`1`): curves by middle staff line per Read Ex. 8-4 (line < 3 -> +1, >= 3 -> -1).
 * - Single opposite-stem pair: curves UP (-1).
 * - Multi-note chord ties: outer ties split cleanly outward (lower half +1, upper half -1) with compact curves.
 */
export function drawSmartEngravedTies(
  context: RenderContext,
  firstNote: StaveNote,
  lastNote: StaveNote,
  firstIndexes: number[],
  lastIndexes: number[],
  forcedVoiceDirection?: -1 | 1
): void {
  if (firstIndexes.length === 0) return;

  if (forcedVoiceDirection !== undefined) {
    drawStyledEngravedTie(
      context,
      new StaveTie({ firstNote, lastNote, firstIndexes, lastIndexes }),
      forcedVoiceDirection,
      firstIndexes.length >= 3
    );
    return;
  }

  if (firstIndexes.length === 1) {
    const dur1 = firstNote.getDuration();
    const dur2 = lastNote.getDuration();
    const isWhole = dur1 === 'w' || dur1 === '1' || dur2 === 'w' || dur2 === '1';
    let dir: number | undefined;
    if (isWhole) {
      dir = computeWholeNoteTieDirection(firstNote);
    } else {
      const d1 = firstNote.getStemDirection();
      const d2 = lastNote.getStemDirection();
      dir = d1 !== d2 ? -1 : undefined;
    }
    drawStyledEngravedTie(
      context,
      new StaveTie({ firstNote, lastNote, firstIndexes, lastIndexes }),
      dir,
      false
    );
    return;
  }

  const isDenseChord = firstIndexes.length >= 3;
  const splitAt = Math.ceil(firstIndexes.length / 2);
  const lowFirst = firstIndexes.slice(0, splitAt);
  const lowLast = lastIndexes.slice(0, splitAt);
  const highFirst = firstIndexes.slice(splitAt);
  const highLast = lastIndexes.slice(splitAt);
  if (lowFirst.length > 0) {
    drawStyledEngravedTie(
      context,
      new StaveTie({ firstNote, lastNote, firstIndexes: lowFirst, lastIndexes: lowLast }),
      1,
      isDenseChord
    );
  }
  if (highFirst.length > 0) {
    drawStyledEngravedTie(
      context,
      new StaveTie({ firstNote, lastNote, firstIndexes: highFirst, lastIndexes: highLast }),
      -1,
      isDenseChord
    );
  }
}

/**
 * Draws an open outgoing (`side = 'end'`) or incoming (`side = 'start'`) system-break tie
 * at the edge of a printed system (Gardner Read Ch. 8 & Ch. 9 Ex. 9-15, p. 131).
 */
export function drawOpenSystemBreakTie(
  context: RenderContext,
  note: StaveNote,
  indexes: number[],
  side: 'start' | 'end',
  forcedVoiceDirection?: -1 | 1
): void {
  if (indexes.length === 0) return;
  try {
    const tie =
      side === 'end'
        ? new StaveTie({ firstNote: note, lastNote: null, firstIndexes: indexes })
        : new StaveTie({ firstNote: null, lastNote: note, lastIndexes: indexes });
    let dir: number | undefined = forcedVoiceDirection;
    if (dir === undefined && indexes.length === 1) {
      const dur = note.getDuration();
      dir = dur === 'w' || dur === '1' ? computeWholeNoteTieDirection(note) : undefined;
    }
    drawStyledEngravedTie(context, tie, dir, indexes.length >= 3);
  } catch (err) {
    if (import.meta.env.DEV) console.debug('[SmuflEngraver]', err);
    // Safe fallback for VexFlow edge cases
  }
}
