/**
 * Gardner Read — "Music Notation: A Manual of Modern Practice" (2nd Edition)
 * Complete structured conservatory curriculum covering Parts I–IV (Chapters 1–26, pp. 1–473),
 * with exact Example & page citations, engraving rules, reference tables, and playable audio demos.
 */

export type ReadFigureId =
  | 'clefs_octaves'
  | 'stems_seconds'
  | 'beaming_meters'
  | 'ties_dots'
  | 'accidentals_caution'
  | 'tuplets_polyrhythm'
  | 'ornaments_tremolo'
  | 'dynamics_articulations'
  | 'keyboard_voicing_pedal'
  | 'piano_clusters_harmonics';

export interface ReadRuleCard {
  title: string;
  citation: string;
  rule: string;
  doExample?: string;
  dontExample?: string;
}

export interface ReadReferenceTable {
  title: string;
  citation: string;
  headers: string[];
  rows: string[][];
}

export interface ReadAudioStep {
  midi: number[];
  durationMs: number;
}

export interface ReadLesson {
  id: string;
  moduleId: string;
  chaptersLabel: string;
  pageRange: string;
  title: string;
  subtitle: string;
  summary: string;
  figureId?: ReadFigureId;
  figureCaption?: string;
  audioLabel?: string;
  audioDemo?: ReadAudioStep[];
  rules: ReadRuleCard[];
  table?: ReadReferenceTable;
  piamidAppliedNote?: string;
}

export interface ReadCurriculumModule {
  id: string;
  partLabel: string;
  title: string;
  chaptersRange: string;
  pagesRange: string;
  lessons: ReadLesson[];
}

