import React, { useEffect, useRef } from 'react';
import {
  Accidental,
  Annotation,
  BarlineType,
  Beam,
  Formatter,
  Fraction,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  Voice,
} from 'vexflow';
import {
  BookExerciseDef,
  HandMode,
  PracticeStep,
  ResolvedBookChord,
} from '../engine/PianoNotionEngine';

function createFingerAnnotation(finger: number, position: 'above' | 'below'): Annotation {
  const ann = new Annotation(String(finger));
  ann.setFont('JetBrains Mono, Georgia, serif', 11, 'bold');
  ann.setVerticalJustification(
    position === 'above'
      ? Annotation.VerticalJustify.TOP
      : Annotation.VerticalJustify.BOTTOM
  );
  return ann;
}

// ============================================================================
// 1. SCALE / ARPEGGIO ENGRAVED GRAND STAFF WITH EXACT R.H. & L.H. FINGERINGS
// ============================================================================

interface SequenceGrandStaffProps {
  vexKeySpec: string;
  steps: PracticeStep[];
  handMode: HandMode;
  activeStepIndex: number;
  /** Group beam size (4 for scales, 3 for arpeggios, 4 for 4/4 exercises) */
  beamGroupSize?: number;
  timeSignature?: [number, number];
  /** Show finger numbers on every note */
  showAllFingers?: boolean;
}

