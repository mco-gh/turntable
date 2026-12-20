// Turntable: search Spotify for an album, put the record on, and listen.
import { KEYS, read, write, loadSettings, saveSettings, sanitizeSettings } from './store.js';
import * as spotify from './spotify.js';
import { DemoEngine, demoAlbums, demoAlbum } from './demo.js';
import { Deck } from './deck.js';
import { findLyrics, parseLrc } from './lyrics.js';
import * as sound from './sound.js';
import { findLabel, companyFor, photoStyle } from './labels.js';
import * as i18n from './i18n.js'; // i18n.t(), because t is a track in here

i18n.startLanguage('turntable:lang');

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms) => {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const lengthText = (ms) => {
  const min = Math.round(ms / 60000);
  return min >= 60 ? i18n.t('length.hours', { h: Math.floor(min / 60), m: min % 60 }) : i18n.t('length.minutes', { m: min });
};

/** Show a line of text, and remember how to say it again in another language. */
const said = new Map();
function say(id, text) { said.set(id, text); $(id).textContent = text(); }

let settings = loadSettings();
let connected = false;
let account = null;

const deck = new Deck({
  deck: $('deck'), record: $('record'), sheen: $('sheen'), led: $('led'),
  arm: $('arm'), armShadow: $('arm-shadow'), strobe: $('strobe'),
  labelArtist: $('label-artist'), labelTitle: $('label-title'), labelSide: $('label-side'),
  labelCompany: $('label-company'), labelPhoto: $('label-photo'),
  cones: [...document.querySelectorAll('.cone')].map((c) => {
    c.dataset.size = c.parentElement.classList.contains('woofer') ? 'woofer' : 'tweeter';
    return c;
  }),
  flyLayer: $('fly-layer'),
});

// ───────── Playback state ─────────
const demoEngine = new DemoEngine(settings.volume / 100);
let spotifyEngineCache = null;
function spotifyEngine() {
  const want = settings.device === 'browser' ? 'browser' : `connect:${settings.device}`;
  if (spotifyEngineCache?.key !== want) {
    spotifyEngineCache?.engine.disconnect();
    const engine = settings.device === 'browser'
      ? new spotify.BrowserEngine(settings.volume / 100)
      : new spotify.ConnectEngine(settings.device, settings.volume / 100);
    engine.on('error', (err) => onEngineError(err));
    engine.repeat = settings.repeat;
    spotifyEngineCache = { key: want, engine };
  }
  return spotifyEngineCache.engine;
}
/** Singles and short EPs come on a 7-inch 45, like they used to. */
const isSeven = (album) => album?.type === 'single' && (album.tracks?.length ?? album.totalTracks ?? 99) <= 6;

const engineFor = (album) => (album?.source === 'demo' ? demoEngine : spotifyEngine());
// The speakers can follow the demo records' real sound (Spotify's is out of reach).
deck.levels = () => (now.album?.source === 'demo' ? demoEngine.levels?.() ?? null : null);

const now = {
  album: null,        // the full album, with tracks
  offsets: [],        // where each track starts in the album, in ms
  total: 0,
  mode: 'empty',      // empty | busy | playing | paused | ended
  index: 0,
  positionMs: 0,
  quietUntil: 0,      // ignore player state until then (it lags our commands)
  lastIndex: -1,
  lastPos: 0,
  sawPlaying: false,
};
let job = 0;          // bumps when a new record is chosen, cancelling the old sequence
let chain = Promise.resolve();
/** Run record changes one at a time: a new one waits for the last to reach a safe point. */
function serial(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch((err) => console.warn(err));
  return run;
}

const engine = () => engineFor(now.album);

function setMode(mode) {
  now.mode = mode;
  document.body.dataset.mode = mode;
  const playing = mode === 'playing';
  $('play').setAttribute('aria-label', i18n.t(playing ? 'pause' : 'play'));
  $('play').classList.toggle('is-playing', playing);
  $('record').setAttribute('aria-label', i18n.t(playing ? 'record.stop' : 'record.play'));
  deck.setPulse(playing);
  if (playing && deck.needleDown) sound.startCrackle(); else if (!playing) sound.stopCrackle();
  updateWakeLock();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : (now.album ? 'paused' : 'none');
}

function onEngineError(err) {
  console.warn(err);
  if (err instanceof spotify.AuthError) { setConnected(false); }
  toast(err.message || String(err), 5000);
  if (now.mode === 'busy' || now.mode === 'playing') {
    deck.raise();
    setMode('paused');
  }
}

// ───────── Putting a record on ─────────
function putOn(summary, fromEl) {
  const my = ++job;
  sound.unlockAudio();
  engineFor(summary).unlock();   // inside the click, so the browser allows sound
  return serial(() => (my === job ? putOnNow(summary, fromEl, my) : undefined));
}

async function putOnNow(summary, fromEl, my) {
  const eng = engineFor(summary);
  const fromRect = fromEl?.getBoundingClientRect() ?? null;

  const full = fullAlbum(summary);
  full.catch(() => {});
  // The full album has the record company, which helps pick the right pressing.
  const labelJob = full.then((a) => startLabelLookup(a), () => null);
  if (summary.source !== 'demo') eng.connect().catch(() => {});

  setMode('busy');
  await takeOff();
  if (my !== job) return;

  let album;
  try {
    album = await full;
  } catch (err) {
    toast(i18n.t('openFailed', { why: err.message }), 5000);
    setMode('empty');
    return;
  }
  if (my !== job) return;
  if (!album.tracks.length) { toast(i18n.t('noTracks')); setMode('empty'); return; }

  loadAlbum(album);
  const colors = await labelColors(album);
  // Give the real label a moment to turn up before the record comes out of its sleeve.
  await Promise.race([labelJob, wait(1500)]);
  if (my !== job) return;
  applyRecordLook(album, colors);
  showNowPlaying(album);
  await bringStageIntoView();
  if (my !== job) return;

  await deck.loadRecord(album, fromRect, () => {
    const r = $('now-cover').getBoundingClientRect();
    return r.width && r.bottom > 0 && r.top < innerHeight ? r : null;
  });
  if (my !== job) return;
  if (settings.autoLyrics && lyricsPanel.hidden) toggleLyrics(true);
  await dropNeedle(0, 0, my);
}

/** Stop whatever's playing and put it away. */
async function takeOff() {
  const old = now.album;
  if (!old) return;
  const eng = engineFor(old);
  eng.pause().catch(() => {});
  sound.stopCrackle();
  if (!deck.armAtRest) await deck.park();
  deck.spin(false);
  await deck.unloadRecord(old, () => {
    const r = $('now-cover').getBoundingClientRect();
    return r.width && r.bottom > 0 && r.top < innerHeight ? r : null;
  });
  now.album = null;
  updateTrackUI(true);
}

function loadAlbum(album) {
  now.album = album;
  now.offsets = [];
  let t = 0;
  for (const tr of album.tracks) { now.offsets.push(t); t += tr.ms; }
  now.total = t;
  now.index = 0;
  now.positionMs = 0;
  now.lastIndex = -1;
  now.lastPos = 0;
  now.sawPlaying = false;
  const rpm = settings.speed === '45' || (settings.speed === 'auto' && isSeven(album)) ? 45 : 33.33;
  setSpeed(rpm);
}

function setSpeed(rpm) {
  deck.setSpeed(rpm);
  $('speed-33').setAttribute('aria-pressed', String(rpm < 40));
  $('speed-45').setAttribute('aria-pressed', String(rpm >= 40));
  if (now.album) $('label-side').textContent = `${rpm < 40 ? '33⅓' : '45'} RPM · STEREO`;
}

/** Start the motor, swing the arm over the right groove, and play from there. */
async function dropNeedle(index, positionMs, my = job) {
  const album = now.album;
  if (!album) return;
  setMode('busy');
  const start = now.offsets[index] + positionMs;
  const r = start === 0 ? deck.rOuter : deck.radiusFor(start / now.total);
  deck.spin(true);   // the platter gets up to speed while the arm swings over
  const swung = await deck.cueTo(r, { lower: false });
  if (!swung || my !== job) return;
  now.index = index;
  now.positionMs = positionMs;
  now.quietUntil = performance.now() + 4000;
  now.sawPlaying = false;
  const playing = engine().play(album, index, positionMs);
  playing.catch((err) => onEngineError(err));
  await deck.lower();
  if (my !== job) return;
  sound.needleDrop();
  try { await playing; } catch { return; }
  if (my !== job) return;
  setMode('playing');
  deck.track(r);
  setMediaSession();
}

async function pause({ keepSpinning = false } = {}) {
  if (now.mode !== 'playing') return;
  setMode('paused');
  sound.tick();
  now.quietUntil = performance.now() + 2500;
  engine().pause().catch((err) => onEngineError(err));
  await deck.raise();
  if (!keepSpinning) deck.spin(false);
}

async function resume() {
  if (!now.album) return;
  if (now.mode === 'ended') { await dropNeedle(0, 0); return; }
  if (now.mode !== 'paused') return;
  const my = job;
  setMode('busy');
  sound.unlockAudio();
  engine().unlock();
  const st = engine().state();
  const elapsed = now.offsets[now.index] + now.positionMs;
  const r = deck.radiusFor(elapsed / now.total);
  await Promise.race([deck.spin(true), wait(700)]);
  if (my !== job) return;
  if (!st) { await dropNeedle(now.index, now.positionMs, my); return; }
  await deck.cueTo(r, { lower: false });
  now.quietUntil = performance.now() + 2500;
  engine().resume().catch((err) => onEngineError(err));
  await deck.lower();
  if (my !== job) return;
  sound.needleDrop();
  setMode('playing');
  deck.track(r);
}

function jumpTo(index) {
  if (!now.album) return undefined;
  sound.unlockAudio();
  engine().unlock();
  const my = ++job;
  return serial(() => (my === job ? jumpToNow(index, my) : undefined));
}

async function jumpToNow(index, my) {
  if (!now.album) return;
  index = Math.max(0, Math.min(now.album.tracks.length - 1, index));
  if (deck.needleDown) sound.tick();
  sound.stopCrackle();
  await dropNeedle(index, 0, my);
}

function eject() {
  if (!now.album) return undefined;
  const my = ++job;
  return serial(async () => {
    if (my !== job || !now.album) return;
    setMode('busy');
    await takeOff();
    if (my !== job) return;
    showNowPlaying(null);
    showStageNow(null);
    setMode('empty');
    if (!lyricsPanel.hidden) renderLyrics();
  });
}

async function onAlbumEnd() {
  const my = job;
  if (settings.repeat === 'album') { await dropNeedle(0, 0, my); return; }
  setMode('ended');
  deck.track(deck.runoutRadius());
  if (settings.crackle > 0) sound.startCrackle();
  deck.setPulse(false);
  if (settings.ending === 'runout') return;     // round and round in the run-out groove
  await wait(2500);
  if (my !== job || now.mode !== 'ended') return;
  sound.stopCrackle();
  sound.tick();
  await deck.park();
  deck.spin(false);
}

// ───────── Following the music ─────────
let lastTrackShown = -1;
setInterval(() => {
  if (!now.album) return;
  const eng = engine();
  const st = eng.state();
  const quiet = performance.now() < now.quietUntil;

  if (st && st.index >= 0 && !quiet) {
    now.index = st.index;
    now.positionMs = st.positionMs;
  } else if (st && st.index >= 0 && now.mode === 'playing' && st.index === now.index) {
    now.positionMs = st.positionMs;
  }
  if (st && !st.paused && st.index >= 0) now.sawPlaying = true;

  if (now.mode === 'playing' && st && !quiet) {
    // Repeating one song, but the player moved on anyway: put the needle back.
    const prev = now.album.tracks[now.lastIndex];
    if (settings.repeat === 'track' && prev && st.index !== now.lastIndex && now.lastPos > prev.ms - 4000) {
      const again = now.lastIndex;
      now.lastIndex = -1;
      jumpTo(again);
      return;
    }
    // The end of the album: Spotify stops on (or goes back to) the first track.
    const last = now.album.tracks.length - 1;
    const wasNearEnd = now.lastIndex === last && now.lastPos > now.album.tracks[last].ms - 4000;
    if (wasNearEnd && (st.paused || st.index === 0)) {
      now.lastIndex = -1;
      onAlbumEnd();
      return;
    }
    // Paused from somewhere else (a phone, the keyboard's media keys).
    if (st.paused && now.sawPlaying && !st.loading) {
      setMode('paused');
      deck.raise();
      deck.spin(false);
    }
  } else if (now.mode === 'paused' && st && !st.paused && !quiet && now.sawPlaying) {
    // Resumed from somewhere else.
    resume();
  }

  if (now.mode === 'playing') {
    now.lastIndex = now.index;
    now.lastPos = now.positionMs;
    const elapsed = now.offsets[now.index] + now.positionMs;
    deck.track(deck.radiusFor(elapsed / now.total));
  }
  if (lastTrackShown !== now.index) {
    lastTrackShown = now.index;
    updateTrackUI(true);
    setMediaSession();
    if (!lyricsPanel.hidden) renderLyrics();
  } else {
    updateTrackUI(false);
  }
  syncLyrics();
}, 200);

// Keep the browser player's clock honest.
setInterval(() => { if (now.mode === 'playing') engine().refresh?.().catch(() => {}); }, 5000);

// ───────── Now playing panel ─────────
function showNowPlaying(album) {
  $('now-empty').hidden = Boolean(album);
  $('now-full').hidden = !album;
  if (!album) { document.title = i18n.t('title'); return; }
  $('now-cover').src = album.cover;
  $('now-cover').alt = i18n.t('cover', { name: album.name });
  $('now-title').textContent = album.name;
  $('now-artist').textContent = album.artists.join(', ');
  $('tracklist-sum').textContent = `${i18n.tn('tracks', album.tracks.length)} · ${lengthText(now.total)}`;
  const multiDisc = new Set(album.tracks.map((t) => t.disc)).size > 1;
  $('tracklist').replaceChildren(...album.tracks.map((t, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.index = i;
    const n = document.createElement('span');
    n.className = 'tl-n';
    n.textContent = multiDisc ? `${t.disc}-${t.number}` : String(i + 1);
    const name = document.createElement('span');
    name.className = 'tl-name';
    name.textContent = t.name;
    if (t.explicit) {
      const e = document.createElement('abbr');
      e.className = 'explicit';
      e.title = i18n.t('explicit');
      e.textContent = 'E';
      name.append(' ', e);
    }
    const by = artistLine(album, t);
    if (by) name.append(by);
    const d = document.createElement('span');
    d.className = 'tl-d';
    d.textContent = fmt(t.ms);
    b.append(n, name, d);
    li.append(b);
    return li;
  }));
  const demo = album.source === 'demo';
  $('open-spotify').hidden = demo;
  $('open-spotify').href = album.url || 'https://open.spotify.com/';
  $('now-kicker').textContent = i18n.t(demo ? 'now.demo' : 'now');
  updateTrackUI(true);
}

let seeking = false;
function updateTrackUI(full) {
  const album = now.album;
  if (!album) return;
  const t = album.tracks[now.index];
  if (!t) return;
  if (!seeking) {
    $('seek').value = String(Math.round((now.positionMs / t.ms) * 1000) || 0);
    $('time-pos').textContent = fmt(now.positionMs);
  }
  $('time-dur').textContent = fmt(t.ms);
  if (full) {
    const by = trackArtists(now.album, t);
    $('now-track').textContent = `${now.index + 1}. ${t.name}${by ? ` — ${by}` : ''}`;
    showStageNow(album, t, by);
    for (const b of $('tracklist').querySelectorAll('button')) {
      const on = Number(b.dataset.index) === now.index;
      b.classList.toggle('current', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    }
    document.title = i18n.t('tabTitle', { track: t.name, artist: album.artists[0] ?? '' });
    const cur = $('tracklist').querySelector('.current');
    const list = $('tracklist');
    if (cur && $('tracklist-wrap').open) {
      const top = cur.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - cur.offsetHeight) list.scrollTo({ top: top - 40, behavior: 'smooth' });
    }
  }
}

/** The full-screen sign: album, artist and the song that's on. */
function showStageNow(album, t, by) {
  $('stage-now').hidden = !album;
  if (!album) return;
  if ($('sn-cover').getAttribute('src') !== (album.cover || album.thumb)) $('sn-cover').src = album.cover || album.thumb;
  $('sn-album').textContent = album.name;
  $('sn-artist').textContent = album.artists.join(', ');
  $('sn-track').textContent = `♪ ${now.index + 1}. ${t.name}${by ? ` — ${by}` : ''}`;
}

function setMediaSession() {
  if (!('mediaSession' in navigator) || !now.album) return;
  const t = now.album.tracks[now.index];
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t?.name ?? now.album.name,
      artist: (t?.artists?.length ? t.artists : now.album.artists).join(', '),
      album: now.album.name,
      artwork: now.album.source === 'demo' ? [] : [{ src: now.album.cover, sizes: '640x640', type: 'image/jpeg' }],
    });
  } catch { /* not supported */ }
}

