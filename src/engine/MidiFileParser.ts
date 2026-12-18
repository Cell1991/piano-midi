import {
  ParsedMidiFile,
  ParsedMidiNote,
  ParsedPedalChange,
  ParsedPedalEvent,
  ParsedTempoEvent,
} from '../types/midi';

/**
 * Zero-dependency Standard MIDI File (.mid) parser supporting Format 0 & Format 1,
 * variable-length quantities, running status, and tempo map changes.
 */
export function parseMidiFile(buffer: ArrayBuffer, fileName = 'Untitled.mid'): ParsedMidiFile {
  const view = new DataView(buffer);
  let offset = 0;

  const readUint32 = (): number => {
    const val = view.getUint32(offset, false);
    offset += 4;
    return val;
  };

  const readUint16 = (): number => {
    const val = view.getUint16(offset, false);
    offset += 2;
    return val;
  };

  const readUint8 = (): number => {
    const val = view.getUint8(offset);
    offset += 1;
    return val;
  };

  const readStr = (len: number): string => {
    let s = '';
    for (let i = 0; i < len; i++) {
      s += String.fromCharCode(readUint8());
    }
    return s;
  };

  const readVarLen = (): number => {
    let value = 0;
    let byte = 0;
    do {
      byte = readUint8();
      value = (value << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    return value;
  };

  const headerId = readStr(4);
  if (headerId !== 'MThd') {
    throw new Error('Invalid MIDI file (missing MThd header)');
  }

  const headerLen = readUint32();
  readUint16(); // format
  const numTracks = readUint16();
  const division = readUint16();

  if (headerLen > 6) {
    offset += headerLen - 6;
  }

  const ticksPerBeat = division & 0x8000 ? 480 : division;

  interface RawEvent {
    tick: number;
    type: 'noteOn' | 'noteOff' | 'tempo' | 'pedal';
    note?: number;
    velocity?: number;
    channel?: number;
    track?: number;
    microsPerBeat?: number;
    pedalDown?: boolean;
  }

  const rawEvents: RawEvent[] = [];
  let detectedTimeSig: [number, number] | null = null;

  for (let t = 0; t < numTracks; t++) {
    if (offset + 8 > view.byteLength) break;
    const chunkId = readStr(4);
    const chunkLen = readUint32();
    const trackEnd = offset + chunkLen;

    if (chunkId !== 'MTrk') {
      offset = trackEnd;
      continue;
    }

    let currentTick = 0;
    let runningStatus = 0;

    while (offset < trackEnd) {
      const delta = readVarLen();
      currentTick += delta;

      let statusByte = readUint8();
      if (statusByte < 0x80) {
        // Running status: reuse last statusByte, rewind 1 byte
        offset -= 1;
        statusByte = runningStatus;
      } else {
        runningStatus = statusByte;
      }

      if (statusByte === 0xff) {
        // Meta event
        const metaType = readUint8();
        const len = readVarLen();
        if (metaType === 0x51 && len === 3) {
          const b0 = readUint8();
          const b1 = readUint8();
          const b2 = readUint8();
          const microsPerBeat = (b0 << 16) | (b1 << 8) | b2;
          rawEvents.push({ tick: currentTick, type: 'tempo', microsPerBeat });
        } else if (metaType === 0x58 && len >= 2) {
          const num = readUint8();
          const denPow = readUint8();
          offset += len - 2;
          if (!detectedTimeSig) {
            detectedTimeSig = [num, Math.pow(2, denPow)];
          }
        } else {
          offset += len;
        }
      } else if (statusByte === 0xf0 || statusByte === 0xf7) {
        const len = readVarLen();
        offset += len;
      } else {
        const eventType = statusByte & 0xf0;
        const channel = statusByte & 0x0f;

        if (eventType === 0x90) {
          const note = readUint8();
          const velocity = readUint8();
          rawEvents.push({
            tick: currentTick,
            type: velocity > 0 ? 'noteOn' : 'noteOff',
            note,
            velocity,
            channel,
            track: t,
          });
        } else if (eventType === 0x80) {
          const note = readUint8();
          readUint8(); // velocity
          rawEvents.push({
            tick: currentTick,
            type: 'noteOff',
            note,
            channel,
            track: t,
          });
        } else if (eventType === 0xb0) {
          const controller = readUint8();
          const value = readUint8();
          if (controller === 64) {
            rawEvents.push({
              tick: currentTick,
              type: 'pedal',
              pedalDown: value >= 64,
              channel,
              track: t,
            });
          }
        } else if (eventType === 0xc0 || eventType === 0xd0) {
          readUint8();
        } else {
          readUint8();
          readUint8();
        }
      }
    }

    offset = trackEnd;
  }

  // Sort all events chronologically by tick (tempo first on ties)
  rawEvents.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    if (a.type === 'tempo' && b.type !== 'tempo') return -1;
    if (b.type === 'tempo' && a.type !== 'tempo') return 1;
    return 0;
  });

  // Convert ticks to milliseconds using tempo map
  let currentMicrosPerBeat = 500000; // Default 120 BPM
  const tempoNoteCounts = new Map<number, number>();
  let lastTick = 0;
  let currentMs = 0;

  const activeNotes = new Map<
    string,
    { startMs: number; startTick: number; velocity: number; channel: number; track: number }
  >();
  const notes: ParsedMidiNote[] = [];
  const rawPedals: ParsedPedalEvent[] = [];
  const rawPedalChanges: ParsedPedalChange[] = [];
  const tempoChanges: ParsedTempoEvent[] = [{ beat: 0, bpm: 120, timeMs: 0 }];
  let pedalDownStartMs: number | null = null;
  let lastRawPedalDown: boolean | null = null;

  for (const ev of rawEvents) {
    const deltaTicks = ev.tick - lastTick;
    if (deltaTicks > 0) {
      currentMs += (deltaTicks * currentMicrosPerBeat) / (ticksPerBeat * 1000);
      lastTick = ev.tick;
    }

    if (ev.type === 'tempo' && ev.microsPerBeat) {
      currentMicrosPerBeat = ev.microsPerBeat;
      const beat = ev.tick / ticksPerBeat;
      const bpmVal = 60000000 / ev.microsPerBeat;
      const lastTempo = tempoChanges[tempoChanges.length - 1];
      if (lastTempo && Math.abs(lastTempo.beat - beat) < 1e-4) {
        lastTempo.bpm = bpmVal;
        lastTempo.timeMs = currentMs;
      } else {
        tempoChanges.push({ beat, bpm: bpmVal, timeMs: currentMs });
      }
    } else if (ev.type === 'pedal') {
      const isDown = Boolean(ev.pedalDown);
      if (isDown !== lastRawPedalDown) {
        const lastChange = rawPedalChanges[rawPedalChanges.length - 1];
        if (lastChange && Math.abs(lastChange.timeMs - currentMs) < 0.5) {
          lastChange.down = isDown;
        } else {
          rawPedalChanges.push({ timeMs: currentMs, down: isDown });
        }
        lastRawPedalDown = isDown;
      }
      if (isDown) {
        if (pedalDownStartMs === null) {
          pedalDownStartMs = currentMs;
        }
      } else if (pedalDownStartMs !== null) {
        if (currentMs - pedalDownStartMs >= 160) {
          rawPedals.push({ startTimeMs: pedalDownStartMs, endTimeMs: currentMs });
        }
        pedalDownStartMs = null;
      }
    } else if (ev.type === 'noteOn' && ev.note !== undefined) {
      tempoNoteCounts.set(
        currentMicrosPerBeat,
        (tempoNoteCounts.get(currentMicrosPerBeat) ?? 0) + 1
      );
      const key = `${ev.channel ?? 0}:${ev.note}`;
      activeNotes.set(key, {
        startMs: currentMs,
        startTick: ev.tick,
        velocity: ev.velocity ?? 90,
        channel: ev.channel ?? 0,
        track: ev.track ?? 0,
      });
    } else if (ev.type === 'noteOff' && ev.note !== undefined) {
      const key = `${ev.channel ?? 0}:${ev.note}`;
      const start = activeNotes.get(key);
      if (start) {
        const durTicks = Math.max(1, ev.tick - start.startTick);
        notes.push({
          note: ev.note,
          velocity: start.velocity,
          startTimeMs: start.startMs,
          durationMs: Math.max(40, currentMs - start.startMs),
          channel: start.channel,
          track: start.track,
          startBeat: start.startTick / ticksPerBeat,
          durationBeats: durTicks / ticksPerBeat,
        });
        activeNotes.delete(key);
      }
    }
  }

  // Close any dangling notes
  for (const [key, start] of activeNotes.entries()) {
    const note = parseInt(key.split(':')[1], 10);
    const durTicks = Math.max(1, lastTick - start.startTick);
    notes.push({
      note,
      velocity: start.velocity,
      startTimeMs: start.startMs,
      durationMs: Math.max(150, currentMs - start.startMs),
      channel: start.channel,
      track: start.track,
      startBeat: start.startTick / ticksPerBeat,
      durationBeats: durTicks / ticksPerBeat,
    });
  }

  notes.sort((a, b) => a.startTimeMs - b.startTimeMs);
  const durationMs = notes.reduce(
    (max, n) => Math.max(max, n.startTimeMs + n.durationMs),
    0
  );

  let dominantMicrosPerBeat = 500000;
  let maxTempoNotes = -1;
  for (const [mpb, count] of tempoNoteCounts.entries()) {
    if (count > maxTempoNotes) {
      maxTempoNotes = count;
      dominantMicrosPerBeat = mpb;
    }
  }

  const nativeBpm = Math.max(
    30,
    Math.min(300, Math.round(60000000 / dominantMicrosPerBeat))
  );

  // Close any dangling sustain pedal at end of piece
  if (pedalDownStartMs !== null && currentMs - pedalDownStartMs >= 160) {
    rawPedals.push({ startTimeMs: pedalDownStartMs, endTimeMs: currentMs });
  }
  if (lastRawPedalDown === true) {
    rawPedalChanges.push({ timeMs: Math.max(durationMs, currentMs), down: false });
  }

  // Merge micro-repedals (< 90ms gap) for clean musical engraving
  const pedalEvents: ParsedPedalEvent[] = [];
  for (const p of rawPedals) {
    const prev = pedalEvents[pedalEvents.length - 1];
    if (prev && p.startTimeMs - prev.endTimeMs < 90) {
      prev.endTimeMs = p.endTimeMs;
    } else {
      pedalEvents.push({ ...p });
    }
  }

  return {
    name: fileName,
    durationMs,
    notes,
    tracks: numTracks,
    bpm: nativeBpm,
    timeSignature: detectedTimeSig ?? [4, 4],
    pedalEvents: pedalEvents.length > 0 ? pedalEvents : undefined,
    rawPedalChanges: rawPedalChanges.length > 0 ? rawPedalChanges : undefined,
    tempoChanges,
  };
}