export const SequenceGrandStaff: React.FC<SequenceGrandStaffProps> = React.memo(
  ({
    vexKeySpec,
    steps,
    handMode,
    activeStepIndex,
    beamGroupSize = 4,
    timeSignature,
    showAllFingers = true,
  }) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const noteSvgRefs = useRef<{ rh: SVGElement | null; lh: SVGElement | null }[]>([]);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      host.innerHTML = '';
      noteSvgRefs.current = [];
      if (steps.length === 0) return;

      // Split into clean visual bars: ascending bar + descending bar (matching Piano Notion pp. 4–27!)
      const midIdx = Math.ceil(steps.length / 2);
      const bars: { steps: PracticeStep[]; startGlobalIdx: number }[] =
        steps.length >= 10
          ? [
              { steps: steps.slice(0, midIdx), startGlobalIdx: 0 },
              { steps: steps.slice(midIdx), startGlobalIdx: midIdx },
            ]
          : [{ steps, startGlobalIdx: 0 }];

      const keySigPad = vexKeySpec === 'C' || vexKeySpec === 'Am' ? 0 : 44;
      const tsPad = timeSignature ? 28 : 0;
      const perNote = steps.length >= 20 ? 25.5 : 31;
      const barWidths = bars.map((b, idx) => {
        const noteSpan = Math.max(190, Math.round(b.steps.length * perNote + 28));
        return noteSpan + (idx === 0 ? 52 + keySigPad + tsPad : 16);
      });
      const totalW = barWidths.reduce((s, w) => s + w, 0) + 32;
      const height = 264;

      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(totalW, height);
      const ctx = renderer.getContext();

      const allNoteRefs: { rh: SVGElement | null; lh: SVGElement | null }[] = new Array(steps.length)
        .fill(null)
        .map(() => ({ rh: null, lh: null }));

      let x = 16;
      bars.forEach((bar, barIdx) => {
        const w = barWidths[barIdx];
        const isFirst = barIdx === 0;
        const isLast = barIdx === bars.length - 1;

        const trebleStave = new Stave(x, 26, w);
        const bassStave = new Stave(x, 130, w);

        if (isFirst) {
          trebleStave.addClef('treble').addKeySignature(vexKeySpec);
          bassStave.addClef('bass').addKeySignature(vexKeySpec);
          if (timeSignature) {
            trebleStave.addTimeSignature(`${timeSignature[0]}/${timeSignature[1]}`);
            bassStave.addTimeSignature(`${timeSignature[0]}/${timeSignature[1]}`);
          }
        }
        if (isLast) {
          trebleStave.setEndBarType(BarlineType.END);
          bassStave.setEndBarType(BarlineType.END);
        }

        trebleStave.setContext(ctx).draw();
        bassStave.setContext(ctx).draw();

        if (isFirst) {
          new StaveConnector(trebleStave, bassStave).setType('brace').setContext(ctx).draw();
          new StaveConnector(trebleStave, bassStave).setType('singleLeft').setContext(ctx).draw();
        } else {
          new StaveConnector(trebleStave, bassStave).setType('singleLeft').setContext(ctx).draw();
        }
        if (isLast) {
          new StaveConnector(trebleStave, bassStave).setType('boldDoubleRight').setContext(ctx).draw();
        }

        const makeDur = (beats: number): string => {
          if (beats >= 4) return '1';
          if (beats >= 2) return '2';
          if (beats >= 1) return '4';
          return '8';
        };

        const rhNotes = bar.steps.map((s) => {
          const sn = new StaveNote({
            clef: 'treble',
            keys: [s.rhVexKey],
            duration: makeDur(s.durationBeats),
            autoStem: true,
          });
          if (showAllFingers && (handMode === 'both' || handMode === 'rh')) {
            sn.addModifier(createFingerAnnotation(s.rhFinger, 'above'));
          }
          if (handMode === 'lh') {
            sn.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
          }
          return sn;
        });

        const lhNotes = bar.steps.map((s) => {
          const sn = new StaveNote({
            clef: 'bass',
            keys: [s.lhVexKey],
            duration: makeDur(s.durationBeats),
            autoStem: true,
          });
          if (showAllFingers && (handMode === 'both' || handMode === 'lh')) {
            sn.addModifier(createFingerAnnotation(s.lhFinger, 'below'));
          }
          if (handMode === 'rh') {
            sn.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
          }
          return sn;
        });

        const rhVoice = new Voice({ numBeats: bar.steps.length, beatValue: 8 })
          .setStrict(false)
          .addTickables(rhNotes);
        const lhVoice = new Voice({ numBeats: bar.steps.length, beatValue: 8 })
          .setStrict(false)
          .addTickables(lhNotes);

        Accidental.applyAccidentals([rhVoice], vexKeySpec);
        Accidental.applyAccidentals([lhVoice], vexKeySpec);

        const groups = [new Fraction(beamGroupSize, 8)];
        const rhBeams = Beam.generateBeams(rhNotes, { groups, beamRests: false });
        const lhBeams = Beam.generateBeams(lhNotes, { groups, beamRests: false });

        const availW = Math.max(120, w - (trebleStave.getNoteStartX() - x) - 18);
        try {
          new Formatter().joinVoices([rhVoice]).joinVoices([lhVoice]).format([rhVoice, lhVoice], availW);
          rhVoice.draw(ctx, trebleStave);
          lhVoice.draw(ctx, bassStave);
          rhBeams.forEach((b) => {
            if (handMode === 'lh') b.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
            b.setContext(ctx).draw();
          });
          lhBeams.forEach((b) => {
            if (handMode === 'rh') b.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
            b.setContext(ctx).draw();
          });
        } catch {
          // Safe fallback on narrow layout
        }

        bar.steps.forEach((_, localIdx) => {
          const gIdx = bar.startGlobalIdx + localIdx;
          allNoteRefs[gIdx] = {
            rh: rhNotes[localIdx]?.getSVGElement() ?? null,
            lh: lhNotes[localIdx]?.getSVGElement() ?? null,
          };
        });

        x += w;
      });

      noteSvgRefs.current = allNoteRefs;
    }, [vexKeySpec, steps, handMode, beamGroupSize, timeSignature, showAllFingers]);

    // Zero-rerender live active notehead highlight during playback
    useEffect(() => {
      noteSvgRefs.current.forEach((pair, idx) => {
        const isActive = idx === activeStepIndex;
        if (pair.rh) pair.rh.classList.toggle('sheet-note-active', isActive && (handMode === 'both' || handMode === 'rh'));
        if (pair.lh) pair.lh.classList.toggle('sheet-note-active', isActive && (handMode === 'both' || handMode === 'lh'));
      });
    }, [activeStepIndex, handMode]);

    return (
      <div className="gallery-card w-full shrink-0 overflow-x-auto rounded-xl bg-white px-3 py-2 gallery-scroll">
        <div ref={hostRef} className="sheet-svg-smooth mx-auto min-w-fit" />
      </div>
    );
  }
);
SequenceGrandStaff.displayName = 'SequenceGrandStaff';

