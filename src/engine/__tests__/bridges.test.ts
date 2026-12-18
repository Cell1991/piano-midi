import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteLibrarySong,
  fetchLibrarySongMidi,
  fetchLibrarySongs,
  getLibraryDownloadUrl,
  restoreLibrarySong,
  updateLibrarySong,
  uploadMidiToLibrary,
} from '../SongLibraryApi';
import {
  checkAiServerHealth,
  extractYoutubeVideoId,
  transcribeYoutubeUrl,
} from '../YoutubeTranscriber';
import { NativeAudioBridge, NativeAudioStatus } from '../NativeAudioBridge';

function makeJsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
  });
}

function makeMockStatus(overrides: Partial<NativeAudioStatus> = {}): NativeAudioStatus {
  return {
    running: true,
    monitor_device_id: 1,
    jam_device_id: null,
    jam_active: false,
    wasapi_exclusive: false,
    midi_port: 'all',
    active_midi_ports: [],
    blocksize: 128,
    sample_rate: 48000,
    monitor_latency_ms: 4.2,
    jam_latency_ms: 0,
    render_us: 320,
    active_voices: 0,
    peak_db: -60,
    xruns: 0,
    volume: 0.9,
    jam_volume: 0.9,
    reverb_mix: 0.2,
    jam_reverb: true,
    jam_muted: false,
    preset: 'yamaha_c5',
    bank_name: 'Yamaha C5',
    layers_loaded: 16,
    total_layers: 16,
    yamaha_status: 'ready',
    yamaha_progress: 100,
    sf2_path: null,
    last_error: null,
    ...overrides,
  };
}

class MockWebSocket {
  public static CONNECTING = 0;
  public static OPEN = 1;
  public static CLOSING = 2;
  public static CLOSED = 3;
  public static instances: MockWebSocket[] = [];

  public readyState = MockWebSocket.OPEN;
  public url: string;
  public sent: string[] = [];
  public onmessage: ((ev: { data: string }) => void) | null = null;
  public onclose: (() => void) | null = null;
  public onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  public send(data: string): void {
    this.sent.push(data);
  }

  public close(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
}

describe('SongLibraryApi', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches library songs with query filters and handles 5xx / offline errors', async () => {
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({
        songs: [{ id: 's1', title: 'Nocturne' }],
        stats: { total_songs: 1, favorite_count: 1, trash_count: 0, total_bytes: 1024, db_path: ':memory:' },
      })
    );

    const res = await fetchLibrarySongs({ q: 'Nocturne', favorites: true, source: 'upload', tag: 'Chopin' });
    expect(res.songs).toHaveLength(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('q=Nocturne');
    expect(calledUrl).toContain('favorites=true');
    expect(calledUrl).toContain('source=upload');
    expect(calledUrl).toContain('tag=Chopin');

    fetchMock.mockResolvedValueOnce(new Response('Internal Error', { status: 500 }));
    await expect(fetchLibrarySongs()).rejects.toThrow('Unable to load song library (500)');

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(fetchLibrarySongs()).rejects.toThrow('Failed to fetch');
  });

  it('uploads MIDI, downloads MIDI with decoded header, updates, deletes, and restores songs', async () => {
    fetchMock.mockResolvedValueOnce(makeJsonResponse({ song: { id: 's2', title: 'Waltz' } }));
    const uploaded = await uploadMidiToLibrary(new Uint8Array([0x4d, 0x54, 0x68, 0x64]), 'Waltz', 'upload', 'Am');
    expect(uploaded.id).toBe('s2');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');

    const midiPayload = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0x00, 0x00]).buffer;
    fetchMock.mockResolvedValueOnce(
      new Response(midiPayload, {
        status: 200,
        headers: { 'X-Song-Title': encodeURIComponent('ซินเดอเรลล่า.mid') },
      })
    );
    const downloaded = await fetchLibrarySongMidi('s2');
    expect(downloaded.title).toBe('ซินเดอเรลล่า.mid');
    expect(downloaded.buffer.byteLength).toBe(6);

    expect(getLibraryDownloadUrl('a/b')).toBe('http://127.0.0.1:5404/library/songs/a%2Fb/midi?download=1');

    fetchMock.mockResolvedValueOnce(makeJsonResponse({ song: { id: 's2', title: 'Waltz Updated' } }));
    const updated = await updateLibrarySong('s2', { title: 'Waltz Updated', is_favorite: true });
    expect(updated.title).toBe('Waltz Updated');

    fetchMock.mockResolvedValueOnce(makeJsonResponse({ deleted: true }));
    await expect(deleteLibrarySong('s2', true)).resolves.toBeUndefined();
    expect(String(fetchMock.mock.calls[3][0])).toContain('hard=true');

    fetchMock.mockResolvedValueOnce(makeJsonResponse({ song: { id: 's2', title: 'Waltz Updated' } }));
    const restored = await restoreLibrarySong('s2');
    expect(restored.id).toBe('s2');

    // Error paths
    fetchMock.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    await expect(fetchLibrarySongMidi('missing')).rejects.toThrow('MIDI file not found in library');
    fetchMock.mockResolvedValueOnce(new Response('Error', { status: 503 }));
    await expect(deleteLibrarySong('s2')).rejects.toThrow('Failed to delete song (503)');
  });
});

