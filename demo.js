// Demo records: real public-domain recordings (from Wikimedia Commons), with covers
// drawn as SVG, so the whole show works, with music, before anyone connects Spotify.
// The audio files live in music/; music/SOURCES.md says where each one came from.

import { listenTo } from './sound.js';

const svg = (body) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">${body}</svg>`)}`;

const text = (x, y, size, fill, s, extra = '') =>
  `<text x="${x}" y="${y}" font-family="Futura, 'Trebuchet MS', 'Avenir Next', sans-serif" font-weight="800" font-size="${size}" fill="${fill}" ${extra}>${s}</text>`;

// Bach: a canon of colored dots, each row echoing the one above it.
const goldberg = () => {
  const colors = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#f78c6b'];
  const dots = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const k = (col + row * 3) % 5;
      const r = 14 + ((col * 7 + row * 5) % 4) * 4;
      dots.push(`<circle cx="${100 + col * 57}" cy="${170 + row * 44}" r="${r}" fill="${colors[k]}" opacity="${0.55 + (k % 3) * 0.2}"/>`);
    }
  }
  return svg(`<rect width="600" height="600" fill="#073b4c"/>${dots.join('')}
    ${text(40, 82, 50, '#ffd166', 'GOLDBERG', 'letter-spacing="6"')}
    ${text(40, 132, 50, '#ffd166', 'VARIATIONS', 'letter-spacing="6"')}
    ${text(40, 560, 30, '#ffffff', 'J. S. Bach · Kimiko Ishizaka')}`);
};

// Chopin: a big moon over the keys.
const nocturnes = () => {
  const stars = Array.from({ length: 26 }, (_, i) =>
    `<circle cx="${(i * 137) % 580 + 10}" cy="${(i * 89) % 300 + 20}" r="${1.5 + (i % 3)}" fill="#fff6d5" opacity="${0.5 + (i % 4) * 0.12}"/>`).join('');
  const keys = Array.from({ length: 15 }, (_, i) => `<rect x="${i * 40}" y="470" width="38" height="130" fill="#fbf4e4"/>`).join('');
  const black = [0, 1, 3, 4, 5, 7, 8, 10, 11, 12, 14].map((i) => `<rect x="${i * 40 + 27}" y="470" width="24" height="80" rx="2" fill="#1b1b3a"/>`).join('');
  return svg(`<rect width="600" height="600" fill="#1b1b3a"/>${stars}
    <circle cx="420" cy="230" r="120" fill="#ffd27a"/><circle cx="470" cy="200" r="112" fill="#1b1b3a"/>
    <rect y="460" width="600" height="140" fill="#2d2b55"/>${keys}${black}
    ${text(40, 110, 76, '#ffd27a', 'CHOPIN', 'letter-spacing="8"')}
    ${text(42, 172, 46, '#ffffff', 'Nocturnes', 'font-style="italic"')}`);
};

// 1906–1924: an art-deco sunburst in shellac colors.
const ragtime = () => {
  const rays = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    const b = ((i + 0.5) / 24) * Math.PI * 2;
    return `<path d="M300 330 L${300 + 600 * Math.cos(a)} ${330 + 600 * Math.sin(a)} L${300 + 600 * Math.cos(b)} ${330 + 600 * Math.sin(b)} Z" fill="#c1121f"/>`;
  }).join('');
  return svg(`<rect width="600" height="600" fill="#fdf0d5"/>${rays}
    <circle cx="300" cy="330" r="150" fill="#111"/><circle cx="300" cy="330" r="56" fill="#e9c46a"/><circle cx="300" cy="330" r="6" fill="#111"/>
    ${[100, 115, 130, 145].map((r) => `<circle cx="300" cy="330" r="${r}" fill="none" stroke="#2a2a2a" stroke-width="2"/>`).join('')}
    <rect x="0" y="0" width="600" height="128" fill="#111"/>
    ${text(36, 78, 52, '#e9c46a', 'RAGTIME TO JAZZ', 'letter-spacing="3"')}
    ${text(36, 112, 24, '#fdf0d5', '1906–1924 · VARIOUS ARTISTS', 'letter-spacing="4"')}
    <rect x="0" y="520" width="600" height="80" fill="#111"/>
    ${text(36, 572, 30, '#fdf0d5', 'Marine Band · King Oliver · Bix')}`);
};