// ============================================================================
// 2. CHORD INVERSIONS & 2-HAND VOICINGS GRAND STAFF (Matches Book pp. 28–31!)
// ============================================================================

interface ChordVoicingsStaffProps {
  chord: ResolvedBookChord;
  selectedVoicingIdx: number;
  handMode: HandMode;
}

export const ChordVoicingsStaff: React.FC<ChordVoicingsStaffProps> = React.memo(
  ({ chord, selectedVoicingIdx, handMode }) => {
    const hostRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      host.innerHTML = '';

      const count = chord.voicings.length;
      const staveW = Math.max(360, 100 + count * 105);
      const totalW = staveW + 32;
      const height = 268;

      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(totalW, height);
      const ctx = renderer.getContext();

      const trebleStave = new Stave(16, 30, staveW);
      const bassStave = new Stave(16, 128, staveW);
      trebleStave.addClef('treble').setEndBarType(BarlineType.END);
      bassStave.addClef('bass').setEndBarType(BarlineType.END);
      trebleStave.setContext(ctx).draw();
      bassStave.setContext(ctx).draw();

      new StaveConnector(trebleStave, bassStave).setType('brace').setContext(ctx).draw();
      new StaveConnector(trebleStave, bassStave).setType('singleLeft').setContext(ctx).draw();
      new StaveConnector(trebleStave, bassStave).setType('boldDoubleRight').setContext(ctx).draw();

      const rhNotes = chord.voicings.map((v, idx) => {
        const sn = new StaveNote({
          clef: 'treble',
          keys: v.rhVexKeys,
          duration: '4',
          autoStem: true,
        });
        v.rhVexKeys.forEach((k, kIdx) => {
          const accMatch = /^[a-g](#{1,2}|b{1,2})\//i.exec(k);
          if (accMatch) {
            sn.addModifier(new Accidental(accMatch[1]), kIdx);
          }
        });
        const label = new Annotation(
          v.isTwoHandSplit ? (idx === 1 ? 'Voicing A' : 'Voicing B') : idx === 0 ? 'Root' : `Inv ${idx}`
        );
        label.setFont("'Inter Variable', sans-serif", 10.5, idx === selectedVoicingIdx ? 'bold' : 'normal');
        label.setVerticalJustification(Annotation.VerticalJustify.TOP);
        sn.addModifier(label);
        if (idx === selectedVoicingIdx && (handMode === 'both' || handMode === 'rh')) {
          sn.setStyle({ fillStyle: '#b45309', strokeStyle: '#b45309' });
          // Gardner Read Ch. 18 Ex. 18-27 (p. 316): R.H. chord fingerings stack vertically DOWN from 5 to 1 above staff
          const rhStack = [...v.rhFingers].reverse().join(' ');
          const fingAnn = new Annotation(rhStack);
          fingAnn.setFont("'JetBrains Mono Variable', Georgia, serif", 9.5, 'bold');
          fingAnn.setVerticalJustification(Annotation.VerticalJustify.TOP);
          sn.addModifier(fingAnn);
        } else if (handMode === 'lh') {
          sn.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
        }
        return sn;
      });

      const lhNotes = chord.voicings.map((v, idx) => {
        const sn = new StaveNote({
          clef: 'bass',
          keys: v.lhVexKeys,
          duration: '4',
          autoStem: true,
        });
        v.lhVexKeys.forEach((k, kIdx) => {
          const accMatch = /^[a-g](#{1,2}|b{1,2})\//i.exec(k);
          if (accMatch) {
            sn.addModifier(new Accidental(accMatch[1]), kIdx);
          }
        });
        if (idx === selectedVoicingIdx && (handMode === 'both' || handMode === 'lh')) {
          sn.setStyle({ fillStyle: '#1d4ed8', strokeStyle: '#1d4ed8' });
          // Gardner Read Ch. 18 Ex. 18-27 (p. 316): L.H. chord fingerings below bass read bottom-to-top (5→1)
          const lhStack = v.lhFingers.join(' ');
          const fingAnn = new Annotation(lhStack);
          fingAnn.setFont("'JetBrains Mono Variable', Georgia, serif", 9.5, 'bold');
          fingAnn.setVerticalJustification(Annotation.VerticalJustify.BOTTOM);
          sn.addModifier(fingAnn);
        } else if (handMode === 'rh') {
          sn.setStyle({ fillStyle: '#c8c4bc', strokeStyle: '#c8c4bc' });
        }
        return sn;
      });

      const rhVoice = new Voice({ numBeats: count, beatValue: 4 }).setStrict(false).addTickables(rhNotes);
      const lhVoice = new Voice({ numBeats: count, beatValue: 4 }).setStrict(false).addTickables(lhNotes);

      const availW = Math.max(180, staveW - (trebleStave.getNoteStartX() - 16) - 24);
      try {
        new Formatter().joinVoices([rhVoice]).joinVoices([lhVoice]).format([rhVoice, lhVoice], availW);
        rhVoice.draw(ctx, trebleStave);
        lhVoice.draw(ctx, bassStave);
      } catch {
        // Safe fallback
      }
    }, [chord, selectedVoicingIdx, handMode]);

    return (
      <div className="gallery-card w-full shrink-0 overflow-x-auto rounded-xl bg-white px-3 py-2 gallery-scroll">
        <div ref={hostRef} className="sheet-svg-smooth mx-auto min-w-fit" />
      </div>
    );
  }
);
ChordVoicingsStaff.displayName = 'ChordVoicingsStaff';