if ('mediaSession' in navigator) {
  const handlers = {
    play: () => resume(),
    pause: () => pause(),
    nexttrack: () => jumpTo(now.index + 1),
    previoustrack: () => jumpTo(now.index - 1),
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported action */ }
  }
}

// ───────── The record's look ─────────
const PALETTE = ['#e8572a', '#f2b134', '#1f8a8a', '#c2185b', '#6a4c93', '#2a9d8f', '#e76f51', '#3d5a80'];
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#1b1416' : '#fffaf2';
}

const toHex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Pick the cover's most vivid color for the label (and colored vinyl). */
async function labelColors(album) {
  const fallback = PALETTE[hash(album.name) % PALETTE.length];
  const pick = await new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        const buckets = new Map();
        for (let i = 0; i < d.length; i += 4) {
          const [r, gg, b] = [d[i], d[i + 1], d[i + 2]];
          const max = Math.max(r, gg, b);
          const min = Math.min(r, gg, b);
          const sat = max ? (max - min) / max : 0;
          const light = (max + min) / 510;
          const key = `${r >> 5},${gg >> 5},${b >> 5}`;
          const w = 0.03 + sat * sat * (light > 0.2 && light < 0.9 ? 1 : 0.1);
          const cur = buckets.get(key) ?? { w: 0, r: 0, g: 0, b: 0 };
          cur.w += w; cur.r += r * w; cur.g += gg * w; cur.b += b * w;
          buckets.set(key, cur);
        }
        const best = [...buckets.values()].sort((a, b) => b.w - a.w)[0];
        resolve(best ? toHex(best.r / best.w, best.g / best.w, best.b / best.w) : null);
      } catch { resolve(null); }
    };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = album.cover;
  });
  const label = pick ?? fallback;
  return { label, ink: inkFor(label) };
}

