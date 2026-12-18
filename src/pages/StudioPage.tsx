import React, { useState } from 'react';
import {
  ArrowCounterClockwise,
  Broadcast,
  CaretRight,
  Check,
  CircleNotch,
  Faders,
  Keyboard,
  MusicNote,
  Palette,
  Pause,
  Play,
  SpeakerHigh,
  SpeakerSlash,
  UploadSimple,
} from '@phosphor-icons/react';
import { PRESET_THEMES } from '../engine/themes';
import { AudioLatencyMode, SampleLoadStatus, SoundFontInfo } from '../engine/AudioEngine';
import { NativeAudioStatus } from '../engine/NativeAudioBridge';
import { MidiEngine } from '../engine/MidiEngine';
import {
  AcousticSpace,
  EffectStyle,
  KEY_RANGES,
  KeyRangePreset,
  MidiDeviceInfo,
  PianoVoicing,
  SoundPreset,
  VisualizerSettings,
  VisualizerTheme,
} from '../types/midi';
import { ACOUSTIC_SPACES, PIANO_VOICINGS } from '../engine/StudioAcousticDSP';
import { GallerySlider, GallerySwitch } from '../components/ui/StudioControls';
import { GallerySelect } from '../components/GallerySelect';
import { StudioStagePreview } from '../components/StudioStagePreview';

interface StudioPageProps {
  midiEngine: MidiEngine;
  onUnlockAudio: () => void;
  settings: VisualizerSettings;
  onChangeSettings: (next: VisualizerSettings) => void;
  onResetDefaults?: () => void;
  onEnterZenMode?: () => void;
  // Sound Engine
  soundPreset: SoundPreset;
  onPresetChange: (preset: SoundPreset) => void;
  pianoVoicing: PianoVoicing;
  onPianoVoicingChange: (voicing: PianoVoicing) => void;
  acousticSpace: AcousticSpace;
  onAcousticSpaceChange: (space: AcousticSpace) => void;
  sympatheticResonance: number;
  onSympatheticResonanceChange: (depth: number) => void;
  sampleStatus: SampleLoadStatus;
  audioEnabled?: boolean;
  onToggleAudio?: () => void;
  volume: number;
  onVolumeChange: (v: number) => void;
  reverbMix: number;
  onReverbChange: (mix: number) => void;
  sf2Info: SoundFontInfo | null;
  sf2Loading: boolean;
  sf2Error: string | null;
  onImportSf2Click: () => void;
  onSelectSf2Preset: (presetIndex: number) => void;
  onAuditionChord: (midiNotes: number[], durationMs?: number) => void;
  audioLatencyMode: AudioLatencyMode;
  onAudioLatencyModeChange: (mode: AudioLatencyMode) => void;
  latencyMs: number | null;
  audioLatencyMs: number | null;
  trimSavedMs: number;
  nativeStatus: NativeAudioStatus | null;
  onOpenNativeStudio: () => void;
  // MIDI I/O & Computer Keyboard
  midiSupported: boolean;
  midiError: string | null;
  inputDevices: MidiDeviceInfo[];
  selectedInput: string;
  onSelectInput: (id: string) => void;
  outputDevices: MidiDeviceInfo[];
  selectedOutput: string;
  onSelectOutput: (id: string) => void;
  onPanic: () => void;
  keyboardPlayEnabled: boolean;
  onToggleKeyboardPlay: () => void;
  keyboardOctaveShift: number;
}

const EFFECT_STYLES: { id: EffectStyle; label: string; desc: string }[] = [
  { id: 'minimal', label: 'Minimal', desc: 'Clean' },
  { id: 'aurora', label: 'Aurora', desc: 'Aura beams' },
  { id: 'laser', label: 'Laser', desc: 'Shockwaves' },
  { id: 'sparks', label: 'Sparks', desc: 'Embers' },
  { id: 'prism', label: 'Prism', desc: 'Spectrum' },
];

