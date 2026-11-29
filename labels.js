// Real record labels: photos of the actual disc from the Cover Art Archive, found
// through MusicBrainz. Both are free, need no key and allow calls from a web page.
// MusicBrainz asks for at most one request a second, and results are kept in
// localStorage, so each album is looked up once.

import { read, write } from './store.js';

const CACHE_KEY = 'turntable:labels';
const CACHE_MAX = 300;
const MISS_DAYS = 30;  // look again after this long, in case someone uploads a photo
const MB = 'https://musicbrainz.org/ws/2/release/';
const CAA = 'https://coverartarchive.org/release/';

let lastMb = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mbFetch(url) {
  // When MusicBrainz is busy it answers 503: wait a little longer each time and try again.
  for (let attempt = 0; ; attempt++) {
    const waitMs = lastMb + 1100 - Date.now();
    lastMb = Date.now() + Math.max(0, waitMs);
    if (waitMs > 0) await sleep(waitMs);
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (res.ok) return res.json();
    if (res.status !== 503 || attempt >= 3) throw new Error(`MusicBrainz ${res.status}`);
    await sleep(1500 * (attempt + 1));
  }
}

/** "Rumours (Super Deluxe)" and "Blue - 2011 Remaster" → the plain title. */
export function cleanTitle(title) {
  const extra = /remaster|deluxe|edition|expanded|anniversary|version|mono|stereo|bonus|reissue|\bmix\b|legacy|special|collector|re-?issue|live/i;
  let t = title.trim();
  for (let i = 0; i < 3; i++) {
    const m = t.match(/\s*[([]([^()[\]]*)[)\]]\s*$/);
    if (m && extra.test(m[1])) { t = t.slice(0, m.index).trim(); continue; }
    const d = t.match(/\s+[-–—]\s+([^-–—]+)$/);
    if (d && extra.test(d[1])) { t = t.slice(0, d.index).trim(); continue; }
    break;
  }
  return t || title;
}

const norm = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, 'and').replace(/^the /, '').replace(/[^a-z0-9]+/g, '');
const quote = (s) => `"${s.replace(/["\\]/g, '\\$&')}"`;
const https = (u) => u?.replace(/^http:/, 'https:');

/** The record company, from Spotify's label field or the ℗ line. */
export function companyFor(album) {
  if (album.label) return album.label;
  const line = album.copyrights?.find((c) => c.includes('℗')) ?? album.copyrights?.[0];
  if (!line) return '';
  return line
    .replace(/[℗©]|\(P\)|\(C\)/gi, '')
    .replace(/\b(19|20)\d{2}\b/g, '')
    .replace(/,?\s*(Inc|LLC|Ltd|Limited|Corp|GmbH|S\.A|B\.V)\.?\b.*$/i, '')
    .replace(/\s+(a division|under (exclusive )?licen[cs]e|distributed|manufactured|marketed).*$/i, '')
    .split(/[.;]/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

function rank(rels, { title, artist, seven, company }) {
  const t = norm(title);
  const co = norm(company).replace(/records?|music|entertainment|legacy|recordings?/g, '');
  const sameCompany = (r) => co.length > 2 && (r['label-info'] ?? []).some((l) => {
    const n = norm(l.label?.name).replace(/records?|music|entertainment|recordings?/g, '');
    return n.length > 2 && (co.includes(n) || n.includes(co));
  });
  const a = norm(artist);
  const dateOf = (r) => r.date || '9999';
  return rels
    .filter((r) => norm(r.title) === t)
    .filter((r) => (r['artist-credit'] ?? []).some((c) => norm(c.name) === a || norm(c.artist?.name) === a))
    .filter((r) => (r.media ?? []).some((m) => /vinyl/i.test(m.format ?? '')))
    .sort((x, y) => {
      const sev = (r) => (seven ? !(r.media ?? []).some((m) => /7"/.test(m.format ?? '')) : (r.media ?? []).some((m) => /7"/.test(m.format ?? ''))) ? 1 : 0;
      const off = (r) => (r.status === 'Official' ? 0 : 1);
      const same = (r) => (sameCompany(r) ? 0 : 1);
      return sev(x) - sev(y) || off(x) - off(y) || same(x) - same(y) || dateOf(x).localeCompare(dateOf(y));
    });
}

/** Side A's photo from a release's art, if it has a photo of the disc. */
async function mediumPhoto(id) {
  const res = await fetch(CAA + id).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  const imgs = (data?.images ?? []).filter((i) => i.types?.includes('Medium'));
  if (!imgs.length) return null;
  const sideA = /^\s*(side\s*)?(a|1|one)\b|\bside\s*(a|1|one)\b|label\s*a\b/i;
  const sideB = /^\s*(side\s*)?(b|2|two)\b|\bside\s*(b|2|two)\b/i;
  const img = imgs.find((i) => sideA.test(i.comment ?? '')) ?? imgs.find((i) => !sideB.test(i.comment ?? '')) ?? imgs[0];
  return https(img.thumbnails?.['500'] ?? img.thumbnails?.large ?? img.image);
}

/**
 * Find the label in a photo of a record. Most photos are close-ups of the label with
 * a little black vinyl in the corners; a few show the whole disc. Scan rings out from
 * the middle and stop where the ring turns to vinyl. Returns { cx, cy, r } as
 * fractions of the image width (cx, r) and height (cy), or null for a photo that
 * doesn't look like a record at all.
 */
export async function locateLabel(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const ratio = img.naturalHeight / img.naturalWidth;
  if (ratio < 0.85 || ratio > 1.18) return null;   // a sleeve, a booklet: not a label
  const W = 200;
  const H = Math.round(ratio * W);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  const vinyl = (x, y) => {
    const i = (Math.round(y) * W + Math.round(x)) * 4;
    const r = px[i], gg = px[i + 1], b = px[i + 2];
    const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
    return lum < 50 && Math.max(r, gg, b) - Math.min(r, gg, b) < 28;
  };
  const half = Math.min(W, H) / 2;
  // Photos are rarely dead center: center on the middle of the non-black part.
  let cx = W / 2, cy = H / 2;
  for (let pass = 0; pass < 2; pass++) {
    let sx = 0, sy = 0, n = 0, all = 0;
    for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) {
      if (Math.hypot(x - cx, y - cy) > half * 0.9) continue;
      all++;
      if (vinyl(x, y)) continue;
      sx += x; sy += y; n++;
    }
    if (n < all * 0.08) break;   // a mostly black label: nothing to go on
    const nx = sx / n, ny = sy / n;
    if (Math.hypot(nx - W / 2, ny - H / 2) > half * 0.12) break;   // too far off: don't trust it
    cx = nx; cy = ny;
  }
  /** How much of the ring at radius d is black vinyl (null when it's mostly off the photo). */
  const ring = (d) => {
    let inside = 0, dark = 0;
    const n = Math.max(48, Math.round(d * 2));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      if (x < 0 || y < 0 || x > W - 1 || y > H - 1) continue;
      inside++;
      if (vinyl(x, y)) dark++;
    }
    return inside / n < 0.5 ? null : dark / inside;
  };
  const whole = { cx: cx / W, cy: cy / H, r: (Math.min(cx, cy, W - cx, H - cy) * 0.995) / W };
  let edge = null;
  for (let d = half * 0.3; d <= half * 1.4; d += 1) {
    const f = ring(d);
    if (f === null) break;
    if (f > 0.3 && (ring(d + 2) ?? 1) > 0.3) { edge = d; break; }
  }
  if (edge === null) return whole;   // label right to the edges
  // Only zoom in when it's really a record with black vinyl all round the label: solid
  // black from just past the edge out to the photo's edge, and clean inside. Dark
  // printing at a label's rim (Apple's dark green, say) mustn't count.
  let minOutside = 1;
  for (let d = edge + 4; d <= half * 0.9; d += 2) minOutside = Math.min(minOutside, ring(d) ?? 0);
  const inner = ring(edge * 0.8) ?? 1;
  if (edge + 4 > half * 0.9 ? (ring(edge + 2) ?? 0) < 0.6 : minOutside < 0.75 || inner > 0.15) return whole;
  const r = Math.min(edge - 1, Math.min(cx, cy, W - cx, H - cy) * 0.995);
  return { cx: cx / W, cy: cy / H, r: r / W };
}

