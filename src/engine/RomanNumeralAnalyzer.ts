import { DetectedKey } from './KeyDetector';

const NOTE_TO_PC: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
};

const MAJOR_DEGREES: { acc: string; numeral: string }[] = [
  { acc: '', numeral: 'I' },       // 0: 1
  { acc: '♭', numeral: 'II' },     // 1: b2
  { acc: '', numeral: 'II' },      // 2: 2
  { acc: '♭', numeral: 'III' },    // 3: b3
  { acc: '', numeral: 'III' },     // 4: 3
  { acc: '', numeral: 'IV' },      // 5: 4
  { acc: '♯', numeral: 'IV' },     // 6: #4
  { acc: '', numeral: 'V' },       // 7: 5
  { acc: '♭', numeral: 'VI' },     // 8: b6
  { acc: '', numeral: 'VI' },      // 9: 6
  { acc: '♭', numeral: 'VII' },    // 10: b7
  { acc: '', numeral: 'VII' },     // 11: 7
];

const MINOR_DEGREES: { acc: string; numeral: string }[] = [
  { acc: '', numeral: 'I' },       // 0: 1
  { acc: '♭', numeral: 'II' },     // 1: b2
  { acc: '', numeral: 'II' },      // 2: 2
  { acc: '', numeral: 'III' },     // 3: b3 (diatonic mediant)
  { acc: '♯', numeral: 'III' },    // 4: #3
  { acc: '', numeral: 'IV' },      // 5: 4
  { acc: '♯', numeral: 'IV' },     // 6: #4
  { acc: '', numeral: 'V' },       // 7: 5
  { acc: '', numeral: 'VI' },      // 8: b6 (diatonic submediant)
  { acc: '♯', numeral: 'VI' },     // 9: #6 (melodic minor)
  { acc: '', numeral: 'VII' },     // 10: b7 (subtonic)
  { acc: '', numeral: 'VII' },     // 11: #7 (harmonic leading tone — lowercase vii° or V/i)
];

function parsePitchClass(noteName: string): number | null {
  const m = /^([A-G])([#b]?)/.exec(noteName.trim());
  if (!m) return null;
  const key = m[1] + (m[2] || '');
  return NOTE_TO_PC[key] ?? null;
}

/**
 * Converts a chord symbol (e.g. "Am7", "Cadd9/E", "G7", "F#m7b5", "F/G") into an authentic
 * music-theory Roman Numeral harmonic analysis symbol relative to the song's detected key
 * (e.g. "vi7", "I6", "V7", "♯ivø7", "IV/V").
 */
export function chordToRomanNumeral(
  chordLabel: string,
  key: DetectedKey | null
): string | null {
  if (!chordLabel || !key) return null;

  const [mainPart, bassPart] = chordLabel.split('/');
  const m = /^([A-G][#b]?)(.*)$/.exec(mainPart.trim());
  if (!m) return null;

  const rootPc = parsePitchClass(m[1]);
  if (rootPc === null) return null;
  const suffix = (m[2] || '').trim();

  const rel = (rootPc - key.tonicPc + 12) % 12;
  const degTable = key.mode === 'minor' ? MINOR_DEGREES : MAJOR_DEGREES;
  const deg = degTable[rel];
  if (!deg) return null;

  // Determine chord quality & case (uppercase = major/dominant/aug/sus; lowercase = minor/dim/half-dim)
  const isHalfDim = /m7b5|ø/i.test(suffix);
  const isDim7 = /dim7|°7/i.test(suffix);
  const isDim = !isHalfDim && !isDim7 && /dim|°/i.test(suffix);
  const isAug = /aug|\+/i.test(suffix);
  const isMinor = !isHalfDim && !isDim && !isDim7 && /^m(?!aj)/i.test(suffix);

  const baseNumeral =
    isMinor || isDim || isDim7 || isHalfDim
      ? deg.numeral.toLowerCase()
      : deg.numeral.toUpperCase();

  // Preserve concise quality / extension suffix
  let quality = '';
  if (isHalfDim) {
    quality = 'ø7';
  } else if (isDim7) {
    quality = '°7';
  } else if (isDim) {
    quality = '°';
  } else if (isAug) {
    quality = '+';
  } else if (/7sus4|7sus/i.test(suffix)) {
    quality = '7sus4';
  } else if (/7sus2/i.test(suffix)) {
    quality = '7sus2';
  } else if (/sus2/i.test(suffix)) {
    quality = 'sus2';
  } else if (/sus4|sus/i.test(suffix)) {
    quality = 'sus4';
  } else if (/maj9/i.test(suffix)) {
    quality = 'maj9';
  } else if (/maj7/i.test(suffix)) {
    quality = 'maj7';
  } else if (/13/.test(suffix)) {
    quality = '13';
  } else if (/11/.test(suffix)) {
    quality = '11';
  } else if (/9/.test(suffix) && !/add9/i.test(suffix)) {
    quality = '9';
  } else if (/7/.test(suffix)) {
    quality = '7';
  } else if (/6/.test(suffix)) {
    quality = '6';
  }

  // Handle slash bass / inversion concisely:
  // - Standard 1st/2nd inversion on pure triads -> `6` / `6/4` (e.g. C/E in C -> I6)
  // - Extended, sus, or non-chord pedal bass -> clean slash Roman degree (e.g. F/G -> IV/V)
  let invSuffix = '';
  if (bassPart) {
    const bassPc = parsePitchClass(bassPart);
    if (bassPc !== null && bassPc !== rootPc) {
      const bassInterval = (bassPc - rootPc + 12) % 12;
      const isPureTriad = quality === '' || quality === '°' || quality === '+';
      if (isPureTriad && (bassInterval === 3 || bassInterval === 4)) {
        invSuffix = '6';
      } else if (isPureTriad && bassInterval === 7) {
        invSuffix = '6/4';
      } else {
        const bassRel = (bassPc - key.tonicPc + 12) % 12;
        const bassDeg = degTable[bassRel];
        if (bassDeg) {
          invSuffix = `/${bassDeg.acc}${bassDeg.numeral}`;
        }
      }
    }
  }

  return `${deg.acc}${baseNumeral}${quality}${invSuffix}`;
}