// Caruso: the opera house curtain, on a 45.
const caruso = () => {
  const folds = Array.from({ length: 12 }, (_, i) =>
    `<rect x="${i * 50}" y="0" width="50" height="600" fill="${i % 2 ? '#9d0208' : '#6a040f'}"/>`).join('');
  return svg(`<rect width="600" height="600" fill="#6a040f"/>${folds}
    <path d="M0 0 H600 V90 Q450 170 300 110 Q150 170 0 90 Z" fill="#370617"/>
    <path d="M0 90 Q150 170 300 110 Q450 170 600 90" fill="none" stroke="#ffba08" stroke-width="8"/>
    <circle cx="300" cy="330" r="130" fill="#ffba08" opacity="0.18"/>
    ${text(64, 360, 110, '#ffba08', 'CARUSO', 'letter-spacing="6"')}
    ${text(70, 420, 30, '#fff1d0', 'Recondita armonia · Ombra mai fu')}
    ${text(468, 560, 54, '#ffba08', '45')}`);
};

const track = (name, file, ms, more = {}) => ({ name, src: `music/${file}`, ms, ...more });

const ALBUMS = [
  {
    id: 'demo-bach', name: 'Bach: Goldberg Variations (Selections)', artists: ['Kimiko Ishizaka'], year: '2012', type: 'album', cover: goldberg(),
    label: 'Open Goldberg Variations',
    copyrights: ['Recorded in 2012 by Kimiko Ishizaka for the Open Goldberg Variations and dedicated to the public domain (CC0). Via Wikimedia Commons.'],
    tracks: [
      track('Aria', 'bach-1.m4a', 299618, { instrumental: true }),
      track('Variation 1', 'bach-2.m4a', 115507, { instrumental: true }),
      track('Variation 2', 'bach-3.m4a', 123816, { instrumental: true }),
    ],
  },
  {
    id: 'demo-chopin', name: 'Chopin: Nocturnes', artists: ['Frédéric Chopin'], year: '', type: 'album', cover: nocturnes(),
    label: 'Musopen',
    copyrights: ['Recordings from Musopen, dedicated to the public domain (CC0). Via Wikimedia Commons.'],
    tracks: [
      track('Nocturne in F major, Op. 15 No. 1', 'chopin-1.m4a', 305622, { instrumental: true, artists: ['Musopen'] }),
      track('Nocturne in G major, Op. 37 No. 2', 'chopin-2.m4a', 371508, { instrumental: true, artists: ['Olga Gurevich'] }),
      track('Nocturne in F minor, Op. 55 No. 1', 'chopin-3.m4a', 316722, { instrumental: true, artists: ['Musopen'] }),
    ],
  },
  {
    id: 'demo-jazz', name: 'Ragtime to Jazz, 1906–1924', artists: ['Various Artists'], year: '1906–1924', type: 'compilation', cover: ragtime(),
    label: 'Shellac Reissues',
    copyrights: ['Recordings from 1906 to 1924, in the public domain in the United States. Via Wikimedia Commons. The songs on tracks 2 to 4 are still under copyright in some other countries.'],
    tracks: [
      track('Maple Leaf Rag', 'jazz-1.m4a', 114910, { instrumental: true, artists: ['United States Marine Band'] }),
      track('Krooked Blues', 'jazz-2.m4a', 174800, { instrumental: true, artists: ["King Oliver's Creole Jazz Band", 'Louis Armstrong'] }),
      track('Dippermouth Blues', 'jazz-3.m4a', 143809, { instrumental: true, artists: ["King Oliver's Creole Jazz Band", 'Louis Armstrong'] }),
      track('Riverboat Shuffle', 'jazz-4.m4a', 152100, { instrumental: true, artists: ['Bix Beiderbecke', 'The Wolverine Orchestra'] }),
    ],
  },
  {
    id: 'demo-caruso', name: 'Recondita armonia / Ombra mai fu', artists: ['Enrico Caruso'], year: '1909', type: 'single', cover: caruso(),
    label: 'Victor',
    copyrights: ['Enrico Caruso’s recordings of 1909 and 1920, in the public domain. Via Wikimedia Commons.'],
    tracks: [
      track('Recondita armonia (Tosca)', 'caruso-1.m4a', 145021),
      track('Ombra mai fu (Serse)', 'caruso-2.m4a', 255721),
    ],
  },
].map((a) => ({
  ...a,
  source: 'demo',
  uri: `demo:${a.id}`,
  thumb: a.cover,
  totalTracks: a.tracks.length,
  releaseDate: /^\d{4}$/.test(a.year) ? a.year : '',
  url: '',
  tracks: a.tracks.map((t, i) => ({ artists: a.artists, ...t, index: i, id: `${a.id}-${i}`, number: i + 1, disc: 1, lrc: null })),
}));

