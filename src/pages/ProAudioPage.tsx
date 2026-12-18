import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Broadcast,
  Check,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  Headphones,
  MusicNote,
  MusicNotes,
  PianoKeys,
  Plugs,
  Power,
  SpeakerHigh,
  SpeakerSlash,
  UploadSimple,
  WarningCircle,
  Waveform,
} from '@phosphor-icons/react';
import {
  NativeAudioBridge,
  NativeAudioDevicesResponse,
  NativeAudioStatus,
  NativeEnginePreset,
  NativeSfzInstallProgress,
  NativeSfzLibraryItem,
  NativeVst3PluginItem,
} from '../engine/NativeAudioBridge';
import { AcousticSpace, PianoVoicing } from '../types/midi';
import { ACOUSTIC_SPACES, PIANO_VOICINGS } from '../engine/StudioAcousticDSP';
import { GallerySlider, GallerySwitch } from '../components/ui/StudioControls';
import { GallerySelect } from '../components/GallerySelect';

interface ProAudioPageProps {
  bridge: NativeAudioBridge;
  status: NativeAudioStatus | null;
  initialVolume: number;
  initialReverbMix: number;
  pianoVoicing: PianoVoicing;
  acousticSpace: AcousticSpace;
  onChangeVoicing?: (v: PianoVoicing) => void;
  onChangeSpace?: (s: AcousticSpace) => void;
  onOpenStudioSettings?: () => void;
}

/**
 * Dedicated full-screen Native Studio Low-Latency Audio & SonoBus / Jamulus Jam Routing page.
 * Replaces the legacy dark popup modal with an airy Minimal Clean Light Conservatory hardware console.
 */