// The real label (a photo from the Cover Art Archive, and the record company), when found.
let realLabel = { id: null, info: null };
function startLabelLookup(summary) {
  if (!settings.realLabels || summary.source === 'demo') return Promise.resolve(null);
  return findLabel(summary, { seven: isSeven(summary) }).then((info) => {
    realLabel = { id: summary.id, info };
    // Arrived after the record came out? Put it on now.
    if (info && now.album?.id === summary.id) applyRecordLook(now.album);
    return info;
  });
}

let lastColors = null;
function applyRecordLook(album, colors = lastColors) {
  if (colors) lastColors = colors;
  const c = colors ?? { label: '#e8572a', ink: '#fffaf2' };
  const real = realLabel.id === album.id ? realLabel.info : null;
  deck.setLabel({
    artist: album.artists.join(', '),
    title: album.name,
    side: `${deck.speed < 40 ? '33⅓' : '45'} RPM · STEREO`,
    company: real?.company || companyFor(album),
    color: c.label,
    ink: c.ink,
  });
  const photo = settings.realLabels ? real?.photo : null;
  deck.setLabelPhoto(photo ?? null, photo ? photoStyle(photo) : null);
  deck.setSize(isSeven(album) ? 7 : 12);
  deck.setVinyl(settings.vinyl, c.label);
  deck.setTrackGaps(now.album === album ? now.offsets.map((o) => o / now.total) : []);
}

// ───────── Lyrics ─────────
const lyricsPanel = $('lyrics');
let lyricsFor = null;    // the track the panel shows
let lyricsLines = null;  // synced lines, or null
let lyricsCurrent = -1;

function toggleLyrics(force) {
  const show = force ?? lyricsPanel.hidden;
  lyricsPanel.hidden = !show;
  $('lyrics-btn').setAttribute('aria-pressed', String(show));
  document.body.classList.toggle('lyrics-open', show);
  if (show) renderLyrics();
}

