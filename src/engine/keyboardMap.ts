// Two-octave physical QWERTY piano layout (C3–E5) using KeyboardEvent.code (works on Thai & English layouts)
export const KEYBOARD_CODE_MAP: Record<string, number> = {
  KeyZ: 48,
  KeyS: 49,
  KeyX: 50,
  KeyD: 51,
  KeyC: 52,
  KeyV: 53,
  KeyG: 54,
  KeyB: 55,
  KeyH: 56,
  KeyN: 57,
  KeyJ: 58,
  KeyM: 59,
  Comma: 60,
  KeyL: 61,
  Period: 62,
  Semicolon: 63,
  Slash: 64,
  KeyQ: 60,
  Digit2: 61,
  KeyW: 62,
  Digit3: 63,
  KeyE: 64,
  KeyR: 65,
  Digit5: 66,
  KeyT: 67,
  Digit6: 68,
  KeyY: 69,
  Digit7: 70,
  KeyU: 71,
  KeyI: 72,
  Digit9: 73,
  KeyO: 74,
  Digit0: 75,
  KeyP: 76,
};

// Primary clean labels per base MIDI note for on-key display
const BASE_NOTE_TO_LABEL: Record<number, string> = {
  48: 'Z',
  49: 'S',
  50: 'X',
  51: 'D',
  52: 'C',
  53: 'V',
  54: 'G',
  55: 'B',
  56: 'H',
  57: 'N',
  58: 'J',
  59: 'M',
  60: 'Q',
  61: '2',
  62: 'W',
  63: '3',
  64: 'E',
  65: 'R',
  66: '5',
  67: 'T',
  68: '6',
  69: 'Y',
  70: '7',
  71: 'U',
  72: 'I',
  73: '9',
  74: 'O',
  75: '0',
  76: 'P',
};

export function getNoteToKeyLabelMap(octaveShift: number): Map<number, string> {
  const map = new Map<number, string>();
  const shift = octaveShift * 12;
  for (const [baseStr, label] of Object.entries(BASE_NOTE_TO_LABEL)) {
    const note = Number(baseStr) + shift;
    if (note >= 21 && note <= 108) {
      map.set(note, label);
    }
  }
  return map;
}
