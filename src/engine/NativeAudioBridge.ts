import { AcousticSpace, PianoVoicing } from '../types/midi';

const NATIVE_HTTP_URL = 'http://127.0.0.1:5404';
const NATIVE_WS_URL = 'ws://127.0.0.1:5404/ws/native-audio';

export type NativeEnginePreset = 'yamaha_c5' | 'sfz' | 'vst3' | 'sf2';

export interface NativeAudioOutputDevice {
  id: number;
  name: string;
  host_api: string;
  channels: number;
  sample_rate: number;
  low_latency_ms: number;
  is_default: boolean;
  is_virtual_jam: boolean;
  is_nahimic: boolean;
  priority: number;
}

export interface NativeSoundFontItem {
  name: string;
  path: string;
  size_mb: number;
}

export interface NativeSfzLibraryItem {
  name: string;
  file_name: string;
  path: string;
  size_mb: number;
}

export interface NativeSfzCatalogItem {
  id: string;
  name: string;
  description: string;
  size_mb: number;
  url: string;
  folder: string;
  preferred_sfz: string;
  license: string;
}

export interface NativeSfzInstallProgress {
  active: boolean;
  catalog_id: string | null;
  name: string;
  stage: 'idle' | 'downloading' | 'extracting' | 'done' | 'error' | string;
  progress: number;
  downloaded_mb: number;
  total_mb: number;
  sfz_path: string | null;
  error: string | null;
}

export interface NativeVst3PluginItem {
  name: string;
  path: string;
  folder: string;
}

export interface NativeVst3ParamItem {
  name: string;
  value: number | null;
  display: string;
}

export interface NativeAudioStatus {
  running: boolean;
  monitor_device_id: number | null;
  jam_device_id: number | null;
  jam_active: boolean;
  wasapi_exclusive: boolean;
  midi_port: string;
  active_midi_ports: string[];
  midi_out_port?: string;
  active_midi_out_port?: string | null;
  blocksize: number;
  sample_rate: number;
  monitor_latency_ms: number;
  jam_latency_ms: number;
  render_us: number;
  active_voices: number;
  peak_db: number;
  xruns: number;
  volume: number;
  jam_volume: number;
  reverb_mix: number;
  jam_reverb: boolean;
  jam_muted: boolean;
  preset: NativeEnginePreset | string;
  voicing?: PianoVoicing;
  acoustic_space?: AcousticSpace;
  convolution_active?: boolean;
  sfizz_available?: boolean;
  vst3_available?: boolean;
  bank_name: string;
  layers_loaded: number;
  total_layers: number;
  yamaha_status: string;
  yamaha_progress: number;
  sf2_path: string | null;
  sfz_path?: string | null;
  vst3_path?: string | null;
  vst3_params?: NativeVst3ParamItem[];
  sfz_install?: NativeSfzInstallProgress;
  last_error: string | null;
}

export interface NativeAudioDevicesResponse {
  available: boolean;
  rtmidi_available: boolean;
  sfizz_available?: boolean;
  vst3_available?: boolean;
  convolution_available?: boolean;
  outputs: NativeAudioOutputDevice[];
  default_monitor_id: number | null;
  recommended_jam_id: number | null;
  midi_ports: string[];
  midi_out_ports?: string[];
  soundfonts: NativeSoundFontItem[];
  sfz_libraries?: NativeSfzLibraryItem[];
  sfz_catalog?: NativeSfzCatalogItem[];
  sfz_install?: NativeSfzInstallProgress;
  vst3_plugins?: NativeVst3PluginItem[];
  status: NativeAudioStatus;
}

export interface NativeAudioStartConfig {
  monitor_device_id?: number | null;
  jam_device_id?: number | null;
  wasapi_exclusive?: boolean;
  midi_port?: string;
  midi_out_port?: string | null;
  blocksize?: number;
  volume?: number;
  jam_volume?: number;
  reverb_mix?: number;
  jam_reverb?: boolean;
  jam_muted?: boolean;
  preset?: NativeEnginePreset;
  voicing?: PianoVoicing;
  acoustic_space?: AcousticSpace;
  sf2_path?: string | null;
  sfz_path?: string | null;
  vst3_path?: string | null;
}