export const GARDNER_READ_MODULES: ReadCurriculumModule[] = [
  // =========================================================================
  // MODULE 1: ARCHITECTURE OF THE STAFF, CLEFS & REGISTER (Part I + Ch. 1–4)
  // =========================================================================
  {
    id: 'staff-pitch',
    partLabel: 'Part I & II',
    title: 'Staves, Clefs & Registers',
    chaptersRange: 'History · Ch. 1–4',
    pagesRange: 'pp. 1–62',
    lessons: [
      {
        id: 'staves-braces-systems',
        moduleId: 'staff-pitch',
        chaptersLabel: 'Part I · Ch. 1–2',
        pageRange: 'pp. 1–42',
        title: 'Staves, Braces & Systems',
        subtitle: 'From Medieval neumes to modern Grand Staff geometry and system connectors',
        summary:
          'Modern orthochronic notation evolved from 9th-century Gregorian neumes (virga, punctum, podatus, clivis) through Guido of Arezzo’s four-line staff and mensural notation into today’s five-line staff. In keyboard scores, two staves are unified by a curved brace preceding an unbroken left barline.',
        rules: [
          {
            title: 'Keyboard Brace vs Ensemble Bracket',
            citation: 'Read Ch. 2, pp. 35–38',
            rule: 'A curved brace ({) strictly binds the multiple staves played by a single performer (piano, harp, celesta, organ manuals). A square bracket ([) groups separate orchestral or choir instruments of the same family.',
            doExample: 'Piano: curved brace + unbroken barlines through both staves',
            dontExample: 'Do not break piano barlines between Treble and Bass staves',
          },
          {
            title: 'Grand Staff Spacing & System Layout',
            citation: 'Read Ch. 2 & Ch. 18, pp. 36, 301',
            rule: 'Leave enough inner space between Treble and Bass staves for middle-C ledger lines, inner voices, dynamics, and hairpins without creating a gaping white void. A printed piano page averages 4–5 systems.',
            doExample: 'Consistent inner spacing (~84px) with dynamics centered cleanly between staves',
            dontExample: 'Cramping staves so ledger lines crash into dynamics, or spreading them too far apart',
          },
          {
            title: 'Short Cue & Small Staves',
            citation: 'Read Ch. 1, pp. 29–33',
            rule: 'Ossia staves (smaller 65–75% staff printed above the main staff) show alternate passages or realized ornaments without disturbing the primary rhythm.',
          },
        ],
        table: {
          title: 'Historical Foundations — Medieval Neumes to Modern Staff',
          citation: 'Read Part I, Table of Neumes p. 8 & p. 15',
          headers: ['Neume / Era', 'Literal Meaning', 'Melodic Contour / Role'],
          rows: [
            ['Punctum / Virga', 'Dot / Rod', 'Single low tone (punctum) vs single higher tone (virga)'],
            ['Podatus (Pes)', 'Foot', 'Two ascending tones stacked vertically (lower first)'],
            ['Clivis (Flexa)', 'Bend', 'Two descending tones joined in one stroke'],
            ['Torculus / Porrectus', 'Twist / Stretch', '3-note contour: low–high–low (torculus) vs high–low–high (porrectus)'],
            ['Climacus', 'Ladder', 'Virga followed by 2+ descending diamond notes'],
            ['Guidonian Staff (c. 1025)', 'Four-line staff + C/F clefs', 'Fixed exact pitch height for the first time in Western history'],
          ],
        },
      },
      {
        id: 'clefs-ledger-octaves',
        moduleId: 'staff-pitch',
        chaptersLabel: 'Ch. 3–4',
        pageRange: 'pp. 43–62',
        title: 'Clefs, Ledger Lines & Octave Signs',
        subtitle: 'Middle C across all modern clefs, ledger-line thresholds, 8va / 8vb / 15ma & loco',
        summary:
          'Clefs anchor a single reference pitch (G4, F3, or C4) on one staff line. When notes rise or fall beyond 3–4 ledger lines in piano music, octave signs (8va, 8va bassa, 15ma) preserve sight-reading clarity—yet isolated single notes are often clearer on ledger lines than inside a 1-note bracket.',
        figureId: 'clefs_octaves',
        figureCaption:
          'Middle C (C4) written in Treble, Bass, Alto, and Tenor clefs, followed by a Piano 8va octave bracket (Read Ex. 3-4 & Ex. 4-2).',
        audioLabel: 'Hear Middle C & Octave Shifts',
        audioDemo: [
          { midi: [60], durationMs: 420 },
          { midi: [72], durationMs: 360 },
          { midi: [84], durationMs: 360 },
          { midi: [88], durationMs: 360 },
          { midi: [91], durationMs: 520 },
          { midi: [36], durationMs: 520 },
        ],
        rules: [
          {
            title: '15ma — Never "16ma"!',
            citation: 'Read Ch. 3 Ex. 3-4, p. 46',
            rule: 'Two octaves above written pitch is 15ma (quindicesima), never 16ma, because the 8th note of the first octave is also the 1st note of the second octave (8 + 8 − 1 = 15).',
            doExample: '15ma - - - ┐ above Treble staff for extreme upper piano register',
            dontExample: 'Writing 16ma or placing 8va beneath Treble clef',
          },
          {
            title: 'Piano Octave Sign Boundaries',
            citation: 'Read Ch. 3 & Ch. 18, pp. 45–48, 302',
            rule: 'On piano: 8va and 15ma belong ONLY above the Treble staff; 8va bassa (8vb) belongs ONLY beneath the Bass staff. Terminate the dashed line with a short vertical hook pointing toward the staff (or write loco).',
          },
          {
            title: 'Ledger Lines vs Mid-Bar Clef Change',
            citation: 'Read Ch. 3–4, pp. 43–45, 58–60',
            rule: 'Use ledger lines freely up to 3–4 lines above/below a staff; switch to a treble clef in the L.H. (or bass clef in R.H.) for sustained passages in the middle register rather than stacking 5+ interior ledger lines.',
          },
        ],
        table: {
          title: 'Table of Register Symbols (Acoustical Society Standard & Helmholtz)',
          citation: 'Read Ch. 3 Ex. 3-1, p. 44',
          headers: ['Octave Name', 'Scientific (ASA)', 'Helmholtz', 'Organ Pitch', 'MIDI Range'],
          rows: [
            ['Sub-contra Octave', 'A0 – B0', 'A₂ – B₂', '32-foot', '21 – 23'],
            ['Contra Octave', 'C1 – B1', 'C₁ – B₁', '16-foot', '24 – 35'],
            ['Great Octave', 'C2 – B2', 'C – B', '8-foot', '36 – 47'],
            ['Small Octave', 'C3 – B3', 'c – b', '4-foot', '48 – 59'],
            ['One-line (Middle C)', 'C4 – B4', 'c′ – b′', '2-foot', '60 – 71'],
            ['Two-line Octave', 'C5 – B5', 'c″ – b″', '1-foot', '72 – 83'],
            ['Three-line Octave', 'C6 – B6', 'c‴ – b‴', '½-foot', '84 – 95'],
            ['Four- / Five-line', 'C7 – C8', 'c⁴ – c⁵', '¼-foot', '96 – 108'],
          ],
        },
        piamidAppliedNote:
          'PiaMid automatically applies 8va above Treble, 8vb below Bass (with carry-note hysteresis so ties never snap mid-note), and Treble clef transitions for high L.H. passages.',
      },
    ],
  },

  // =========================================================================
  // MODULE 2: NOTE-HEADS, STEMS, BEAMS & RESTS (Part II Ch. 5–7)
  // =========================================================================
  {
    id: 'stems-beams-rests',
    partLabel: 'Part II',
    title: 'Stems, Beams & Rests',
    chaptersRange: 'Ch. 5–7',
    pagesRange: 'pp. 63–109',
    lessons: [
      {
        id: 'noteheads-stems-seconds',
        moduleId: 'stems-beams-rests',
        chaptersLabel: 'Ch. 5',
        pageRange: 'pp. 63–78',
        title: 'Note-heads, Stems & Chord Seconds',
        subtitle: 'Middle-line stem rules, chord balance, double-stemmed unisons & 2nd-interval offsets',
        summary:
          'Clear stemming makes voice-leading instantly legible. Standard stem length is one octave (3.5 staff spaces). Single notes above the middle line stem down, below stem up, and on the middle line stem down unless context favors up.',
        figureId: 'stems_seconds',
        figureCaption:
          'Stem direction by middle line, chord stem balance (furthest note wins), and 2nd-interval placement: higher note ALWAYS on the right of a shared stem (Read Ex. 5-18 & Ex. 5-19, p. 71).',
        audioLabel: 'Hear Seconds & Chords',
        audioDemo: [
          { midi: [65, 67], durationMs: 550 },
          { midi: [71, 72], durationMs: 550 },
          { midi: [60, 62, 67], durationMs: 650 },
          { midi: [67, 71, 72], durationMs: 750 },
        ],
        rules: [
          {
            title: 'Middle-Line & Chord Stem Direction',
            citation: 'Read Ch. 5, pp. 66–70',
            rule: 'For a single voice, notes below the 3rd line stem up (right side of notehead) and notes on/above the 3rd line stem down (left side). In a chord, the note farthest from the middle line decides stem direction; on a tie, stem down.',
            doExample: 'Chord F4–A4–E5 (E5 is 3 steps above B4 vs F4 3 below) → stem down',
            dontExample: 'Flipping stem directions haphazardly inside a smooth beamed group',
          },
          {
            title: 'Intervals of a Second (2nds) in Chords',
            citation: 'Read Ch. 5 Ex. 5-18 & 5-19, p. 71',
            rule: 'When two notes are a 2nd apart on one stem, the stem runs BETWEEN the noteheads and the HIGHER pitch is ALWAYS placed to the right, never to the left. In a larger chord with a 2nd, offset the colliding note to the right on an up-stem, or to the left on a down-stem.',
            doExample: 'Up-stem C–D–G: D sits on the right side of the stem',
            dontExample: 'Placing the higher pitch of a 2nd to the left of a single stem',
          },
          {
            title: 'Two Voices & Unisons on One Staff',
            citation: 'Read Ch. 5 Ex. 5-9 & 5-10, p. 68',
            rule: 'When two independent voices share one staff, Voice 1 ALWAYS stems up and Voice 2 ALWAYS stems down. Unisons of equal value share one double-stemmed notehead; unequal durations (e.g. half + quarter) require separate side-by-side noteheads with the up-stem on the left.',
          },
        ],
      },
      {
        id: 'flags-beams-rests',
        moduleId: 'stems-beams-rests',
        chaptersLabel: 'Ch. 6–7',
        pageRange: 'pp. 79–109',
        title: 'Beaming Patterns, Rests & Pauses',
        subtitle: 'Beat-revealing beaming, secondary beam breaks, whole-measure rests & fermatas',
        summary:
          'Beams visually expose the meter’s beat structure—never obscure the primary beat divisions of a measure. Rests obey equally strict rules: a whole rest denotes ANY completely empty measure (even in 3/4 or 2/4), and pauses distinguish short, normal, and long fermatas plus breath marks and caesuras.',
        figureId: 'beaming_meters',
        figureCaption:
          'Beaming exposes meter instantly: 3/4 (3 groups of 2 eighths) vs 6/8 (2 groups of 3 eighths), plus secondary beam breaks on 16ths/32nds and rest symbols (Read Ex. 6-3 p. 81 & Ex. 6-20 p. 87).',
        audioLabel: 'Hear 3/4 vs 6/8 Grouping',
        audioDemo: [
          { midi: [67], durationMs: 220 },
          { midi: [64], durationMs: 220 },
          { midi: [69], durationMs: 220 },
          { midi: [65], durationMs: 220 },
          { midi: [71], durationMs: 220 },
          { midi: [67], durationMs: 360 },
          { midi: [72], durationMs: 220 },
          { midi: [67], durationMs: 220 },
          { midi: [64], durationMs: 220 },
          { midi: [69], durationMs: 220 },
          { midi: [65], durationMs: 220 },
          { midi: [62], durationMs: 360 },
        ],
        rules: [
          {
            title: 'Beam Slope & Secondary Breaks',
            citation: 'Read Ch. 6, pp. 82–89',
            rule: 'Keep beam slant gentle (generally ≤ 1 staff space; horizontal when outer notes repeat or leap wildly). On 16th/32nd runs, break secondary beams at each beat or 8th-note boundary while keeping the primary beam unbroken across the beat.',
          },
          {
            title: 'Whole Rest for Any Silent Measure',
            citation: 'Read Ch. 7, pp. 98–104',
            rule: 'A whole rest centered in the measure indicates a full silent bar in ANY meter (2/4, 3/4, 4/4, 6/8, 5/4)—except 4/2 where a breve rest is used. Never tie rests: silence cannot be tied!',
            doExample: 'Centered whole rest in an empty 3/4 bar; half rest ONLY on beat 1 or beat 3 in 4/4',
            dontExample: 'Placing a half rest on beat 2 of 4/4 or drawing ties between rests',
          },
          {
            title: 'Fermatas, Breath Marks & Caesura',
            citation: 'Read Ch. 7, pp. 107–109',
            rule: 'Normal fermata (𝄐) prolongs a note/rest by ~50–100%. Short fermata uses a triangular tent; long fermata uses a square bracket. Breath mark (,) lifts briefly without stopping the pulse; caesura (//) creates a total silent break.',
          },
        ],
        table: {
          title: 'International Table of Notes & Rests',
          citation: 'Read Ch. 5 p. 65 & Ch. 7 Ex. 7-15, p. 103',
          headers: ['American', 'British', 'French', 'German', 'Italian'],
          rows: [
            ['Double whole', 'Breve', 'Carrée', 'Doppelganze', 'Breve'],
            ['Whole', 'Semibreve', 'Ronde / Pause', 'Ganze', 'Semibreve'],
            ['Half', 'Minim', 'Blanche / Demi-pause', 'Halbe', 'Minima'],
            ['Quarter', 'Crotchet', 'Noire / Soupir', 'Viertel', 'Semiminima'],
            ['Eighth', 'Quaver', 'Croche / Demi-soupir', 'Achtel', 'Croma'],
            ['Sixteenth', 'Semiquaver', 'Double croche', 'Sechzehntel', 'Semicroma'],
            ['Thirty-second', 'Demisemiquaver', 'Triple croche', 'Zweiunddreißigstel', 'Biscroma'],
          ],
        },
        piamidAppliedNote:
          'PiaMid enforces meter-exact beaming (3+3 in 6/8, 2+2+2 in 3/4, beat-grouped in 4/4), breaks tertiary beams on 32nd notes at every 8th note, and forbids illegal mid-bar half rests.',
      },
    ],
  },

  // =========================================================================
  // MODULE 3: TIES, DOTS, ACCIDENTALS & KEY SIGNATURES (Part II Ch. 8–9)
  // =========================================================================
  {
    id: 'ties-dots-accidentals',
    partLabel: 'Part II',
    title: 'Ties, Dots & Accidentals',
    chaptersRange: 'Ch. 8–9',
    pagesRange: 'pp. 110–147',
    lessons: [
      {
        id: 'ties-and-dots',
        moduleId: 'ties-dots-accidentals',
        chaptersLabel: 'Ch. 8',
        pageRange: 'pp. 110–124',
        title: 'Ties, Augmentation Dots & Weak-Beat Rule',
        subtitle: 'Tie direction on stemmed & whole notes, dot placement in spaces, and never obscuring Beat 3',
        summary:
          'Ties join identical pitches (or enharmonic respellings) into one continuous sound; slurs connect different pitches for phrasing. Augmentation dots always sit in a staff space (never on a line) and must NEVER hide the invisible center of a duple bar.',
        figureId: 'ties_dots',
        figureCaption:
          'Read Ex. 8-4 (p. 111) whole-note tie curves (below 3rd line curves down; on/above curves up) and Ex. 8-23 (p. 118) weak-beat dotting: write ♩ ♩~♪ ♪ instead of ♩ ♩. ♪ in 4/4.',
        audioLabel: 'Hear Tied Syncopation in 4/4',
        audioDemo: [
          { midi: [60], durationMs: 420 },
          { midi: [64], durationMs: 630 },
          { midi: [65], durationMs: 210 },
          { midi: [67], durationMs: 210 },
          { midi: [69], durationMs: 210 },
          { midi: [72], durationMs: 800 },
        ],
        rules: [
          {
            title: 'Tie Curvature — Stemmed, Whole & Chord Ties',
            citation: 'Read Ch. 8 Ex. 8-2 & Ex. 8-4, p. 111',
            rule: 'Ties ALWAYS curve opposite the stem (up-stem → tie curves below; down-stem → tie curves above). Unstemmed whole notes follow the imaginary stem rule: below line 3 curves DOWN, on/above line 3 curves UP. In 2-voice staves, Voice 1 ties always arch UP and Voice 2 DOWN.',
          },
          {
            title: 'Weak-Beat Dotting Rule in 4/4',
            citation: 'Read Ch. 8 Ex. 8-23, p. 118',
            rule: 'Except for a half note (♩ 𝅗𝅥. or ♩ 𝅗𝅥 ♩), notes starting on a weak beat in 4/4 must NOT be dotted across Beat 3. Write ♩ ♩~♪ ♪ ♪ ♪ so the midpoint of the measure remains crystal clear.',
            doExample: '4/4: Quarter (b1) + Quarter tied to Eighth (b2→b3) + 3 Eighths',
            dontExample: '4/4: Quarter (b1) + Dotted Quarter (b2) crossing Beat 3',
          },
          {
            title: 'Augmentation Dot Placement & Double/Triple Dots',
            citation: 'Read Ch. 8 Ex. 8-15–8-28, pp. 114–120',
            rule: 'Single dot adds ½ value; double dot adds ¾ (½ + ¼); triple dot adds ⅞. Place dots in the staff space above a line-note; on chords with 2nds, stack dots cleanly in adjacent spaces. Never dot a note across a barline (use a tie instead!).',
          },
        ],
        piamidAppliedNote:
          'PiaMid’s quantizer and SmuflEngraver enforce Beat-3 midpoint splitting, Ex. 8-4 whole-note tie directions, Ex. 18-19 two-voice outward ties, and open system-break ties in Print PDF.',
      },
      {
        id: 'accidentals-key-signatures',
        moduleId: 'ties-dots-accidentals',
        chaptersLabel: 'Ch. 9',
        pageRange: 'pp. 125–147',
        title: 'Accidentals, Cautionary (♮) & Alignment',
        subtitle: 'Octave-scoped cancellation, cross-bar tied accidentals, 8va re-emission & chord staggering',
        summary:
          'Accidentals apply ONLY to the exact octave in which they appear and expire at the next barline—except when tied across a barline. Mastering Read’s rules for cautionary naturals, system breaks, and chord accidental alignment eliminates 90% of sight-reading mistakes.',
        figureId: 'accidentals_caution',
        figureCaption:
          'Read Ex. 9-14 & 9-15 (p. 131): tied F♯ across a barline suppresses the duplicate ♯, then inserts a cautionary (♮) when F natural returns; plus Ex. 9-19 (p. 133) diagonal chord accidental alignment.',
        audioLabel: 'Hear Tied F♯ → Cautionary F♮',
        audioDemo: [
          { midi: [64], durationMs: 360 },
          { midi: [66], durationMs: 720 },
          { midi: [65], durationMs: 360 },
          { midi: [64], durationMs: 650 },
        ],
        rules: [
          {
            title: 'Cross-Bar Ties & System-Break Repetition',
            citation: 'Read Ch. 9 Ex. 9-14 & Ex. 9-15, p. 131',
            rule: 'Do NOT repeat an accidental on a note tied across a barline inside the same system—EXCEPT at the start of a new system or page turn, where the accidental MUST be repeated! If a later note in the new bar returns to natural, print a cautionary (♮).',
            doExample: 'Bar 1 F♯ tied to Bar 2 F♯ (no ♯), then later F(♮) with cautionary natural',
            dontExample: 'Duplicating ♯ on a mid-system tied note, or leaving returning F♮ unmarked',
          },
          {
            title: 'Octave Signs (8va / 8vb) Require Accidental Repetition',
            citation: 'Read Ch. 9 Ex. 9-17, p. 132',
            rule: 'Whenever a passage enters or leaves an 8va or 8vb bracket inside a bar, repeat the accidental on any altered pitch—even if the same written line/space carried that accidental earlier in the measure.',
          },
          {
            title: 'Chord Accidental Staggering Order',
            citation: 'Read Ch. 9 Ex. 9-19 & 9-20, p. 133',
            rule: 'For two accidentals within a 2nd–6th, place the UPPER accidental closest to the notehead and the LOWER diagonally to the left. For intervals of a 7th or wider, align them vertically. For 3+ accidentals: highest closest, lowest second, then zigzag inward.',
          },
        ],
        piamidAppliedNote:
          'Upgraded directly in SmuflEngraver.ts for BOTH Live Sheet Music and Print PDF: suppresses same-system tied accidentals, keeps them at Print system breaks, re-emits across 8va/8vb shifts, and prints cautionary (♮) per Read Ex. 9-14!',
      },
    ],
  },

  // =========================================================================
  // MODULE 4: METER, RHYTHM, TUPLETS & REPEATS (Part II Ch. 10–12)
  // =========================================================================
  {
    id: 'meter-rhythm-repeats',
    partLabel: 'Part II',
    title: 'Meter, Tuplets & Repeats',
    chaptersRange: 'Ch. 10–12',
    pagesRange: 'pp. 148–231',
    lessons: [
      {
        id: 'meters-tuplets-rhythm',
        moduleId: 'meter-rhythm-repeats',
        chaptersLabel: 'Ch. 10–11',
        pageRange: 'pp. 148–222',
        title: 'Meters, Rhythmic Clarity & Tuplets',
        subtitle: 'Simple, compound & asymmetric meters, syncopation rules & unequal note-groups (3:2, 5:4, 6:4)',
        summary:
          'The upper numeral counts beats (or subdivisions in compound time), while the lower defines the unit. Every bar should visually reflect its underlying pulse—and unequal note-groups (tuplets) must clearly specify ratio, beam, or bracket whenever the division differs from the meter.',
        figureId: 'tuplets_polyrhythm',
        figureCaption:
          'Simple 4/4 vs Compound 6/8 & Asymmetric 5/4, plus Triplet (3:2), Quintuplet (5:4), and Read Ex. 11-15 (p. 190) 2-against-3 cross-rhythm alignment.',
        audioLabel: 'Hear Triplet & Quintuplet Pulse',
        audioDemo: [
          { midi: [60], durationMs: 200 },
          { midi: [64], durationMs: 200 },
          { midi: [67], durationMs: 200 },
          { midi: [72], durationMs: 120 },
          { midi: [71], durationMs: 120 },
          { midi: [69], durationMs: 120 },
          { midi: [67], durationMs: 120 },
          { midi: [65], durationMs: 120 },
          { midi: [64], durationMs: 560 },
        ],
        rules: [
          {
            title: 'Simple vs Compound vs Asymmetric Meters',
            citation: 'Read Ch. 10, pp. 149–177',
            rule: 'Simple meters (2/4, 3/4, 4/4, 2/2) divide each beat by 2. Compound meters (6/8, 9/8, 12/8) have a dotted beat dividing by 3 (2, 3, or 4 dotted-quarter beats per bar). Asymmetric/additive meters (5/4 = 3+2 or 2+3, 7/8 = 2+2+3 or 3+2+2) group beams to reveal their internal accent pattern.',
          },
          {
            title: 'Tuplet Brackets, Ratios & 2-Against-3 Alignment',
            citation: 'Read Ch. 11 Ex. 11-15 & pp. 190–211',
            rule: 'Omit the tuplet bracket when a single unbroken beam exactly spans the tuplet; ALWAYS draw a bracket when the tuplet contains rests, quarter notes, or broken beams. In 2-against-3 polyrhythms (6-unit grid: 1–4 vs 1–3–5), the 2nd duplet aligns midway between the 2nd and 3rd triplet notes.',
          },
          {
            title: 'Barline Types & Structural Hierarchy',
            citation: 'Read Ch. 11, pp. 182–186',
            rule: 'Single barline divides measures; thin double barline marks a formal section, key, or tempo change; bold final double barline ends a movement; dashed barline subdivides complex asymmetric meters (e.g. 7/8 into 3+4).',
          },
        ],
        table: {
          title: 'Meter Classification Quick Guide',
          citation: 'Read Ch. 10, pp. 151–176',
          headers: ['Category', 'Signatures', 'Primary Beat Unit', 'Beaming / Subdivision'],
          rows: [
            ['Simple Duple', '2/4, 2/2 (¢), 2/8', 'Quarter / Half / Eighth', '2 equal beats (divides by 2)'],
            ['Simple Triple', '3/4, 3/2, 3/8', 'Quarter / Half / Eighth', '3 equal beats (divides by 2)'],
            ['Simple Quadruple', '4/4 (C), 4/2', 'Quarter / Half', 'Strong–Weak–Medium–Weak (show Beat 3!)'],
            ['Compound Duple/Triple/Quad', '6/8, 9/8, 12/8', 'Dotted quarter (♩.)', 'Groups of 3 eighth notes per beat'],
            ['Asymmetric / Additive', '5/4, 5/8, 7/8, 11/8', 'Unequal 2 + 3 groups', 'Beams & dotted barlines show grouping'],
          ],
        },
        piamidAppliedNote:
          'PiaMid detects & engraves 4/4, 3/4, 2/4, 6/8, 9/8, 12/8, 8th/16th triplets, quintuplets (5:4), sextuplets (6:4), and section double barlines.',
      },
      {
        id: 'repetition-signs',
        moduleId: 'meter-rhythm-repeats',
        chaptersLabel: 'Ch. 12',
        pageRange: 'pp. 223–231',
        title: 'Repetition Signs & Roadmaps',
        subtitle: 'Repeat barlines, 1st/2nd endings, D.C./D.S., Coda, Measure Simile (%) & Multi-Bar Rests',
        summary:
          'Standardized repeat architecture saves page turns while keeping musical form unambiguous. Every navigational jump (D.C., D.S., Segno, Coda) must pair cleanly with a matching double barline and clear return target.',
        rules: [
          {
            title: 'Repeat Barlines & 1st / 2nd Endings (Voltas)',
            citation: 'Read Ch. 12, pp. 223–226',
            rule: 'Two dots straddle the middle line (spaces 2 & 3) inside a heavy-thin repeat barline. First ending brackets close downward at the right; final ending brackets remain open at the right.',
          },
          {
            title: 'D.C., D.S., Fine & Coda Roadmap',
            citation: 'Read Ch. 12, pp. 226–228',
            rule: 'Da Capo (D.C.) returns to the very beginning; Dal Segno (D.S.) returns to the Segno sign (𝄋). "al Fine" stops at Fine (over a double bar); "al Coda" jumps from "To Coda ⊕" directly to the Coda section (⊕).',
          },
          {
            title: 'Simile (%) & Multi-Measure Rests',
            citation: 'Read Ch. 12 & Ch. 7, pp. 104, 229–231',
            rule: 'A 1-bar repeat sign (%) centered in a measure duplicates the entire preceding bar; a 2-bar repeat (𝄏) straddles the barline between two bars. Multi-measure rests collapse 2+ silent bars under a numbered H-bar (Print PDF automatically groups both!).',
          },
        ],
        table: {
          title: 'Navigation & Abbreviation Signs',
          citation: 'Read Ch. 12, pp. 223–231',
          headers: ['Symbol / Term', 'Italian / Meaning', 'Exact Performance Behavior'],
          rows: [
            ['|: ... :|', 'Repeat signs', 'Replay enclosed section once (or as instructed)'],
            ['1. / 2.', 'Prima / Seconda volta', 'Play 1st ending first time; skip to 2nd ending on repeat'],
            ['D.C. al Fine', 'Da Capo al Fine', 'Jump to Bar 1 and play until the word Fine'],
            ['D.S. al Coda', 'Dal Segno al Coda', 'Jump to 𝄋, play to "To Coda ⊕", then jump to Coda ⊕'],
            ['% (Simile)', 'Measure repeat', 'Repeat exact contents of the previous single measure'],
            ['|—— 8 ——|', 'Multi-measure rest', 'Rest silently for the indicated number of full measures'],
          ],
        },
        piamidAppliedNote:
          'PiaMid Print PDF automatically compresses consecutive empty bars into H-bar Multi-Measure Rests and collapses identical repeated accompaniment bars into 1-bar Simile (%) marks.',
      },
    ],
  },

  // =========================================================================
  // MODULE 5: ORNAMENTS, DYNAMICS, ARTICULATIONS & TEMPO (Part II Ch. 13–16)
  // =========================================================================
  {
    id: 'expression-ornaments',
    partLabel: 'Part II',
    title: 'Ornaments, Dynamics & Tempo',
    chaptersRange: 'Ch. 13–16',
    pagesRange: 'pp. 232–284',
    lessons: [
      {
        id: 'ornaments-tremolo-arpeggio',
        moduleId: 'expression-ornaments',
        chaptersLabel: 'Ch. 13 & Ch. 23',
        pageRange: 'pp. 232–248, 394–395',
        title: 'Ornaments, Tremolos & Arpeggios',
        subtitle: 'Acciaccatura vs Appoggiatura, Trills, Mordents, Turns, Measured/Unmeasured Tremolo & Rolled Chords',
        summary:
          'Ornamental signs compress rapid melodic figures into clean shorthand. Modern practice favors writing out intricate turns and mordents explicitly while reserving trills, grace notes, tremolos, and vertical wavy arpeggio lines for idiomatic piano brilliance.',
        figureId: 'ornaments_tremolo',
        figureCaption:
          'Slashed acciaccatura grace note, trill (tr), mordent, turn, classical alternating tremolo (Read Ex. 13-7/8 p. 235), and upward vs downward arpeggios (Read Ex. 13-24/25 p. 242).',
        audioLabel: 'Hear Grace, Trill & Arpeggio',
        audioDemo: [
          { midi: [71], durationMs: 70 },
          { midi: [72], durationMs: 360 },
          { midi: [74], durationMs: 90 },
          { midi: [76], durationMs: 90 },
          { midi: [74], durationMs: 90 },
          { midi: [76], durationMs: 90 },
          { midi: [74], durationMs: 260 },
          { midi: [60], durationMs: 65 },
          { midi: [64], durationMs: 65 },
          { midi: [67], durationMs: 65 },
          { midi: [72], durationMs: 560 },
        ],
        rules: [
          {
            title: 'Acciaccatura (Slashed) vs Appoggiatura (Unslashed)',
            citation: 'Read Ch. 13, pp. 238–241',
            rule: 'A single short grace note (acciaccatura) is an 8th note with a diagonal slash through flag & stem—played swiftly right before or on the beat. Multi-note grace groups are beamed 16ths WITHOUT a slash. An unslashed appoggiatura steals half (or ⅔ of a dotted) main note’s value.',
          },
          {
            title: 'Measured vs Unmeasured Tremolo (Tempo-Dependent!)',
            citation: 'Read Ch. 13 Ex. 13-7–13-9, p. 235 & Ch. 23 p. 395',
            rule: 'In a 2-note fingered tremolo, each note displays the FULL duration of the combined beat (e.g. two hollow half notes joined by 2–3 beams = 2 beats total). For unmeasured tremolos: 2 slashes suffice in Allegro–Presto, 3 slashes in Andante–Allegro, and 4 slashes in Largo–Adagio.',
          },
          {
            title: 'Arpeggio Direction & Cross-Staff Rolling',
            citation: 'Read Ch. 13 Ex. 13-24–13-27, pp. 242–244',
            rule: 'A plain vertical wavy line rolls bottom-to-top; add a downward arrowhead for reverse (top-to-bottom) rolls. A single unbroken wavy line across BOTH piano staves rolls continuously from lowest L.H. bass to highest R.H. treble; separate wavy lines on each staff mean BOTH hands roll simultaneously!',
          },
        ],
        piamidAppliedNote:
          'PiaMid detects & engraves slashed grace notes, trills with chromatic auxiliary accidentals, mordents, turns, classical hollow-head AlternatingTremolo pairs, and up/down arpeggios.',
      },
      {
        id: 'dynamics-accents-slurs',
        moduleId: 'expression-ornaments',
        chaptersLabel: 'Ch. 14–15',
        pageRange: 'pp. 249–274',
        title: 'Dynamics, Articulations & Slurs',
        subtitle: 'Bravura dynamic range, fp ≠ diminuendo, Combined Accents Table & Written-vs-Played durations',
        summary:
          'Dynamics govern amplitude (never tempo: diminuendo is NOT ritardando!). Articulations combine percussive attack (>, ^) with durational shaping (., ▾, —). Slurs always sit OUTSIDE staccato dots and tenuto dashes.',
        figureId: 'dynamics_articulations',
        figureCaption:
          'Bravura SMuFL dynamics (pp, fp, sfz), crescendo/diminuendo hairpins, combined accents (Read Ex. 15-5 p. 264), and slur arching OUTSIDE staccato/tenuto (Read Ex. 15-23 p. 270).',
        audioLabel: 'Hear Articulations & Dynamics',
        audioDemo: [
          { midi: [60, 64, 67], durationMs: 110 },
          { midi: [62, 65, 69], durationMs: 420 },
          { midi: [64, 67, 72], durationMs: 260 },
          { midi: [67, 71, 74], durationMs: 620 },
        ],
        rules: [
          {
            title: 'fp Means Immediate Drop — NOT Diminuendo',
            citation: 'Read Ch. 14 Ex. 14-3 & 14-4, p. 251',
            rule: 'Fortepiano (fp) attacks strongly at forte and IMMEDIATELY drops to piano on the sustained body of the note/tremolo—never a gradual hairpin decrescendo. Place piano dynamics centered between the two staves.',
          },
          {
            title: 'Marcato (^) Stays Above; Slurs Stay Outside Dots & Dashes',
            citation: 'Read Ch. 15 Ex. 15-6 (p. 264) & Ex. 15-23 (p. 270)',
            rule: 'Staccato (.), staccatissimo (▾), tenuto (—), and accent (>) sit on the notehead side opposite the stem; upright marcato (^) normally stays ABOVE the staff. When combined, dot/tenuto sits closest to the notehead, accent/marcato outside it, and phrase slurs ALWAYS arch outside dots and dashes.',
            doExample: 'Notehead → Staccato (.) / Tenuto (—) → Slur outside',
            dontExample: 'Drawing a slur inside staccato dots or inverting marcato under normal notes',
          },
          {
            title: 'Combined Accents & Slurred Articulation Durations',
            citation: 'Read Ch. 15 Ex. 15-5 (p. 264) & Ex. 15-21/22 (p. 270)',
            rule: 'A slur over staccato dots creates portato (lightly detached, ~50% duration) versus unslurred staccato (~25% crisp separation). Accent + staccato equals a sharp staccatissimo attack; tenuto + accent stresses full duration.',
          },
        ],
        table: {
          title: 'Table of Combined Accents (Read Ex. 15-5, p. 264)',
          citation: 'Read Ch. 15 Ex. 15-5, p. 264 & Ex. 15-21/22, p. 270',
          headers: ['Combination', 'Symbol', 'Exact Musical Meaning & Duration'],
          rows: [
            ['Marcato + Staccato', '^ + .', 'Very percussive, sharply shortened'],
            ['Accent + Staccato', '> + .', 'Moderately percussive and short (≈ staccatissimo ▾)'],
            ['Marcato + Tenuto', '^ + —', 'Very percussive attack while holding full written value'],
            ['Accent + Tenuto', '> + —', 'Moderately percussive attack with full sustained value'],
            ['Tenuto + Staccato (Portato)', '— + .', 'Stressed and moderately detached (~50–65% duration)'],
            ['Slur + Staccato', '( . . . )', 'Lightly separated mezzo-staccato (~50% value under one gesture)'],
          ],
        },
        piamidAppliedNote:
          'PiaMid renders true Bravura SMuFL dynamics (ppp–fff, fp, sfz), collision-free hairpins between staves, upright marcato above staff, and slurs automatically pushed outside staccato/tenuto.',
      },
      {
        id: 'tempo-expression-marks',
        moduleId: 'expression-ornaments',
        chaptersLabel: 'Ch. 16',
        pageRange: 'pp. 275–284',
        title: 'Tempo & Expression Terminology',
        subtitle: 'Complete M.M. 40–208 Italian, English, French & German tempo spectrum and qualifiers',
        summary:
          'Main tempo indications and metronome equations always appear ABOVE the uppermost staff aligned over the time signature (or first note). Gradual tempo shifts (rit., accel.) and expressive character words appear above the top staff or between the piano staves—once per system, since one pianist reads both staves.',
        rules: [
          {
            title: 'Placement of Tempo vs Expressive Directions',
            citation: 'Read Ch. 16 & Ch. 18, pp. 278–280, 315',
            rule: 'Write primary tempo + metronome mark on one line ("Allegro vivace (♩ = 126)") or stacked above the top staff. Place rit., accel., espressivo, and dolce above the top staff or centered between the two piano staves—never duplicate them on both staves.',
          },
          {
            title: 'French "cédez ... //" Warning',
            citation: 'Read Ch. 16, p. 277',
            rule: 'In French scores (Debussy, Ravel), double slashes at the end of "cédez ------ //" mark the end of the ritardando before resuming a tempo—not a full caesura stop when placed well above the staff.',
          },
        ],
        table: {
          title: 'Table of Tempo Indications & Qualifications (M.M. 40–208+)',
          citation: 'Read Ch. 16 Ex. 16-1 & Ex. 16-2, pp. 277–278',
          headers: ['M.M. Range', 'Italian', 'English', 'French', 'German'],
          rows: [
            ['~40 or less', 'Larghissimo · Adagissimo · Lentissimo', 'Extremely slow', 'Très lent', 'Sehr langsam'],
            ['40 – 52', 'Largo · Adagio · Lento', 'Very slow / Broad', 'Lent · Large', 'Langsam · Breit'],
            ['52 – 60', 'Larghetto · Adagietto', 'Rather slow', 'Un peu lent', 'Etwas langsam'],
            ['60 – 84', 'Andante · Andantino', 'Moderately slow / Walking', 'Allant · Très modéré', 'Mässig langsam · Gehend'],
            ['84 – 104', 'Moderato', 'Moderately', 'Modéré', 'Mässig bewegt'],
            ['104 – 120', 'Allegretto', 'Rather fast', 'Un peu animé', 'Etwas bewegt'],
            ['120 – 156', 'Allegro', 'Fast / Quick', 'Animé', 'Bewegt · Schnell'],
            ['156 – 200', 'Vivace · Vivo · Presto', 'Quite fast / Lively', 'Vif · Vite', 'Lebhaft · Eilig'],
            ['208+', 'Allegrissimo · Vivacissimo · Prestissimo', 'Very fast', 'Très vif', 'Ganz schnell'],
            ['Qualifiers', 'poco · non troppo · molto · più · meno · quasi', 'a little · not too much · very · more · less · almost', 'un peu · pas trop · très · plus · moins', 'ein wenig · nicht zu · sehr · mehr · weniger'],
          ],
        },
      },
    ],
  },

  // =========================================================================
  // MODULE 6: IDIOMATIC PIANO, ENSEMBLE & SCORE PREP (Part III–IV Ch. 17–26)
  // =========================================================================
  {
    id: 'keyboard-score-craft',
    partLabel: 'Part III & IV',
    title: 'Keyboard, Idioms & Score Prep',
    chaptersRange: 'Ch. 17–26',
    pagesRange: 'pp. 285–453',
    lessons: [
      {
        id: 'keyboard-notation-masterclass',
        moduleId: 'keyboard-score-craft',
        chaptersLabel: 'Ch. 18 (Traditional)',
        pageRange: 'pp. 300–318',
        title: 'Keyboard Notation Masterclass',
        subtitle: 'Hand distribution, cross-staff beaming, vertical chord fingerings & all 3 piano pedals',
        summary:
          'Every rule in keyboard notation serves one goal: instantaneously revealing what the Right Hand and Left Hand do. From hand-redistribution brackets (┌ / └) and cross-staff beaming to vertical chord fingerings and half-pedal notches, Chapter 18 is the pianist’s engraving bible.',
        figureId: 'keyboard_voicing_pedal',
        figureCaption:
          'Piano Grand Staff craft: R.H. up-stems / L.H. down-stems, vertical chord fingerings (R.H. 5→1 down, L.H. 1→5 down — Read Ex. 18-27 p. 316), and Damper Pedal + Half-Pedal notch (Ex. 18-30/31 pp. 317–318).',
        audioLabel: 'Hear Voicing & Pedal Resonance',
        audioDemo: [
          { midi: [48, 55, 60, 64, 67], durationMs: 750 },
          { midi: [45, 52, 60, 64, 69], durationMs: 750 },
          { midi: [41, 48, 57, 60, 65], durationMs: 750 },
          { midi: [43, 50, 59, 62, 67], durationMs: 900 },
        ],
        rules: [
          {
            title: 'Hand Distribution & Cross-Staff Stems',
            citation: 'Read Ch. 18 Ex. 18-2, 18-4 & 18-5, pp. 302–305',
            rule: 'When R.H. dips into the Bass staff (or L.H. crosses into Treble), all R.H. stems go UP and all L.H. stems go DOWN—no extra rests are needed in the temporarily vacated bar! Mark ambiguous notes with a thin jog-bracket (┌ / └) or R.H./L.H. (m.d./m.s.).',
          },
          {
            title: 'Vertical Chord Fingering Stacking Order',
            citation: 'Read Ch. 18 Ex. 18-27, p. 316',
            rule: 'For chords and intervals, stack fingerings vertically: in the Right Hand (above Treble), numbers read DOWN from 5th finger to thumb (top note = top number); in the Left Hand (below Bass), numbers read UP from 5th finger to thumb (lowest note = lowest number). Silent finger changes on one sustained key use a tie + dash ("2—3", Ex. 18-18 p. 310).',
            doExample: 'R.H. chord C–E–G above staff: 5 / 3 / 1; L.H. chord C–E–G below bass: 1 / 3 / 5',
            dontExample: 'Reversing L.H. vertical order so finger 5 sits on top',
          },
          {
            title: 'All Three Piano Pedals (Damper, Una Corda, Sostenuto)',
            citation: 'Read Ch. 18 Ex. 18-30 & 18-31, pp. 317–318',
            rule: 'Always place pedal markings BELOW the Bass staff aligned strictly under the exact beat of depression and release. Use Ped. ___ * or modern bracket Ped. ───∧───┘ (the ∧ notch shows quick syncopated repedaling / half-pedal). Left soft pedal: una corda → tre corde. Middle concert-grand pedal: S.P. ───┐.',
          },
        ],
        table: {
          title: 'Piano Pedals & Hand-Marking Abbreviations',
          citation: 'Read Ch. 18, pp. 302, 317–318',
          headers: ['Marking', 'Meaning', 'Placement & Usage'],
          rows: [
            ['R.H. / m.d. (mano destra / main droite)', 'Right hand', 'Above notes played by right hand in either staff'],
            ['L.H. / m.s. / m.g.', 'Left hand', 'Below notes played by left hand in either staff'],
            ['Ped. ... ✻  or  Ped. ───∧───┘', 'Damper (right) pedal + repedal notch', 'Below Bass staff; ∧ marks rapid clear-and-catch repedal'],
            ['una corda → tre corde', 'Soft (left) pedal ON → OFF', 'Below Bass staff; shifts hammers to strike fewer strings'],
            ['S.P. ────┐', 'Sostenuto (middle) pedal', 'Below Bass staff; sustains only keys held at depression'],
          ],
        },
        piamidAppliedNote:
          'PiaMid renders authentic Bravura Ped. ───∧───┘ mixed brackets with live quick-repedal notches, Ped. ... ✻ short holds, and Ex. 18-27 vertical chord fingerings in Piano Notion!',
      },
      {
        id: 'modern-piano-idioms-score-prep',
        moduleId: 'keyboard-score-craft',
        chaptersLabel: 'Ch. 18 (Modern) · Ch. 17, 19–26',
        pageRange: 'pp. 287–299, 319–450',
        title: 'Modern Piano, Ensemble Idioms & Score Prep',
        subtitle: 'Silent harmonics, tone clusters, Jazz notation, vocal/orchestral clefs & proofreading checklist',
        summary:
          'Gardner Read completes his manual with 20th-century keyboard innovations (Schoenberg’s silent-key diamond harmonics, Cowell’s white/black/chromatic tone clusters), idiomatic notation for voice, orchestra, and jazz, plus professional manuscript and proofreading standards.',
        figureId: 'piano_clusters_harmonics',
        figureCaption:
          'Modern piano techniques: silent-key diamond overtone harmonics (Schoenberg, Read Ex. 18-32 p. 319), compact tone clusters (Cowell, Ex. 18-33 p. 320), and Jazz chord slash/swing phrasing (Ch. 24).',
        audioLabel: 'Hear Harmonic Overtone & Cluster',
        audioDemo: [
          { midi: [36], durationMs: 420 },
          { midi: [60, 64, 67, 72], durationMs: 780 },
          { midi: [60, 62, 64, 65, 67], durationMs: 650 },
        ],
        rules: [
          {
            title: 'Piano Harmonics & Tone Clusters',
            citation: 'Read Ch. 18 Ex. 18-32–18-38, pp. 319–322',
            rule: 'Diamond-shaped noteheads denote keys depressed SILENTLY so sympathetic overtones ring out when lower keys are struck sharply. Tone clusters (Cowell) show outer pitch boundaries linked by a heavy vertical bar: natural/unmarked = white keys, ♯ or ♭ above = black keys, ♮+♯ = chromatic.',
          },
          {
            title: 'Idiomatic Vocal, String, Wind & Jazz Notation',
            citation: 'Read Part III Ch. 17 & Ch. 19–24, pp. 287–418',
            rule: 'Vocal scores beam syllables cleanly and use Tenor G-clef 8vb (octave-lower treble) for male voices. Jazz lead sheets standardize rhythmic slashes, chord symbols above the staff, and straight 8ths performed with swing feel.',
          },
          {
            title: 'Manuscript Proofreading & Score Preparation',
            citation: 'Read Part IV Ch. 25–26, pp. 421–450',
            rule: 'Before finalizing any score: verify every bar’s exact beat sum, check clef/key signatures on every system, align vertical beats across staves, add small-sized Cue Notes after long rests, and place page turns at convenient rests.',
          },
        ],
        table: {
          title: 'Part III & IV — Ensemble Clefs & Manuscript Proofreading Checklist',
          citation: 'Read Ch. 17–26, pp. 293–450',
          headers: ['Domain (Chapter)', 'Key Notation Convention'],
          rows: [
            ['Vocal (Ch. 17)', 'Tenor uses treble 8vb clef; melismas use slurs + extender lines; dynamics go ABOVE vocal staff'],
            ['Harp (Ch. 19)', 'Grand staff like piano; pedal diagrams (D C B | E F G A) mark ♭ / ♮ / ♯ changes below bass'],
            ['Strings (Ch. 23)', 'Viola uses Alto clef; Cello uses Bass/Tenor/Treble; ∏ down-bow, V up-bow, ○ natural harmonic'],
            ['Percussion (Ch. 22)', 'Unpitched percussion uses neutral clef / 1–5 line staff with X noteheads for cymbals/hi-hat'],
            ['Jazz (Ch. 24)', 'Compact chord symbols above staff, diagonal rhythm slashes, falls/doits/shakes & swing 8ths'],
            ['Score Prep (Ch. 25–26)', 'Check every bar duration, cautionary accidentals, vertical beat alignment, cues & clean page turns'],
          ],
        },
        piamidAppliedNote:
          'PiaMid supports Vocal Lead Sheet mode with authentic Tenor 8vb G-clef, Jazz/Pop chord symbol & Roman numeral analysis, small-sized Cue Notes, and collision-audited A4 Print PDF export.',
      },
    ],
  },
];

export const ALL_GARDNER_READ_LESSONS: ReadLesson[] = GARDNER_READ_MODULES.flatMap(
  (m) => m.lessons
);