async function renderLyrics() {
  const body = $('lyrics-body');
  const album = now.album;
  const t = album?.tracks[now.index];
  if (!t) {
    lyricsFor = null; lyricsLines = null;
    $('lyrics-sub').textContent = '';
    body.replaceChildren(message(i18n.t('lyrics.noRecord')));
    return;
  }
  const key = `${album.id}:${now.index}`;
  if (lyricsFor === key) return;
  lyricsFor = key;
  lyricsLines = null;
  lyricsCurrent = -1;
  $('lyrics-sub').textContent = `${t.name} · ${t.artists?.[0] ?? album.artists[0]}`;
  body.replaceChildren(message(i18n.t('lyrics.looking')));
  let found = null;
  try {
    found = album.source === 'demo'
    && (t.lrc || t.instrumental)
      ? (t.lrc ? { synced: parseLrc(t.lrc), plain: '', instrumental: false } : { instrumental: true })
      : await findLyrics({ artist: t.artists?.[0] ?? album.artists[0], track: t.name, album: album.name, ms: t.ms });
  } catch (err) {
    if (lyricsFor === key) body.replaceChildren(message(i18n.t('lyrics.failed', { why: err.message })));
    return;
  }
  if (lyricsFor !== key) return;
  if (!found) { body.replaceChildren(message(i18n.t('lyrics.none'))); return; }
  if (found.instrumental) { body.replaceChildren(message(i18n.t('lyrics.instrumental'))); return; }
  if (found.synced) {
    lyricsLines = found.synced;
    body.replaceChildren(...found.synced.map((l, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lyric';
      b.dataset.i = i;
      b.textContent = l.text || '♪';
      return b;
    }));
    syncLyrics(true);
  } else {
    const pre = document.createElement('div');
    pre.className = 'plain-lyrics';
    pre.textContent = found.plain;
    body.replaceChildren(pre);
  }
}

function message(text) {
  const p = document.createElement('p');
  p.className = 'lyrics-msg';
  p.textContent = text;
  return p;
}

function syncLyrics(force = false) {
  if (!lyricsLines || lyricsPanel.hidden) return;
  const pos = now.positionMs + 250;
  let i = -1;
  for (let k = 0; k < lyricsLines.length && lyricsLines[k].t <= pos; k++) i = k;
  if (i === lyricsCurrent && !force) return;
  lyricsCurrent = i;
  const body = $('lyrics-body');
  for (const el of body.querySelectorAll('.lyric')) {
    const k = Number(el.dataset.i);
    el.classList.toggle('current', k === i);
    el.classList.toggle('past', k < i);
  }
  const cur = body.querySelector('.lyric.current');
  if (cur) body.scrollTo({ top: cur.offsetTop - body.clientHeight * 0.38, behavior: force ? 'auto' : 'smooth' });
}

$('lyrics-body').addEventListener('click', (e) => {
  const b = e.target.closest('.lyric');
  if (!b || !lyricsLines || !now.album) return;
  const ms = lyricsLines[Number(b.dataset.i)].t;
  seekTo(ms);
});

async function seekTo(ms) {
  if (!now.album) return;
  now.positionMs = ms;
  now.quietUntil = performance.now() + 1500;
  if (now.mode === 'playing') await engine().seek(ms).catch((err) => onEngineError(err));
  else if (now.mode === 'paused' && engine().state()) await engine().seek(ms).catch(() => {});
  updateTrackUI(false);
  syncLyrics(true);
}

// ───────── Album info ─────────
/** The whole album with its tracks, fetched once per visit. */
const fullAlbums = new Map();
function fullAlbum(summary) {
  if (summary.tracks) return Promise.resolve(summary);
  if (summary.source === 'demo') return Promise.resolve(demoAlbum(summary.id));
  if (!fullAlbums.has(summary.id)) {
    const job = spotify.albumWithTracks(summary.id);
    fullAlbums.set(summary.id, job);
    job.catch(() => fullAlbums.delete(summary.id));
    if (fullAlbums.size > 60) fullAlbums.delete(fullAlbums.keys().next().value);
  }
  return fullAlbums.get(summary.id);
}

// Album info: the playing record (click its sleeve), or any record in the crate
// (its track list button), with its tracks and a button to play it.
let info = { album: null, fromEl: null, job: 0 };
function showAlbumInfo(a = now.album, fromEl = null) {
  if (!a) return;
  const my = ++info.job;
  info.album = a;
  info.fromEl = fromEl;
  $('ai-cover').src = a.cover || a.thumb;
  $('ai-cover').alt = i18n.t('cover', { name: a.name });
  $('ai-title').textContent = a.name;
  $('ai-artist').textContent = a.artists.join(', ');
  $('ai-open').hidden = a.source === 'demo';
  $('ai-open').href = a.url || 'https://open.spotify.com/';
  const playing = now.album?.id === a.id && now.mode !== 'empty';
  $('ai-play').hidden = playing;
  $('ai-close').className = playing ? 'primary-btn' : 'soft-btn';
  fillAlbumInfo(a);
  if (!a.tracks) {
    $('ai-tracks-status').textContent = i18n.t('tracks.loading');
    fullAlbum(a).then((full) => {
      if (my !== info.job) return;
      info.album = full;
      fillAlbumInfo(full);
    }, (err) => {
      if (my !== info.job) return;
      $('ai-tracks-status').textContent = i18n.t('tracks.failed', { why: err.message });
    });
  }
  $('album-info').showModal();
  (playing ? $('ai-close') : $('ai-play')).focus();
}

const typeText = (type) => (['album', 'single', 'ep', 'compilation'].includes(type) ? i18n.t(`type.${type}`) : type);
function fillAlbumInfo(a) {
  const tracks = a.tracks ?? null;
  const total = tracks ? tracks.reduce((t, x) => t + x.ms, 0) : 0;
  const facts = [
    [i18n.t('fact.released'), formatDate(a.releaseDate) || a.year || '—'],
    [i18n.t('fact.type'), typeText(a.type === 'single' ? kindOf(a) : a.type)],
    [i18n.t('tracks'), String(tracks?.length ?? a.totalTracks ?? '—')],
    [i18n.t('fact.length'), tracks ? lengthText(total) : '…'],
  ];
  $('ai-facts').replaceChildren(...facts.map(([k, v]) => {
    const div = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    div.append(dt, dd);
    return div;
  }));
  $('ai-copy').textContent = a.source === 'demo' ? i18n.t(`credit.${a.id}`) : (a.copyrights ?? []).join(' · ');
  if (!tracks) { $('ai-tracks').replaceChildren(); return; }
  $('ai-tracks-status').textContent = tracks.length ? '' : i18n.t('tracks.none');
  const discs = new Set(tracks.map((t) => t.disc ?? 1)).size;
  const rows = [];
  let disc = null;
  for (const t of tracks) {
    if (discs > 1 && t.disc !== disc) {
      disc = t.disc;
      const h = document.createElement('li');
      h.className = 'ai-disc';
      h.textContent = i18n.t('disc', { n: disc });
      rows.push(h);
    }
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.className = 'tl-n';
    n.textContent = t.number ?? t.index + 1;
    const name = document.createElement('span');
    name.textContent = t.name;
    if (t.explicit) {
      const e = document.createElement('abbr');
      e.className = 'ai-explicit';
      e.title = i18n.t('explicit');
      e.textContent = 'E';
      name.append(e);
    }
    const by = artistLine(a, t);
    if (by) name.append(by);
    const d = document.createElement('span');
    d.className = 'tl-d';
    d.textContent = fmt(t.ms);
    li.append(n, name, d);
    rows.push(li);
  }
  $('ai-tracks').replaceChildren(...rows);
}