export interface NativeMidiMirrorEvent {
  kind: 'on' | 'off' | 'sustain';
  note?: number;
  velocity?: number;
  down?: boolean;
  value?: number;
  port?: string;
}

/**
 * Bidirectional ultra-low-latency bridge to PiaMid's local Python/Numba Native Studio Engine
 * (WASAPI / WDM-KS monitor + dedicated Jam Send stream for SonoBus & Jamulus).
 */
export class NativeAudioBridge {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private shouldStayConnected = false;
  private midiListeners = new Set<(ev: NativeMidiMirrorEvent) => void>();
  private statusListeners = new Set<(status: NativeAudioStatus) => void>();
  private latestStatus: NativeAudioStatus | null = null;

  public async fetchDevices(): Promise<NativeAudioDevicesResponse> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/devices`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      throw new Error(`Server returned ${res.status}`);
    }
    const data = (await res.json()) as NativeAudioDevicesResponse;
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    return data;
  }

  public async start(config: NativeAudioStartConfig): Promise<NativeAudioStatus> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    const data = (await res.json()) as { status?: NativeAudioStatus; detail?: string };
    if (!res.ok || !data.status) {
      throw new Error(data.detail || `Failed to start native engine (${res.status})`);
    }
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    this.connectWs();
    return data.status;
  }

  public async stop(): Promise<NativeAudioStatus> {
    this.disconnectWs();
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/stop`, {
      method: 'POST',
    });
    const data = (await res.json()) as { status: NativeAudioStatus };
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    return data.status;
  }

  public async updateParams(params: {
    volume?: number;
    jam_volume?: number;
    reverb_mix?: number;
    jam_reverb?: boolean;
    jam_muted?: boolean;
    voicing?: PianoVoicing;
    acoustic_space?: AcousticSpace;
    midi_out_port?: string | null;
  }): Promise<NativeAudioStatus> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/params`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as { status: NativeAudioStatus };
    if (res.ok && data.status) {
      this.latestStatus = data.status;
      this.notifyStatus(data.status);
    }
    return data.status;
  }

  public async loadSfz(path: string): Promise<{ name: string; path: string; regions: number; status: NativeAudioStatus }> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/sfz/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = (await res.json()) as {
      sfz?: { name: string; path: string; regions: number };
      status?: NativeAudioStatus;
      detail?: string;
    };
    if (!res.ok || !data.sfz || !data.status) {
      throw new Error(data.detail || 'Failed to load SFZ instrument');
    }
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    return { ...data.sfz, status: data.status };
  }

  public async installSfzCatalog(catalogId: string): Promise<NativeSfzInstallProgress> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/sfz/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catalog_id: catalogId }),
    });
    const data = (await res.json()) as { install?: NativeSfzInstallProgress; detail?: string };
    if (!res.ok || !data.install) {
      throw new Error(data.detail || 'Failed to start SFZ download');
    }
    return data.install;
  }

  public async getSfzInstallProgress(): Promise<{
    install: NativeSfzInstallProgress;
    sfz_libraries: NativeSfzLibraryItem[];
  }> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/sfz/install-progress`);
    if (!res.ok) throw new Error(`Install progress error (${res.status})`);
    return (await res.json()) as {
      install: NativeSfzInstallProgress;
      sfz_libraries: NativeSfzLibraryItem[];
    };
  }

  public async scanVst3(folder?: string): Promise<NativeVst3PluginItem[]> {
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/vst3/scan${qs}`);
    if (!res.ok) throw new Error(`VST3 scan failed (${res.status})`);
    const data = (await res.json()) as { vst3_plugins: NativeVst3PluginItem[] };
    return data.vst3_plugins ?? [];
  }

  public async loadVst3(path: string): Promise<{ name: string; path: string; status: NativeAudioStatus }> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/vst3/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
    const data = (await res.json()) as {
      vst3?: { name: string; path: string };
      status?: NativeAudioStatus;
      detail?: string;
    };
    if (!res.ok || !data.vst3 || !data.status) {
      throw new Error(data.detail || 'Failed to load VST3 instrument');
    }
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    return { ...data.vst3, status: data.status };
  }

  public async setVst3Param(name: string, value: number): Promise<void> {
    await fetch(`${NATIVE_HTTP_URL}/native-audio/vst3/param`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, value }),
    });
  }

  public async playTestChord(): Promise<void> {
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/test-chord`, { method: 'POST' });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { detail?: string };
      throw new Error(data.detail || 'Test chord failed');
    }
  }

  public async uploadSoundFont(file: File): Promise<{ name: string; path: string; status: NativeAudioStatus }> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${NATIVE_HTTP_URL}/native-audio/sf2/upload`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as {
      soundfont?: { name: string; path: string };
      status?: NativeAudioStatus;
      detail?: string;
    };
    if (!res.ok || !data.soundfont || !data.status) {
      throw new Error(data.detail || 'SoundFont upload failed');
    }
    this.latestStatus = data.status;
    this.notifyStatus(data.status);
    return { name: data.soundfont.name, path: data.soundfont.path, status: data.status };
  }

  private clearPendingTimers(): void {
    for (const t of this.pendingTimers) {
      clearTimeout(t);
    }
    this.pendingTimers.clear();
  }

  public async panic(): Promise<void> {
    this.clearPendingTimers();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send('{"kind":"panic"}');
      return;
    }
    await fetch(`${NATIVE_HTTP_URL}/native-audio/panic`, { method: 'POST' }).catch(() => {});
  }

  public connectWs(): void {
    this.shouldStayConnected = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      const ws = new WebSocket(NATIVE_WS_URL);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            kind?: 'on' | 'off' | 'sustain';
            note?: number;
            velocity?: number;
            down?: boolean;
            value?: number;
            port?: string;
            status?: NativeAudioStatus;
          };
          if (msg.type === 'midi' && msg.kind) {
            for (const cb of this.midiListeners) {
              cb({
                kind: msg.kind,
                note: msg.note,
                velocity: msg.velocity,
                down: msg.down,
                value: msg.value,
                port: msg.port,
              });
            }
          } else if (msg.type === 'telemetry' && msg.status) {
            this.latestStatus = msg.status;
            this.notifyStatus(msg.status);
          }
        } catch {
          // Ignore malformed message
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        if (this.shouldStayConnected && !this.reconnectTimer) {
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.shouldStayConnected) {
              this.connectWs();
            }
          }, 1200);
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      };
      this.ws = ws;
    } catch {
      // Ignore connection errors when server offline
    }
  }

  public disconnectWs(): void {
    this.shouldStayConnected = false;
    this.clearPendingTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }

  public sendNoteOn(note: number, velocity: number, delaySec = 0): void {
    const payload = `{"kind":"on","note":${note | 0},"velocity":${velocity | 0}}`;
    this.sendRaw(payload, delaySec);
  }

  public sendNoteOff(note: number, delaySec = 0): void {
    const payload = `{"kind":"off","note":${note | 0}}`;
    this.sendRaw(payload, delaySec);
  }

  public sendSustain(down: boolean, delaySec = 0, value?: number): void {
    const raw = value !== undefined ? value : down ? 127 : 0;
    const clampedInt = Math.max(0, Math.min(127, Math.round(raw)));
    const payload = `{"kind":"sustain","down":${down ? 'true' : 'false'},"value":${clampedInt}}`;
    this.sendRaw(payload, delaySec);
  }

  private sendRaw(payload: string, delaySec: number): void {
    const dispatch = () => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(payload);
      }
    };
    if (delaySec > 0.002) {
      const timer = setTimeout(() => {
        this.pendingTimers.delete(timer);
        dispatch();
      }, Math.round(delaySec * 1000));
      this.pendingTimers.add(timer);
    } else {
      dispatch();
    }
  }

  public getLatestStatus(): NativeAudioStatus | null {
    return this.latestStatus;
  }

  public onHardwareMidi(cb: (ev: NativeMidiMirrorEvent) => void): () => void {
    this.midiListeners.add(cb);
    return () => this.midiListeners.delete(cb);
  }

  public onStatus(cb: (status: NativeAudioStatus) => void): () => void {
    this.statusListeners.add(cb);
    if (this.latestStatus) cb(this.latestStatus);
    return () => this.statusListeners.delete(cb);
  }

  private notifyStatus(status: NativeAudioStatus): void {
    for (const cb of this.statusListeners) {
      cb(status);
    }
  }
}
