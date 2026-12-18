import React, { createContext, useContext } from 'react';
import { AudioEngine } from '../engine/AudioEngine';
import { MetronomeEngine } from '../engine/MetronomeEngine';
import { MidiEngine } from '../engine/MidiEngine';
import { NativeAudioBridge } from '../engine/NativeAudioBridge';

export interface EngineContextValue {
  midiEngine: MidiEngine;
  audioEngine: AudioEngine;
  nativeBridge: NativeAudioBridge;
  metronome: MetronomeEngine;
  unlockAudio: () => void;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  onPanic: () => void;
}

const EngineContext = createContext<EngineContextValue | null>(null);

interface EngineProviderProps {
  value: EngineContextValue;
  children: React.ReactNode;
}

export const EngineProvider: React.FC<EngineProviderProps> = ({ value, children }) => (
  <EngineContext.Provider value={value}>{children}</EngineContext.Provider>
);

export function useEngines(): EngineContextValue {
  const ctx = useContext(EngineContext);
  if (!ctx) {
    throw new Error('useEngines must be used within an EngineProvider');
  }
  return ctx;
}