$('ai-play').addEventListener('click', () => {
  const { album, fromEl } = info;
  $('album-info').close();
  if (album) putOn(album, fromEl?.isConnected ? fromEl : null);
});

function formatDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s ?? '')) return /^\d{4}-\d{2}$/.test(s ?? '') ? new Date(`${s}-01T12:00`).toLocaleDateString(i18n.locale(), { year: 'numeric', month: 'long' }) : '';
  return new Date(`${s}T12:00`).toLocaleDateString(i18n.locale(), { year: 'numeric', month: 'long', day: 'numeric' });
}

// ───────── The crate: search and results ─────────
const search = { q: '', offset: 0, items: [], next: false, kind: 'demo' };

function cardFor(album) {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'album-card';
  b.dataset.id = album.id;
  const sleeve = document.createElement('span');
  sleeve.className = 'card-sleeve';
  const peek = document.createElement('span');
  peek.className = 'card-peek';
  const img = document.createElement('img');
  img.src = album.thumb || album.cover;
  img.alt = '';
  img.loading = 'lazy';
  img.width = 300;
  img.height = 300;
  if (isSeven(album)) sleeve.classList.add('seven');
  sleeve.append(peek, img);
  const meta = document.createElement('span');
  meta.className = 'card-meta';
  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = album.name;
  const sub = document.createElement('span');
  sub.className = 'card-sub';
  sub.textContent = [album.artists.join(', '), album.year].filter(Boolean).join(' · ');
  meta.append(title, sub);
  if (album.type && album.type !== 'album') {
    const tag = document.createElement('span');
    tag.className = 'card-type';
    tag.textContent = typeText(album.type === 'single' ? (album.totalTracks > 3 ? 'ep' : 'single') : 'compilation');
    meta.append(tag);
  }
  b.append(sleeve, meta);
  b.setAttribute('aria-label', i18n.t('card.play', { name: album.name, artist: album.artists.join(', ') }));
  b.addEventListener('click', () => {
    if (now.album?.id === album.id && now.mode !== 'empty') {
      if (now.mode === 'paused' || now.mode === 'ended') resume();
      else bringStageIntoView();
      return;
    }
    putOn(album, img);
  });
  const tl = document.createElement('button');
  tl.type = 'button';
  tl.className = 'card-tracks';
  tl.title = i18n.t('card.tracks');
  tl.setAttribute('aria-label', i18n.t('card.tracksOf', { name: album.name }));
  tl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="3"/></svg>';
  tl.addEventListener('click', () => showAlbumInfo(album, img));
  li.append(b, tl);
  return li;
}

/** Album, single or EP. Spotify calls EPs singles; like Spotify's own rule, 4+ tracks is an EP. */
const kindOf = (a) => (a.type === 'single' ? ((a.tracks?.length ?? a.totalTracks ?? 1) > 3 ? 'ep' : 'single') : 'album');
const wanted = (a) => settings.kind === 'all' || kindOf(a) === settings.kind;

/**
 * A track's artists, but only when they aren't simply the album's: compilations,
 * live recordings with guests, a duet or a featured singer. '' otherwise.
 */
function trackArtists(album, t) {
  const own = (t?.artists ?? []).filter(Boolean);
  if (!own.length) return '';
  const key = (list) => list.map((x) => x.trim().toLowerCase()).sort().join('\u0000');
  if (key(own) === key(album.artists ?? [])) return '';
  return own.join(', ');
}
function artistLine(album, t) {
  const by = trackArtists(album, t);
  if (!by) return null;
  const s = document.createElement('span');
  s.className = 'tl-by';
  s.textContent = by;
  return s;
}
function renderResults(append = false) {
  const list = $('results');
  const items = append ? search.items.slice(list.children.length) : search.items;
  const cards = items.map(cardFor);
  if (append) list.append(...cards); else list.replaceChildren(...cards);
  $('more').hidden = !search.next;
}

// Both take a function that gives the text
const setStatus = (text) => say('crate-status', text);
const setSub = (text) => say('crate-sub', text);
const nothing = () => '';

async function runSearch(q, { more = false } = {}) {
  q = q.trim();
  if (!q) { showHomeCrate(); return; }
  if (!connected) {
    const found = demoAlbums().filter((a) => `${a.name} ${a.artists.join(' ')}`.toLowerCase().includes(q.toLowerCase()));
    search.items = (found.length ? found : demoAlbums()).filter(wanted);
    search.next = false;
    setSub(() => i18n.t(found.length ? 'demo.records' : 'demo.meanwhile'));
    setStatus(nothing);
    renderResults();
    pulseConnect();
    return;
  }
  write(KEYS.last, q);
  if (!more) { search.q = q; search.offset = 0; search.items = []; }
  setStatus(() => i18n.t(more ? 'searchingMore' : 'searching'));
  $('more').disabled = true;
  try {
    let page;
    let added = 0;
    // Keep only the kind asked for, fetching more pages when a page had too few.
    do {
      page = await spotify.searchAlbums(search.q, search.offset);
      search.offset += 10;
      const keep = page.items.filter(wanted);
      const seen = new Set(search.items.map((a) => a.id));
      const fresh = keep.filter((a) => !seen.has(a.id));
      search.items.push(...fresh);
      added += fresh.length;
    } while (page.next && added < 4 && search.offset < (settings.kind === 'all' || settings.kind === 'album' ? 60 : 100));
    search.next = page.next;
    search.kind = 'search';
    const { kind } = settings, any = search.items.length > 0;
    setSub(any ? () => i18n.t(`found.${kind}`, { q: search.q }) : nothing);
    setStatus(any ? nothing : () => i18n.t(`none.${kind}`, { q: search.q }));
    renderResults(more);
  } catch (err) {
    setStatus(() => i18n.t('searchFailed', { why: err.message }));
    if (err instanceof spotify.AuthError) setConnected(false);
  } finally {
    $('more').disabled = false;
  }
}

async function showHomeCrate() {
  $('more').hidden = true;
  setStatus(nothing);
  const { kind } = settings;
  if (!connected) {
    search.items = demoAlbums().filter(wanted);
    search.next = false;
    search.kind = 'demo';
    setSub(() => i18n.t('demo.records'));
    setStatus(search.items.length ? nothing : () => i18n.t(`noDemo.${kind}`));
    renderResults();
    return;
  }
  setSub(() => i18n.t('yours'));
  setStatus(() => i18n.t('yours.loading'));
  try {
    const page = await spotify.savedAlbums(0);
    search.items = page.items.filter(wanted);
    search.next = false;
    search.kind = 'saved';
    setStatus(search.items.length ? nothing : page.items.length ? () => i18n.t(`noSaved.${kind}`) : () => i18n.t('searchAny'));
    if (!search.items.length) setSub(nothing);
    renderResults();
  } catch (err) {
    setStatus(() => i18n.t('searchAny'));
    setSub(nothing);
    $('results').replaceChildren();
  }
}