// ============================================================================
// 3. EXERCISE PREVIEW GRAND STAFF (Bar 1–2 with exact meter & fingerings!)
// ============================================================================

interface ExerciseGrandStaffProps {
  exercise: BookExerciseDef;
  vexKeySpec: string;
  steps: PracticeStep[];
  handMode: HandMode;
  activeStepIndex: number;
}

export const ExerciseGrandStaff: React.FC<ExerciseGrandStaffProps> = React.memo(
  ({ exercise, vexKeySpec, steps, handMode, activeStepIndex }) => {
    const notesPerBar = exercise.ascRhFingers.length;
    // Render the first 2 bars of the selected direction cleanly with exact time signature & all fingerings!
    const previewSteps = steps.slice(0, Math.min(steps.length, notesPerBar * 2));
    const beamGroup =
      exercise.timeSignature[1] === 8
        ? 3 // Compound 9/8 & 6/8 beam in dotted-quarter groups of 3 eighth notes!
        : exercise.timeSignature[0] === 5
          ? 1 // Exercise 1: 5/4 quarter notes (unbeamed)
          : 4; // 4/4 eighth notes in groups of 4

    return (
      <SequenceGrandStaff
        vexKeySpec={vexKeySpec}
        steps={previewSteps}
        handMode={handMode}
        activeStepIndex={activeStepIndex < previewSteps.length ? activeStepIndex : -1}
        beamGroupSize={beamGroup}
        timeSignature={exercise.timeSignature}
        showAllFingers={true}
      />
    );
  }
);
ExerciseGrandStaff.displayName = 'ExerciseGrandStaff';

// ============================================================================
// 4. COMPACT KEY SIGNATURE STAFF ICON (Book p. 3 Reference Table)
// ============================================================================

export const KeySignatureBadgeSvg: React.FC<{ vexKeySpec: string }> = React.memo(({ vexKeySpec }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';

    const renderer = new Renderer(host, Renderer.Backends.SVG);
    renderer.resize(132, 66);
    const ctx = renderer.getContext();
    ctx.scale(0.68, 0.68);
    const stave = new Stave(4, -6, 184);
    stave.addClef('treble').addKeySignature(vexKeySpec);
    stave.setContext(ctx).draw();
  }, [vexKeySpec]);

  return (
    <div
      ref={hostRef}
      className="inline-flex h-[46px] w-[134px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white px-1 ring-1 ring-inset ring-black/[0.06]"
    />
  );
});
KeySignatureBadgeSvg.displayName = 'KeySignatureBadgeSvg';
