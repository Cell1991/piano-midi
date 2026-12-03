import React from 'react';
import { EyeOff, RotateCcw, Sliders, X } from 'lucide-react';
import { PRESET_THEMES } from '../engine/themes';
import { KEY_RANGES, EffectStyle, KeyRangePreset, VisualizerSettings, VisualizerTheme } from '../types/midi';

interface ThemeStudioPanelProps {
  open: boolean;
  onClose: () => void;
  settings: VisualizerSettings;
  onChange: (next: VisualizerSettings) => void;
  reverbMix?: number;
  onReverbChange?: (mix: number) => void;
  onResetDefaults?: () => void;
}

const EFFECT_STYLES: { id: EffectStyle; label: string; desc: string }[] = [
  { id: 'minimal', label: 'Minimal', desc: 'Clean & refined' },
  { id: 'aurora', label: 'Aurora', desc: 'Rising aura beams' },
  { id: 'laser', label: 'Laser', desc: 'Shockwave rings' },
  { id: 'sparks', label: 'Sparks', desc: 'Dynamic embers' },
  { id: 'prism', label: 'Prism', desc: 'Spectrum & shimmer' },
];

export const ThemeStudioPanel: React.FC<ThemeStudioPanelProps> = React.memo(({
  open,
  onClose,
  settings,
  onChange,
  reverbMix = 0.24,
  onReverbChange,
  onResetDefaults,
}) => {
  if (!open) return null;

  const updateThemeField = (field: keyof VisualizerTheme, value: string | boolean) => {
    onChange({
      ...settings,
      themeId: 'custom',
      customTheme: {
        ...settings.customTheme,
        [field]: value,
      },
    });
  };

  const selectPreset = (theme: VisualizerTheme) => {
    onChange({
      ...settings,
      themeId: theme.id,
      customTheme: { ...theme },
    });
  };

  return (
    <aside className="minimal-scroll fixed bottom-0 right-0 top-[54px] z-40 w-[348px] max-w-[92vw] overflow-y-auto border-l border-white/[0.07] bg-[#101014]/96 p-6 text-[#F4F1EA] backdrop-blur-2xl">
      <div className="mb-6 flex items-center justify-between border-b border-white/[0.07] pb-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#9A9892]">
            Visual Atelier
          </p>
          <h2 className="font-editorial mt-0.5 text-[26px] italic leading-tight text-[#F4F1EA]">
            Studio
          </h2>
        </div>
        <button
          onClick={onClose}
          className="rounded-lg p-1.5 text-[#9A9892] transition hover:bg-white/[0.06] hover:text-[#F4F1EA]"
          title="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Preset Themes */}
      <div className="mb-6">
        <label className="mb-2.5 block font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          Presets
        </label>
        <div className="grid grid-cols-2 gap-2">
          {PRESET_THEMES.map((t) => {
            const active = settings.themeId === t.id;
            return (
              <button
                key={t.id}
                onClick={() => selectPreset(t)}
                className={`flex flex-col gap-2 rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-[#D8A35D]/55 bg-[#D8A35D]/[0.10] text-[#FAF8F4]'
                    : 'border-white/[0.07] bg-white/[0.02] text-[#D2CFC8] hover:border-white/[0.16] hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center gap-1">
                  <span
                    className="h-2 w-5 rounded-[3px] border border-white/15"
                    style={{ background: t.notePrimary }}
                  />
                  <span
                    className="h-2 w-5 rounded-[3px] border border-white/15"
                    style={{ background: t.noteSecondary }}
                  />
                  <span
                    className="h-2 w-5 rounded-[3px] border border-white/15"
                    style={{ background: t.noteBlackKey }}
                  />
                </div>
                <span className="truncate text-[13.5px] font-medium">{t.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Colors */}
      <div className="mb-6 space-y-2.5">
        <label className="block font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          Palette
        </label>
        <div className="grid grid-cols-2 gap-2 text-[13px] text-[#D2CFC8]">
          <label className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2">
            <span>Primary Note</span>
            <input
              type="color"
              value={settings.customTheme.notePrimary}
              onChange={(e) => updateThemeField('notePrimary', e.target.value)}
              className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent"
            />
          </label>
          <label className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2">
            <span>Gradient Top</span>
            <input
              type="color"
              value={settings.customTheme.noteSecondary}
              onChange={(e) => updateThemeField('noteSecondary', e.target.value)}
              className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent"
            />
          </label>
          <label className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2">
            <span>Black Keys</span>
            <input
              type="color"
              value={settings.customTheme.noteBlackKey}
              onChange={(e) => updateThemeField('noteBlackKey', e.target.value)}
              className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent"
            />
          </label>
          <label className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2">
            <span>Glow Color</span>
            <input
              type="color"
              value={settings.customTheme.glowColor}
              onChange={(e) => updateThemeField('glowColor', e.target.value)}
              className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent"
            />
          </label>
        </div>
      </div>

      {/* Visual FX Style */}
      <div className="mb-6">
        <label className="mb-2 block font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          Visual FX
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          {EFFECT_STYLES.map((fx) => {
            const active = settings.effectStyle === fx.id;
            return (
              <button
                key={fx.id}
                onClick={() => onChange({ ...settings, effectStyle: fx.id })}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-[#D8A35D]/55 bg-[#D8A35D]/[0.10] text-[#FAF8F4]'
                    : 'border-white/[0.07] bg-white/[0.02] text-[#D2CFC8] hover:border-white/[0.16]'
                }`}
              >
                <div className="text-[13.5px] font-semibold">{fx.label}</div>
                <div className={`mt-0.5 text-[12px] ${active ? 'text-[#E0CEB6]' : 'text-[#9A9892]'}`}>
                  {fx.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Keyboard Range */}
      <div className="mb-6">
        <label className="mb-2 block font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          Keyboard Range
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.keys(KEY_RANGES) as KeyRangePreset[]).map((preset) => (
            <button
              key={preset}
              onClick={() => onChange({ ...settings, keyRange: preset })}
              className={`rounded-lg border py-2 font-mono text-[13px] font-medium transition ${
                settings.keyRange === preset
                  ? 'border-[#EFECE6]/70 bg-[#EFECE6] text-[#0B0B0D]'
                  : 'border-white/[0.08] bg-white/[0.025] text-[#B8B5AE] hover:bg-white/[0.06] hover:text-[#F4F1EA]'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {/* Visual Sliders */}
      <div className="mb-6 space-y-4">
        <div className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          <Sliders className="h-3.5 w-3.5" />
          <span>Parameters</span>
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-[13px]">
            <span className="text-[#D2CFC8]">Note Speed</span>
            <span className="font-mono text-[#F4F1EA]">{settings.barSpeedPxPerSec} px/s</span>
          </div>
          <input
            type="range"
            min={120}
            max={650}
            step={10}
            value={settings.barSpeedPxPerSec}
            onChange={(e) =>
              onChange({ ...settings, barSpeedPxPerSec: Number(e.target.value) })
            }
            className="minimal-slider-light w-full"
          />
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-[13px]">
            <span className="text-[#D2CFC8]">Glow Intensity</span>
            <span className="font-mono text-[#F4F1EA]">{settings.glowIntensity}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={36}
            step={2}
            value={settings.glowIntensity}
            onChange={(e) =>
              onChange({ ...settings, glowIntensity: Number(e.target.value) })
            }
            className="minimal-slider-light w-full"
          />
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-[13px]">
            <span className="text-[#D2CFC8]">Note Corner Radius</span>
            <span className="font-mono text-[#F4F1EA]">{settings.barRadius}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={14}
            step={1}
            value={settings.barRadius}
            onChange={(e) =>
              onChange({ ...settings, barRadius: Number(e.target.value) })
            }
            className="minimal-slider-light w-full"
          />
        </div>
        {onReverbChange && (
          <div>
            <div className="mb-1.5 flex justify-between text-[13px]">
              <span className="text-[#D2CFC8]">Concert Hall Reverb</span>
              <span className="font-mono text-[#F4F1EA]">{Math.round(reverbMix * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.55}
              step={0.02}
              value={reverbMix}
              onChange={(e) => onReverbChange(Number(e.target.value))}
              className="minimal-slider-light w-full"
            />
          </div>
        )}
      </div>

      {/* Toggles */}
      <div className="space-y-2 text-[13px]">
        <div className="pb-1 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#9A9892]">
          Display Options
        </div>

        {[
          { key: 'particlesEnabled', label: 'Key Strike Particles' },
          { key: 'showChordHud', label: 'Live Chord HUD' },
          { key: 'showNoteNames', label: 'Key Note Labels' },
          { key: 'showGridLines', label: 'Octave Grid Lines' },
          { key: 'showVelocityOpacity', label: 'Dynamic Velocity Opacity' },
        ].map((item) => {
          const checked =
            item.key === 'showChordHud'
              ? settings.showChordHud !== false
              : (settings[item.key as keyof VisualizerSettings] as boolean);
          return (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-[#D2CFC8] transition hover:bg-white/[0.05] hover:text-[#F4F1EA]"
            >
              <span>{item.label}</span>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) =>
                  onChange({ ...settings, [item.key]: e.target.checked })
                }
                className="h-4 w-4 accent-[#D8A35D]"
              />
            </label>
          );
        })}

        <div className="mt-5 space-y-2 border-t border-white/[0.07] pt-4">
          <button
            onClick={() => onChange({ ...settings, zenMode: true })}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.11] bg-white/[0.05] py-2.5 text-[13.5px] font-medium text-[#F4F1EA] transition hover:bg-white/[0.09]"
          >
            <EyeOff className="h-4 w-4" />
            <span>Zen / OBS Mode (Hide UI)</span>
          </button>

          {onResetDefaults && (
            <button
              onClick={onResetDefaults}
              className="flex w-full items-center justify-center gap-2 rounded-lg py-2 text-[13px] font-medium text-[#9A9892] transition hover:bg-white/[0.05] hover:text-[#F4F1EA]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset to Defaults</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
});
ThemeStudioPanel.displayName = 'ThemeStudioPanel';