function pulseConnect() {
  const c = $('connect');
  c.classList.remove('nudge');
  void c.offsetWidth;
  c.classList.add('nudge');
}

$('search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  $('q').blur();
  runSearch($('q').value);
});
$('q').addEventListener('search', () => { if (!$('q').value) showHomeCrate(); });
$('more').addEventListener('click', () => runSearch(search.q, { more: true }));

async function bringStageIntoView() {
  const stage = $('stage');
  const r = stage.getBoundingClientRect();
  const header = document.querySelector('.topbar').offsetHeight;
  if (r.top >= header - 4 && r.bottom <= innerHeight + 4) return;
  stage.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  await new Promise((resolve) => {
    let last = scrollY;
    let still = 0;
    const timer = setInterval(() => {
      if (Math.abs(scrollY - last) < 1) still++; else still = 0;
      last = scrollY;
      if (still >= 2) { clearInterval(timer); resolve(); }
    }, 60);
    setTimeout(() => { clearInterval(timer); resolve(); }, 1200);
  });
}

// ───────── Spotify connection ─────────
function setConnected(on) {
  connected = on;
  document.body.classList.toggle('connected', on);
  $('connect').hidden = on;
  $('disconnect').hidden = !on;
  showConnection();
  if (!on) { account = null; spotify.signOut(); }
}

function showConnection() {
  $('settings-connect').textContent = i18n.t(connected ? 'reconnect' : 'connect');
  $('now-hint-text').textContent = i18n.t(connected ? 'pick.search' : 'pick.demo');
  const name = account?.display_name || account?.id;
  $('account').textContent = !connected ? i18n.t('account.off') : !account ? i18n.t('account.on')
    : i18n.t(account.product && account.product !== 'premium' ? 'account.free' : 'account.as', { name });
}

async function connect() {
  const id = ($('client-id').value || settings.clientId).trim();
  if (!/^[0-9a-z]{32}$/i.test(id)) {
    openSettings();
    $('client-id').focus();
    $('settings').querySelector('.howto').open = true;
    toast(i18n.t('clientId.first'));
    return;
  }
  if (spotify.isLocalhostName()) {
    toast(i18n.t('localhost.moving'), 2500);
    await wait(1200);
    location.assign(location.href.replace('//localhost', '//127.0.0.1'));
    return;
  }
  settings = sanitizeSettings({ ...settings, clientId: id });
  saveSettings(settings);
  await spotify.signIn(id);
}

$('connect-btn').addEventListener('click', connect);
$('settings-connect').addEventListener('click', connect);
$('disconnect').addEventListener('click', async () => {
  if (now.album?.source === 'spotify') await eject();
  spotifyEngineCache?.engine.disconnect();
  spotifyEngineCache = null;
  setConnected(false);
  fillDevices();
  showHomeCrate();
  toast(i18n.t('spotify.disconnected'));
});

// ───────── Settings ─────────
function openSettings() {
  fillSettingsForm();
  if (!$('settings').open) $('settings').showModal();
  fillDevices();
}

function fillSettingsForm() {
  $('client-id').value = settings.clientId;
  $('redirect-uri').textContent = spotify.redirectUri().replace('//localhost', '//127.0.0.1');
  $('localhost-note').hidden = !spotify.isLocalhostName();
  $('loopback-link').href = location.href.replace('//localhost', '//127.0.0.1');
  for (const input of document.querySelectorAll('input[name="finish"]')) input.checked = input.value === settings.finish;
  $('vinyl').value = settings.vinyl;
  $('speed').value = settings.speed;
  $('anim').value = String(settings.anim);
  if ($('anim').selectedIndex < 0) $('anim').value = '1';
  $('ending').value = settings.ending;
  $('crackle').value = String(settings.crackle);
  if ($('crackle').selectedIndex < 0) $('crackle').value = '0.5';
  $('pulse').checked = settings.pulse;
  $('auto-lyrics').checked = settings.autoLyrics;
  $('real-labels').checked = settings.realLabels;
  $('wake').checked = settings.wake;
  syncSchemeControl();
  updateSchemeLabel();
}

async function fillDevices() {
  const sel = $('device');
  const keep = settings.device;
  const options = [new Option(i18n.t('device.browser'), 'browser')];
  if (connected) {
    try {
      const list = await spotify.devices();
      for (const d of list) {
        if (d.name === 'Turntable') continue;
        options.push(new Option(`${d.name} (${d.type.toLowerCase()})`, d.id));
      }
    } catch { /* keep just the browser */ }
  }
  if (keep !== 'browser' && !options.some((o) => o.value === keep)) options.push(new Option(i18n.t('device.last'), keep));
  sel.replaceChildren(...options);
  sel.value = keep;
  sel.disabled = !connected;
}

function update(patch) {
  settings = sanitizeSettings({ ...settings, ...patch });
  saveSettings(settings);
  applySettings();
}

function applySettings() {
  deck.setFinish(settings.finish);
  deck.timeScale = settings.anim;
  deck.pulseOn = settings.pulse;
  sound.setCrackleLevel(settings.crackle);
  if (settings.crackle === 0) sound.stopCrackle();
  else if (now.mode === 'playing' && deck.needleDown) sound.startCrackle();
  if (now.album) applyRecordLook(now.album);
  else deck.setVinyl(settings.vinyl, lastColors?.label);
  $('volume').value = String(settings.volume);
}