describe('YoutubeTranscriber', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reports online/ready on 200 and falls back to offline on 5xx or network failure', async () => {
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({ status: 'ok', deps: { yt_dlp: true, ffmpeg: true, basic_pitch: false } })
    );
    const healthy = await checkAiServerHealth();
    expect(healthy.online).toBe(true);
    expect(healthy.ready).toBe(true);
    expect(healthy.deps?.yt_dlp).toBe(true);

    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));
    await expect(checkAiServerHealth()).resolves.toEqual({ online: false, ready: false });

    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(checkAiServerHealth()).resolves.toEqual({ online: false, ready: false });
  });

  it('extracts YouTube video IDs across standard, short, embed, and live URLs', () => {
    expect(extractYoutubeVideoId('https://www.youtube.com/watch?v=6jv2C-Abc12&t=12s')).toBe('6jv2C-Abc12');
    expect(extractYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=123')).toBe('dQw4w9WgXcQ');
    expect(extractYoutubeVideoId('https://youtube.com/shorts/abcdefghijk')).toBe('abcdefghijk');
    expect(extractYoutubeVideoId('not-a-url')).toBeNull();
    expect(extractYoutubeVideoId(null)).toBeNull();
  });

  it('polls transcription job to completion and handles offline/5xx/job-error failures', async () => {
    vi.useFakeTimers();

    // 1) Happy path
    fetchMock
      .mockResolvedValueOnce(makeJsonResponse({ job_id: 'job-1' }))
      .mockResolvedValueOnce(makeJsonResponse({ progress: 50, stage: 'Transcribing', done: false }))
      .mockResolvedValueOnce(makeJsonResponse({ progress: 100, stage: 'Done', done: true }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x4d, 0x54, 0x68, 0x64]).buffer, {
          status: 200,
          headers: {
            'X-Song-Title': encodeURIComponent('Live Piano.mid'),
            'X-Song-Id': 'song-99',
            'X-Cache-Hit': '1',
            'X-Youtube-Video-Id': '6jv2C-Abc12',
            'X-Youtube-Offset-Ms': '1250.4',
          },
        })
      );

    const progressEvents: Array<{ progress: number; stage: string }> = [];
    const jobPromise = transcribeYoutubeUrl(
      'https://www.youtube.com/watch?v=6jv2C-Abc12',
      (p) => progressEvents.push(p),
      'piano_vocal'
    );
    await vi.advanceTimersByTimeAsync(600);
    const result = await jobPromise;
    expect(result.title).toBe('Live Piano.mid');
    expect(result.songId).toBe('song-99');
    expect(result.cached).toBe(true);
    expect(result.youtubeVideoId).toBe('6jv2C-Abc12');
    expect(result.youtubeOffsetMs).toBe(1250);
    expect(result.buffer.byteLength).toBe(4);
    expect(progressEvents).toHaveLength(2);

    // 2) Offline server on start
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(transcribeYoutubeUrl('https://youtu.be/dQw4w9WgXcQ')).rejects.toThrow(
      'AI Server is not running (port 5404)'
    );

    // 3) 500 server error with detail message
    fetchMock.mockResolvedValueOnce(makeJsonResponse({ detail: 'yt-dlp failed' }, 500));
    await expect(transcribeYoutubeUrl('https://youtu.be/dQw4w9WgXcQ')).rejects.toThrow('yt-dlp failed');
  });
});

