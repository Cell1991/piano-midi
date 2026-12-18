/**
 * Lightweight zero-dependency hash router for PiaMid's full-screen pages.
 * Keeps AudioEngine, MidiEngine, MidiPlayer, and active transcriptions alive across page transitions,
 * while supporting direct deep-linking and browser Back / Forward history.
 */

export type AppPage = 'play' | 'library' | 'practice' | 'notation' | 'studio' | 'audio';

export const APP_PAGES: readonly AppPage[] = [
  'play',
  'library',
  'practice',
  'notation',
  'studio',
  'audio',
] as const;

export function parsePageFromHash(hash: string): AppPage {
  const cleaned = hash.replace(/^#\/?/, '').split(/[?#]/)[0].trim().toLowerCase();
  if (cleaned === 'library') return 'library';
  if (cleaned === 'practice') return 'practice';
  if (cleaned === 'notation') return 'notation';
  if (cleaned === 'studio') return 'studio';
  if (cleaned === 'audio' || cleaned === 'pro-audio') return 'audio';
  return 'play';
}

export function pageToHash(page: AppPage): string {
  return page === 'play' ? '#/' : `#/${page}`;
}