const SOUND_PRESETS: { id: Exclude<SoundPreset, 'sf2'>; label: string; sub: string }[] = [
  { id: 'grand', label: 'Yamaha C5 Concert Grand', sub: '8-Layer Crossfade + Hall IR + Sympathetic' },
  { id: 'steinway', label: 'Steinway Concert Grand', sub: '4-Layer 48kHz Crossfade + Sympathetic' },
  { id: 'epiano', label: 'Electric Piano', sub: 'Warm vintage tine Rhodes synth' },
  { id: 'synth', label: 'Synth Lead', sub: 'Crisp analog poly-lead' },
  { id: 'pad', label: 'Warm Pad', sub: 'Lush harmonic concert pad' },
];

const VOICING_ORDER: PianoVoicing[] = [
  'studio_ballad',
  'concert_hall',
  'intimate_felt',
  'bright_stage',
];

const SPACE_ORDER: AcousticSpace[] = [
  'studio_room',
  'scoring_stage',
  'concert_hall',
  'cathedral',
];

/**
 * Full-Bleed 3-Pane Studio Workbench with a compact 16:9 Live Stage Monitor
 * in the center, surrounded cleanly on Left, Bottom, and Right by all modifiers.
 */
export const StudioPage: React.FC<StudioPageProps> = React.memo(
  ({
    midiEngine,
    onUnlockAudio,
    settings,
    onChangeSettings,
    soundPreset,
    onPresetChange,
    pianoVoicing,
    onPianoVoicingChange,
    acousticSpace,
    onAcousticSpaceChange,
    sympatheticResonance,
    onSympatheticResonanceChange,
    sampleStatus,
    volume,
    onVolumeChange,
    reverbMix,
    onReverbChange,
    sf2Info,
    sf2Loading,
    sf2Error,
    onImportSf2Click,
    onSelectSf2Preset,
    onAuditionChord,
    audioLatencyMode,
    onAudioLatencyModeChange,
    latencyMs,
    audioLatencyMs,
    trimSavedMs,
    nativeStatus,
    onOpenNativeStudio,
    midiSupported,
    midiError,
    inputDevices,
    selectedInput,
    onSelectInput,
    outputDevices,
    selectedOutput,
    onSelectOutput,
    onPanic,
    keyboardPlayEnabled,
    onToggleKeyboardPlay,
    keyboardOctaveShift,
  }) => {
    const [demoPlaying, setDemoPlaying] = useState(true);
    const [demoSoundEnabled, setDemoSoundEnabled] = useState(false);

    const updateThemeField = (field: keyof VisualizerTheme, value: string | boolean) => {
      onChangeSettings({
        ...settings,
        themeId: 'custom',
        customTheme: {
          ...settings.customTheme,
          [field]: value,
        },
      });
    };

    const selectPreset = (theme: VisualizerTheme) => {
      onChangeSettings({
        ...settings,
        themeId: theme.id,
        customTheme: { ...theme },
      });
    };

    return (
      <div className="fixed inset-x-0 bottom-0 top-[56px] z-20 grid grid-cols-1 overflow-y-auto bg-[#F9F8F6] text-[#161614] lg:grid-cols-[316px_minmax(0,1fr)_336px] lg:overflow-hidden 2xl:grid-cols-[348px_minmax(0,1fr)_364px]">
        {/* ====================================================================
            LEFT DOCK: CONCERT SOUND ENGINE (Fits cleanly without scrolling!)
        ==================================================================== */}
        <aside className="flex min-h-0 flex-col border-b border-black/[0.07] bg-[#F3F2EE] lg:border-b-0 lg:border-r">
          <div className="flex h-[46px] shrink-0 items-center justify-between border-b border-black/[0.07] px-4">
            <div className="flex items-center gap-2">
              <SpeakerHigh size={16} weight="duotone" className="text-[#9A5B13]" />
              <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#161614]">
                Concert Sound Engine
              </span>
            </div>
          </div>

          <div className="gallery-scroll flex-1 space-y-3 overflow-y-auto p-3.5">
            {/* Piano Instruments */}
            <section className="gallery-card rounded-xl p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                  Piano Instrument
                </span>
                {soundPreset === 'grand' && sampleStatus === 'loading' && (
                  <span className="font-mono text-[10.5px] text-[#9A5B13]">Loading...</span>
                )}
              </div>

              <div className="space-y-1">
                {SOUND_PRESETS.map((p) => {
                  const active = soundPreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onPresetChange(p.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${
                        active
                          ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                          : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.06] hover:bg-[#FAF9F6] hover:text-[#161614]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium">{p.label}</div>
                        <div className="truncate text-[11px] text-[#787670]">{p.sub}</div>
                      </div>
                      {active && <Check size={14} weight="bold" className="shrink-0 text-[#9A5B13]" />}
                    </button>
                  );
                })}
              </div>

              {/* Custom SoundFont (.sf2) */}
              <div className="mt-3 border-t border-black/[0.07] pt-3">
                {sf2Info && (
                  <div className="mb-2 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => onPresetChange('sf2')}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left transition ${
                        soundPreset === 'sf2'
                          ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                          : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-medium">{sf2Info.name}</div>
                        <div className="truncate text-[11px] text-[#787670]">
                          {sf2Info.presets.length}{' '}
                          {sf2Info.presets.length === 1 ? 'preset' : 'presets'}
                        </div>
                      </div>
                      {soundPreset === 'sf2' && (
                        <Check size={14} weight="bold" className="shrink-0 text-[#9A5B13]" />
                      )}
                    </button>

                    {sf2Info.presets.length > 1 && (
                      <GallerySelect
                        variant="compact"
                        value={String(sf2Info.activePresetIndex)}
                        onChange={(val) => onSelectSf2Preset(Number(val))}
                        ariaLabel="SoundFont Preset"
                        options={sf2Info.presets.map((pr) => ({
                          value: String(pr.index),
                          label: `${pr.bank}:${pr.preset} — ${pr.name}`,
                        }))}
                      />
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={sf2Loading}
                  onClick={onImportSf2Click}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#F7F6F2] px-3 py-2 text-[12.5px] font-medium text-[#2B2A27] ring-1 ring-inset ring-black/[0.08] transition hover:bg-[#ECEAE4] hover:text-[#161614] disabled:opacity-50"
                >
                  {sf2Loading ? (
                    <CircleNotch size={14} weight="bold" className="animate-spin text-[#9A5B13]" />
                  ) : (
                    <UploadSimple size={14} weight="regular" />
                  )}
                  <span>{sf2Info ? 'Replace .sf2 SoundFont' : 'Import .sf2 SoundFont'}</span>
                </button>
                {sf2Error && <p className="mt-1.5 text-[11.5px] text-rose-700">{sf2Error}</p>}
              </div>
            </section>

            {/* Concert Voicing & Acoustic Hall IR */}
            <section className="gallery-card rounded-xl p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                  Piano Voicing
                </span>
                <span className="font-mono text-[10px] text-[#9A5B13]">
                  Convolution IR
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {VOICING_ORDER.map((vid) => {
                  const prof = PIANO_VOICINGS[vid];
                  const active = pianoVoicing === vid;
                  return (
                    <button
                      key={vid}
                      type="button"
                      onClick={() => onPianoVoicingChange(vid)}
                      title={prof.subtitle}
                      className={`rounded-lg px-2.5 py-2 text-left transition ${
                        active
                          ? 'bg-[#161614] text-white shadow-[0_1px_4px_rgba(22,22,20,0.22)]'
                          : 'bg-[#F7F6F2] text-[#3B3A36] ring-1 ring-inset ring-black/[0.06] hover:bg-[#ECEAE4] hover:text-[#161614]'
                      }`}
                    >
                      <div className="truncate text-[12px] font-semibold">{prof.label}</div>
                      <div
                        className={`mt-0.5 truncate text-[10px] ${
                          active ? 'text-[#D6D3CB]' : 'text-[#787670]'
                        }`}
                      >
                        {vid === 'studio_ballad'
                          ? 'Warm Pop Grand'
                          : vid === 'concert_hall'
                            ? 'Classical Open Lid'
                            : vid === 'intimate_felt'
                              ? 'Soft Felt Muted'
                              : 'Crisp Stage Cut'}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 border-t border-black/[0.07] pt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                    Acoustic Space
                  </span>
                </div>
                <GallerySelect
                  variant="compact"
                  value={acousticSpace}
                  onChange={(val) => onAcousticSpaceChange(val as AcousticSpace)}
                  ariaLabel="Acoustic Convolution Hall"
                  options={SPACE_ORDER.map((sid) => ({
                    value: sid,
                    label: `${ACOUSTIC_SPACES[sid].label} (${ACOUSTIC_SPACES[sid].rt60LowSec.toFixed(1)}s)`,
                  }))}
                />
              </div>
            </section>

            {/* Acoustic Mix & Low-Latency Engine */}
            <section className="gallery-card rounded-xl p-3.5">
              <div className="space-y-3.5">
                <div>
                  <div className="mb-1.5 flex justify-between text-[12.5px]">
                    <span className="font-medium text-[#4A4945]">Master Volume</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {Math.round(volume * 100)}%
                    </span>
                  </div>
                  <GallerySlider
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onValueChange={onVolumeChange}
                    ariaLabel="Master Piano Volume"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex justify-between text-[12.5px]">
                    <span className="font-medium text-[#4A4945]">Concert Hall Reverb</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {Math.round(reverbMix * 100)}%
                    </span>
                  </div>
                  <GallerySlider
                    min={0}
                    max={0.65}
                    step={0.02}
                    value={reverbMix}
                    onValueChange={onReverbChange}
                    ariaLabel="Concert Hall Reverb"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex justify-between text-[12.5px]">
                    <span className="font-medium text-[#4A4945]">Sympathetic Strings</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {Math.round(sympatheticResonance * 100)}%
                    </span>
                  </div>
                  <GallerySlider
                    min={0}
                    max={1}
                    step={0.04}
                    value={sympatheticResonance}
                    onValueChange={onSympatheticResonanceChange}
                    ariaLabel="Sympathetic String Resonance"
                  />
                </div>
              </div>

              <div className="mt-3.5 space-y-2.5 border-t border-black/[0.07] pt-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                    Buffer
                  </span>
                  <span className="font-mono text-[11px] text-[#5A5853]">
                    MIDI {latencyMs !== null ? `${latencyMs}ms` : '0ms'}
                    {audioLatencyMs !== null && ` · Audio ${audioLatencyMs}ms`}
                    {trimSavedMs > 0 && ` (-${trimSavedMs}ms)`}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-full bg-[#ECEAE4] p-0.5">
                  {(
                    [
                      { id: 'ultra', label: 'Ultra-Low' },
                      { id: 'balanced', label: 'Balanced' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onAudioLatencyModeChange(m.id)}
                      className={`rounded-full py-1 text-[12px] font-medium transition ${
                        audioLatencyMode === m.id
                          ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                          : 'text-[#6B6963] hover:text-[#161614]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onOpenNativeStudio}
                  className="flex w-full items-center justify-between rounded-xl bg-[#F7F6F2] px-3 py-2.5 text-left ring-1 ring-inset ring-black/[0.08] transition hover:bg-[#ECEAE4]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Broadcast size={15} weight="duotone" className="shrink-0 text-[#9A5B13]" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate text-[12.5px] font-semibold text-[#161614]">
                        {nativeStatus?.running && (
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              nativeStatus.jam_active ? 'bg-sky-500' : 'bg-emerald-500'
                            }`}
                          />
                        )}
                        <span className="truncate">
                          {nativeStatus?.running
                            ? `Pro Audio (${nativeStatus.monitor_latency_ms.toFixed(1)}ms)`
                            : 'Pro Audio & Jam Engine'}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-[#787670]">
                        WASAPI / WDM-KS · SonoBus
                      </div>
                    </div>
                  </div>
                  <CaretRight size={14} weight="bold" className="shrink-0 text-[#85837C]" />
                </button>
              </div>
            </section>
          </div>
        </aside>

        {/* ====================================================================
            CENTER COLUMN: COMPACT 16:9 LIVE MONITOR + BOTTOM MODIFIER DECK
        ==================================================================== */}
        <main className="flex min-h-0 min-w-0 flex-col bg-[#F9F8F6]">
          {/* Top Workbench Action Bar */}
          <div className="flex h-[46px] shrink-0 items-center justify-between gap-2 border-b border-black/[0.07] bg-white px-4">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <h1 className="font-editorial text-[20px] font-medium leading-none text-[#161614]">
                Studio Workbench
              </h1>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDemoPlaying((v) => !v)}
                className={`flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition ${
                  demoPlaying
                    ? 'bg-[#161614] text-white'
                    : 'bg-[#F3F2EE] text-[#3B3A36] ring-1 ring-inset ring-black/[0.08] hover:bg-[#ECEAE4]'
                }`}
                title="Toggle live falling-notes visual showcase"
              >
                {demoPlaying ? <Pause size={12} weight="fill" /> : <Play size={12} weight="fill" />}
                <span>{demoPlaying ? 'Demo Live' : 'Play Demo'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onUnlockAudio();
                  if (!demoPlaying) setDemoPlaying(true);
                  setDemoSoundEnabled((v) => !v);
                }}
                className={`flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition ${
                  demoSoundEnabled
                    ? 'bg-[#9A5B13] text-white'
                    : 'bg-[#F3F2EE] text-[#3B3A36] ring-1 ring-inset ring-black/[0.08] hover:bg-[#ECEAE4]'
                }`}
                title="Audition the demo progression through your selected piano sound & reverb"
              >
                {demoSoundEnabled ? (
                  <SpeakerHigh size={12} weight="fill" />
                ) : (
                  <SpeakerSlash size={12} weight="regular" />
                )}
                <span>Demo Sound</span>
              </button>

              <button
                type="button"
                onClick={() => onAuditionChord([48, 55, 60, 64, 67, 71, 74], 1250)}
                className="flex h-7.5 items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-medium text-[#161614] ring-1 ring-inset ring-black/[0.10] transition hover:bg-[#FAF9F6] active:scale-[0.98]"
                title="Play a Cmaj9 test chord"
              >
                <MusicNote size={12} weight="fill" className="text-[#9A5B13]" />
                <span>Test Chord</span>
              </button>
            </div>
          </div>

          {/* Wide Live Studio Stage Monitor centered on a quiet alabaster desk mat */}
          <div className="flex min-h-[240px] flex-1 items-center justify-center border-b border-black/[0.07] bg-[#EFEEE9]/70 px-4 py-3">
            <StudioStagePreview
              liveMidiEngine={midiEngine}
              settings={settings}
              onUnlockAudio={onUnlockAudio}
              keyboardPlayEnabled={keyboardPlayEnabled}
              keyboardOctaveShift={keyboardOctaveShift}
              demoPlaying={demoPlaying}
              demoSoundEnabled={demoSoundEnabled}
            />
          </div>

          {/* Spacious Bottom Modifier Deck (Theme Presets + Keyboard Range + MIDI I/O) */}
          <div className="gallery-scroll shrink-0 space-y-3 overflow-y-auto p-3.5">
            {/* Deck Section 1: Stage Theme Presets + Keyboard Range */}
            <section className="gallery-card rounded-xl p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Palette size={15} weight="duotone" className="text-[#9A5B13]" />
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                    Stage Theme Presets
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                    Keyboard Range
                  </span>
                  <div className="flex items-center gap-0.5 rounded-full bg-[#ECEAE4] p-0.5">
                    {(Object.keys(KEY_RANGES) as KeyRangePreset[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onChangeSettings({ ...settings, keyRange: preset })}
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[11.5px] font-semibold transition ${
                          settings.keyRange === preset
                            ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                            : 'text-[#6B6963] hover:text-[#161614]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {PRESET_THEMES.map((t) => {
                  const active = settings.themeId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectPreset(t)}
                      className={`flex flex-col gap-1.5 rounded-xl px-3.5 py-2.5 text-left transition ${
                        active
                          ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.14)]'
                          : 'bg-[#FAF9F6] text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#F3F2EE] hover:text-[#161614]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <span
                            className="h-2.5 w-4 rounded-[3px] ring-1 ring-inset ring-black/15"
                            style={{ background: t.notePrimary }}
                          />
                          <span
                            className="h-2.5 w-4 rounded-[3px] ring-1 ring-inset ring-black/15"
                            style={{ background: t.noteSecondary }}
                          />
                          <span
                            className="h-2.5 w-4 rounded-[3px] ring-1 ring-inset ring-black/15"
                            style={{ background: t.noteBlackKey }}
                          />
                        </div>
                        {active && <Check size={13} weight="bold" className="shrink-0 text-[#9A5B13]" />}
                      </div>
                      <span className="text-[12.5px] font-medium leading-tight">{t.name}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Deck Section 2: MIDI Hardware I/O & Computer Keyboard Piano */}
            <section className="gallery-card rounded-xl p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Broadcast size={15} weight="duotone" className="text-[#9A5B13]" />
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                    MIDI Hardware &amp; Keyboard Input ({inputDevices.length} In)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onPanic}
                  className="flex items-center gap-1 rounded-full bg-[#F3F2EE] px-2.5 py-1 text-[11.5px] font-medium text-[#52514C] ring-1 ring-inset ring-black/[0.07] transition hover:bg-[#ECEAE4] hover:text-[#161614]"
                >
                  <ArrowCounterClockwise size={12} weight="regular" />
                  <span>All Notes Off</span>
                </button>
              </div>

              {midiSupported ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {/* MIDI Input */}
                  <div>
                    <label className="mb-1.5 block text-[11.5px] font-medium text-[#787670]">
                      MIDI Input
                    </label>
                    <GallerySelect
                      variant="compact"
                      value={selectedInput}
                      onChange={onSelectInput}
                      ariaLabel="MIDI Input"
                      options={[
                        { value: 'all', label: 'All Connected MIDI Inputs' },
                        ...inputDevices.map((d) => ({ value: d.id, label: d.name })),
                      ]}
                    />
                  </div>

                  {/* MIDI Output */}
                  <div>
                    <label className="mb-1.5 block text-[11.5px] font-medium text-[#787670]">
                      MIDI Output
                    </label>
                    <GallerySelect
                      variant="compact"
                      value={selectedOutput}
                      onChange={onSelectOutput}
                      ariaLabel="MIDI Output"
                      options={[
                        { value: 'none', label: 'Built-in Concert Audio' },
                        ...outputDevices.map((out) => ({ value: out.id, label: out.name })),
                      ]}
                    />
                  </div>

                  {/* Computer Keyboard Piano */}
                  <div className="flex items-center justify-between gap-2.5 rounded-lg bg-[#FAF9F6] px-3 py-2 ring-1 ring-inset ring-black/[0.07]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Keyboard size={15} weight="duotone" className="shrink-0 text-[#5A5853]" />
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-medium text-[#161614]">
                          Keyboard Piano
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#787670]">
                          Oct {keyboardOctaveShift >= 0 ? `+${keyboardOctaveShift}` : keyboardOctaveShift} · Z–M / Q–P
                        </div>
                      </div>
                    </div>
                    <GallerySwitch
                      checked={keyboardPlayEnabled}
                      onCheckedChange={() => onToggleKeyboardPlay()}
                      ariaLabel="Enable computer keyboard piano"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-[12.5px] text-rose-700" title={midiError ?? undefined}>
                  Web MIDI is unavailable in this browser.
                </p>
              )}
            </section>
          </div>
        </main>

        {/* ====================================================================
            RIGHT DOCK: VISUAL ATELIER (Palette, Effects, Physics & Layers)
        ==================================================================== */}
        <aside className="flex min-h-0 flex-col border-t border-black/[0.07] bg-[#F3F2EE] lg:border-l lg:border-t-0">
          <div className="flex h-[46px] shrink-0 items-center justify-between border-b border-black/[0.07] px-4">
            <div className="flex items-center gap-2">
              <Faders size={16} weight="duotone" className="text-[#9A5B13]" />
              <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#161614]">
                Visual Atelier
              </span>
            </div>
            <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10.5px] font-medium uppercase text-[#6B6963] ring-1 ring-inset ring-black/[0.07]">
              {settings.effectStyle}
            </span>
          </div>

          <div className="gallery-scroll flex-1 space-y-2 overflow-y-auto p-2.5">
            {/* Custom Stage Palette */}
            <section className="gallery-card rounded-xl p-2.5">
              <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                Custom Stage Palette
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11.5px] text-[#3B3A36]">
                {(
                  [
                    ['notePrimary', 'Primary Note'],
                    ['noteSecondary', 'Secondary'],
                    ['noteBlackKey', 'Black Key'],
                    ['background', 'Stage Bg'],
                    ['glowColor', 'Aura Glow'],
                    ['whiteKeyPressed', 'Pressed Key'],
                  ] as const
                ).map(([field, label]) => (
                  <label
                    key={field}
                    className="flex cursor-pointer items-center justify-between gap-1.5 rounded-lg bg-[#FAF9F6] px-2 py-1 ring-1 ring-inset ring-black/[0.07] transition hover:bg-[#F3F2EE]"
                  >
                    <span className="truncate font-medium">{label}</span>
                    <input
                      type="color"
                      value={settings.customTheme[field]}
                      onChange={(e) => updateThemeField(field, e.target.value)}
                      className="h-4 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent"
                    />
                  </label>
                ))}
              </div>
            </section>

            {/* Key-Strike Effect Style */}
            <section className="gallery-card rounded-xl p-2.5">
              <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                Key-Strike Effects
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {EFFECT_STYLES.map((ef) => {
                  const active = settings.effectStyle === ef.id;
                  return (
                    <button
                      key={ef.id}
                      type="button"
                      onClick={() => onChangeSettings({ ...settings, effectStyle: ef.id })}
                      className={`rounded-lg px-2 py-1 text-left transition ${
                        active
                          ? 'bg-[#161614] text-white'
                          : 'bg-[#FAF9F6] text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#F3F2EE]'
                      }`}
                    >
                      <div className="text-[12px] font-semibold leading-tight">{ef.label}</div>
                      <div
                        className={`text-[10px] leading-tight ${
                          active ? 'text-white/70' : 'text-[#787670]'
                        }`}
                      >
                        {ef.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Motion Physics Sliders */}
            <section className="gallery-card rounded-xl p-2.5">
              <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                Motion Physics
              </div>
              <div className="space-y-2">
                <div>
                  <div className="mb-0.5 flex justify-between text-[11.5px]">
                    <span className="font-medium text-[#4A4945]">Falling Note Speed</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {settings.barSpeedPxPerSec} px/s
                    </span>
                  </div>
                  <GallerySlider
                    min={120}
                    max={650}
                    step={10}
                    value={settings.barSpeedPxPerSec}
                    onValueChange={(v) =>
                      onChangeSettings({ ...settings, barSpeedPxPerSec: v })
                    }
                    ariaLabel="Falling Note Speed"
                  />
                </div>

                <div>
                  <div className="mb-0.5 flex justify-between text-[11.5px]">
                    <span className="font-medium text-[#4A4945]">Key Glow Intensity</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {settings.glowIntensity}px
                    </span>
                  </div>
                  <GallerySlider
                    min={0}
                    max={36}
                    step={2}
                    value={settings.glowIntensity}
                    onValueChange={(v) =>
                      onChangeSettings({ ...settings, glowIntensity: v })
                    }
                    ariaLabel="Key Glow Intensity"
                  />
                </div>

                <div>
                  <div className="mb-0.5 flex justify-between text-[11.5px]">
                    <span className="font-medium text-[#4A4945]">Note Corner Radius</span>
                    <span className="font-mono font-semibold text-[#161614]">
                      {settings.barRadius}px
                    </span>
                  </div>
                  <GallerySlider
                    min={0}
                    max={14}
                    step={1}
                    value={settings.barRadius}
                    onValueChange={(v) =>
                      onChangeSettings({ ...settings, barRadius: v })
                    }
                    ariaLabel="Note Corner Radius"
                  />
                </div>
              </div>
            </section>

            {/* Display Layers Switches */}
            <section className="gallery-card rounded-xl p-2.5">
              <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                Display Layers
              </div>
              <div className="divide-y divide-black/[0.06]">
                {[
                  { key: 'particlesEnabled', label: 'Key Strike Particles' },
                  { key: 'showChordHud', label: 'Live Chord HUD' },
                  { key: 'showNoteNames', label: 'Key Note Labels' },
                  { key: 'showGridLines', label: 'Octave Grid Lines' },
                  { key: 'showVelocityOpacity', label: 'Velocity Opacity' },
                ].map((item) => {
                  const checked =
                    item.key === 'showChordHud'
                      ? settings.showChordHud !== false
                      : (settings[item.key as keyof VisualizerSettings] as boolean);
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between py-1.5 text-[12px] text-[#2B2A27]"
                    >
                      <span className="font-medium">{item.label}</span>
                      <GallerySwitch
                        checked={checked}
                        onCheckedChange={(val) =>
                          onChangeSettings({ ...settings, [item.key]: val })
                        }
                        ariaLabel={item.label}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </aside>
      </div>
    );
  }
);
StudioPage.displayName = 'StudioPage';