describe('NativeAudioBridge', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    MockWebSocket.instances = [];
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches devices, starts/stops engine, dispatches WS MIDI/telemetry, and falls back to HTTP panic when offline', async () => {
    const bridge = new NativeAudioBridge();
    const statusUpdates: NativeAudioStatus[] = [];
    const midiEvents: Array<{ kind: string; note?: number; velocity?: number }> = [];
    bridge.onStatus((s) => statusUpdates.push(s));
    bridge.onHardwareMidi((ev) => midiEvents.push(ev));

    // fetchDevices
    const initialStatus = makeMockStatus({ running: false });
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({
        available: true,
        rtmidi_available: true,
        outputs: [],
        default_monitor_id: null,
        recommended_jam_id: null,
        midi_ports: [],
        soundfonts: [],
        status: initialStatus,
      })
    );
    const devices = await bridge.fetchDevices();
    expect(devices.available).toBe(true);
    expect(bridge.getLatestStatus()?.running).toBe(false);

    // start -> opens WebSocket
    const runningStatus = makeMockStatus({ running: true });
    fetchMock.mockResolvedValueOnce(makeJsonResponse({ status: runningStatus }));
    await bridge.start({ preset: 'yamaha_c5', blocksize: 128 });
    expect(MockWebSocket.instances).toHaveLength(1);
    const ws = MockWebSocket.instances[0];

    // Outgoing MIDI & panic over open WS
    bridge.sendNoteOn(60, 100);
    bridge.sendNoteOff(60);
    bridge.sendSustain(true);
    await bridge.panic();
    expect(ws.sent).toEqual([
      '{"kind":"on","note":60,"velocity":100}',
      '{"kind":"off","note":60}',
      '{"kind":"sustain","down":true,"value":127}',
      '{"kind":"panic"}',
    ]);

    // Incoming WS MIDI & telemetry
    ws.onmessage?.({ data: JSON.stringify({ type: 'midi', kind: 'on', note: 64, velocity: 88 }) });
    ws.onmessage?.({ data: JSON.stringify({ type: 'telemetry', status: makeMockStatus({ active_voices: 3 }) }) });
    expect(midiEvents).toEqual([{ kind: 'on', note: 64, velocity: 88, down: undefined, port: undefined }]);
    expect(bridge.getLatestStatus()?.active_voices).toBe(3);

    // stop -> closes WS
    fetchMock.mockResolvedValueOnce(makeJsonResponse({ status: makeMockStatus({ running: false }) }));
    await bridge.stop();
    expect(ws.readyState).toBe(MockWebSocket.CLOSED);

    // Panic when WS is closed falls back to HTTP POST /native-audio/panic (and swallows offline error)
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(bridge.panic()).resolves.toBeUndefined();
    expect(String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0])).toContain('/native-audio/panic');
  });

  it('surfaces backend 400/500 errors on fetchDevices, loadSfz, and loadVst3', async () => {
    const bridge = new NativeAudioBridge();

    fetchMock.mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }));
    await expect(bridge.fetchDevices()).rejects.toThrow('Server returned 503');

    fetchMock.mockResolvedValueOnce(makeJsonResponse({ detail: 'Invalid SFZ path' }, 400));
    await expect(bridge.loadSfz('C:\\bad.txt')).rejects.toThrow('Invalid SFZ path');

    fetchMock.mockResolvedValueOnce(makeJsonResponse({ detail: 'Invalid VST3 path' }, 400));
    await expect(bridge.loadVst3('C:\\bad.dll')).rejects.toThrow('Invalid VST3 path');
  });

  it('includes continuous CC64 value in sendSustain WS payload and forwards incoming sustain value', () => {
    const bridge = new NativeAudioBridge();
    const midiEvents: Array<{ kind: string; down?: boolean; value?: number }> = [];
    bridge.onHardwareMidi((ev) => midiEvents.push(ev as { kind: string; down?: boolean; value?: number }));

    bridge.connectWs();
    const ws = MockWebSocket.instances[0];
    expect(ws).toBeDefined();

    // Phase 2 contract: sendSustain(down, delaySec, ccValue)
    (bridge.sendSustain as (down: boolean, delaySec?: number, value?: number) => void)(true, 0, 64);
    expect(ws.sent).toHaveLength(1);
    const parsed = JSON.parse(ws.sent[0]) as { kind: string; down: boolean; value?: number };
    expect(parsed).toMatchObject({ kind: 'sustain', down: true, value: 64 });

    // Incoming hardware MIDI sustain mirror with continuous value
    ws.onmessage?.({
      data: JSON.stringify({ type: 'midi', kind: 'sustain', down: true, value: 96, port: 'Roland' }),
    });
    expect(midiEvents).toHaveLength(1);
    expect(midiEvents[0]).toMatchObject({ kind: 'sustain', down: true, value: 96 });
  });
});
