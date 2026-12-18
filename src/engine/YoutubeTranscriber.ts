const AI_SERVER_URL = 'http://127.0.0.1:5404';

export interface AiServerHealth {
  online: boolean;
  ready: boolean;
  deps?: {
    yt_dlp: boolean;
    ffmpeg: boolean;
    demucs?: boolean;
    piano_transcription?: boolean;
    basic_pitch: boolean;
    torchfcpe?: boolean;
    beat_this?: boolean;
    transkun?: boolean;
    audio_separator?: boolean;
    device?: string;
  };
}

export type YoutubeTranscribeMode = 'piano_vocal' | 'piano_band' | 'solo_piano' | 'vocal_melody';
export type YoutubeTranscribeQuality = 'ultra' | 'fast';
export type YoutubeDereverbMode = 'auto' | 'on' | 'off';

export interface TranscribeProgress {
  progress: number;
  stage: string;
}

export async function checkAiServerHealth(): Promise<AiServerHealth> {
  try {
    const res = await fetch(`${AI_SERVER_URL}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return { online: false, ready: false };
    const data = (await res.json()) as {
      status: string;
      deps: AiServerHealth['deps'];
    };
    return {
      online: true,
      ready: data.status === 'ok',
      deps: data.deps,
    };
  } catch {
    return { online: false, ready: false };
  }
}

export function extractYoutubeVideoId(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  const patterns = [
    /(?:v=|\/v\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
  ];
  for (const pat of patterns) {
    const m = trimmed.match(pat);
    if (m?.[1]) return m[1];
  }
  return null;
}

export async function transcribeYoutubeUrl(
  url: string,
  onProgress?: (p: TranscribeProgress) => void,
  mode: YoutubeTranscribeMode = 'solo_piano',
  forceRetranscribe = false,
  options?: { quality?: YoutubeTranscribeQuality; dereverb?: YoutubeDereverbMode }
): Promise<{
  title: string;
  buffer: ArrayBuffer;
  songId: string | null;
  cached: boolean;
  youtubeVideoId: string | null;
  youtubeOffsetMs: number;
}> {
  let startRes: Response;
  try {
    startRes = await fetch(`${AI_SERVER_URL}/transcribe/youtube/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        mode,
        isolate_piano: mode !== 'solo_piano',
        force_retranscribe: forceRetranscribe,
        quality: options?.quality ?? 'ultra',
        dereverb: options?.dereverb ?? 'auto',
      }),
    });
  } catch {
    throw new Error('AI Server is not running (port 5404)');
  }

  if (!startRes.ok) {
    let msg = `Server error (${startRes.status})`;
    try {
      const errData = (await startRes.json()) as { detail?: string };
      if (errData.detail) msg = errData.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const { job_id } = (await startRes.json()) as { job_id: string };

  // Poll progress until done
  while (true) {
    await new Promise((r) => setTimeout(r, 280));
    const stRes = await fetch(`${AI_SERVER_URL}/transcribe/status/${job_id}`);
    if (!stRes.ok) {
      throw new Error('Unable to check transcription status');
    }
    const st = (await stRes.json()) as {
      progress: number;
      stage: string;
      done: boolean;
      error?: string | null;
      title?: string | null;
    };

    onProgress?.({ progress: st.progress, stage: st.stage });

    if (st.done) {
      if (st.error) {
        throw new Error(st.error);
      }
      break;
    }
  }

  const res = await fetch(`${AI_SERVER_URL}/transcribe/result/${job_id}`);
  if (!res.ok) {
    throw new Error('Unable to download transcribed MIDI file');
  }

  const rawTitle = res.headers.get('X-Song-Title');
  const title = rawTitle ? decodeURIComponent(rawTitle) : 'YouTube_Piano.mid';
  const songId = res.headers.get('X-Song-Id');
  const cached = res.headers.get('X-Cache-Hit') === '1';
  const youtubeVideoId = res.headers.get('X-Youtube-Video-Id') || extractYoutubeVideoId(url);
  const rawOffset = Number(res.headers.get('X-Youtube-Offset-Ms') ?? '0');
  const youtubeOffsetMs = Number.isFinite(rawOffset) ? Math.round(rawOffset) : 0;
  const buffer = await res.arrayBuffer();
  return { title, buffer, songId, cached, youtubeVideoId, youtubeOffsetMs };
}
