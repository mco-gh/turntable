// localStorage persistence. Falls back to memory when storage is blocked,
// so the app still works for the visit.

export const KEYS = Object.freeze({
  settings: 'turntable:settings',
  auth: 'turntable:auth',        // Spotify tokens (this browser only)
  pkce: 'turntable:pkce',        // the code verifier while signing in
  scheme: 'turntable:scheme',
  last: 'turntable:last-query',
});

export const FINISHES = Object.freeze(['walnut', 'teak', 'mod', 'midnight']);
export const VINYLS = Object.freeze(['black', 'match', 'splatter', 'clear']);
export const ENDINGS = Object.freeze(['return', 'runout']);
export const REPEATS = Object.freeze(['off', 'album', 'track']);
export const KINDS = Object.freeze(['all', 'album', 'single', 'ep']);

export const DEFAULT_SETTINGS = Object.freeze({
  clientId: '',
  device: 'browser',     // 'browser' or a Spotify Connect device id
  finish: 'walnut',
  vinyl: 'black',
  speed: 'auto',         // 'auto' | '33' | '45'
  anim: 1,               // animation time scale; 0 skips it
  ending: 'return',      // when not repeating
  repeat: 'off',         // 'off' | 'album' | 'track'
  crackle: 0.5,          // 0 off, 0.5 gentle, 1 dusty
  pulse: true,
  autoLyrics: false,
  realLabels: true,
  wake: true,
  kind: 'all',           // what search shows: 'all' | 'album' | 'single' | 'ep'
  volume: 70,
});

const memory = new Map();

export function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : memory.get(key);
  } catch {
    return memory.get(key);
  }
}

export function write(key, value) {
  memory.set(key, value);
  try {
    if (value === undefined || value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const num = (v, min, max, fallback) =>
  v !== '' && v !== null && Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : fallback;
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

export function sanitizeSettings(s = {}) {
  const d = DEFAULT_SETTINGS;
  return {
    clientId: typeof s.clientId === 'string' ? s.clientId.trim().replace(/[^0-9a-z]/gi, '').slice(0, 64) : d.clientId,
    device: typeof s.device === 'string' && s.device ? s.device.slice(0, 120) : d.device,
    finish: oneOf(s.finish, FINISHES, d.finish),
    vinyl: oneOf(s.vinyl, VINYLS, d.vinyl),
    speed: oneOf(String(s.speed), ['auto', '33', '45'], d.speed),
    anim: num(s.anim, 0, 3, d.anim),
    ending: oneOf(s.ending, ENDINGS, d.ending),
    repeat: oneOf(s.repeat, REPEATS, s.ending === 'repeat' ? 'album' : d.repeat),
    crackle: num(s.crackle, 0, 1, d.crackle),
    pulse: bool(s.pulse, d.pulse),
    autoLyrics: bool(s.autoLyrics, d.autoLyrics),
    realLabels: bool(s.realLabels, d.realLabels),
    wake: bool(s.wake, d.wake),
    kind: oneOf(s.kind, KINDS, d.kind),
    volume: Math.round(num(s.volume, 0, 100, d.volume)),
  };
}

export const loadSettings = () => sanitizeSettings(read(KEYS.settings));
export const saveSettings = (s) => write(KEYS.settings, s);