export const ProAudioPage: React.FC<ProAudioPageProps> = React.memo(
  ({
    bridge,
    status,
    initialVolume,
    initialReverbMix,
    pianoVoicing,
    acousticSpace,
    onChangeVoicing,
    onChangeSpace,
  }) => {
    const [devicesData, setDevicesData] = useState<NativeAudioDevicesResponse | null>(null);
    const [loadingDevices, setLoadingDevices] = useState(false);
    const [serverOffline, setServerOffline] = useState(false);
    const [busy, setBusy] = useState(false);
    const [sf2Uploading, setSf2Uploading] = useState(false);
    const [engineLoading, setEngineLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Hardware & routing selections
    const [monitorDeviceId, setMonitorDeviceId] = useState<number | null>(null);
    const [jamDeviceId, setJamDeviceId] = useState<number | null>(null);
    const [wasapiExclusive, setWasapiExclusive] = useState(false);
    const [midiPort, setMidiPort] = useState<string>('all');
    const [midiOutPort, setMidiOutPort] = useState<string>('none');
    const [blocksize, setBlocksize] = useState<number>(128);
    const [volume, setVolume] = useState<number>(initialVolume);
    const [jamVolume, setJamVolume] = useState<number>(0.9);
    const [reverbMix, setReverbMix] = useState<number>(initialReverbMix);
    const [jamReverb, setJamReverb] = useState<boolean>(true);
    const [jamMuted, setJamMuted] = useState<boolean>(false);
    const [preset, setPreset] = useState<NativeEnginePreset>('yamaha_c5');
    const [engineTab, setEngineTab] = useState<NativeEnginePreset>('yamaha_c5');
    const [sf2Path, setSf2Path] = useState<string | null>(null);
    const [sfzPath, setSfzPath] = useState<string | null>(null);
    const [customSfzPath, setCustomSfzPath] = useState<string>('');
    const [vst3Path, setVst3Path] = useState<string | null>(null);
    const [customVst3Path, setCustomVst3Path] = useState<string>('');
    const [sfzLibraries, setSfzLibraries] = useState<NativeSfzLibraryItem[]>([]);
    const [vst3Plugins, setVst3Plugins] = useState<NativeVst3PluginItem[]>([]);
    const [sfzInstall, setSfzInstall] = useState<NativeSfzInstallProgress | null>(null);
    const [vst3ParamOverrides, setVst3ParamOverrides] = useState<Record<string, number>>({});

    const sf2FileRef = useRef<HTMLInputElement | null>(null);
    const initializedRef = useRef(false);

    const refreshDevices = useCallback(async () => {
      setLoadingDevices(true);
      setError(null);
      try {
        const data = await bridge.fetchDevices();
        setDevicesData(data);
        setSfzLibraries(data.sfz_libraries ?? []);
        setVst3Plugins(data.vst3_plugins ?? []);
        if (data.sfz_install) setSfzInstall(data.sfz_install);
        setServerOffline(false);

        const st = data.status;
        if (st.running) {
          setMonitorDeviceId(st.monitor_device_id);
          setJamDeviceId(st.jam_device_id);
          setWasapiExclusive(st.wasapi_exclusive);
          setMidiPort(st.midi_port || 'all');
          setMidiOutPort(st.midi_out_port || 'none');
          setBlocksize(st.blocksize || 128);
          setVolume(st.volume);
          setJamVolume(st.jam_volume);
          setReverbMix(st.reverb_mix);
          setJamReverb(st.jam_reverb);
          setJamMuted(st.jam_muted);
          const p = (
            ['yamaha_c5', 'sfz', 'vst3', 'sf2'].includes(st.preset) ? st.preset : 'yamaha_c5'
          ) as NativeEnginePreset;
          setPreset(p);
          setEngineTab(p);
          setSf2Path(st.sf2_path);
          setSfzPath(st.sfz_path ?? null);
          setVst3Path(st.vst3_path ?? null);
          initializedRef.current = true;
        } else if (!initializedRef.current) {
          setMonitorDeviceId(data.default_monitor_id);
          if (data.recommended_jam_id !== null) {
            setJamDeviceId(data.recommended_jam_id);
          }
          if (data.soundfonts.length > 0 && !sf2Path) {
            setSf2Path(data.soundfonts[0].path);
          }
          if ((data.sfz_libraries ?? []).length > 0) {
            // Auto-select flagship 24-bit 16-Layer Salamander FLAC (or Splendid Steinway) by default!
            const libs = data.sfz_libraries!;
            const flagship =
              libs.find((l) => l.name.toLowerCase().includes('salamander')) ??
              libs.find((l) => l.name.toLowerCase().includes('splendid')) ??
              libs[0];
            if (!sfzPath) {
              setSfzPath(flagship.path);
            }
            if (data.sfizz_available) {
              setPreset('sfz');
              setEngineTab('sfz');
            }
          }
          if ((data.vst3_plugins ?? []).length > 0 && !vst3Path) {
            setVst3Path(data.vst3_plugins![0].path);
          }
          initializedRef.current = true;
        }
      } catch {
        setServerOffline(true);
      } finally {
        setLoadingDevices(false);
      }
    }, [bridge, sf2Path, sfzPath, vst3Path]);

    useEffect(() => {
      void refreshDevices();
    }, [refreshDevices]);

    useEffect(() => {
      setVst3ParamOverrides({});
    }, [status?.vst3_path]);

    // Poll SFZ download/install progress while active
    useEffect(() => {
      if (!sfzInstall?.active) return;
      const timer = window.setInterval(async () => {
        try {
          const res = await bridge.getSfzInstallProgress();
          setSfzInstall(res.install);
          setSfzLibraries(res.sfz_libraries);
          if (!res.install.active && res.install.stage === 'done' && res.install.sfz_path) {
            setSfzPath(res.install.sfz_path);
            setPreset('sfz');
            setEngineTab('sfz');
            // Auto hot-load into Native Engine if running!
            if (status?.running) {
              try {
                await bridge.loadSfz(res.install.sfz_path);
              } catch {
                // ignore
              }
            }
          }
        } catch {
          // ignore poll errors
        }
      }, 650);
      return () => window.clearInterval(timer);
    }, [sfzInstall?.active, bridge, status?.running]);

    const isRunning = Boolean(status?.running);
    const activePreset = isRunning && status ? status.preset : preset;
    const maxVoices = activePreset === 'sfz' ? 256 : activePreset === 'vst3' ? null : 96;
    const outputs = devicesData?.outputs ?? [];
    const hasVirtualCable = outputs.some((d) => d.is_virtual_jam);

    const handleStartOrApply = async () => {
      setBusy(true);
      setError(null);
      try {
        await bridge.start({
          monitor_device_id: monitorDeviceId,
          jam_device_id: jamDeviceId,
          wasapi_exclusive: wasapiExclusive,
          midi_port: midiPort,
          midi_out_port: midiOutPort === 'none' ? null : midiOutPort,
          blocksize,
          volume,
          jam_volume: jamVolume,
          reverb_mix: reverbMix,
          jam_reverb: jamReverb,
          jam_muted: jamMuted,
          preset,
          voicing: pianoVoicing,
          acoustic_space: acousticSpace,
          sf2_path: preset === 'sf2' ? sf2Path : null,
          sfz_path: preset === 'sfz' ? sfzPath : null,
          vst3_path: preset === 'vst3' ? vst3Path : null,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start Native Audio Engine');
      } finally {
        setBusy(false);
      }
    };

    const handleLoadSfzNow = async (path: string) => {
      const cleaned = path.trim().replace(/^"|"$/g, '');
      if (!cleaned) return;
      setEngineLoading(true);
      setError(null);
      try {
        setSfzPath(cleaned);
        setPreset('sfz');
        setEngineTab('sfz');
        await bridge.loadSfz(cleaned);
        await refreshDevices();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load .sfz library');
      } finally {
        setEngineLoading(false);
      }
    };

    const handleInstallSfz = async (catalogId: string) => {
      setError(null);
      try {
        const prog = await bridge.installSfzCatalog(catalogId);
        setSfzInstall(prog);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start SFZ download');
      }
    };

    const handleLoadVst3Now = async (path: string) => {
      const cleaned = path.trim().replace(/^"|"$/g, '');
      if (!cleaned) return;
      setEngineLoading(true);
      setError(null);
      try {
        setVst3Path(cleaned);
        setPreset('vst3');
        setEngineTab('vst3');
        await bridge.loadVst3(cleaned);
        await refreshDevices();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load VST3 instrument');
      } finally {
        setEngineLoading(false);
      }
    };

    const handleRescanVst3 = async () => {
      setEngineLoading(true);
      setError(null);
      try {
        const list = await bridge.scanVst3();
        setVst3Plugins(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'VST3 scan failed');
      } finally {
        setEngineLoading(false);
      }
    };

    const handleStop = async () => {
      setBusy(true);
      setError(null);
      try {
        await bridge.stop();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to stop Native Audio Engine');
      } finally {
        setBusy(false);
      }
    };

    const handleLiveParam = (patch: {
      volume?: number;
      jam_volume?: number;
      reverb_mix?: number;
      jam_reverb?: boolean;
      jam_muted?: boolean;
      voicing?: PianoVoicing;
      acoustic_space?: AcousticSpace;
      midi_out_port?: string | null;
    }) => {
      if (patch.volume !== undefined) setVolume(patch.volume);
      if (patch.jam_volume !== undefined) setJamVolume(patch.jam_volume);
      if (patch.reverb_mix !== undefined) setReverbMix(patch.reverb_mix);
      if (patch.jam_reverb !== undefined) setJamReverb(patch.jam_reverb);
      if (patch.jam_muted !== undefined) setJamMuted(patch.jam_muted);
      if (patch.voicing !== undefined) onChangeVoicing?.(patch.voicing);
      if (patch.acoustic_space !== undefined) onChangeSpace?.(patch.acoustic_space);
      if (patch.midi_out_port !== undefined) setMidiOutPort(patch.midi_out_port || 'none');
      if (isRunning) {
        void bridge.updateParams(patch);
      }
    };

    const handleVst3ParamChange = useCallback(
      (name: string, value: number) => {
        const clamped = Math.max(0, Math.min(1, value));
        setVst3ParamOverrides((prev) => ({ ...prev, [name]: clamped }));
        void bridge.setVst3Param(name, clamped);
      },
      [bridge]
    );

    const handleUploadSf2 = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setSf2Uploading(true);
      setError(null);
      try {
        const res = await bridge.uploadSoundFont(file);
        setPreset('sf2');
        setSf2Path(res.path);
        await refreshDevices();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to upload .sf2 SoundFont');
      } finally {
        setSf2Uploading(false);
      }
    };

    const peakDb = status?.peak_db ?? -96;
    const peakPct = Math.max(0, Math.min(100, ((peakDb + 60) / 60) * 100));
    const isHotPeak = peakDb > -3;

    const formatOutputLabel = (d: NativeAudioDevicesResponse['outputs'][number]) => {
      const apiShort =
        d.host_api === 'Windows WASAPI'
          ? 'WASAPI'
          : d.host_api === 'Windows WDM-KS'
            ? 'WDM-KS (Ultra)'
            : d.host_api;
      const tag = d.is_virtual_jam ? ' · Jam Ready' : d.is_default ? ' (Default)' : '';
      return `[${apiShort} · ${d.low_latency_ms}ms] ${d.name}${tag}`;
    };

    return (
      <div className="gallery-scroll fixed inset-x-0 bottom-0 top-[56px] z-20 overflow-y-auto bg-[#F9F8F6] text-[#161614]">
        <div className="mx-auto max-w-[1140px] space-y-7 px-8 py-9 pb-16">
          {/* Page Header */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-black/[0.08] pb-6">
            <div className="min-w-0 max-w-[640px] flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#787670]">
                  Low-Latency Native Engine
                </p>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                    isRunning
                      ? 'bg-white text-[#161614] ring-1 ring-inset ring-black/[0.09]'
                      : 'bg-[#ECEAE4] text-[#6B6963]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isRunning ? 'bg-emerald-500' : 'bg-[#A19F98]'
                    }`}
                  />
                  <span>{isRunning ? 'ACTIVE · NATIVE' : 'STANDBY'}</span>
                </span>
              </div>
              <h1 className="font-editorial mt-2 text-[40px] font-normal leading-none text-[#161614]">
                Pro Audio &amp; Jam Engine
              </h1>
              <p className="mt-2.5 text-[15px] leading-relaxed text-[#52514C]">
                Direct WASAPI and WDM-KS studio audio playback with isolated virtual cable routing for SonoBus and Jamulus.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void refreshDevices()}
                disabled={loadingDevices}
                className="gallery-card flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-medium text-[#161614] transition hover:bg-[#FAF9F6] disabled:opacity-50"
                title="Rescan audio interfaces and MIDI ports"
              >
                <ArrowsClockwise
                  size={15}
                  weight="regular"
                  className={loadingDevices ? 'animate-spin text-[#9A5B13]' : 'text-[#5A5853]'}
                />
                <span>Refresh Devices</span>
              </button>
            </div>
          </div>

          {serverOffline ? (
            /* Clean Offline Local Engine Guidance Card */
            <section className="gallery-card rounded-2xl p-6 shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.07),0_1px_3px_rgba(22,22,20,0.04)]">
              <div className="flex items-start gap-3.5">
                <WarningCircle size={22} weight="duotone" className="mt-0.5 shrink-0 text-[#9A5B13]" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16px] font-semibold text-[#161614]">
                    Local Native Server is Offline (Port 5404)
                  </h2>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-[#52514C]">
                    The Native Studio Engine runs through your local Python server for ultra-low-latency WASAPI/WDM-KS audio. Start the server below and click <strong>Refresh Devices</strong>.
                  </p>
                  <code className="mt-3 block overflow-x-auto rounded-xl bg-[#F3F2EE] px-4 py-3 font-mono text-[13px] text-[#161614] ring-1 ring-inset ring-black/[0.07]">
                    .\server\.venv\Scripts\python.exe server/transcribe_server.py
                  </code>
                </div>
              </div>
            </section>
          ) : (
            <>
              {/* Live Engine Transport & Telemetry Console */}
              <section className="gallery-card rounded-2xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void (isRunning ? handleStop() : handleStartOrApply())}
                      disabled={busy}
                      className={`flex h-10 items-center gap-2 rounded-full px-5 text-[13.5px] font-medium transition active:scale-[0.98] disabled:opacity-50 ${
                        isRunning
                          ? 'bg-white text-[#9F1239] ring-1 ring-inset ring-rose-300 hover:bg-rose-50'
                          : 'bg-[#161614] text-white shadow-[0_1px_3px_rgba(22,22,20,0.22)] hover:bg-[#2C2C29]'
                      }`}
                    >
                      {busy ? (
                        <CircleNotch size={16} weight="bold" className="animate-spin" />
                      ) : (
                        <Power size={16} weight="bold" />
                      )}
                      <span>{isRunning ? 'Stop Native Engine' : 'Start Native Studio'}</span>
                    </button>

                    {isRunning && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStartOrApply()}
                          disabled={busy}
                          className="gallery-card flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-[#161614] transition hover:bg-[#FAF9F6] disabled:opacity-50"
                        >
                          <Check size={15} weight="bold" className="text-[#9A5B13]" />
                          <span>Apply Devices</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void bridge.playTestChord()}
                          className="gallery-card flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-[#161614] transition hover:bg-[#FAF9F6]"
                        >
                          <MusicNote size={15} weight="fill" className="text-[#9A5B13]" />
                          <span>Test Piano Chord</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void bridge.panic()}
                          title="Silence all stuck notes immediately"
                          className="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-[#6B6963] transition hover:bg-black/[0.05] hover:text-[#161614]"
                        >
                          <ArrowCounterClockwise size={15} weight="regular" />
                          <span>Panic</span>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Precision Telemetry Readout Strip (Live or Standby Specs) */}
                  {isRunning && status ? (
                    <div className="flex flex-wrap items-center divide-x divide-black/[0.08] rounded-xl bg-[#F7F6F2] px-1.5 py-2 ring-1 ring-inset ring-black/[0.06]">
                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Monitor
                        </div>
                        <div
                          className={`mt-0.5 font-mono text-[13.5px] font-semibold ${
                            status.monitor_latency_ms <= 12 ? 'text-[#15803D]' : 'text-[#9A5B13]'
                          }`}
                        >
                          {status.monitor_latency_ms.toFixed(1)} ms
                        </div>
                      </div>

                      {status.jam_active && (
                        <div className="px-3.5">
                          <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                            Jam Send
                          </div>
                          <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[#1D4ED8]">
                            {status.jam_latency_ms.toFixed(1)} ms
                          </div>
                        </div>
                      )}

                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          DSP Load
                        </div>
                        <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[#161614]">
                          {Math.round(status.render_us)} µs
                        </div>
                      </div>

                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Voices
                        </div>
                        <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[#161614]">
                          {maxVoices !== null
                            ? `${status.active_voices} / ${maxVoices}`
                            : `${status.active_voices} (VST3)`}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center divide-x divide-black/[0.08] rounded-xl bg-[#F7F6F2] px-1.5 py-2 ring-1 ring-inset ring-black/[0.06]">
                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Sample Rate
                        </div>
                        <div className="mt-0.5 font-mono text-[13px] font-semibold text-[#161614]">
                          48 kHz
                        </div>
                      </div>
                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Buffer
                        </div>
                        <div className="mt-0.5 font-mono text-[13px] font-semibold text-[#161614]">
                          {blocksize} spl
                        </div>
                      </div>
                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Polyphony
                        </div>
                        <div className="mt-0.5 font-mono text-[13px] font-semibold text-[#161614]">
                          {maxVoices !== null ? `${maxVoices} Voices` : 'Plugin (VST3)'}
                        </div>
                      </div>
                      <div className="px-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#787670]">
                          Driver API
                        </div>
                        <div className="mt-0.5 font-mono text-[13px] font-semibold text-[#161614]">
                          WASAPI / WDM-KS
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Stereo Output Meter + Active Bank & MIDI Link */}
                {isRunning && status && (
                  <div className="mt-5 space-y-2.5 border-t border-black/[0.07] pt-4">
                    <div className="flex items-center gap-3">
                      <Waveform size={16} weight="duotone" className="shrink-0 text-[#9A5B13]" />
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#ECEAE4]">
                        <div
                          className={`h-full rounded-full transition-all duration-75 ${
                            isHotPeak ? 'bg-[#BE123C]' : 'bg-[#161614]'
                          }`}
                          style={{ width: `${peakPct}%` }}
                        />
                      </div>
                      <span className="w-[62px] text-right font-mono text-[12px] font-medium text-[#5A5853]">
                        {peakDb > -90 ? `${peakDb.toFixed(1)} dB` : '-∞ dB'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[#6B6963]">
                      <span>
                        Piano Bank:{' '}
                        <strong className="font-semibold text-[#161614]">{status.bank_name}</strong>
                        {status.yamaha_status === 'loading' && (
                          <span className="ml-2 font-mono text-[#9A5B13]">
                            (Loading samples {Math.round(status.yamaha_progress * 100)}%...)
                          </span>
                        )}
                      </span>
                      {status.active_midi_ports.length > 0 ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#166534]">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          <span>Direct MIDI: {status.active_midi_ports.join(', ')}</span>
                        </span>
                      ) : (
                        <span className="font-mono text-[12px] text-[#787670]">
                          MIDI via WebSocket Bridge (&lt;1ms)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {(error || status?.last_error) && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-[13.5px] text-rose-800">
                  {error || status?.last_error}
                </div>
              )}

              {/* Balanced 2-Column Hardware Rack */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* ==============================================================
                    LEFT COLUMN: MIDI HARDWARE INPUT + MONITOR OUTPUT
                ============================================================== */}
                <div className="space-y-6">
                  {/* Card 1: MIDI Keyboard Input */}
                  <section className="gallery-card rounded-2xl p-6">
                    <div className="mb-4 flex items-center gap-2.5">
                      <PianoKeys size={18} weight="duotone" className="text-[#9A5B13]" />
                      <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#161614]">
                        1. MIDI Keyboard Input
                      </h2>
                    </div>

                    <label className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787670]">
                      Hardware Port Selection
                    </label>
                    <GallerySelect
                      value={midiPort}
                      onChange={setMidiPort}
                      ariaLabel="MIDI Keyboard Input Port"
                      options={[
                        { value: 'all', label: 'Auto — Direct read all keyboards (Native <0.5ms)' },
                        { value: 'browser', label: 'Browser Web MIDI Bridge (via WebSocket)' },
                        ...(devicesData?.midi_ports ?? []).map((p) => ({ value: p, label: p })),
                      ]}
                    />

                    <p className="mt-3 text-[13px] leading-[1.65] text-[#6B6963]">
                      If Chrome already holds exclusive access to your MIDI driver, PiaMid automatically bridges live input over WebSocket with sub-millisecond timing while keeping on-screen keys animated.
                    </p>

                    {/* Optional Native MIDI Output Forwarding (loopMIDI -> Pianoteq / Kontakt Standalone) */}
                    <div className="mt-4 border-t border-black/[0.07] pt-4">
                      <label className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787670]">
                        External MIDI Out Forwarding (Optional · loopMIDI)
                      </label>
                      <GallerySelect
                        value={midiOutPort}
                        onChange={(val) =>
                          handleLiveParam({ midi_out_port: val === 'none' ? null : val })
                        }
                        ariaLabel="Native MIDI Out Forwarding"
                        options={[
                          { value: 'none', label: 'Disabled (Play directly in PiaMid Native Engine)' },
                          ...(devicesData?.midi_out_ports ?? []).map((p) => ({ value: p, label: p })),
                        ]}
                      />
                    </div>
                  </section>

                  {/* Card 2: Monitor Output (Headphones) */}
                  <section className="gallery-card rounded-2xl p-6">
                    <div className="mb-4 flex items-center gap-2.5">
                      <Headphones size={18} weight="duotone" className="text-[#9A5B13]" />
                      <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#161614]">
                        2. Live Monitor Output
                      </h2>
                    </div>

                    <label className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787670]">
                      Headphones / Audio Interface
                    </label>
                    <GallerySelect
                      value={monitorDeviceId !== null ? String(monitorDeviceId) : ''}
                      onChange={(val) => setMonitorDeviceId(Number(val))}
                      ariaLabel="Live Monitor Output Device"
                      options={outputs.map((d) => ({
                        value: String(d.id),
                        label: formatOutputLabel(d),
                      }))}
                    />

                    {/* Buffer Size Segmented Control */}
                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-black/[0.07] pt-4">
                      <div>
                        <div className="text-[13.5px] font-medium text-[#161614]">Buffer Size</div>
                        <div className="text-[12px] text-[#787670]">Samples per DSP block</div>
                      </div>
                      <div className="flex items-center gap-0.5 rounded-full bg-[#ECEAE4] p-1">
                        {[64, 128, 256].map((bs) => (
                          <button
                            key={bs}
                            type="button"
                            onClick={() => setBlocksize(bs)}
                            className={`rounded-full px-3.5 py-1 font-mono text-[12.5px] font-semibold transition ${
                              blocksize === bs
                                ? 'bg-white text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.08)]'
                                : 'text-[#6B6963] hover:text-[#161614]'
                            }`}
                          >
                            {bs}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* WASAPI Exclusive Radix Switch */}
                    <div className="mt-4 flex items-start justify-between gap-4 border-t border-black/[0.07] pt-4">
                      <div>
                        <div className="text-[13.5px] font-medium text-[#161614]">
                          WASAPI Exclusive Mode
                        </div>
                        <p className="mt-1 text-[12.5px] leading-[1.6] text-[#6B6963]">
                          Bypasses Windows mixer (~10ms; choose WDM-KS for ~3ms). Keep disabled if you want to hear friends from SonoBus in the same headphones.
                        </p>
                      </div>
                      <div className="pt-0.5">
                        <GallerySwitch
                          checked={wasapiExclusive}
                          onCheckedChange={setWasapiExclusive}
                          ariaLabel="WASAPI Exclusive Mode"
                        />
                      </div>
                    </div>
                  </section>

                  {/* Card 4: World-Class 3-Level Concert Instrument Engine */}
                  <section className="gallery-card rounded-2xl p-6">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <MusicNotes size={18} weight="duotone" className="text-[#9A5B13]" />
                        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#161614]">
                          4. Concert Piano Engine (3-Level Studio)
                        </h2>
                      </div>
                      <span className="rounded-full bg-[#F3F2EE] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#5A5853] ring-1 ring-inset ring-black/[0.06]">
                        {status?.convolution_active ? 'C++ FFT Hall IR' : 'Numba DSP'}
                      </span>
                    </div>

                    {/* 4-Mode Clean Segmented Switcher */}
                    <div className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-[#ECEAE4] p-1">
                      {(
                        [
                          { id: 'yamaha_c5', label: '8-Layer' },
                          { id: 'sfz', label: 'SFZ 24-bit' },
                          { id: 'vst3', label: 'VST3 Pro' },
                          { id: 'sf2', label: '.SF2' },
                        ] as const
                      ).map((tab) => {
                        const activeTab = engineTab === tab.id;
                        const activeLive = preset === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setEngineTab(tab.id)}
                            className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-semibold transition ${
                              activeTab
                                ? 'bg-white text-[#161614] shadow-[0_1px_3px_rgba(22,22,20,0.09)]'
                                : 'text-[#6B6963] hover:text-[#161614]'
                            }`}
                          >
                            {activeLive && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            )}
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* TAB 1: BUILT-IN 8-LAYER YAMAHA C5 + STUDIO VOICING */}
                    {engineTab === 'yamaha_c5' && (
                      <div className="space-y-3">
                        <button
                          type="button"
                          onClick={() => setPreset('yamaha_c5')}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-4 py-3 text-left transition ${
                            preset === 'yamaha_c5'
                              ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                              : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6]'
                          }`}
                        >
                          <div>
                            <div className="text-[14px] font-medium">
                              Yamaha C5 Concert Grand (8-Layer Studio)
                            </div>
                            <div className="mt-0.5 text-[12.5px] text-[#787670]">
                              8 Velocity Layers (ppp–fff) · C++ FFT Concert Hall IR · 48kHz cached
                            </div>
                          </div>
                          {preset === 'yamaha_c5' && (
                            <Check size={16} weight="bold" className="shrink-0 text-[#9A5B13]" />
                          )}
                        </button>
                      </div>
                    )}

                    {/* TAB 2: LEVEL 2 — C++ LIBSFIZZ 24-BIT LOSSLESS SFZ */}
                    {engineTab === 'sfz' && (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between text-[12.5px] text-[#5A5853]">
                          <span>
                            Native C++ <code className="font-mono text-[#161614]">libsfizz</code>{' '}
                            (256 voices · 24-bit FLAC/WAV · Half-Pedal)
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                              devicesData?.sfizz_available
                                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'
                                : 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200'
                            }`}
                          >
                            {devicesData?.sfizz_available ? 'C++ READY' : 'INSTALL pysfizz'}
                          </span>
                        </div>

                        {/* Installed Local SFZ Libraries */}
                        {sfzLibraries.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                              Installed 24-Bit SFZ Libraries
                            </div>
                            {sfzLibraries.map((lib) => {
                              const active = preset === 'sfz' && sfzPath === lib.path;
                              return (
                                <button
                                  key={lib.path}
                                  type="button"
                                  disabled={engineLoading}
                                  onClick={() => void handleLoadSfzNow(lib.path)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-left transition ${
                                    active
                                      ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                                      : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-[13.5px] font-medium">{lib.name}</div>
                                    <div className="text-[12px] text-[#787670]">
                                      {lib.file_name} · {lib.size_mb} MB
                                    </div>
                                  </div>
                                  {active && (
                                    <Check size={16} weight="bold" className="shrink-0 text-[#9A5B13]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* 1-Click Official Free 24-Bit Studio Piano Installer */}
                        <div className="space-y-2 border-t border-black/[0.07] pt-3">
                          <div className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                            1-Click Official Free 24-Bit Studio Pianos
                          </div>
                          {(devicesData?.sfz_catalog ?? []).map((item) => {
                            const isDownloading =
                              sfzInstall?.active && sfzInstall.catalog_id === item.id;
                            const installedLib = sfzLibraries.find(
                              (l) =>
                                l.file_name.toLowerCase() === item.preferred_sfz.toLowerCase() ||
                                l.path.toLowerCase().includes(item.folder.toLowerCase())
                            );
                            return (
                              <div
                                key={item.id}
                                className="rounded-xl bg-[#F7F6F2] px-3.5 py-3 ring-1 ring-inset ring-black/[0.06]"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-semibold text-[#161614]">
                                      {item.name}
                                    </div>
                                    <p className="mt-0.5 text-[12px] leading-relaxed text-[#6B6963]">
                                      {item.description}
                                    </p>
                                  </div>
                                  {installedLib && !isDownloading ? (
                                    <button
                                      type="button"
                                      disabled={engineLoading}
                                      onClick={() => void handleLoadSfzNow(installedLib.path)}
                                      className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium transition ${
                                        preset === 'sfz' && sfzPath === installedLib.path
                                          ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200'
                                          : 'bg-white text-[#161614] ring-1 ring-inset ring-black/[0.10] hover:bg-[#ECEAE4]'
                                      }`}
                                    >
                                      <Check size={13} weight="bold" className="text-emerald-600" />
                                      <span>
                                        {preset === 'sfz' && sfzPath === installedLib.path
                                          ? 'Active'
                                          : 'Use 24-bit'}
                                      </span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={Boolean(sfzInstall?.active)}
                                      onClick={() => void handleInstallSfz(item.id)}
                                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#161614] px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#2B2A27] disabled:opacity-45"
                                    >
                                      {isDownloading ? (
                                        <CircleNotch size={13} weight="bold" className="animate-spin" />
                                      ) : (
                                        <DownloadSimple size={13} weight="bold" />
                                      )}
                                      <span>
                                        {isDownloading ? 'Installing...' : `Install (${item.size_mb} MB)`}
                                      </span>
                                    </button>
                                  )}
                                </div>
                                {isDownloading && sfzInstall && (
                                  <div className="mt-2.5">
                                    <div className="mb-1 flex justify-between font-mono text-[11px] text-[#5A5853]">
                                      <span>
                                        {sfzInstall.stage === 'extracting'
                                          ? 'Extracting 24-bit samples...'
                                          : `Downloading ${sfzInstall.downloaded_mb.toFixed(1)} / ${sfzInstall.total_mb.toFixed(0)} MB`}
                                      </span>
                                      <span>{Math.round(sfzInstall.progress * 100)}%</span>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08]">
                                      <div
                                        className="h-full rounded-full bg-[#9A5B13] transition-all duration-200"
                                        style={{ width: `${Math.round(sfzInstall.progress * 100)}%` }}
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Load Custom Local .sfz Path (e.g. Sofia_MZ Steinway D / Bösendorfer 290) */}
                        <div className="flex gap-2 border-t border-black/[0.07] pt-3">
                          <input
                            type="text"
                            value={customSfzPath}
                            onChange={(e) => setCustomSfzPath(e.target.value)}
                            placeholder="Paste any local .sfz path (e.g. D:\Pianos\SteinwayD.sfz)"
                            className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2 text-[12.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] placeholder:text-[#9A9892] focus:outline-none focus:ring-2 focus:ring-[#9A5B13]/40"
                          />
                          <button
                            type="button"
                            disabled={engineLoading || !customSfzPath.trim()}
                            onClick={() => void handleLoadSfzNow(customSfzPath)}
                            className="shrink-0 rounded-lg bg-[#F3F2EE] px-3.5 py-2 text-[12.5px] font-semibold text-[#161614] ring-1 ring-inset ring-black/[0.08] transition hover:bg-[#ECEAE4] disabled:opacity-45"
                          >
                            Load .sfz
                          </button>
                        </div>
                      </div>
                    )}

                    {/* TAB 3: LEVEL 3 — REAL VST3 INSTRUMENT HOST (PEDALBOARD) */}
                    {engineTab === 'vst3' && (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] text-[#5A5853]">
                            Host real <strong className="text-[#161614]">.vst3</strong> pianos directly (Pianoteq 8, Keyscape, NI Noire, LABS)
                          </span>
                          <button
                            type="button"
                            disabled={engineLoading}
                            onClick={() => void handleRescanVst3()}
                            className="flex shrink-0 items-center gap-1 rounded-full bg-[#F3F2EE] px-2.5 py-1 text-[11.5px] font-medium text-[#161614] ring-1 ring-inset ring-black/[0.07] transition hover:bg-[#ECEAE4]"
                          >
                            <ArrowsClockwise size={12} className={engineLoading ? 'animate-spin' : ''} />
                            <span>Scan VST3</span>
                          </button>
                        </div>

                        {vst3Plugins.length > 0 ? (
                          <div className="max-h-[190px] space-y-1.5 overflow-y-auto pr-1 gallery-scroll">
                            {vst3Plugins.map((pl) => {
                              const active = preset === 'vst3' && vst3Path === pl.path;
                              return (
                                <button
                                  key={pl.path}
                                  type="button"
                                  disabled={engineLoading}
                                  onClick={() => void handleLoadVst3Now(pl.path)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left transition ${
                                    active
                                      ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                                      : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6]'
                                  }`}
                                >
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <Plugs size={15} weight="duotone" className="shrink-0 text-[#9A5B13]" />
                                    <div className="min-w-0">
                                      <div className="truncate text-[13px] font-medium">{pl.name}</div>
                                      <div className="truncate font-mono text-[11px] text-[#787670]">
                                        {pl.path}
                                      </div>
                                    </div>
                                  </div>
                                  {active && (
                                    <Check size={15} weight="bold" className="shrink-0 text-[#9A5B13]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="rounded-xl border border-black/[0.07] bg-[#F7F6F2] p-3.5 text-[12.5px] leading-relaxed text-[#52514C]">
                            <div className="font-semibold text-[#161614]">
                              No .vst3 plugins found in C:\Program Files\Common Files\VST3 yet
                            </div>
                            <p className="mt-1">
                              Install any world-class VST3 piano (e.g. free{' '}
                              <strong>Spitfire LABS Soft Piano</strong>, free{' '}
                              <strong>Soundpaint 1928 Vintage Steinway</strong>, or{' '}
                              <strong>Pianoteq 8 / Keyscape / NI Kontakt</strong>), then click{' '}
                              <strong>Scan VST3</strong> or paste its{' '}
                              <code className="font-mono">.vst3</code> path below.
                            </p>
                          </div>
                        )}

                        <div className="flex gap-2 border-t border-black/[0.07] pt-3">
                          <input
                            type="text"
                            value={customVst3Path}
                            onChange={(e) => setCustomVst3Path(e.target.value)}
                            placeholder="Paste full .vst3 path (e.g. C:\Program Files\Common Files\VST3\Pianoteq 8.vst3)"
                            className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2 text-[12.5px] text-[#161614] ring-1 ring-inset ring-black/[0.10] placeholder:text-[#9A9892] focus:outline-none focus:ring-2 focus:ring-[#9A5B13]/40"
                          />
                          <button
                            type="button"
                            disabled={engineLoading || !customVst3Path.trim()}
                            onClick={() => void handleLoadVst3Now(customVst3Path)}
                            className="shrink-0 rounded-lg bg-[#161614] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#2B2A27] disabled:opacity-45"
                          >
                            Load VST3
                          </button>
                        </div>

                        {status?.preset === 'vst3' && (status?.vst3_params?.length ?? 0) > 0 && (
                          <div className="space-y-3 border-t border-black/[0.07] pt-3.5">
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                                VST3 Plugin Parameters
                              </span>
                              <span className="rounded-full bg-[#F3F2EE] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#5A5853] ring-1 ring-inset ring-black/[0.06]">
                                {status.vst3_params!.filter((p) => typeof p.value === 'number' && Number.isFinite(p.value)).length}
                              </span>
                            </div>
                            <div className="gallery-scroll max-h-[260px] space-y-3.5 overflow-y-auto pr-1">
                              {status.vst3_params!
                                .filter(
                                  (param): param is typeof param & { value: number } =>
                                    typeof param.value === 'number' && Number.isFinite(param.value)
                                )
                                .map((param) => {
                                  const override = vst3ParamOverrides[param.name];
                                  const rawVal = override !== undefined ? override : param.value;
                                  const clampedVal = Math.max(0, Math.min(1, rawVal));
                                  const isOptimistic =
                                    override !== undefined && Math.abs(override - param.value) > 0.005;
                                  const displayText =
                                    !isOptimistic && param.display
                                      ? param.display
                                      : `${Math.round(clampedVal * 100)}%`;

                                  return (
                                    <div key={param.name} className="space-y-1.5">
                                      <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                        <span className="truncate font-medium text-[#4A4945]">
                                          {param.name.replace(/_/g, ' ')}
                                        </span>
                                        <span className="shrink-0 font-mono text-[12px] font-semibold text-[#161614]">
                                          {displayText}
                                        </span>
                                      </div>
                                      <GallerySlider
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        value={clampedVal}
                                        onValueChange={(v) => handleVst3ParamChange(param.name, v)}
                                        ariaLabel={param.name}
                                      />
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 4: CUSTOM SOUNDFONT (.SF2) */}
                    {engineTab === 'sf2' && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] text-[#6B6963]">
                            Upload custom studio SoundFont (.sf2) banks
                          </span>
                          <input
                            ref={sf2FileRef}
                            type="file"
                            accept=".sf2"
                            className="hidden"
                            onChange={(e) => void handleUploadSf2(e)}
                          />
                          <button
                            type="button"
                            onClick={() => sf2FileRef.current?.click()}
                            disabled={sf2Uploading}
                            className="flex items-center gap-1.5 rounded-full bg-[#F3F2EE] px-3.5 py-1.5 text-[12.5px] font-medium text-[#161614] ring-1 ring-inset ring-black/[0.07] transition hover:bg-[#ECEAE4] disabled:opacity-50"
                          >
                            {sf2Uploading ? (
                              <CircleNotch size={14} weight="bold" className="animate-spin text-[#9A5B13]" />
                            ) : (
                              <UploadSimple size={14} weight="regular" className="text-[#9A5B13]" />
                            )}
                            <span>Upload .sf2</span>
                          </button>
                        </div>

                        {(devicesData?.soundfonts ?? []).length > 0 ? (
                          <div className="space-y-1.5">
                            {(devicesData?.soundfonts ?? []).map((sf) => (
                              <button
                                key={sf.path}
                                type="button"
                                onClick={() => {
                                  setPreset('sf2');
                                  setSf2Path(sf.path);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-xl px-4 py-3 text-left transition ${
                                  preset === 'sf2' && sf2Path === sf.path
                                    ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_3px_0_0_0_#9A5B13,0_0_0_1px_rgba(22,22,20,0.10)]'
                                    : 'bg-white text-[#3B3A36] ring-1 ring-inset ring-black/[0.07] hover:bg-[#FAF9F6]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-[14px] font-medium">{sf.name}</div>
                                  <div className="mt-0.5 text-[12.5px] text-[#787670]">
                                    Custom SoundFont · {sf.size_mb} MB
                                  </div>
                                </div>
                                {preset === 'sf2' && sf2Path === sf.path && (
                                  <Check size={16} weight="bold" className="shrink-0 text-[#9A5B13]" />
                                )}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#F7F6F2] px-4 py-3 text-[12.5px] text-[#6B6963]">
                            No .sf2 SoundFonts uploaded yet. Click <strong>Upload .sf2</strong> above.
                          </div>
                        )}
                      </div>
                    )}

                    {/* Unified Concert Voicing & Acoustic Space Row (Applies live via C++ Pedalboard!) */}
                    <div className="mt-5 grid grid-cols-1 gap-3 border-t border-black/[0.07] pt-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                          Piano Voicing Character
                        </label>
                        <GallerySelect
                          variant="compact"
                          value={pianoVoicing}
                          onChange={(val) => handleLiveParam({ voicing: val as PianoVoicing })}
                          ariaLabel="Native Piano Voicing"
                          options={(Object.keys(PIANO_VOICINGS) as PianoVoicing[]).map((vid) => ({
                            value: vid,
                            label: PIANO_VOICINGS[vid].label,
                          }))}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block font-mono text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#787670]">
                          Acoustic Convolution Space
                        </label>
                        <GallerySelect
                          variant="compact"
                          value={acousticSpace}
                          onChange={(val) =>
                            handleLiveParam({ acoustic_space: val as AcousticSpace })
                          }
                          ariaLabel="Native Acoustic Space"
                          options={(Object.keys(ACOUSTIC_SPACES) as AcousticSpace[]).map((sid) => ({
                            value: sid,
                            label: `${ACOUSTIC_SPACES[sid].label} (${ACOUSTIC_SPACES[sid].rt60LowSec.toFixed(1)}s)`,
                          }))}
                        />
                      </div>
                    </div>
                  </section>
                </div>

                {/* ==============================================================
                    RIGHT COLUMN: DEDICATED JAM SEND ROUTING (SONOBUS / JAMULUS)
                ============================================================== */}
                <div className="space-y-6">
                  <section className="gallery-card rounded-2xl p-6">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Broadcast size={18} weight="duotone" className="text-[#9A5B13]" />
                        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#161614]">
                          3. Jam Send Output (SonoBus / Jamulus)
                        </h2>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleLiveParam({ jam_muted: !jamMuted })}
                        className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition ${
                          jamMuted
                            ? 'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200'
                            : 'bg-[#F3F2EE] text-[#161614] ring-1 ring-inset ring-black/[0.08] hover:bg-[#ECEAE4]'
                        }`}
                      >
                        {jamMuted ? (
                          <SpeakerSlash size={14} weight="regular" />
                        ) : (
                          <SpeakerHigh size={14} weight="regular" />
                        )}
                        <span>{jamMuted ? 'Send Muted' : 'Sending Live'}</span>
                      </button>
                    </div>

                    <label className="mb-1.5 block font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787670]">
                      Virtual Cable Output Device
                    </label>
                    <GallerySelect
                      value={jamDeviceId !== null ? String(jamDeviceId) : ''}
                      onChange={(val) => setJamDeviceId(val === '' ? null : Number(val))}
                      ariaLabel="Virtual Cable Output Device"
                      options={[
                        { value: '', label: 'Disabled (Solo headphone monitor only)' },
                        ...outputs
                          .filter((d) => d.id !== monitorDeviceId)
                          .map((d) => ({ value: String(d.id), label: formatOutputLabel(d) })),
                      ]}
                    />

                    {/* Precision Mix Sliders (Zero Rainbow AI Accents) */}
                    <div className="mt-6 space-y-5 border-t border-black/[0.07] pt-5">
                      <div>
                        <div className="mb-2 flex justify-between text-[13.5px]">
                          <span className="font-medium text-[#4A4945]">Monitor Gain (Headphones)</span>
                          <span className="font-mono font-semibold text-[#161614]">
                            {Math.round(volume * 100)}%
                          </span>
                        </div>
                        <GallerySlider
                          min={0}
                          max={1}
                          step={0.02}
                          value={volume}
                          onValueChange={(v) => handleLiveParam({ volume: v })}
                          ariaLabel="Monitor Gain"
                        />
                      </div>

                      <div>
                        <div className="mb-2 flex justify-between text-[13.5px]">
                          <span className="font-medium text-[#4A4945]">Jam Send Gain (To Friends)</span>
                          <span className="font-mono font-semibold text-[#161614]">
                            {Math.round(jamVolume * 100)}%
                          </span>
                        </div>
                        <GallerySlider
                          min={0}
                          max={1}
                          step={0.02}
                          value={jamVolume}
                          onValueChange={(v) => handleLiveParam({ jam_volume: v })}
                          ariaLabel="Jam Send Gain"
                        />
                      </div>

                      <div>
                        <div className="mb-2 flex justify-between text-[13.5px]">
                          <span className="font-medium text-[#4A4945]">Concert Hall Reverb</span>
                          <span className="font-mono font-semibold text-[#161614]">
                            {Math.round(reverbMix * 100)}%
                          </span>
                        </div>
                        <GallerySlider
                          min={0}
                          max={0.6}
                          step={0.02}
                          value={reverbMix}
                          onValueChange={(v) => handleLiveParam({ reverb_mix: v })}
                          ariaLabel="Concert Hall Reverb"
                        />
                      </div>
                    </div>

                    {/* Reverb-to-Jam Radix Switch */}
                    <div className="mt-5 flex items-start justify-between gap-4 border-t border-black/[0.07] pt-4">
                      <div>
                        <div className="text-[13.5px] font-medium text-[#161614]">
                          Include Concert Hall Reverb in Jam Send
                        </div>
                        <p className="mt-1 text-[12.5px] leading-[1.6] text-[#6B6963]">
                          Disable if you prefer sending a dry piano feed so SonoBus or Jamulus applies room reverb directly.
                        </p>
                      </div>
                      <div className="pt-0.5">
                        <GallerySwitch
                          checked={jamReverb}
                          onCheckedChange={(checked) => handleLiveParam({ jam_reverb: checked })}
                          ariaLabel="Include Concert Hall Reverb in Jam Send"
                        />
                      </div>
                    </div>

                    {/* Quiet Archival One-Time Routing Guide */}
                    <div className="mt-5 rounded-xl border border-black/[0.07] bg-[#F3F2EE] px-4.5 py-4 text-[13px] leading-[1.68] text-[#4A4945]">
                      {hasVirtualCable ? (
                        <div className="flex items-start gap-2.5">
                          <CheckCircle
                            size={17}
                            weight="fill"
                            className="mt-0.5 shrink-0 text-[#15803D]"
                          />
                          <div>
                            <strong className="font-semibold text-[#161614]">
                              Virtual Audio Cable detected.{' '}
                            </strong>
                            Select the virtual cable above, click{' '}
                            <strong className="font-semibold text-[#161614]">
                              Start Native Studio
                            </strong>
                            , then choose its matching Output device as your Input inside SonoBus or Jamulus.
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div className="font-semibold text-[#161614]">
                            One-Time SonoBus / Jamulus Setup
                          </div>
                          <p className="mt-1">
                            Install the free virtual audio cable{' '}
                            <a
                              href="https://vb-audio.com/Cable/"
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-[#9A5B13] underline underline-offset-2 hover:text-[#78430C]"
                            >
                              VB-Cable
                            </a>{' '}
                            (or VoiceMeeter), click <strong>Refresh Devices</strong>, select{' '}
                            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-[#161614] ring-1 ring-inset ring-black/[0.08]">
                              CABLE Input
                            </code>{' '}
                            above, and set your SonoBus / Jamulus Input to{' '}
                            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-[#161614] ring-1 ring-inset ring-black/[0.08]">
                              CABLE Output
                            </code>
                            . Mute self-monitoring inside SonoBus so you hear your direct ~3–10ms headphone feed.
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }
);
ProAudioPage.displayName = 'ProAudioPage';