$('settings-btn').addEventListener('click', openSettings);
$('client-id').addEventListener('change', () => {
  const id = $('client-id').value.trim();
  const auth = read(KEYS.auth);
  update({ clientId: id });
  if (auth && auth.clientId !== settings.clientId) { setConnected(false); showHomeCrate(); }
});
$('copy-redirect').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('redirect-uri').textContent); toast(i18n.t('copied')); }
  catch { toast(i18n.t('copyFailed')); }
});
$('finish').addEventListener('change', (e) => update({ finish: e.target.value }));
$('vinyl').addEventListener('change', (e) => update({ vinyl: e.target.value }));
$('speed').addEventListener('change', (e) => {
  update({ speed: e.target.value });
  if (now.album) {
    const rpm = settings.speed === '45' || (settings.speed === 'auto' && isSeven(now.album)) ? 45 : 33.33;
    setSpeed(rpm);
  }
});
$('anim').addEventListener('change', (e) => update({ anim: Number(e.target.value) }));
$('ending').addEventListener('change', (e) => update({ ending: e.target.value }));
$('crackle').addEventListener('change', (e) => { sound.unlockAudio(); update({ crackle: Number(e.target.value) }); if (settings.crackle) sound.tick(0.6); });
$('pulse').addEventListener('change', (e) => update({ pulse: e.target.checked }));
$('auto-lyrics').addEventListener('change', (e) => update({ autoLyrics: e.target.checked }));
$('real-labels').addEventListener('change', (e) => {
  update({ realLabels: e.target.checked });
  if (!now.album) return;
  if (settings.realLabels && realLabel.id !== now.album.id) startLabelLookup(now.album);
  applyRecordLook(now.album);
});
$('wake').addEventListener('change', (e) => { update({ wake: e.target.checked }); updateWakeLock(); });
// All / Albums / Singles / EPs, under the search bar
function showKind() {
  for (const r of document.querySelectorAll('input[name="kind"]')) r.checked = r.value === settings.kind;
}
for (const r of document.querySelectorAll('input[name="kind"]')) {
  r.addEventListener('change', () => {
    if (!r.checked) return;
    update({ kind: r.value });
    if (search.kind === 'search' && search.q) runSearch(search.q);
    else if (!connected && $('q').value.trim()) runSearch($('q').value);
    else showHomeCrate();
  });
}
showKind();
$('device').addEventListener('change', async (e) => {
  const wasPlaying = now.mode === 'playing' && now.album?.source === 'spotify';
  const { index, positionMs } = now;
  if (wasPlaying) await engine().pause().catch(() => {});
  update({ device: e.target.value });
  if (wasPlaying) {
    const eng = spotifyEngine();
    eng.unlock();
    try {
      await eng.connect();
      now.quietUntil = performance.now() + 4000;
      await eng.play(now.album, index, positionMs);
      toast(settings.device === 'browser' ? i18n.t('device.nowHere') : i18n.t('device.nowOn', { name: e.target.selectedOptions[0].textContent }));
    } catch (err) { onEngineError(err); }
  }
});

// ───────── Theme ─────────
const schemeMeta = document.querySelector('meta[name="color-scheme"]');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

function setScheme(value) {
  schemeMeta.content = value;
  // Saved even when it's System: with nothing saved, the app starts in Light.
  write(KEYS.scheme, value);
  syncSchemeControl();
}
function syncSchemeControl() {
  const value = ['light', 'dark'].includes(schemeMeta.content) ? schemeMeta.content : 'light dark';
  for (const input of document.querySelectorAll('input[name="scheme"]')) input.checked = input.value === value;
}
function updateSchemeLabel() {
  $('scheme-system').textContent = i18n.t(darkQuery.matches ? 'scheme.nowDark' : 'scheme.nowLight');
}
$('scheme').addEventListener('change', (e) => setScheme(e.target.value));
darkQuery.addEventListener('change', updateSchemeLabel);

// ───────── Language ─────────
i18n.languagePicker($('lang'), () => {
  fillSettingsForm();
  fillDevices();
  showConnection();
  showRepeat();
  showFull();
  setMode(now.mode);
  showNowPlaying(now.album);
  for (const [id, text] of said) $(id).textContent = text();
  renderResults();
  if (!lyricsPanel.hidden && !lyricsLines) { lyricsFor = null; renderLyrics(); }
});

// ───────── Controls ─────────
$('play').addEventListener('click', () => {
  if (now.mode === 'playing') pause();
  else if (now.album) resume();
  else firstRecordHint();
});
$('prev').addEventListener('click', () => {
  if (!now.album) return;
  if (now.positionMs > 3000 && now.mode === 'playing') { seekTo(0); return; }
  jumpTo(now.index - 1);
});
$('next').addEventListener('click', () => { if (now.album && now.index < now.album.tracks.length - 1) jumpTo(now.index + 1); });
$('eject').addEventListener('click', eject);

// Full screen: just the turntable and speakers (where the browser allows it; not iPhones)
const stageEl = $('stage');
const fullOn = () => (document.fullscreenElement || document.webkitFullscreenElement) === stageEl;
function toggleFull() {
  if (fullOn()) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
  else (stageEl.requestFullscreen || stageEl.webkitRequestFullscreen)?.call(stageEl)?.catch?.(() => {});
}
/**
 * Place the turntable and speakers a little below the middle of the screen, with
 * what's playing on the wall above them.
 */
function layoutFull() {
  if (!fullOn()) { for (const v of ['--fs-top', '--fs-bottom', '--fs-h']) stageEl.style.removeProperty(v); return; }
  const kit = [...stageEl.children].filter((c) => c.classList.contains('speaker') || c.classList.contains('deck-wrap'));
  const h = Math.max(...kit.map((c) => c.getBoundingClientRect().height));
  const spare = Math.max(0, innerHeight - h);
  stageEl.style.setProperty('--fs-h', `${h}px`);
  stageEl.style.setProperty('--fs-top', `${Math.max(innerHeight * 0.05, spare * 0.6)}px`);
  stageEl.style.setProperty('--fs-bottom', `${Math.max(innerHeight * 0.05, spare * 0.4)}px`);
}
addEventListener('resize', () => { if (fullOn()) layoutFull(); });
function showFull() {
  layoutFull();
  requestAnimationFrame(layoutFull);   // once the screen has settled
  const on = fullOn();
  $('stage-full').classList.toggle('on', on);
  $('stage-full').setAttribute('aria-label', i18n.t(on ? 'full.leave' : 'full'));
  $('stage-full').title = i18n.t(on ? 'full.leaveHint' : 'full.hint');
}
$('stage-full').hidden = !(document.fullscreenEnabled || document.webkitFullscreenEnabled);
$('stage-full').addEventListener('click', toggleFull);
document.addEventListener('fullscreenchange', showFull);
document.addEventListener('webkitfullscreenchange', showFull);

// Repeat: off → the whole album → this song → off
function showRepeat() {
  const b = $('repeat');
  b.dataset.repeat = settings.repeat;
  const text = i18n.t(`repeat.${settings.repeat}`);
  b.setAttribute('aria-label', text);
  b.title = `${text} (R)`;
}
function cycleRepeat() {
  const next = { off: 'album', album: 'track', track: 'off' }[settings.repeat] ?? 'off';
  update({ repeat: next });
  demoEngine.setRepeat(next);
  spotifyEngineCache?.engine.setRepeat(next);
  showRepeat();
  toast(i18n.t(`repeat.${next}`));
}
$('repeat').addEventListener('click', cycleRepeat);
demoEngine.repeat = settings.repeat;
showRepeat();
// Scrolling past the top or bottom of a scrolling area (the track list, the record
// column) carries on scrolling the page, even in the middle of one flick.
function scrollOnIntoPage(el) {
  el.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0 || getComputedStyle(el).overflowY === 'visible') return;   // not scrolling here
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    let room = dy > 0 ? max - el.scrollTop : -el.scrollTop;
    if (Math.abs(room) < 1) room = 0;
    if (dy > 0 ? dy <= room : dy >= room) return;   // it can take it all
    e.preventDefault();
    el.scrollTop += room;
    window.scrollBy({ top: dy - room, behavior: 'instant' });
  }, { passive: false });
}
scrollOnIntoPage($('tracklist'));
scrollOnIntoPage(document.querySelector('.crate'));
$('tracklist').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-index]');
  if (b) jumpTo(Number(b.dataset.index));
});
$('seek').addEventListener('input', () => {
  seeking = true;
  const t = now.album?.tracks[now.index];
  if (t) $('time-pos').textContent = fmt((Number($('seek').value) / 1000) * t.ms);
});
$('seek').addEventListener('change', () => {
  seeking = false;
  const t = now.album?.tracks[now.index];
  if (t) seekTo((Number($('seek').value) / 1000) * t.ms);
});
let volTimer = 0;
$('volume').addEventListener('input', () => {
  const v = Number($('volume').value);
  clearTimeout(volTimer);
  volTimer = setTimeout(() => {
    update({ volume: v });
    if (now.album) engine().setVolume(v / 100).catch(() => {});
    else spotifyEngineCache?.engine.setVolume(v / 100).catch(() => {});
    if (now.album?.source !== 'demo') demoEngine.setVolume(v / 100);
  }, 120);
});
$('now-sleeve').addEventListener('click', () => showAlbumInfo());
$('lyrics-btn').addEventListener('click', () => toggleLyrics());
$('lyrics-close').addEventListener('click', () => toggleLyrics(false));

