// Lyrics from LRCLIB (https://lrclib.net), a free, open lyrics library with
// time-synced lines for many songs. No key needed, and it allows browser requests.

import { t } from './i18n.js';

const BASE = 'https://lrclib.net/api';
const cache = new Map();

/** Parse LRC text into [{ t: ms, text }] sorted by time. */
export function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc).split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, m, s] of stamps) lines.push({ t: Math.round((+m * 60 + parseFloat(s.replace(':', '.'))) * 1000), text });
  }
  return lines.sort((a, b) => a.t - b.t);
}

const clean = (s) => s.replace(/\s*[-–(\[].*?(remaster|remix|version|edit|mono|stereo|live|deluxe|mix)\b.*$/i, '').trim();

function shape(rec) {
  if (!rec) return null;
  if (rec.instrumental) return { instrumental: true, synced: null, plain: '' };
  const synced = rec.syncedLyrics ? parseLrc(rec.syncedLyrics) : null;
  const plain = rec.plainLyrics ?? '';
  if (!synced?.length && !plain.trim()) return null;
  return { instrumental: false, synced: synced?.length ? synced : null, plain };
}

/**
 * @param {{ artist: string, track: string, album?: string, ms?: number }} q
 * @returns {Promise<{ instrumental: boolean, synced: {t:number,text:string}[]|null, plain: string }|null>}
 */
export async function findLyrics({ artist, track, album, ms }) {
  const key = `${artist}\u0000${track}\u0000${album}`;
  if (cache.has(key)) return cache.get(key);
  const job = (async () => {
    const duration = ms ? Math.round(ms / 1000) : undefined;
    const tries = [
      { artist_name: artist, track_name: track, album_name: album, duration },
      { artist_name: artist, track_name: clean(track), duration },
    ];
    for (const params of tries) {
      const url = new URL(`${BASE}/get`);
      for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
      const res = await fetch(url);
      if (res.ok) {
        const found = shape(await res.json());
        if (found) return found;
      } else if (res.status !== 404) {
        throw new Error(t('lyrics.status', { status: res.status }));
      }
    }
    // Last resort: a search, preferring synced lyrics of about the right length.
    const url = new URL(`${BASE}/search`);
    url.searchParams.set('track_name', clean(track));
    url.searchParams.set('artist_name', artist);
    const res = await fetch(url);
    if (!res.ok) return null;
    const list = (await res.json()) ?? [];
    const near = (r) => (duration && r.duration ? Math.abs(r.duration - duration) : 0);
    list.sort((a, b) => (Boolean(b.syncedLyrics) - Boolean(a.syncedLyrics)) || near(a) - near(b));
    for (const r of list) {
      if (duration && r.duration && Math.abs(r.duration - duration) > 12) continue;
      const found = shape(r);
      if (found) return found;
    }
    return null;
  })();
  cache.set(key, job);
  job.catch(() => cache.delete(key));
  return job;
}
