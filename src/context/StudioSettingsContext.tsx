import React, { createContext, useContext } from 'react';
import { VisualizerSettings } from '../types/midi';

export interface StudioSettingsContextValue {
  settings: VisualizerSettings;
  setSettings: React.Dispatch<React.SetStateAction<VisualizerSettings>>;
  onResetDefaults: () => void;
  onEnterZenMode: () => void;
  keyboardPlayEnabled: boolean;
  onToggleKeyboardPlay: () => void;
  keyboardOctaveShift: number;
}

const StudioSettingsContext = createContext<StudioSettingsContextValue | null>(null);

interface StudioSettingsProviderProps {
  value: StudioSettingsContextValue;
  children: React.ReactNode;
}

export const StudioSettingsProvider: React.FC<StudioSettingsProviderProps> = ({
  value,
  children,
}) => <StudioSettingsContext.Provider value={value}>{children}</StudioSettingsContext.Provider>;

export function useStudioSettings(): StudioSettingsContextValue {
  const ctx = useContext(StudioSettingsContext);
  if (!ctx) {
    throw new Error('useStudioSettings must be used within a StudioSettingsProvider');
  }
  return ctx;
}
