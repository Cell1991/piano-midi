import { ParsedMidiFile } from '../types/midi';
import { DetectedKey } from './KeyDetector';
import {
  QuantizedDuration,
  QuantizedMeasure,
  QuantizedNotationEvent,
  getEffectiveTimeSignature,
} from './SheetMusicQuantizer';

const DIVISIONS_PER_QUARTER = 24; // Exact integer for 32nd (3), 16th (6), 8th (12), quarter (24), and all triplets (4, 8, 16)

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseVexKeyToPitch(
  vexKey: string,
  octaveShiftSemitones = 0
): { step: string; alter: number; octave: number } {
  const [notePart = 'c', octPart = '4'] = vexKey.split('/');
  const step = notePart[0]?.toUpperCase() || 'C';
  const acc = notePart.slice(1);
  let alter = 0;
  if (acc === '#') alter = 1;
  else if (acc === '##') alter = 2;
  else if (acc === 'b') alter = -1;
  else if (acc === 'bb') alter = -2;
  const octave = (parseInt(octPart, 10) || 4) + Math.round(octaveShiftSemitones / 12);
  return { step, alter, octave };
}

function durationToMusicXmlType(dur: QuantizedDuration): { type: string; dots: number } {
  switch (dur) {
    case 'w':
      return { type: 'whole', dots: 0 };
    case 'hdd':
      return { type: 'half', dots: 2 };
    case 'hd':
      return { type: 'half', dots: 1 };
    case 'h':
      return { type: 'half', dots: 0 };
    case 'qdd':
      return { type: 'quarter', dots: 2 };
    case 'qd':
      return { type: 'quarter', dots: 1 };
    case 'q':
      return { type: 'quarter', dots: 0 };
    case '8d':
      return { type: 'eighth', dots: 1 };
    case '8':
      return { type: 'eighth', dots: 0 };
    case '16d':
      return { type: '16th', dots: 1 };
    case '16':
      return { type: '16th', dots: 0 };
    case '32d':
      return { type: '32nd', dots: 1 };
    case '32':
      return { type: '32nd', dots: 0 };
    case '64':
      return { type: '64th', dots: 0 };
  }
}

function slotCountToDivisions(slotCount: number, divisionsPerQuarter: number): number {
  return Math.max(1, Math.round(slotCount * (divisionsPerQuarter / 8)));
}

