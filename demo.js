// Demo records: invented albums with covers drawn as SVG, and an engine that plays
// silence on a clock, so the whole show works before anyone connects Spotify.

const svg = (body) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">${body}</svg>`)}`;

const text = (x, y, size, fill, s, extra = '') =>
  `<text x="${x}" y="${y}" font-family="Futura, 'Trebuchet MS', 'Avenir Next', sans-serif" font-weight="800" font-size="${size}" fill="${fill}" ${extra}>${s}</text>`;

const sunburst = () => {
  const rays = Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * Math.PI;
    const b = ((i + 0.5) / 18) * Math.PI;
    return `<path d="M300 420 L${300 - 700 * Math.cos(a)} ${420 - 700 * Math.sin(a)} L${300 - 700 * Math.cos(b)} ${420 - 700 * Math.sin(b)} Z" fill="#ffd166"/>`;
  }).join('');
  return svg(`<rect width="600" height="600" fill="#f4743b"/>${rays}
    <circle cx="300" cy="420" r="150" fill="#ef476f"/><circle cx="300" cy="420" r="110" fill="#f78c6b"/>
    <rect y="420" width="600" height="180" fill="#3d2645"/>
    <path d="M0 470 Q150 440 300 470 T600 470" stroke="#ffd166" stroke-width="14" fill="none"/>
    <path d="M0 515 Q150 485 300 515 T600 515" stroke="#06d6a0" stroke-width="14" fill="none"/>
    ${text(40, 92, 64, '#3d2645', 'THE VELVET', 'letter-spacing="4"')}
    ${text(40, 156, 64, '#3d2645', 'TANGERINES', 'letter-spacing="4"')}
    ${text(40, 580, 30, '#ffd166', 'Sunset Boulevard Grooves')}`);
};

const modular = () => {
  const rings = Array.from({ length: 9 }, (_, i) =>
    `<circle cx="${300 + i * 6}" cy="${300 - i * 4}" r="${250 - i * 26}" fill="${['#1b998b', '#2d3047', '#fffd82', '#ff9b71', '#e84855'][i % 5]}"/>`).join('');
  return svg(`<rect width="600" height="600" fill="#2d3047"/>${rings}
    <rect x="0" y="0" width="600" height="120" fill="#2d3047" opacity="0.92"/>
    ${text(36, 76, 40, '#fffd82', 'ADA &amp; THE OSCILLATORS', 'letter-spacing="1"')}
    ${text(36, 572, 40, '#ffffff', 'Moonlight Modular', 'font-style="italic"')}`);
};

const highway = () => {
  const lanes = Array.from({ length: 7 }, (_, i) =>
    `<path d="M${-40 + i * 20} ${600} C 200 ${380 - i * 30}, 380 ${300 - i * 20}, ${660} ${120 + i * 40}" stroke="${['#ff70a6', '#ff9770', '#ffd670', '#e9ff70', '#70d6ff', '#a07cff', '#ff70a6'][i]}" stroke-width="26" fill="none"/>`).join('');
  return svg(`<rect width="600" height="600" fill="#fff3d6"/>${lanes}
    <circle cx="470" cy="140" r="70" fill="#ff9770"/>
    ${text(40, 90, 70, '#3a2e39', 'Lucky Penny')}
    ${text(40, 560, 44, '#3a2e39', 'HIGHWAY DAYDREAM', 'letter-spacing="3"')}`);
};

const disco = () => {
  const tiles = [];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const d = Math.hypot(x - 4.5, y - 4.5);
    if (d < 4.6) tiles.push(`<rect x="${150 + x * 30}" y="${130 + y * 30}" width="27" height="27" rx="3" fill="hsl(${(x * 37 + y * 23) % 360} 85% ${55 + (x + y) % 3 * 10}%)"/>`);
  }
  return svg(`<rect width="600" height="600" fill="#14213d"/>
    <g stroke="#fca311" stroke-width="3" opacity="0.6">${Array.from({ length: 16 }, (_, i) => `<path d="M300 280 L${300 + 420 * Math.cos(i * Math.PI / 8)} ${280 + 420 * Math.sin(i * Math.PI / 8)}"/>`).join('')}</g>
    ${tiles.join('')}
    ${text(40, 80, 52, '#fca311', 'FONDUE SET')}
    ${text(40, 560, 54, '#ffffff', 'Kitchen Disco', 'font-style="italic"')}
    ${text(456, 560, 54, '#fca311', '45')}`);
};

// Short, original lyrics in LRC timing, so the synced lyrics panel has something to show.
const LYRICS = {
  'demo-1-0': `[00:02.00]Orange light on the boulevard
[00:07.00]Every window holding a star
[00:12.00]Turn it up and let the needle fall
[00:17.00]Sunset grooves, we can have it all
[00:23.00]Velvet sky and a tangerine moon
[00:28.00]Play it slow, play it soon
[00:33.00]Oh-oh, the record spins
[00:38.00]Side A, where the night begins`,
  'demo-4-0': `[00:01.50]Put the kettle on, put the record on
[00:06.00]Dance across the lino till the kettle's gone
[00:11.00]Fondue fork in a glitterball light
[00:16.00]Kitchen disco, every Friday night
[00:21.50]Spin, spin, spin it round
[00:26.00]Best little dance floor in town`,
};

