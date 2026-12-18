import React, { createContext, useContext } from 'react';
import { AudioLatencyMode, SampleLoadStatus, SoundFontInfo } from '../engine/AudioEngine';
import { NativeAudioStatus } from '../engine/NativeAudioBridge';
import { AcousticSpace, MidiDeviceInfo, PianoVoicing, SoundPreset } from '../types/midi';

export interface AudioMidiContextValue {
  // Sound & SF2 state
  soundPreset: SoundPreset;
  onPresetChange: (preset: SoundPreset) => void;
  pianoVoicing: PianoVoicing;
  onPianoVoicingChange: (voicing: PianoVoicing) => void;
  acousticSpace: AcousticSpace;
  onAcousticSpaceChange: (space: AcousticSpace) => void;
  sympatheticResonance: number;
  onSympatheticResonanceChange: (depth: number) => void;
  sampleStatus: SampleLoadStatus;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  volume: number;
  onVolumeChange: (v: number) => void;
  reverbMix: number;
  onReverbChange: (mix: number) => void;
  sf2Info: SoundFontInfo | null;
  sf2Loading: boolean;
  sf2Error: string | null;
  onImportSf2Click: () => void;
  onSelectSf2Preset: (presetIndex: number) => void;
  // Latency & Native status
  audioLatencyMode: AudioLatencyMode;
  onAudioLatencyModeChange: (mode: AudioLatencyMode) => void;
  latencyMs: number | null;
  audioLatencyMs: number | null;
  trimSavedMs: number;
  nativeStatus: NativeAudioStatus | null;
  onOpenNativeStudio: () => void;
  // MIDI I/O
  midiSupported: boolean;
  midiError: string | null;
  inputDevices: MidiDeviceInfo[];
  selectedInput: string;
  onSelectInput: (id: string) => void;
  outputDevices: MidiDeviceInfo[];
  selectedOutput: string;
  onSelectOutput: (id: string) => void;
}

const AudioMidiContext = createContext<AudioMidiContextValue | null>(null);

interface AudioMidiProviderProps {
  value: AudioMidiContextValue;
  children: React.ReactNode;
}

export const AudioMidiProvider: React.FC<AudioMidiProviderProps> = ({ value, children }) => (
  <AudioMidiContext.Provider value={value}>{children}</AudioMidiContext.Provider>
);

export function useAudioMidi(): AudioMidiContextValue {
  const ctx = useContext(AudioMidiContext);
  if (!ctx) {
    throw new Error('useAudioMidi must be used within an AudioMidiProvider');
  }
  return ctx;
}
