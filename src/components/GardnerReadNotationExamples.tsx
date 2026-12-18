import React, { useEffect, useRef } from 'react';
import {
  Accidental,
  AlternatingTremolo,
  Annotation,
  Articulation,
  BarlineType,
  Beam,
  Curve,
  Formatter,
  Fraction,
  GraceNote,
  GraceNoteGroup,
  ModifierPosition,
  Ornament,
  Renderer,
  Stave,
  StaveConnector,
  StaveHairpin,
  StaveNote,
  StaveTie,
  Stroke,
  TextBracket,
  Tuplet,
  Voice,
} from 'vexflow';
import { ReadFigureId } from '../engine/GardnerReadManual';
import {
  drawSmuflDynamic,
  drawSmuflPedalBrackets,
} from '../engine/SmuflEngraver';

interface GardnerReadFigureProps {
  figureId: ReadFigureId;
  caption?: string;
}

function makeLabel(text: string, pos: 'top' | 'bottom' = 'top', bold = false): Annotation {
  const ann = new Annotation(text);
  ann.setFont('Plus Jakarta Sans, Georgia, serif', 10, bold ? 'bold' : 'normal');
  ann.setVerticalJustification(
    pos === 'top' ? Annotation.VerticalJustify.TOP : Annotation.VerticalJustify.BOTTOM
  );
  return ann;
}

/**
 * Renders live VexFlow 5 + Bravura SMuFL engraved musical illustrations for Gardner Read's
 * "Music Notation: A Manual of Modern Practice" on warm conservatory ivory paper (`#FAF8F5`).
 */