const track = (name, sec) => ({ name, ms: sec * 1000 });

const ALBUMS = [
  {
    id: 'demo-1', name: 'Sunset Boulevard Grooves', artists: ['The Velvet Tangerines'], year: '1974', type: 'album', cover: sunburst(),
    tracks: [track('Tangerine Moon', 44), track('Boulevard', 38), track('Shag Carpet Shuffle', 41), track('Side A, Side B', 35), track('Lava Lamp Lullaby', 47), track('Golden Hour', 52)],
  },
  {
    id: 'demo-2', name: 'Moonlight Modular', artists: ['Ada & The Oscillators'], year: '1979', type: 'album', cover: modular(),
    tracks: [track('Patch Cord Romance', 46), track('Low Pass', 39), track('Arpeggio for Two', 43), track('Voltage Control', 37), track('Moonlight Modular', 55)],
  },
  {
    id: 'demo-3', name: 'Highway Daydream', artists: ['Lucky Penny'], year: '1977', type: 'album', cover: highway(),
    tracks: [track('Mile Marker 9', 40), track('Rest Stop Diner', 36), track('Rearview', 42), track('Drive-In', 38), track('Coast to Coast', 50)],
  },
  {
    id: 'demo-4', name: 'Kitchen Disco', artists: ['Fondue Set'], year: '1978', type: 'single', cover: disco(),
    tracks: [track('Kitchen Disco', 36), track('Kitchen Disco (Instrumental)', 34)],
  },
].map((a) => ({
  ...a,
  source: 'demo',
  label: 'Imaginary Records',
  uri: `demo:${a.id}`,
  thumb: a.cover,
  totalTracks: a.tracks.length,
  releaseDate: a.year,
  url: '',
  copyrights: [`℗ ${a.year} An imaginary record label. A demo record: no music, just the show.`],
  tracks: a.tracks.map((t, i) => ({ ...t, index: i, id: `${a.id}-${i}`, number: i + 1, disc: 1, artists: a.artists, lrc: LYRICS[`${a.id}-${i}`] ?? null })),
}));

export const demoAlbums = () => ALBUMS.map(({ tracks, ...rest }) => rest);
export const demoAlbum = (id) => ALBUMS.find((a) => a.id === id);

/** Plays an album on a clock: same shape as the Spotify engines. */
export class DemoEngine {
  kind = 'demo';
  album = null;
  repeat = 'off';
  #handlers = {};
  #index = 0;
  #pos = 0;        // position in the track when the clock last started or stopped
  #at = 0;         // performance.now() then
  #paused = true;
  #timer = null;

  on(type, fn) { (this.#handlers[type] ??= []).push(fn); }
  emit(type, d) { for (const fn of this.#handlers[type] ?? []) fn(d); }
  connect() { return Promise.resolve(); }
  unlock() {}
  refresh() { return Promise.resolve(); }
  setVolume() { return Promise.resolve(); }
  /** 'track' loops the current track; the app handles repeating the album. */
  async setRepeat(mode) { this.repeat = mode; }
  disconnect() { clearInterval(this.#timer); }

  async play(album, index = 0, positionMs = 0) {
    this.album = album;
    this.#index = index;
    this.#pos = positionMs;
    this.#at = performance.now();
    this.#paused = false;
    clearInterval(this.#timer);
    this.#timer = setInterval(() => this.#tick(), 250);
    this.emit('change');
  }

  #now() { return this.#paused ? this.#pos : this.#pos + performance.now() - this.#at; }

  #tick() {
    if (this.#paused || !this.album) return;
    const t = this.album.tracks[this.#index];
    if (this.#now() < t.ms) return;
    if (this.repeat === 'track') {
      this.#pos = this.#now() - t.ms;
      this.#at = performance.now();
    } else if (this.#index < this.album.tracks.length - 1) {
      this.#pos = this.#now() - t.ms;
      this.#index += 1;
      this.#at = performance.now();
    } else {
      // The end of the album: stop on the last track, like Spotify does.
      this.#pos = 0;
      this.#index = 0;
      this.#paused = true;
    }
    this.emit('change');
  }

  async pause() { this.#pos = this.#now(); this.#paused = true; this.emit('change'); }
  async resume() { this.#at = performance.now(); this.#paused = false; this.emit('change'); }
  async seek(ms) { this.#pos = ms; this.#at = performance.now(); this.emit('change'); }
  async stop() { await this.pause(); clearInterval(this.#timer); this.album = null; }

  state() {
    if (!this.album) return null;
    const t = this.album.tracks[this.#index];
    return { paused: this.#paused, index: this.#index, positionMs: Math.min(this.#now(), t.ms), durationMs: t.ms, track: t };
  }
}