function buildHarmonyXml(chordLabel: string, offsetDivisions = 0): string {
  const [mainPart, bassPart] = chordLabel.split('/');
  const m = mainPart.match(/^([A-G])([#b]?)(.*)$/);
  if (!m) return '';
  const rootStep = m[1];
  const rootAlter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const suffix = m[3] || '';

  let kind = 'major';
  if (/^m(?!aj)/i.test(suffix)) {
    if (suffix.includes('7b5')) kind = 'half-diminished';
    else if (suffix.includes('maj7')) kind = 'major-minor';
    else if (suffix.includes('11')) kind = 'minor-11th';
    else if (suffix.includes('9')) kind = 'minor-ninth';
    else if (suffix.includes('7')) kind = 'minor-seventh';
    else if (suffix.includes('6')) kind = 'minor-sixth';
    else kind = 'minor';
  } else if (suffix.includes('dim7')) {
    kind = 'diminished-seventh';
  } else if (suffix.includes('dim')) {
    kind = 'diminished';
  } else if (suffix.includes('aug') || suffix.includes('+')) {
    kind = 'augmented';
  } else if (suffix.includes('maj9')) {
    kind = 'major-ninth';
  } else if (suffix.includes('maj7')) {
    kind = 'major-seventh';
  } else if (suffix.includes('sus4')) {
    kind = 'suspended-fourth';
  } else if (suffix.includes('sus2')) {
    kind = 'suspended-second';
  } else if (suffix.includes('13')) {
    kind = 'dominant-13th';
  } else if (suffix.includes('11')) {
    kind = 'dominant-11th';
  } else if (suffix.includes('9')) {
    kind = 'dominant-ninth';
  } else if (suffix.includes('7')) {
    kind = 'dominant';
  } else if (suffix.includes('6')) {
    kind = 'major-sixth';
  }

  const lines: string[] = [];
  lines.push('      <harmony>');
  lines.push('        <root>');
  lines.push(`          <root-step>${rootStep}</root-step>`);
  if (rootAlter !== 0) lines.push(`          <root-alter>${rootAlter}</root-alter>`);
  lines.push('        </root>');
  lines.push(`        <kind text="${escapeXml(suffix)}">${kind}</kind>`);
  if (bassPart) {
    const bm = bassPart.match(/^([A-G])([#b]?)/);
    if (bm) {
      const bassAlter = bm[2] === '#' ? 1 : bm[2] === 'b' ? -1 : 0;
      lines.push('        <bass>');
      lines.push(`          <bass-step>${bm[1]}</bass-step>`);
      if (bassAlter !== 0) lines.push(`          <bass-alter>${bassAlter}</bass-alter>`);
      lines.push('        </bass>');
    }
  }
  if (offsetDivisions > 0) {
    lines.push(`        <offset>${Math.round(offsetDivisions)}</offset>`);
  }
  lines.push('      </harmony>');
  return lines.join('\n');
}

function buildVoiceEventsXml(
  events: QuantizedNotationEvent[],
  voiceNum: number,
  staffNum: number,
  measureDivisions: number,
  divisionsPerQuarter: number,
  octaveShiftSemitones: number,
  forcedStem?: 'up' | 'down',
  hairpin?: { type: 'cresc' | 'decresc'; startEventIdx: number; endEventIdx: number },
  caesuraAtEnd = false
): { xml: string; totalDivisions: number } {
  const lines: string[] = [];
  let totalDiv = 0;

  // Group tuplet durations cleanly (exact integers for 3:2, 5:4, 6:4 under adaptive divisions!)
  const tupletTotalSlots = new Map<number, { count: number; sumSlots: number }>();
  for (const ev of events) {
    if (ev.tuplet) {
      const cur = tupletTotalSlots.get(ev.tuplet.groupId) ?? { count: 0, sumSlots: 0 };
      cur.count += 1;
      cur.sumSlots += ev.slotCount;
      tupletTotalSlots.set(ev.tuplet.groupId, cur);
    }
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const isLastInVoice = i === events.length - 1;

    // Emit hairpin start before startEventIdx
    if (hairpin && i === hairpin.startEventIdx) {
      const wedgeType = hairpin.type === 'cresc' ? 'crescendo' : 'diminuendo';
      lines.push('      <direction placement="below">');
      lines.push(`        <direction-type><wedge type="${wedgeType}"/></direction-type>`);
      lines.push(`        <staff>${staffNum}</staff>`);
      lines.push('      </direction>');
    }

    // Emit grace notes before principal note
    if (!ev.isRest && ev.graceNotes && ev.graceNotes.length > 0) {
      const isSingle = ev.graceNotes.length === 1;
      for (const gn of ev.graceNotes) {
        gn.keys.forEach((k, ki) => {
          const p = parseVexKeyToPitch(k, octaveShiftSemitones);
          lines.push('      <note>');
          lines.push(`        <grace${isSingle ? ' slash="yes"' : ''}/>`);
          if (ki > 0) lines.push('        <chord/>');
          lines.push('        <pitch>');
          lines.push(`          <step>${p.step}</step>`);
          if (p.alter !== 0) lines.push(`          <alter>${p.alter}</alter>`);
          lines.push(`          <octave>${p.octave}</octave>`);
          lines.push('        </pitch>');
          lines.push(`        <voice>${voiceNum}</voice>`);
          lines.push(`        <type>${isSingle ? 'eighth' : '16th'}</type>`);
          if (forcedStem) lines.push(`        <stem>${forcedStem}</stem>`);
          lines.push(`        <staff>${staffNum}</staff>`);
          lines.push('      </note>');
        });
      }
    }

    let durDiv = ev.isWholeBarRest
      ? measureDivisions
      : slotCountToDivisions(ev.slotCount, divisionsPerQuarter);
    if (ev.tuplet) {
      const grp = tupletTotalSlots.get(ev.tuplet.groupId);
      if (grp && grp.count > 0) {
        durDiv = Math.max(
          1,
          Math.round(slotCountToDivisions(grp.sumSlots, divisionsPerQuarter) / grp.count)
        );
      }
    }
    totalDiv += durDiv;

    const { type, dots } = durationToMusicXmlType(ev.duration);

    if (ev.isRest) {
      lines.push('      <note>');
      lines.push(ev.isWholeBarRest ? '        <rest measure="yes"/>' : '        <rest/>');
      lines.push(`        <duration>${durDiv}</duration>`);
      lines.push(`        <voice>${voiceNum}</voice>`);
      if (!ev.isWholeBarRest) {
        lines.push(`        <type>${type}</type>`);
        for (let d = 0; d < dots; d++) lines.push('        <dot/>');
      }
      if (ev.tuplet) {
        lines.push('        <time-modification>');
        lines.push(`          <actual-notes>${ev.tuplet.numNotes}</actual-notes>`);
        lines.push(`          <normal-notes>${ev.tuplet.notesOccupied}</normal-notes>`);
        lines.push('        </time-modification>');
      }
      lines.push(`        <staff>${staffNum}</staff>`);
      if (caesuraAtEnd && isLastInVoice) {
        lines.push('        <notations><articulations><caesura/></articulations></notations>');
      }
      lines.push('      </note>');
    } else {
      const isTupletStart =
        Boolean(ev.tuplet) && (i === 0 || events[i - 1]?.tuplet?.groupId !== ev.tuplet?.groupId);
      const isTupletStop =
        Boolean(ev.tuplet) &&
        (i === events.length - 1 || events[i + 1]?.tuplet?.groupId !== ev.tuplet?.groupId);

      ev.keys.forEach((k, ki) => {
        const p = parseVexKeyToPitch(k, octaveShiftSemitones);
        lines.push('      <note>');
        if (ev.isCue) lines.push('        <cue/>');
        if (ki > 0) lines.push('        <chord/>');
        lines.push('        <pitch>');
        lines.push(`          <step>${p.step}</step>`);
        if (p.alter !== 0) lines.push(`          <alter>${p.alter}</alter>`);
        lines.push(`          <octave>${p.octave}</octave>`);
        lines.push('        </pitch>');
        lines.push(`        <duration>${durDiv}</duration>`);
        if (ev.tieFromPrev) lines.push('        <tie type="stop"/>');
        if (ev.tieToNext) lines.push('        <tie type="start"/>');
        lines.push(`        <voice>${voiceNum}</voice>`);
        lines.push(`        <type>${type}</type>`);
        for (let d = 0; d < dots; d++) lines.push('        <dot/>');
        if (ev.tuplet) {
          lines.push('        <time-modification>');
          lines.push(`          <actual-notes>${ev.tuplet.numNotes}</actual-notes>`);
          lines.push(`          <normal-notes>${ev.tuplet.notesOccupied}</normal-notes>`);
          lines.push('        </time-modification>');
        }
        if (forcedStem) lines.push(`        <stem>${forcedStem}</stem>`);
        lines.push(`        <staff>${staffNum}</staff>`);

        const notations: string[] = [];
        if (ev.tieFromPrev) notations.push('          <tied type="stop"/>');
        if (ev.tieToNext) notations.push('          <tied type="start"/>');
        if (ki === 0) {
          if (ev.slurStartId !== undefined) notations.push('          <slur type="start" number="1"/>');
          if (ev.slurEndId !== undefined) notations.push('          <slur type="stop" number="1"/>');
          if (isTupletStart) notations.push('          <tuplet type="start" bracket="yes"/>');
          if (isTupletStop) notations.push('          <tuplet type="stop"/>');
          const arts: string[] = [];
          if (ev.staccatissimo) arts.push('<staccatissimo/>');
          else if (ev.staccato) arts.push('<staccato/>');
          if (ev.tenuto) arts.push('<tenuto/>');
          if (ev.marcato) arts.push('<strong-accent/>');
          else if (ev.accent) arts.push('<accent/>');
          if (ev.breathMark) arts.push('<breath-mark/>');
          if (caesuraAtEnd && isLastInVoice) arts.push('<caesura/>');
          if (arts.length > 0) {
            notations.push(`          <articulations>${arts.join('')}</articulations>`);
          }
          if (ev.fermata) notations.push('          <fermata type="upright"/>');
          if (ev.arpeggio) {
            notations.push(
              `          <arpeggiate direction="${ev.arpeggio === 'down' ? 'down' : 'up'}"/>`
            );
          }
          const orns: string[] = [];
          if (ev.ornament === 'tr') orns.push('<trill-mark/>');
          else if (ev.ornament === 'mordent') orns.push('<mordent/>');
          else if (ev.ornament === 'mordentInverted') orns.push('<inverted-mordent/>');
          else if (ev.ornament === 'turn') orns.push('<turn/>');
          else if (ev.ornament === 'turnInverted') orns.push('<inverted-turn/>');
          if (ev.tremolo) {
            const tremType =
              ev.tremoloPairRole === 'start'
                ? 'start'
                : ev.tremoloPairRole === 'end'
                  ? 'stop'
                  : 'single';
            orns.push(`<tremolo type="${tremType}">${ev.tremolo}</tremolo>`);
          }
          if (orns.length > 0) {
            notations.push(`          <ornaments>${orns.join('')}</ornaments>`);
          }
        }
        if (notations.length > 0) {
          lines.push('        <notations>');
          lines.push(...notations);
          lines.push('        </notations>');
        }
        lines.push('      </note>');
      });
    }

    if (hairpin && i === hairpin.endEventIdx) {
      lines.push('      <direction placement="below">');
      lines.push('        <direction-type><wedge type="stop"/></direction-type>');
      lines.push(`        <staff>${staffNum}</staff>`);
      lines.push('      </direction>');
    }
  }

  return { xml: lines.join('\n'), totalDivisions: totalDiv };
}

/**
 * Exports a quantized PiaMid score into standards-compliant MusicXML 4.0 (.musicxml),
 * preserving Grand Staff vs Vocal Lead Sheet layout, Multi-Voice polyphony (Voice 1 + Voice 2),
 * chords, dynamics, hairpins, 8va/8vb octave shifts, dynamic LH clef changes, articulations,
 * ornaments, tuplets, grace notes, and sustain pedals.
 */
export function exportScoreToMusicXml(
  song: ParsedMidiFile,
  measures: QuantizedMeasure[],
  detectedKey: DetectedKey | null
): string {
  const { tsNum, tsDen, slotsPerMeasure } = getEffectiveTimeSignature(song, song.bpm || 120);
  const hasQuintuplet = measures.some((m) =>
    [...m.treble, ...(m.trebleVoice2 ?? []), ...m.bass, ...(m.bassVoice2 ?? [])].some(
      (e) => e.tuplet?.numNotes === 5
    )
  );
  const hasSixtyFourth = measures.some((m) =>
    [...m.treble, ...(m.trebleVoice2 ?? []), ...m.bass, ...(m.bassVoice2 ?? [])].some(
      (e) => e.duration === '64' || e.duration === '32d'
    )
  );
  const divisionsPerQuarter =
    hasQuintuplet && hasSixtyFourth
      ? 240
      : hasQuintuplet
        ? 120
        : hasSixtyFourth
          ? 48
          : DIVISIONS_PER_QUARTER;
  const measureDivisions = slotCountToDivisions(slotsPerMeasure, divisionsPerQuarter);
  const isMelodyOnlyScore =
    measures.length > 0 &&
    measures.every(
      (m) =>
        m.bass.every((e) => e.isRest) &&
        (!m.bassVoice2 || m.bassVoice2.every((e) => e.isRest))
    );
  const isTenor8vb = measures[0]?.trebleClef === 'treble_8vb';

  const cleanTitle = song.name.replace(/\.mid$/i, '');
  const partName = isMelodyOnlyScore ? 'Vocal Melody' : 'Piano';
  const fifths = detectedKey?.sharpsOrFlats ?? 0;
  const mode = detectedKey?.mode ?? 'major';
  const bpm = Math.max(30, Math.min(260, Math.round(song.bpm || 120)));

  const xml: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${escapeXml(cleanTitle)}</work-title>`,
    '  </work>',
    '  <identification>',
    '    <encoding>',
    '      <software>PiaMid Studio</software>',
    `      <encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date>`,
    '    </encoding>',
    '  </identification>',
    '  <part-list>',
    '    <score-part id="P1">',
    `      <part-name>${partName}</part-name>`,
    '      <score-instrument id="P1-I1">',
    `        <instrument-name>${partName}</instrument-name>`,
    '      </score-instrument>',
    '      <midi-instrument id="P1-I1">',
    '        <midi-channel>1</midi-channel>',
    '        <midi-program>1</midi-program>',
    '      </midi-instrument>',
    '    </score-part>',
    '  </part-list>',
    '  <part id="P1">',
  ];

  let prevBassClef: 'bass' | 'treble' = 'bass';
  let active8va = false;
  let active8vb = false;

  measures.forEach((m, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === measures.length - 1;
    const bassClef = m.bassClef ?? 'bass';
    const want8va = m.trebleOctaveShift === 1;
    const want8vb = !isMelodyOnlyScore && m.bassOctaveShift === -1;

    xml.push(`    <measure number="${m.measureIndex + 1}">`);

    if (isFirst) {
      xml.push('      <attributes>');
      xml.push(`        <divisions>${divisionsPerQuarter}</divisions>`);
      xml.push('        <key>');
      xml.push(`          <fifths>${fifths}</fifths>`);
      xml.push(`          <mode>${mode}</mode>`);
      xml.push('        </key>');
      xml.push('        <time>');
      xml.push(`          <beats>${tsNum}</beats>`);
      xml.push(`          <beat-type>${tsDen}</beat-type>`);
      xml.push('        </time>');
      if (!isMelodyOnlyScore) {
        xml.push('        <staves>2</staves>');
      }
      xml.push('        <clef number="1">');
      xml.push('          <sign>G</sign>');
      xml.push('          <line>2</line>');
      if (isTenor8vb) {
        xml.push('          <clef-octave-change>-1</clef-octave-change>');
      }
      xml.push('        </clef>');
      if (!isMelodyOnlyScore) {
        xml.push('        <clef number="2">');
        xml.push(`          <sign>${bassClef === 'treble' ? 'G' : 'F'}</sign>`);
        xml.push(`          <line>${bassClef === 'treble' ? '2' : '4'}</line>`);
        xml.push('        </clef>');
      }
      xml.push('      </attributes>');
      prevBassClef = bassClef;

      // Bar 1 Metronome Tempo Marking
      xml.push('      <direction placement="above">');
      xml.push('        <direction-type>');
      xml.push('          <metronome>');
      xml.push('            <beat-unit>quarter</beat-unit>');
      xml.push(`            <per-minute>${bpm}</per-minute>`);
      xml.push('          </metronome>');
      xml.push('        </direction-type>');
      xml.push(`        <sound tempo="${bpm}"/>`);
      xml.push('        <staff>1</staff>');
      xml.push('      </direction>');
    } else if (!isMelodyOnlyScore && bassClef !== prevBassClef) {
      xml.push('      <attributes>');
      xml.push('        <clef number="2">');
      xml.push(`          <sign>${bassClef === 'treble' ? 'G' : 'F'}</sign>`);
      xml.push(`          <line>${bassClef === 'treble' ? '2' : '4'}</line>`);
      xml.push('        </clef>');
      xml.push('      </attributes>');
      prevBassClef = bassClef;
    }

    // Chord symbols (Beat 1 + any mid-bar chords such as Beat 3 at fraction === 0.5)
    if (m.chords && m.chords.length > 0) {
      for (const ch of m.chords) {
        const offsetDiv = ch.fraction > 0 ? Math.round(measureDivisions * ch.fraction) : 0;
        const hXml = buildHarmonyXml(ch.label, offsetDiv);
        if (hXml) xml.push(hXml);
      }
    } else if (m.chordLabel) {
      const hXml = buildHarmonyXml(m.chordLabel);
      if (hXml) xml.push(hXml);
    }

    // Dynamic marking (ppp..fff / fp / sfz)
    if (m.dynamic) {
      const validDyn = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'fp', 'sfz'].includes(m.dynamic)
        ? m.dynamic
        : 'mf';
      xml.push('      <direction placement="below">');
      xml.push(`        <direction-type><dynamics><${validDyn}/></dynamics></direction-type>`);
      xml.push('        <staff>1</staff>');
      xml.push('      </direction>');
    }

    // 8va Octave Shift start/stop on Treble (MusicXML uses type="down" for 8va alta display)
    if (want8va && !active8va) {
      xml.push('      <direction placement="above">');
      xml.push('        <direction-type><octave-shift type="down" size="8"/></direction-type>');
      xml.push('        <staff>1</staff>');
      xml.push('      </direction>');
      active8va = true;
    } else if (!want8va && active8va) {
      xml.push('      <direction placement="above">');
      xml.push('        <direction-type><octave-shift type="stop" size="8"/></direction-type>');
      xml.push('        <staff>1</staff>');
      xml.push('      </direction>');
      active8va = false;
    }

    // Staff 1: Treble Voice 1 (+ optional Voice 2 for Multi-Voice Polyphony!)
    const hasTrebleV2 = Boolean(m.trebleVoice2 && m.trebleVoice2.length > 0);
    // Restore actual sounding pitch for MusicXML (+12 for 8va display, -12 for Tenor G-clef 8vb display)
    const trebleShift = want8va ? 12 : isTenor8vb ? -12 : 0;
    const trebleHp = m.hairpin?.staff === 'treble' ? m.hairpin : undefined;
    const t1 = buildVoiceEventsXml(
      m.treble,
      1,
      1,
      measureDivisions,
      divisionsPerQuarter,
      trebleShift,
      hasTrebleV2 ? 'up' : undefined,
      trebleHp,
      Boolean(m.caesuraAtEnd)
    );
    xml.push(t1.xml);

    if (hasTrebleV2 && m.trebleVoice2) {
      xml.push(`      <backup><duration>${t1.totalDivisions}</duration></backup>`);
      const t2 = buildVoiceEventsXml(
        m.trebleVoice2,
        2,
        1,
        measureDivisions,
        divisionsPerQuarter,
        trebleShift,
        'down'
      );
      xml.push(t2.xml);
    }

    // Staff 2: Bass Voice 1 (+ optional Voice 2 for sustained bass anchors!)
    if (!isMelodyOnlyScore) {
      xml.push(`      <backup><duration>${t1.totalDivisions}</duration></backup>`);

      if (want8vb && !active8vb) {
        xml.push('      <direction placement="below">');
        xml.push('        <direction-type><octave-shift type="up" size="8"/></direction-type>');
        xml.push('        <staff>2</staff>');
        xml.push('      </direction>');
        active8vb = true;
      } else if (!want8vb && active8vb) {
        xml.push('      <direction placement="below">');
        xml.push('        <direction-type><octave-shift type="stop" size="8"/></direction-type>');
        xml.push('        <staff>2</staff>');
        xml.push('      </direction>');
        active8vb = false;
      }

      const hasBassV2 = Boolean(m.bassVoice2 && m.bassVoice2.length > 0);
      const bassShift = want8vb ? -12 : 0; // Restore actual sounding pitch for MusicXML
      const bassHp = m.hairpin?.staff === 'bass' ? m.hairpin : undefined;
      const b1 = buildVoiceEventsXml(
        m.bass,
        5,
        2,
        measureDivisions,
        divisionsPerQuarter,
        bassShift,
        hasBassV2 ? 'up' : undefined,
        bassHp,
        Boolean(m.caesuraAtEnd)
      );
      xml.push(b1.xml);

      if (hasBassV2 && m.bassVoice2) {
        xml.push(`      <backup><duration>${b1.totalDivisions}</duration></backup>`);
        const b2 = buildVoiceEventsXml(
          m.bassVoice2,
          6,
          2,
          measureDivisions,
          divisionsPerQuarter,
          bassShift,
          'down'
        );
        xml.push(b2.xml);
      }
    }

    // Close open octave-shifts cleanly at the end of the piece
    if (isLast && active8va) {
      xml.push('      <direction placement="above">');
      xml.push('        <direction-type><octave-shift type="stop" size="8"/></direction-type>');
      xml.push('        <staff>1</staff>');
      xml.push('      </direction>');
      active8va = false;
    }
    if (isLast && active8vb) {
      xml.push('      <direction placement="below">');
      xml.push('        <direction-type><octave-shift type="stop" size="8"/></direction-type>');
      xml.push('        <staff>2</staff>');
      xml.push('      </direction>');
      active8vb = false;
    }

    if (isLast) {
      xml.push('      <barline location="right">');
      xml.push('        <bar-style>light-heavy</bar-style>');
      xml.push('      </barline>');
    } else if (m.sectionBarline === 'double') {
      xml.push('      <barline location="right">');
      xml.push('        <bar-style>light-light</bar-style>');
      xml.push('      </barline>');
    }

    xml.push('    </measure>');
  });

  xml.push('  </part>');
  xml.push('</score-partwise>');
  return xml.join('\n');
}