export const GardnerReadFigure: React.FC<GardnerReadFigureProps> = React.memo(
  ({ figureId, caption }) => {
    const hostRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      host.innerHTML = '';

      try {
        const renderer = new Renderer(host, Renderer.Backends.SVG);

        // 1. Clefs (Treble, Bass, Alto, Tenor on Middle C4) + Piano 8va Bracket
        if (figureId === 'clefs_octaves') {
          renderer.resize(760, 162);
          const ctx = renderer.getContext();
          const clefDefs: { clef: string; label: string; key: string }[] = [
            { clef: 'treble', label: 'Treble (G)', key: 'c/4' },
            { clef: 'bass', label: 'Bass (F)', key: 'c/4' },
            { clef: 'alto', label: 'Alto (C)', key: 'c/4' },
            { clef: 'tenor', label: 'Tenor (C)', key: 'c/4' },
          ];
          let x = 14;
          clefDefs.forEach((c) => {
            const st = new Stave(x, 42, 126);
            st.addClef(c.clef).setContext(ctx).draw();
            ctx.save();
            ctx.setFont('Plus Jakarta Sans, Georgia, serif', 11, 'bold');
            ctx.setFillStyle('#27272a');
            ctx.fillText(c.label, x + 36, 22);
            ctx.restore();
            const sn = new StaveNote({ clef: c.clef, keys: [c.key], duration: 'w' });
            sn.addModifier(makeLabel('Middle C4', 'bottom'));
            const v = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([sn]);
            new Formatter().joinVoices([v]).format([v], 62);
            v.draw(ctx, st);
            x += 126;
          });

          // 8va example bar on the right
          const st8 = new Stave(x + 12, 42, 224);
          st8.addClef('treble').setEndBarType(BarlineType.END).setContext(ctx).draw();
          const n8 = [
            new StaveNote({ clef: 'treble', keys: ['c/5'], duration: 'q', autoStem: true }),
            new StaveNote({ clef: 'treble', keys: ['e/5'], duration: 'q', autoStem: true }),
            new StaveNote({ clef: 'treble', keys: ['g/5'], duration: 'q', autoStem: true }),
            new StaveNote({ clef: 'treble', keys: ['c/6'], duration: 'q', autoStem: true }),
          ];
          const v8 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n8);
          new Formatter().joinVoices([v8]).format([v8], 160);
          v8.draw(ctx, st8);
          const br = new TextBracket({
            start: n8[0],
            stop: n8[3],
            text: '8',
            superscript: 'va',
            position: TextBracket.Position.TOP,
          });
          br.setDashed(true, [4, 4]);
          br.setContext(ctx).draw();
          return;
        }

        // 2. Note-heads, Middle-Line Stem Direction & Chord Seconds (Read Ex. 5-18/19 p. 71)
        if (figureId === 'stems_seconds') {
          renderer.resize(740, 144);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 32, 336);
          st1.addClef('treble').setContext(ctx).draw();
          const notes1 = [
            new StaveNote({ clef: 'treble', keys: ['a/4'], duration: 'q', stemDirection: 1 }).addModifier(
              makeLabel('Below: Up', 'bottom')
            ),
            new StaveNote({ clef: 'treble', keys: ['b/4'], duration: 'q', stemDirection: -1 }).addModifier(
              makeLabel('Line 3: Down', 'top')
            ),
            new StaveNote({ clef: 'treble', keys: ['f/4', 'a/4', 'e/5'], duration: 'q', stemDirection: -1 }).addModifier(
              makeLabel('Furthest wins', 'top')
            ),
            new StaveNote({ clef: 'treble', keys: ['d/4', 'a/4', 'c/5'], duration: 'q', stemDirection: 1 }).addModifier(
              makeLabel('D4 wins (Up)', 'bottom')
            ),
          ];
          const v1 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(notes1);
          new Formatter().joinVoices([v1]).format([v1], 260);
          v1.draw(ctx, st1);

          const st2 = new Stave(352, 32, 368);
          st2.setEndBarType(BarlineType.END).setContext(ctx).draw();
          const notes2 = [
            new StaveNote({ clef: 'treble', keys: ['f/4', 'g/4'], duration: 'h', stemDirection: 1 }).addModifier(
              makeLabel('2nd: High→Right', 'top', true)
            ),
            new StaveNote({ clef: 'treble', keys: ['b/4', 'c/5'], duration: 'h', stemDirection: -1 }).addModifier(
              makeLabel('2nd (Down stem)', 'bottom')
            ),
            new StaveNote({ clef: 'treble', keys: ['c/4', 'd/4', 'g/4'], duration: 'h', stemDirection: 1 }).addModifier(
              makeLabel('Chord + 2nd', 'top')
            ),
            new StaveNote({ clef: 'treble', keys: ['g/4', 'b/4', 'c/5'], duration: 'h', stemDirection: -1 }).addModifier(
              makeLabel('Down-stem 2nd', 'bottom')
            ),
          ];
          const v2 = new Voice({ numBeats: 8, beatValue: 4 }).setStrict(false).addTickables(notes2);
          new Formatter().joinVoices([v2]).format([v2], 320);
          v2.draw(ctx, st2);
          return;
        }

        // 3. Beaming Exposes Meter: 3/4 (2+2+2) vs 6/8 (3+3) (Read Ex. 6-3 p. 81 & Ex. 6-20 p. 87)
        if (figureId === 'beaming_meters') {
          renderer.resize(740, 146);
          const ctx = renderer.getContext();

          const st34 = new Stave(16, 34, 340);
          st34.addClef('treble').addTimeSignature('3/4').setContext(ctx).draw();
          const n34 = ['g/4', 'e/4', 'a/4', 'f/4', 'b/4', 'g/4'].map(
            (k, idx) => {
              const sn = new StaveNote({ clef: 'treble', keys: [k], duration: '8', autoStem: true });
              if (idx === 0) sn.addModifier(makeLabel('3/4 = 2 + 2 + 2 (Simple Triple)', 'top', true));
              return sn;
            }
          );
          const v34 = new Voice({ numBeats: 3, beatValue: 4 }).setStrict(false).addTickables(n34);
          const b34 = Beam.generateBeams(n34, { groups: [new Fraction(2, 8)] });
          new Formatter().joinVoices([v34]).format([v34], 240);
          v34.draw(ctx, st34);
          b34.forEach((b) => b.setContext(ctx).draw());

          const st68 = new Stave(368, 34, 352);
          st68.addClef('treble').addTimeSignature('6/8').setEndBarType(BarlineType.END).setContext(ctx).draw();
          const n68 = ['c/5', 'g/4', 'e/4', 'a/4', 'f/4', 'd/4'].map(
            (k, idx) => {
              const sn = new StaveNote({ clef: 'treble', keys: [k], duration: '8', autoStem: true });
              if (idx === 0) sn.addModifier(makeLabel('6/8 = 3 + 3 (Compound Duple)', 'top', true));
              return sn;
            }
          );
          const v68 = new Voice({ numBeats: 6, beatValue: 8 }).setStrict(false).addTickables(n68);
          const b68 = Beam.generateBeams(n68, { groups: [new Fraction(3, 8)] });
          new Formatter().joinVoices([v68]).format([v68], 252);
          v68.draw(ctx, st68);
          b68.forEach((b) => b.setContext(ctx).draw());
          return;
        }

        // 4. Ties & Dots: Whole-Note Tie Direction (Ex. 8-4) + Weak-Beat Dotting Split in 4/4 (Ex. 8-23)
        if (figureId === 'ties_dots') {
          renderer.resize(750, 148);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 34, 152);
          st1.addClef('treble').setContext(ctx).draw();
          const wLow1 = new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'w' }).addModifier(
            makeLabel('Below L3 → Down', 'top')
          );
          const v1 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([wLow1]);
          new Formatter().joinVoices([v1]).format([v1], 88);
          v1.draw(ctx, st1);

          const st2 = new Stave(168, 34, 110);
          st2.setContext(ctx).draw();
          const wLow2 = new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'w' });
          const v2 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([wLow2]);
          new Formatter().joinVoices([v2]).format([v2], 70);
          v2.draw(ctx, st2);
          new StaveTie({ firstNote: wLow1, lastNote: wLow2 }).setDirection(1).setContext(ctx).draw();

          const st3 = new Stave(278, 34, 110);
          st3.setContext(ctx).draw();
          const wHi1 = new StaveNote({ clef: 'treble', keys: ['d/5'], duration: 'w' }).addModifier(
            makeLabel('Above L3 → Up', 'bottom')
          );
          const v3 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([wHi1]);
          new Formatter().joinVoices([v3]).format([v3], 70);
          v3.draw(ctx, st3);

          const st4 = new Stave(388, 34, 108);
          st4.setEndBarType(BarlineType.DOUBLE).setContext(ctx).draw();
          const wHi2 = new StaveNote({ clef: 'treble', keys: ['d/5'], duration: 'w' });
          const v4 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([wHi2]);
          new Formatter().joinVoices([v4]).format([v4], 70);
          v4.draw(ctx, st4);
          new StaveTie({ firstNote: wHi1, lastNote: wHi2 }).setDirection(-1).setContext(ctx).draw();

          // Correct Beat-3 Split in 4/4 (Read Ex. 8-23 p. 118)
          const st5 = new Stave(506, 34, 228);
          st5.addTimeSignature('4/4').setEndBarType(BarlineType.END).setContext(ctx).draw();
          const n5 = [
            new StaveNote({ clef: 'treble', keys: ['c/4'], duration: 'q', stemDirection: 1 }),
            new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'q', stemDirection: 1 }).addModifier(
              makeLabel('Show Beat 3!', 'top', true)
            ),
            new StaveNote({ clef: 'treble', keys: ['e/4'], duration: '8', stemDirection: 1 }),
            new StaveNote({ clef: 'treble', keys: ['f/4'], duration: '8', stemDirection: 1 }),
            new StaveNote({ clef: 'treble', keys: ['g/4'], duration: '8', stemDirection: 1 }),
            new StaveNote({ clef: 'treble', keys: ['a/4'], duration: '8', stemDirection: 1 }),
          ];
          const v5 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n5);
          const b5 = Beam.generateBeams(n5.slice(2), { groups: [new Fraction(4, 8)] });
          new Formatter().joinVoices([v5]).format([v5], 168);
          v5.draw(ctx, st5);
          b5.forEach((b) => b.setContext(ctx).draw());
          new StaveTie({ firstNote: n5[1], lastNote: n5[2] }).setDirection(1).setContext(ctx).draw();
          return;
        }

        // 5. Cross-Bar Tied Accidental + Cautionary (♮) (Ex. 9-14/15) + Chord Staggering (Ex. 9-19)
        if (figureId === 'accidentals_caution') {
          renderer.resize(740, 162);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 38, 220);
          st1.addClef('treble').addTimeSignature('4/4').setContext(ctx).draw();
          const n1 = [
            new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'h', stemDirection: 1 }),
            new StaveNote({ clef: 'treble', keys: ['f#/4'], duration: 'h', stemDirection: 1 })
              .addModifier(new Accidental('#'), 0)
              .addModifier(makeLabel('Tied F♯', 'top', true)),
          ];
          const v1 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n1);
          new Formatter().joinVoices([v1]).format([v1], 136);
          v1.draw(ctx, st1);

          const st2 = new Stave(236, 38, 250);
          st2.setContext(ctx).draw();
          const n2 = [
            new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'q', stemDirection: 1 }).addModifier(
              makeLabel('No dup ♯', 'bottom')
            ),
            new StaveNote({ clef: 'treble', keys: ['f/4'], duration: 'q', stemDirection: 1 })
              .addModifier(new Accidental('n').setAsCautionary(), 0)
              .addModifier(makeLabel('Cautionary (♮)', 'top', true)),
            new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'h', stemDirection: 1 }),
          ];
          const v2 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n2);
          new Formatter().joinVoices([v2]).format([v2], 210);
          v2.draw(ctx, st2);
          new StaveTie({ firstNote: n1[1], lastNote: n2[0] }).setDirection(1).setContext(ctx).draw();

          const st3 = new Stave(486, 38, 236);
          st3.setEndBarType(BarlineType.END).setContext(ctx).draw();
          const ch1 = new StaveNote({ clef: 'treble', keys: ['f#/4', 'a#/4', 'c#/5'], duration: 'h', autoStem: true })
            .addModifier(new Accidental('#'), 0)
            .addModifier(new Accidental('#'), 1)
            .addModifier(new Accidental('#'), 2)
            .addModifier(makeLabel('2nd–6th: Diagonal', 'top', true));
          const ch2 = new StaveNote({ clef: 'treble', keys: ['f#/4', 'e#/5'], duration: 'h', autoStem: true })
            .addModifier(new Accidental('#'), 0)
            .addModifier(new Accidental('#'), 1);
          const v3 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([ch1, ch2]);
          new Formatter().joinVoices([v3]).format([v3], 185);
          v3.draw(ctx, st3);
          ctx.save();
          ctx.setFont('Plus Jakarta Sans, Georgia, serif', 10, 'bold');
          ctx.setFillStyle('#27272a');
          ctx.fillText('7th+: Vertical', ch2.getAbsoluteX() - 30, 26);
          ctx.restore();
          return;
        }

        // 6. Tuplets (Triplet 3:2, Quintuplet 5:4, Quarter-Note Triplet with Bracket)
        if (figureId === 'tuplets_polyrhythm') {
          renderer.resize(740, 150);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 36, 380);
          st1.addClef('treble').addTimeSignature('4/4').setContext(ctx).draw();
          const trip = ['c/4', 'e/4', 'g/4'].map(
            (k) => new StaveNote({ clef: 'treble', keys: [k], duration: '8', stemDirection: 1 })
          );
          const quint = ['c/5', 'b/4', 'a/4', 'g/4', 'f/4'].map(
            (k) => new StaveNote({ clef: 'treble', keys: [k], duration: '16', stemDirection: -1 })
          );
          const endHalf = new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'h', stemDirection: 1 });
          const n1 = [...trip, ...quint, endHalf];
          const v1 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n1);
          const bTrip = new Beam(trip);
          const bQuint = new Beam(quint);
          const t3 = new Tuplet(trip, { numNotes: 3, notesOccupied: 2, bracketed: false });
          const t5 = new Tuplet(quint, { numNotes: 5, notesOccupied: 4, bracketed: false });
          new Formatter().joinVoices([v1]).format([v1], 295);
          v1.draw(ctx, st1);
          bTrip.setContext(ctx).draw();
          bQuint.setContext(ctx).draw();
          t3.setContext(ctx).draw();
          t5.setContext(ctx).draw();

          const st2 = new Stave(396, 36, 326);
          st2.setEndBarType(BarlineType.END).setContext(ctx).draw();
          const qTrip = ['g/4', 'a/4', 'b/4'].map(
            (k, idx) => {
              const sn = new StaveNote({ clef: 'treble', keys: [k], duration: 'q', stemDirection: 1 });
              if (idx === 1) sn.addModifier(makeLabel('Unbeamed → Bracket Required', 'bottom'));
              return sn;
            }
          );
          const hEnd = new StaveNote({ clef: 'treble', keys: ['c/5'], duration: 'h', stemDirection: -1 });
          const v2 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([...qTrip, hEnd]);
          const tQ = new Tuplet(qTrip, { numNotes: 3, notesOccupied: 2, bracketed: true });
          new Formatter().joinVoices([v2]).format([v2], 270);
          v2.draw(ctx, st2);
          tQ.setContext(ctx).draw();
          return;
        }

        // 7. Ornaments, Classical Fingered Tremolo & Up/Down Arpeggios (Ch. 13)
        if (figureId === 'ornaments_tremolo') {
          renderer.resize(750, 152);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 38, 396);
          st1.addClef('treble').setContext(ctx).draw();
          const graceMain = new StaveNote({ clef: 'treble', keys: ['c/5'], duration: 'q', autoStem: true });
          graceMain.addModifier(
            new GraceNoteGroup([new GraceNote({ keys: ['b/4'], duration: '8', slash: true })], true)
          );
          graceMain.addModifier(makeLabel('Acciaccatura', 'bottom'));

          const trNote = new StaveNote({ clef: 'treble', keys: ['d/5'], duration: 'q', autoStem: true })
            .addModifier(new Ornament('tr'))
            .addModifier(makeLabel('Trill', 'bottom'));

          const mordNote = new StaveNote({ clef: 'treble', keys: ['e/5'], duration: 'q', autoStem: true })
            .addModifier(new Ornament('mordent_inverted'))
            .addModifier(makeLabel('Mordent', 'bottom'));

          const turnNote = new StaveNote({ clef: 'treble', keys: ['c/5'], duration: 'q', autoStem: true })
            .addModifier(new Ornament('turn'))
            .addModifier(makeLabel('Turn', 'bottom'));

          const v1 = new Voice({ numBeats: 4, beatValue: 4 })
            .setStrict(false)
            .addTickables([graceMain, trNote, mordNote, turnNote]);
          new Formatter().joinVoices([v1]).format([v1], 320);
          v1.draw(ctx, st1);

          // Bar 2: Classical Alternating Tremolo + Up & Down Arpeggios
          const st2 = new Stave(412, 38, 322);
          st2.setEndBarType(BarlineType.END).setContext(ctx).draw();
          const tremA = new StaveNote(
            AlternatingTremolo.endpoint({ clef: 'treble', keys: ['c/4'], duration: '2', stemDirection: 1 }, 2)
          ).addModifier(makeLabel('Tremolo', 'bottom'));
          const tremB = new StaveNote(
            AlternatingTremolo.endpoint({ clef: 'treble', keys: ['g/4'], duration: '2', stemDirection: 1 }, 2)
          );
          const arpUp = new StaveNote({ clef: 'treble', keys: ['c/4', 'e/4', 'g/4', 'c/5'], duration: 'q', autoStem: true })
            .addModifier(new Stroke(Stroke.Type.ROLL_UP))
            .addModifier(makeLabel('Arp ↑', 'bottom'));
          const arpDn = new StaveNote({ clef: 'treble', keys: ['c/4', 'e/4', 'g/4', 'c/5'], duration: 'q', autoStem: true })
            .addModifier(new Stroke(Stroke.Type.ROLL_DOWN))
            .addModifier(makeLabel('Arp ↓', 'bottom'));

          const v2 = new Voice({ numBeats: 4, beatValue: 4 })
            .setStrict(false)
            .addTickables([tremA, tremB, arpUp, arpDn]);
          new Formatter().joinVoices([v2]).format([v2], 270);
          v2.draw(ctx, st2);
          new AlternatingTremolo(tremA, tremB, 2).setContext(ctx).draw();
          return;
        }

        // 8. Dynamics (Bravura SMuFL), Combined Accents (Ex. 15-5) & Slur Outside Staccato (Ex. 15-23)
        if (figureId === 'dynamics_articulations') {
          renderer.resize(750, 178);
          const ctx = renderer.getContext();

          const st1 = new Stave(16, 40, 368);
          st1.addClef('treble').setContext(ctx).draw();
          const n1 = [
            new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'q', stemDirection: 1 })
              .addModifier(new Articulation('a.').setPosition(ModifierPosition.BELOW))
              .addModifier(new Articulation('a^').setPosition(ModifierPosition.ABOVE))
              .addModifier(makeLabel('Marcato+Stacc', 'top')),
            new StaveNote({ clef: 'treble', keys: ['g/4'], duration: 'q', stemDirection: 1 })
              .addModifier(new Articulation('a-').setPosition(ModifierPosition.BELOW))
              .addModifier(new Articulation('a>').setPosition(ModifierPosition.BELOW)),
            new StaveNote({ clef: 'treble', keys: ['a/4'], duration: 'q', stemDirection: 1 })
              .addModifier(new Articulation('a.').setPosition(ModifierPosition.BELOW))
              .addModifier(new Articulation('a-').setPosition(ModifierPosition.BELOW)),
            new StaveNote({ clef: 'treble', keys: ['c/5'], duration: 'q', stemDirection: -1 })
              .addModifier(new Articulation('a@a').setPosition(ModifierPosition.ABOVE)),
          ];
          const v1 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(n1);
          new Formatter().joinVoices([v1]).format([v1], 290);
          v1.draw(ctx, st1);

          // Bravura dynamics + crescendo hairpin cleanly below staff 1
          drawSmuflDynamic(ctx, 'pp', n1[0].getAbsoluteX() - 4, 158, 26);
          drawSmuflDynamic(ctx, 'sfz', n1[3].getAbsoluteX() - 6, 158, 26);
          const hp = new StaveHairpin({ firstNote: n1[0], lastNote: n1[2] }, StaveHairpin.type.CRESC);
          hp.setContext(ctx).setPosition(ModifierPosition.BELOW);
          hp.setLayoutBaseline(152, 26, -6);
          hp.setRenderOptions({ height: 9, yShift: 0, leftShiftPx: 0, rightShiftPx: 0 });
          hp.draw();

          // Bar 2: Slur arching cleanly OUTSIDE staccato dots (Read Ex. 15-23, p. 270!)
          const st2 = new Stave(384, 40, 348);
          st2.setEndBarType(BarlineType.END).setContext(ctx).draw();
          const n2 = ['c/5', 'b/4', 'a/4', 'g/4'].map((k) => {
            const sn = new StaveNote({ clef: 'treble', keys: [k], duration: '8', stemDirection: -1 });
            sn.addModifier(new Articulation('a.').setPosition(ModifierPosition.ABOVE));
            return sn;
          });
          const endHalf = new StaveNote({ clef: 'treble', keys: ['e/4'], duration: 'h', stemDirection: 1 });
          const all2 = [...n2, endHalf];
          const v2 = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(all2);
          const b2 = new Beam(n2);
          new Formatter().joinVoices([v2]).format([v2], 295);
          v2.draw(ctx, st2);
          b2.setContext(ctx).draw();
          drawSmuflDynamic(ctx, 'fp', endHalf.getAbsoluteX() - 4, 158, 26);
          new Curve(n2[0], n2[3], {
            thickness: 1.8,
            yShift: 18,
            openingDirection: 'down',
            cps: [
              { x: 0, y: 18 },
              { x: 0, y: 18 },
            ],
          })
            .setContext(ctx)
            .draw();
          ctx.save();
          ctx.setFont('Plus Jakarta Sans, Georgia, serif', 10.5, 'bold');
          ctx.setFillStyle('#27272a');
          ctx.fillText('Slur OUTSIDE dots (Portato)', n2[0].getAbsoluteX() - 4, 24);
          ctx.restore();
          return;
        }

        // 9. Keyboard Notation Masterclass: Grand Staff + Ex. 18-27 Vertical Fingerings + Half-Pedal Notch!
        if (figureId === 'keyboard_voicing_pedal') {
          renderer.resize(740, 316);
          const ctx = renderer.getContext();

          const tr = new Stave(24, 38, 690);
          const bs = new Stave(24, 150, 690);
          tr.addClef('treble').addTimeSignature('4/4').setEndBarType(BarlineType.END).setContext(ctx).draw();
          bs.addClef('bass').addTimeSignature('4/4').setEndBarType(BarlineType.END).setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('brace').setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('singleLeft').setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('boldDoubleRight').setContext(ctx).draw();

          const rhChords: { keys: string[]; fingers: string[] }[] = [
            { keys: ['c/4', 'e/4', 'g/4'], fingers: ['5', '3', '1'] },
            { keys: ['c/4', 'e/4', 'a/4'], fingers: ['5', '2', '1'] },
            { keys: ['a/3', 'c/4', 'f/4'], fingers: ['5', '2', '1'] },
            { keys: ['b/3', 'd/4', 'g/4'], fingers: ['5', '2', '1'] },
          ];
          const lhChords: { keys: string[]; fingers: string[] }[] = [
            { keys: ['c/3', 'g/3'], fingers: ['1', '5'] },
            { keys: ['a/2', 'e/3'], fingers: ['1', '5'] },
            { keys: ['f/2', 'c/3'], fingers: ['1', '5'] },
            { keys: ['g/2', 'd/3'], fingers: ['1', '5'] },
          ];

          const rhNotes = rhChords.map((c) => {
            const sn = new StaveNote({ clef: 'treble', keys: c.keys, duration: 'q', stemDirection: 1 });
            // Gardner Read Ex. 18-27: R.H. chord fingerings read DOWN 5→1 above Treble!
            c.fingers.slice().reverse().forEach((f) => {
              const a = new Annotation(f);
              a.setFont('JetBrains Mono, Georgia, serif', 9.5, 'bold');
              a.setVerticalJustification(Annotation.VerticalJustify.TOP);
              sn.addModifier(a);
            });
            return sn;
          });
          const lhNotes = lhChords.map((c) => {
            const sn = new StaveNote({ clef: 'bass', keys: c.keys, duration: 'q', stemDirection: -1 });
            // Gardner Read Ex. 18-27: L.H. chord fingerings below Bass read UP 5→1 (1 closest to staff, 5 lowest)
            c.fingers.forEach((f) => {
              const a = new Annotation(f);
              a.setFont('JetBrains Mono, Georgia, serif', 9.5, 'bold');
              a.setVerticalJustification(Annotation.VerticalJustify.BOTTOM);
              sn.addModifier(a);
            });
            return sn;
          });

          const vRh = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(rhNotes);
          const vLh = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables(lhNotes);
          new Formatter().joinVoices([vRh]).joinVoices([vLh]).format([vRh, vLh], 560);
          vRh.draw(ctx, tr);
          vLh.draw(ctx, bs);

          // Center Bravura `mf` cleanly in the inner Grand Staff channel (strictly clear of C4 above & G3 below!)
          const midChannelY = Math.round((tr.getYForLine(4) + bs.getYForLine(0)) * 0.5) + 9;
          drawSmuflDynamic(ctx, 'mf', rhNotes[0].getAbsoluteX() - 4, midChannelY, 26);
          // Authentic Bravura Ped. ───∧───∧───┘ strictly BELOW all L.H. vertical chord fingerings (Read Ex. 18-31!)
          drawSmuflPedalBrackets(
            ctx,
            [
              { pressX: lhNotes[0].getAbsoluteX(), releaseX: lhNotes[1].getAbsoluteX() - 6 },
              { pressX: lhNotes[1].getAbsoluteX() + 2, releaseX: lhNotes[2].getAbsoluteX() - 6 },
              { pressX: lhNotes[2].getAbsoluteX() + 2, releaseX: lhNotes[3].getAbsoluteX() + 48 },
            ],
            298
          );
          return;
        }

        // 10. Modern Piano Innovations: Silent Diamond Harmonics (Ex. 18-32) + Tone Cluster (Ex. 18-33)
        if (figureId === 'piano_clusters_harmonics') {
          renderer.resize(740, 232);
          const ctx = renderer.getContext();

          const tr = new Stave(24, 30, 690);
          const bs = new Stave(24, 122, 690);
          tr.addClef('treble').setEndBarType(BarlineType.END).setContext(ctx).draw();
          bs.addClef('bass').setEndBarType(BarlineType.END).setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('brace').setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('singleLeft').setContext(ctx).draw();
          new StaveConnector(tr, bs).setType('boldDoubleRight').setContext(ctx).draw();

          const rhSilent = new StaveNote({
            clef: 'treble',
            keys: ['c/4/d2', 'e/4/d2', 'g/4/d2'],
            duration: 'h',
            stemDirection: 1,
          }).addModifier(makeLabel('Diamond = Silently depressed (Harmonics)', 'top', true));
          const rhCluster = new StaveNote({
            clef: 'treble',
            keys: ['c/4', 'd/4', 'e/4', 'f/4', 'g/4'],
            duration: 'h',
            stemDirection: 1,
          }).addModifier(makeLabel('White-key Tone Cluster (Cowell)', 'top', true));

          const lhStrike = new StaveNote({
            clef: 'bass',
            keys: ['c/2'],
            duration: 'q',
            stemDirection: 1,
          })
            .addModifier(new Articulation('a^').setPosition(ModifierPosition.ABOVE))
            .addModifier(makeLabel('Strike low C2', 'bottom'));
          const lhRest1 = new StaveNote({ clef: 'bass', keys: ['d/3'], duration: 'qr' });
          const lhBassCluster = new StaveNote({
            clef: 'bass',
            keys: ['c/3', 'd/3', 'e/3', 'f/3'],
            duration: 'h',
            stemDirection: -1,
          }).addModifier(makeLabel('Cluster chord', 'bottom'));

          const vRh = new Voice({ numBeats: 4, beatValue: 4 }).setStrict(false).addTickables([rhSilent, rhCluster]);
          const vLh = new Voice({ numBeats: 4, beatValue: 4 })
            .setStrict(false)
            .addTickables([lhStrike, lhRest1, lhBassCluster]);
          new Formatter().joinVoices([vRh]).joinVoices([vLh]).format([vRh, vLh], 560);
          vRh.draw(ctx, tr);
          vLh.draw(ctx, bs);
          drawSmuflDynamic(ctx, 'sfz', lhStrike.getAbsoluteX() - 4, 114, 24);
        }
      } catch {
        // Safe fallback
      }
    }, [figureId]);

    return (
      <div className="gallery-card w-full shrink-0 overflow-hidden rounded-xl">
        <div className="gallery-scroll w-full overflow-x-auto bg-white px-4 py-3">
          <div ref={hostRef} className="sheet-svg-smooth mx-auto min-w-fit" />
        </div>
        {caption && (
          <div className="border-t border-black/[0.06] bg-[#F6F5F1] px-4 py-2.5 text-[12.5px] leading-relaxed text-[#52514D]">
            {caption}
          </div>
        )}
      </div>
    );
  }
);
GardnerReadFigure.displayName = 'GardnerReadFigure';
