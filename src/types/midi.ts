export type KeyRangePreset = '88' | '76' | '61' | '49';

export type SoundPreset = 'grand' | 'steinway' | 'sf2' | 'epiano' | 'synth' | 'pad';

export type PianoVoicing = 'studio_ballad' | 'concert_hall' | 'intimate_felt' | 'bright_stage';

export type AcousticSpace = 'studio_room' | 'concert_hall' | 'scoring_stage' | 'cathedral';

export type PracticeMode = 'free' | 'playalong';

export type EffectStyle = 'minimal' | 'aurora' | 'laser' | 'sparks' | 'prism';

export type NoteSource = 'midi' | 'keyboard' | 'pointer' | 'player';

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export interface ParsedMidiNote {
  note: number;
  velocity: number;
  startTimeMs: number;
  durationMs: number;
  channel: number;
  track: number;
  /** Exact musical beat position & duration from MIDI ticks (immune to rubato/tempo changes) */
  startBeat?: number;
  durationBeats?: number;
}

export interface ParsedPedalEvent {
  startTimeMs: number;
  endTimeMs: number;
}

export interface ParsedPedalChange {
  timeMs: number;
  down: boolean;
}

export interface ParsedTempoEvent {
  beat: number;
  bpm: number;
  timeMs: number;
}

export interface ParsedMidiFile {
  name: string;
  durationMs: number;
  notes: ParsedMidiNote[];
  tracks: number;
  bpm: number;
  timeSignature: [number, number];
  /** Merged sustain intervals for clean musical score engraving (Ped. ___ *) */
  pedalEvents?: ParsedPedalEvent[];
  /** Exact chronological CC64 down/up transitions for expressive audio playback (preserves quick syncopated repedals) */
  rawPedalChanges?: ParsedPedalChange[];
  tempoChanges?: ParsedTempoEvent[];
}

export interface VisualizerTheme {
  id: string;
  name: string;
  background: string;
  backgroundSecondary: string;
  whiteKeyColor: string;
  whiteKeyPressed: string;
  blackKeyColor: string;
  blackKeyPressed: string;
  notePrimary: string;
  noteSecondary: string;
  noteBlackKey: string;
  glowColor: string;
  gridColor: string;
  transparentBg?: boolean;
}

export interface VisualizerSettings {
  themeId: string;
  customTheme: VisualizerTheme;
  keyRange: KeyRangePreset;
  barSpeedPxPerSec: number;
  barRadius: number;
  glowIntensity: number;
  particlesEnabled: boolean;
  effectStyle: EffectStyle;
  showNoteNames: boolean;
  showChordHud?: boolean;
  showGridLines: boolean;
  showVelocityOpacity: boolean;
  zenMode: boolean;
}

export interface ChordResult {
  name: string;
  root: string;
  quality: string;
  bass: string;
  notes: string[];
  midiNotes: number[];
}

export const KEY_RANGES: Record<KeyRangePreset, { min: number; max: number; label: string }> = {
  '88': { min: 21, max: 108, label: '88 Keys (A0–C8)' },
  '76': { min: 28, max: 103, label: '76 Keys (E1–G7)' },
  '61': { min: 36, max: 96, label: '61 Keys (C2–C7)' },
  '49': { min: 36, max: 84, label: '49 Keys (C2–C6)' },
};