const cache = () => read(CACHE_KEY) ?? {};
function remember(id, value) {
  const all = cache();
  all[id] = { ...value, at: Date.now() };
  const ids = Object.keys(all);
  if (ids.length > CACHE_MAX) {
    ids.sort((a, b) => all[a].at - all[b].at).slice(0, ids.length - CACHE_MAX).forEach((k) => delete all[k]);
  }
  write(CACHE_KEY, all);
}

const inflight = new Map();

/**
 * The real label for an album: { photo: { url, cx, cy, r, ratio }, company } or
 * { company } when there's no photo. Never throws.
 */
export function findLabel(album, { seven = false } = {}) {
  if (!album?.id || album.source === 'demo') return Promise.resolve(null);
  const hit = cache()[album.id];
  if (hit && (hit.photo || Date.now() - hit.at < MISS_DAYS * 864e5)) return Promise.resolve(hit);
  if (inflight.has(album.id)) return inflight.get(album.id);
  const job = lookup(album, seven)
    .then((found) => { remember(album.id, found); return found; })
    .catch((err) => { console.warn('Label lookup:', err); return null; })
    .finally(() => inflight.delete(album.id));
  inflight.set(album.id, job);
  return job;
}

async function lookup(album, seven) {
  const title = cleanTitle(album.name);
  const artist = album.artists?.[0] ?? '';
  const q = `release:${quote(title)} AND artist:${quote(artist)}`;
  const data = await mbFetch(`${MB}?query=${encodeURIComponent(q)}&fmt=json&limit=60`);
  const rels = rank(data.releases ?? [], { title, artist, seven, company: companyFor(album) });
  const company = rels[0]?.['label-info']?.find((l) => l.label?.name && l.label.name !== '[no label]')?.label.name ?? '';
  // Try a few at a time, best first, and take the best one that has a photo.
  for (let i = 0; i < Math.min(rels.length, 16); i += 4) {
    const batch = rels.slice(i, i + 4);
    const urls = await Promise.all(batch.map((r) => mediumPhoto(r.id)));
    for (let j = 0; j < batch.length; j++) {
      const url = urls[j];
      if (!url) continue;
      const spot = await locateLabel(url).catch(() => null);
      if (!spot) continue;
      const rel = batch[j];
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => {});
      const ratio = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : 1;
      const relCompany = rel['label-info']?.find((l) => l.label?.name && l.label.name !== '[no label]')?.label.name;
      return { photo: { url, ...spot, ratio }, company: relCompany ?? company, release: rel.id };
    }
  }
  return { company };
}

/** The photo, scaled and shifted so its label circle fills a square box. */
export function photoStyle({ cx, cy, r, ratio }) {
  // r and cx are fractions of the image width; cy of its height.
  const w = 1 / (2 * r);              // image width, in label diameters
  const h = w * ratio;
  return {
    width: `${w * 100}%`,
    height: `${h * 100}%`,
    left: `${(0.5 - cx * w) * 100}%`,
    top: `${(0.5 - cy * h) * 100}%`,
  };
}
