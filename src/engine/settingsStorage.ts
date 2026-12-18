import { PRESET_THEMES } from './themes';
import { AcousticSpace, PianoVoicing, SoundPreset, VisualizerSettings } from '../types/midi';

export const SETTINGS_STORAGE_KEY = 'piamid_user_settings_v3';

export interface PersistedAppSettings {
  visualizer: VisualizerSettings;
  audioEnabled: boolean;
  soundPreset: SoundPreset;
  pianoVoicing: PianoVoicing;
  acousticSpace: AcousticSpace;
  sympatheticResonance: number;
  volume: number;
  reverbMix: number;
  metronomeVolume: number;
  timeSignature: [number, number];
  keyboardPlayEnabled: boolean;
  keyboardOctaveShift: number;
}

export const DEFAULT_VISUALIZER_SETTINGS: VisualizerSettings = {
  themeId: PRESET_THEMES[0].id,
  customTheme: { ...PRESET_THEMES[0] },
  keyRange: '88',
  barSpeedPxPerSec: 260,
  barRadius: 6,
  glowIntensity: 10,
  particlesEnabled: false,
  effectStyle: 'aurora',
  showNoteNames: true,
  showChordHud: true,
  showGridLines: true,
  showVelocityOpacity: true,
  zenMode: false,
};

export function createDefaultAppSettings(): PersistedAppSettings {
  return {
    visualizer: {
      ...DEFAULT_VISUALIZER_SETTINGS,
      customTheme: { ...DEFAULT_VISUALIZER_SETTINGS.customTheme },
    },
    audioEnabled: true,
    soundPreset: 'grand',
    pianoVoicing: 'studio_ballad',
    acousticSpace: 'studio_room',
    sympatheticResonance: 0.6,
    volume: 0.82,
    reverbMix: 0.28,
    metronomeVolume: 0.65,
    timeSignature: [4, 4],
    keyboardPlayEnabled: true,
    keyboardOctaveShift: 0,
  };
}

export function loadPersistedSettings(): PersistedAppSettings {
  const defaults = createDefaultAppSettings();
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedAppSettings>;

    const vis = parsed.visualizer ?? ({} as Partial<VisualizerSettings>);
    const useLatestDefaultTheme = !vis.themeId || vis.themeId === 'obsidian-ivory';
    const mergedVisualizer: VisualizerSettings = {
      ...defaults.visualizer,
      ...vis,
      customTheme: useLatestDefaultTheme
        ? { ...defaults.visualizer.customTheme }
        : {
            ...defaults.visualizer.customTheme,
            ...(vis.customTheme ?? {}),
          },
      // Never lock the user in Zen mode on page refresh
      zenMode: false,
    };

    const validPresets: SoundPreset[] = ['grand', 'steinway', 'epiano', 'synth', 'pad'];
    const soundPreset = validPresets.includes(parsed.soundPreset as SoundPreset)
      ? (parsed.soundPreset as SoundPreset)
      : defaults.soundPreset;

    const validVoicings: PianoVoicing[] = [
      'studio_ballad',
      'concert_hall',
      'intimate_felt',
      'bright_stage',
    ];
    const pianoVoicing = validVoicings.includes(parsed.pianoVoicing as PianoVoicing)
      ? (parsed.pianoVoicing as PianoVoicing)
      : defaults.pianoVoicing;

    const validSpaces: AcousticSpace[] = [
      'studio_room',
      'scoring_stage',
      'concert_hall',
      'cathedral',
    ];
    const acousticSpace = validSpaces.includes(parsed.acousticSpace as AcousticSpace)
      ? (parsed.acousticSpace as AcousticSpace)
      : defaults.acousticSpace;

    const sympatheticResonance =
      typeof parsed.sympatheticResonance === 'number'
        ? Math.max(0, Math.min(1, parsed.sympatheticResonance))
        : defaults.sympatheticResonance;

    const timeSig =
      Array.isArray(parsed.timeSignature) &&
      parsed.timeSignature.length === 2 &&
      typeof parsed.timeSignature[0] === 'number' &&
      typeof parsed.timeSignature[1] === 'number'
        ? ([parsed.timeSignature[0], parsed.timeSignature[1]] as [number, number])
        : defaults.timeSignature;

    return {
      visualizer: mergedVisualizer,
      audioEnabled:
        typeof parsed.audioEnabled === 'boolean' ? parsed.audioEnabled : defaults.audioEnabled,
      soundPreset,
      pianoVoicing,
      acousticSpace,
      sympatheticResonance,
      volume: typeof parsed.volume === 'number' ? parsed.volume : defaults.volume,
      reverbMix: typeof parsed.reverbMix === 'number' ? parsed.reverbMix : defaults.reverbMix,
      metronomeVolume:
        typeof parsed.metronomeVolume === 'number'
          ? parsed.metronomeVolume
          : defaults.metronomeVolume,
      timeSignature: timeSig,
      keyboardPlayEnabled:
        typeof parsed.keyboardPlayEnabled === 'boolean'
          ? parsed.keyboardPlayEnabled
          : defaults.keyboardPlayEnabled,
      keyboardOctaveShift:
        typeof parsed.keyboardOctaveShift === 'number'
          ? Math.max(-2, Math.min(2, Math.round(parsed.keyboardOctaveShift)))
          : defaults.keyboardOctaveShift,
    };
  } catch {
    return defaults;
  }
}

export function savePersistedSettings(next: PersistedAppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearPersistedSettings(): void {
  try {
    window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