// The deck's own buttons
$('cue').addEventListener('click', () => {
  if (now.mode === 'playing') pause({ keepSpinning: true });
  else if (now.album) resume();
  else { sound.unlockAudio(); deck.moveArm({ lift: deck.lift > 0.5 ? 0 : 1 }, 300); }
});
$('start').addEventListener('click', () => {
  sound.unlockAudio();
  if (now.mode === 'playing') { pause(); return; }
  if (now.album && (now.mode === 'paused' || now.mode === 'ended')) { resume(); return; }
  if (now.mode === 'empty') {
    // No record: just spin the empty platter, for the fun of it.
    const on = deck.targetRpm === 0;
    deck.spin(on);
  }
});
// Click the record itself: a playing record stops, a stopped one starts again.
function toggleRecord() {
  sound.unlockAudio();
  if (now.mode === 'playing') pause();
  else if (now.album && (now.mode === 'paused' || now.mode === 'ended')) resume();
}
$('record').addEventListener('click', toggleRecord);
$('record').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  toggleRecord();
});
$('speed-33').addEventListener('click', () => setSpeed(33.33));
$('speed-45').addEventListener('click', () => setSpeed(45));

function firstRecordHint() {
  const first = $('results').querySelector('.album-card');
  if (first) { first.focus(); first.classList.add('wiggle'); setTimeout(() => first.classList.remove('wiggle'), 900); }
  toast(i18n.t('pick.first'));
}

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
  if (document.querySelector('dialog[open]')) return;
  const key = e.key;
  if (key === ' ' && !(tag === 'BUTTON' || tag === 'A')) { e.preventDefault(); $('play').click(); }
  else if (key === 'ArrowRight') { e.preventDefault(); $('next').click(); }
  else if (key === 'ArrowLeft') { e.preventDefault(); $('prev').click(); }
  else if (key === 'l' || key === 'L') toggleLyrics();
  else if (key === 'e' || key === 'E') eject();
  else if (key === 'r' || key === 'R') cycleRepeat();
  else if ((key === 'f' || key === 'F') && !$('stage-full').hidden) toggleFull();
  else if (key === '/') { e.preventDefault(); $('q').focus(); }
});

// ───────── Screen wake lock ─────────
let wakeLock = null;
async function updateWakeLock() {
  const want = settings.wake && now.mode === 'playing' && document.visibilityState === 'visible';
  try {
    if (want && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
}
document.addEventListener('visibilitychange', updateWakeLock);

// ───────── Toast ─────────
let toastTimer = 0;
function toast(text, ms = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ───────── Install ─────────
// iPhone and iPad: Safari has no install API, so the Install button never appears there.
// Show how to install by hand instead (Share, then Add to Home Screen).
{
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) {
    document.getElementById('install-tip').hidden = false;
    const field = document.getElementById('install-field');
    if (field) { field.hidden = false; document.getElementById('install').parentElement.hidden = true; }
  }
}

function wireInstall() {
  const button = $('install');
  const supportsWebInstall = typeof Navigator.prototype.install === 'function';
  let deferredPrompt;
  if (matchMedia('(display-mode: standalone)').matches) return;
  if (supportsWebInstall) button.hidden = false;
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    if (!supportsWebInstall) button.hidden = false;
  });
  addEventListener('appinstalled', () => { button.hidden = true; });
  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    try {
      if (supportsWebInstall) {
        await navigator.install();
        toast(i18n.t('installed'));
        button.hidden = true;
      } else if (deferredPrompt) {
        const promptEvent = deferredPrompt;
        deferredPrompt = undefined;
        await promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        toast(outcome === 'accepted' ? i18n.t('installed') : i18n.t('installCancelled'));
        if (!deferredPrompt) button.hidden = true;
      }
    } catch (error) {
      if (error.name === 'AbortError') toast(i18n.t('installCancelled'));
      else console.error(error);
    } finally {
      button.removeAttribute('aria-disabled');
    }
  });
}

// Dialogs close when you click the backdrop, where closedby="any" isn't supported.
function wireDialogs() {
  for (const dialog of document.querySelectorAll('dialog')) {
    if ('closedBy' in dialog) continue;
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = e.target === dialog && outside(e); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && e.target === dialog && outside(e)) dialog.close(); });
  }
  // Invoker commands, where unsupported.
  if (!('command' in HTMLButtonElement.prototype)) {
    for (const b of document.querySelectorAll('button[command="show-modal"]')) {
      b.addEventListener('click', () => $(b.getAttribute('commandfor'))?.showModal());
    }
  }
}

// ───────── Start ─────────
async function init() {
  wireDialogs();
  wireInstall();
  applySettings();
  showNowPlaying(null);
  setMode('empty');
  addEventListener('storage', (e) => {
    if (e.key === KEYS.scheme) {
      try { schemeMeta.content = JSON.parse(e.newValue) ?? 'light'; } catch { schemeMeta.content = 'light'; }
    }
  });

  const result = await spotify.completeSignIn();
  if (result instanceof Error) toast(i18n.t('spotify.connectFailed', { why: result.message }), 6000);
  else if (result === 'denied') toast(i18n.t('spotify.cancelled'));

  if (spotify.hasSession()) {
    try {
      account = await spotify.me();
      setConnected(true);
      if (result === 'signed-in') toast(account?.display_name ? i18n.t('spotify.connectedAs', { name: account.display_name }) : i18n.t('spotify.connected'));
      if (account?.product && account.product !== 'premium') toast(i18n.t('spotify.needsPremium'), 6000);
      // Start the browser player early, so it's ready by the first click.
      if (settings.device === 'browser') spotifyEngine().connect().catch((err) => console.warn(err));
    } catch (err) {
      console.warn(err);
      const auth = err instanceof spotify.AuthError || err.status === 401 || err.status === 403;
      if (err.status === 403) toast(i18n.t('spotify.refused'), 8000);
      setConnected(!auth);
    }
  } else {
    setConnected(false);
  }

  const last = connected ? read(KEYS.last) : null;
  if (last) { $('q').value = last; runSearch(last); } else showHomeCrate();

  if ('serviceWorker' in navigator && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW registration failed', err));
  }
}

init();