export const demoAlbums = () => ALBUMS.map(({ tracks, ...rest }) => rest);
export const demoAlbum = (id) => ALBUMS.find((a) => a.id === id);

// A moment of silence, to play inside a click so Safari lets the player play later.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

/** Plays the demo records from their audio files: same shape as the Spotify engines. */
export class DemoEngine {
  kind = 'demo';
  album = null;
  repeat = 'off';
  /** () => { low, high } loudness, for the speakers; null until we're listening. */
  levels = null;
  #handlers = {};
  #index = 0;
  #el = null;
  #volume = 0.7;
  #listening = false;

  constructor(volume = 0.7) { this.#volume = volume; }

  on(type, fn) { (this.#handlers[type] ??= []).push(fn); }
  emit(type, d) { for (const fn of this.#handlers[type] ?? []) fn(d); }
  connect() { return Promise.resolve(); }
  refresh() { return Promise.resolve(); }
  disconnect() {}

  #audio() {
    if (this.#el) return this.#el;
    const a = new Audio();
    a.preload = 'auto';
    a.volume = this.#volume;
    a.addEventListener('ended', () => this.#ended());
    for (const ev of ['playing', 'pause', 'seeked']) a.addEventListener(ev, () => this.emit('change'));
    this.#el = a;
    return a;
  }

  /** Inside a click: lets the player make sound later, on browsers that ask for that. */
  unlock() {
    const a = this.#audio();
    if (this.album) return;
    a.src = SILENCE;
    a.play().catch(() => {});
  }

  #listen() {
    if (this.#listening) return;
    this.#listening = true;
    try { this.levels = listenTo(this.#el); } catch { this.levels = null; }
  }

  #setTrack(i) {
    this.#index = i;
    const url = new URL(this.album.tracks[i].src, import.meta.url).href;
    if (this.#el.src !== url) this.#el.src = url;
  }

  async play(album, index = 0, positionMs = 0) {
    const a = this.#audio();
    this.album = album;
    this.#listen();
    this.#setTrack(index);
    a.currentTime = positionMs / 1000;
    await a.play();
    this.emit('change');
  }

  #ended() {
    const a = this.#el;
    if (!this.album) return;
    if (this.repeat === 'track') {
      a.currentTime = 0;
      a.play().catch(() => {});
    } else if (this.#index < this.album.tracks.length - 1) {
      this.#setTrack(this.#index + 1);
      a.play().catch(() => {});
    } else {
      // The end of the album: back to the first track and stop, like Spotify.
      this.#setTrack(0);
    }
    this.emit('change');
  }

  async pause() { this.#el?.pause(); this.emit('change'); }
  async resume() { await this.#el?.play(); this.emit('change'); }
  async seek(ms) { if (this.#el) this.#el.currentTime = ms / 1000; this.emit('change'); }
  async setVolume(v) { this.#volume = v; if (this.#el) this.#el.volume = v; }
  /** 'track' loops the current track; the app handles repeating the album. */
  async setRepeat(mode) { this.repeat = mode; }
  async stop() { await this.pause(); this.album = null; }

  state() {
    if (!this.album || !this.#el) return null;
    const a = this.#el;
    const t = this.album.tracks[this.#index];
    return {
      paused: a.paused,
      index: this.#index,
      positionMs: Math.min(a.currentTime * 1000, t.ms),
      durationMs: t.ms,
      track: t,
      loading: !a.paused && a.readyState < 3,
    };
  }
}
