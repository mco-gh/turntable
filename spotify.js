// Spotify: sign-in (Authorization Code with PKCE, so no secret is needed and each
// person uses their own Client ID), the Web API, and two playback engines: the Web
// Playback SDK (streams in this browser) and Spotify Connect (remote-controls another
// device). Both engines share the shape of DemoEngine in demo.js.

import { KEYS, read, write } from './store.js';

const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const SCOPES = [
  'streaming', 'user-read-email', 'user-read-private',
  'user-read-playback-state', 'user-modify-playback-state', 'user-library-read',
].join(' ');

/** The page's own address, which must be registered as the app's Redirect URI. */
export function redirectUri() {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(/index\.html$/, '');
  return url.href;
}

export const isLocalhostName = () => location.hostname === 'localhost';

// ───────── Auth ─────────
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomString(n = 64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function hasSession() {
  const a = read(KEYS.auth);
  return Boolean(a?.refresh || (a?.access && a.expires > Date.now()));
}

export async function signIn(clientId) {
  const verifier = randomString(64);
  const state = randomString(16);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  write(KEYS.pkce, { verifier, state, clientId, redirect: redirectUri() });
  const url = new URL(`${ACCOUNTS}/authorize`);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge,
    redirect_uri: redirectUri(), state,
  });
  location.assign(url.href);
}

export function signOut() {
  write(KEYS.auth, null);
}

async function tokenRequest(params) {
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error_description || body.error || `Spotify sign-in failed (${res.status})`);
  return body;
}

function saveTokens(t, clientId, previous = {}) {
  const auth = {
    clientId,
    access: t.access_token,
    refresh: t.refresh_token || previous.refresh,
    expires: Date.now() + (t.expires_in ?? 3600) * 1000,
    scope: t.scope ?? previous.scope,
  };
  write(KEYS.auth, auth);
  return auth;
}

/**
 * Finish signing in if Spotify just sent us back here with ?code=.
 * Returns 'signed-in', 'denied', an Error, or null when there was nothing to do.
 */
export async function completeSignIn() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return null;
  const pending = read(KEYS.pkce);
  history.replaceState(null, '', redirectUri() + location.hash);
  write(KEYS.pkce, null);
  if (params.has('error')) return params.get('error') === 'access_denied' ? 'denied' : new Error(params.get('error'));
  if (!pending || pending.state !== params.get('state')) return new Error('That sign-in link had expired. Please connect again.');
  try {
    const t = await tokenRequest({
      grant_type: 'authorization_code', code: params.get('code'),
      redirect_uri: pending.redirect, client_id: pending.clientId, code_verifier: pending.verifier,
    });
    saveTokens(t, pending.clientId);
    return 'signed-in';
  } catch (err) {
    return err;
  }
}

let refreshing = null;
/** A valid access token, refreshing it when it's about to expire. */
export async function accessToken({ force = false } = {}) {
  const auth = read(KEYS.auth);
  if (!auth) throw new AuthError('Not connected to Spotify');
  if (!force && auth.access && auth.expires - Date.now() > 60_000) return auth.access;
  if (!auth.refresh) { signOut(); throw new AuthError('Your Spotify session ended. Please connect again.'); }
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh, client_id: auth.clientId })
    .then((t) => saveTokens(t, auth.clientId, auth).access)
    .catch((err) => { signOut(); throw new AuthError(`Your Spotify session ended (${err.message}). Please connect again.`); })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export class AuthError extends Error {}
export class ApiError extends Error {
  constructor(message, status, reason) { super(message); this.status = status; this.reason = reason; }
}

// ───────── Web API ─────────
export async function api(path, { method = 'GET', query, body, retry = true } = {}) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  const token = await accessToken();
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) {
    await accessToken({ force: true });
    return api(path, { method, query, body, retry: false });
  }
  if (res.status === 429 && retry) {
    const wait = Math.min(10, Number(res.headers.get('Retry-After')) || 2);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return api(path, { method, query, body, retry: false });
  }
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = data?.error?.message || data?.error_description || `Spotify said ${res.status}`;
    throw new ApiError(msg, res.status, data?.error?.reason);
  }
  return data;
}

export const me = () => api('/me');

/** Search albums. Spotify returns at most 10 per page (since February 2026). */
export async function searchAlbums(q, offset = 0) {
  const data = await api('/search', { query: { q, type: 'album', limit: 10, offset } });
  const page = data?.albums ?? { items: [], total: 0 };
  return { items: (page.items ?? []).filter(Boolean).map(albumSummary), total: page.total ?? 0, next: Boolean(page.next) };
}

export async function savedAlbums(offset = 0) {
  const data = await api('/me/albums', { query: { limit: 20, offset } });
  return { items: (data?.items ?? []).map((i) => albumSummary(i.album)), total: data?.total ?? 0, next: Boolean(data?.next) };
}

function albumSummary(a) {
  const imgs = [...(a.images ?? [])].sort((x, y) => (y.width ?? 0) - (x.width ?? 0));
  return {
    source: 'spotify',
    id: a.id,
    uri: a.uri,
    name: a.name,
    artists: (a.artists ?? []).map((x) => x.name),
    type: a.album_type ?? 'album',
    year: (a.release_date ?? '').slice(0, 4),
    releaseDate: a.release_date ?? '',
    totalTracks: a.total_tracks ?? 0,
    cover: imgs[0]?.url ?? '',
    thumb: (imgs.find((i) => (i.width ?? 0) <= 320) ?? imgs[0])?.url ?? '',
    url: a.external_urls?.spotify ?? `https://open.spotify.com/album/${a.id}`,
  };
}

/** The whole album with every track (paging past 50 when needed). */
export async function albumWithTracks(id) {
  const a = await api(`/albums/${id}`);
  const items = [...(a.tracks?.items ?? [])];
  let next = a.tracks?.next;
  while (next) {
    const page = await api(next);
    items.push(...(page.items ?? []));
    next = page.next;
  }
  return {
    ...albumSummary(a),
    label: a.label ?? '',
    copyrights: (a.copyrights ?? []).map((c) => c.text),
    tracks: items.map((t, i) => ({
      index: i, id: t.id, uri: t.uri, name: t.name, ms: t.duration_ms,
      number: t.track_number, disc: t.disc_number, explicit: t.explicit,
      artists: (t.artists ?? []).map((x) => x.name),
      linkedId: t.linked_from?.id,
    })),
  };
}

export async function devices() {
  const data = await api('/me/player/devices');
  return (data?.devices ?? []).filter((d) => d.id && !d.is_restricted);
}

// ───────── Engines ─────────
/** Spotify's repeat: 'track' or 'off'. Repeating the album is the app's job, so the arm goes back. */
function sendRepeat(mode, deviceId) {
  if (!deviceId) return Promise.resolve();
  return api('/me/player/repeat', { method: 'PUT', query: { state: mode === 'track' ? 'track' : 'off', device_id: deviceId } })
    .catch((err) => console.warn('Repeat:', err));
}

class Emitter {
  #handlers = {};
  on(type, fn) { (this.#handlers[type] ??= []).push(fn); }
  emit(type, detail) { for (const fn of this.#handlers[type] ?? []) fn(detail); }
}

/** Which album track a Spotify player track is (allowing for relinking). */
function trackIndexOf(album, track) {
  if (!album || !track) return -1;
  const ids = [track.id, track.linked_from?.id, track.uri?.split(':').pop()].filter(Boolean);
  let i = album.tracks.findIndex((t) => ids.includes(t.id) || ids.includes(t.linkedId));
  if (i < 0) i = album.tracks.findIndex((t) => t.name === track.name && Math.abs(t.ms - (track.duration_ms ?? t.ms)) < 4000);
  return i;
}

let sdkPromise = null;
function loadSdk() {
  sdkPromise ??= new Promise((resolve, reject) => {
    if (window.Spotify?.Player) { resolve(window.Spotify); return; }
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.async = true;
    s.onerror = () => { sdkPromise = null; reject(new Error('Couldn’t load Spotify’s player. Check your connection.')); };
    document.head.append(s);
  });
  return sdkPromise;
}

/** Streams through the Web Playback SDK, as a Spotify Connect device called "Turntable". */
export class BrowserEngine extends Emitter {
  kind = 'browser';
  player = null;
  deviceId = null;
  album = null;
  #ready = null;
  #last = null; // last player state, with the time we got it

  constructor(volume = 0.7) { super(); this.volume = volume; }

  connect() {
    this.#ready ??= (async () => {
      const Spotify = await loadSdk();
      this.player = new Spotify.Player({
        name: 'Turntable',
        getOAuthToken: (cb) => { accessToken().then(cb, (err) => this.emit('error', err)); },
        volume: this.volume,
      });
      const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Spotify’s player didn’t start. Try reloading the page.')), 20000);
        this.player.addListener('ready', ({ device_id }) => { clearTimeout(timer); this.deviceId = device_id; resolve(); });
        for (const type of ['initialization_error', 'authentication_error', 'account_error']) {
          this.player.addListener(type, ({ message }) => {
            clearTimeout(timer);
            const err = new Error(type === 'account_error'
              ? 'Playing music needs Spotify Premium.'
              : type === 'initialization_error'
                ? `This browser can’t play Spotify (${message}).`
                : `Spotify sign-in problem: ${message}`);
            err.code = type;
            reject(err);
            this.emit('error', err);
          });
        }
      });
      this.player.addListener('not_ready', () => { this.deviceId = null; });
      this.player.addListener('playback_error', ({ message }) => this.emit('error', new Error(message)));
      this.player.addListener('autoplay_failed', () => this.emit('autoplay-failed'));
      this.player.addListener('player_state_changed', (s) => {
        this.#last = s ? { s, at: performance.now() } : null;
        this.emit('change');
      });
      const ok = await this.player.connect();
      if (!ok) throw new Error('Couldn’t connect to Spotify’s player.');
      await ready;
    })();
    this.#ready.catch(() => { this.#ready = null; });
    return this.#ready;
  }

  /** Must run inside a click on some browsers (Safari, mobile) to allow sound. */
  unlock() { this.player?.activateElement?.(); }

  async play(album, index = 0, positionMs = 0) {
    this.album = album;
    await this.connect();
    const body = { context_uri: album.uri, offset: { position: index }, position_ms: Math.max(0, Math.round(positionMs)) };
    try {
      await api('/me/player/play', { method: 'PUT', query: { device_id: this.deviceId }, body });
    } catch (err) {
      if (err.status !== 404) throw err;
      // The new device isn't known to Spotify yet: hand playback to it, then retry.
      await api('/me/player', { method: 'PUT', body: { device_ids: [this.deviceId], play: false } });
      await new Promise((r) => setTimeout(r, 600));
      await api('/me/player/play', { method: 'PUT', query: { device_id: this.deviceId }, body });
    }
    sendRepeat(this.repeat, this.deviceId);
  }

  /** 'track' loops the current track on Spotify; the app handles repeating the album. */
  async setRepeat(mode) { this.repeat = mode; if (this.album) await sendRepeat(mode, this.deviceId); }

  async pause() { await this.player?.pause(); }
  async resume() { await this.player?.resume(); }
  async seek(ms) { await this.player?.seek(Math.max(0, Math.round(ms))); }
  async setVolume(v) { this.volume = v; await this.player?.setVolume(Math.max(0.0001, v)); }
  async stop() { await this.player?.pause(); this.album = null; }

  /** { paused, index, positionMs, durationMs, track } or null */
  state() {
    if (!this.#last || !this.album) return null;
    const { s, at } = this.#last;
    const track = s.track_window?.current_track;
    const position = s.paused ? s.position : s.position + (performance.now() - at);
    return {
      paused: s.paused,
      index: trackIndexOf(this.album, track),
      positionMs: Math.min(position, s.duration || position),
      durationMs: s.duration,
      track,
      loading: s.loading,
    };
  }

  /** Poll the SDK now and then, so drift doesn't build up. */
  async refresh() {
    const s = await this.player?.getCurrentState?.();
    if (s) this.#last = { s, at: performance.now() };
  }

  disconnect() { this.player?.disconnect(); this.player = null; this.#ready = null; this.deviceId = null; }
}

/** Remote-controls another Spotify Connect device (a phone, a speaker...). */
export class ConnectEngine extends Emitter {
  kind = 'connect';
  album = null;
  #last = null;
  #timer = null;

  constructor(deviceId, volume = 0.7) { super(); this.deviceId = deviceId; this.volume = volume; }
  connect() { return Promise.resolve(); }
  unlock() {}

  async play(album, index = 0, positionMs = 0) {
    this.album = album;
    await api('/me/player/play', {
      method: 'PUT', query: { device_id: this.deviceId },
      body: { context_uri: album.uri, offset: { position: index }, position_ms: Math.max(0, Math.round(positionMs)) },
    });
    sendRepeat(this.repeat, this.deviceId);
    this.#poll();
  }

  /** 'track' loops the current track on Spotify; the app handles repeating the album. */
  async setRepeat(mode) { this.repeat = mode; if (this.album) await sendRepeat(mode, this.deviceId); }

  #poll() {
    clearInterval(this.#timer);
    const tick = async () => {
      try {
        const p = await api('/me/player', { query: { additional_types: 'track' } });
        this.#last = p ? { p, at: performance.now() } : null;
        this.emit('change');
      } catch (err) { if (err instanceof AuthError) this.emit('error', err); }
    };
    tick();
    this.#timer = setInterval(tick, 1500);
  }

  async pause() { await api('/me/player/pause', { method: 'PUT', query: { device_id: this.deviceId } }).catch(() => {}); this.#nudge({ is_playing: false }); }
  async resume() { await api('/me/player/play', { method: 'PUT', query: { device_id: this.deviceId } }); this.#nudge({ is_playing: true }); }
  async seek(ms) { await api('/me/player/seek', { method: 'PUT', query: { position_ms: Math.round(ms), device_id: this.deviceId } }); this.#nudge({ progress_ms: ms }); }
  async setVolume(v) {
    this.volume = v;
    await api('/me/player/volume', { method: 'PUT', query: { volume_percent: Math.round(v * 100), device_id: this.deviceId } }).catch(() => {});
  }
  async stop() { await this.pause(); clearInterval(this.#timer); this.album = null; }

  #nudge(patch) {
    if (!this.#last) return;
    const { p } = this.#last;
    const progress = this.#position();
    this.#last = { p: { ...p, progress_ms: progress, ...patch }, at: performance.now() };
    this.emit('change');
  }

  #position() {
    if (!this.#last) return 0;
    const { p, at } = this.#last;
    return p.is_playing ? p.progress_ms + (performance.now() - at) : p.progress_ms;
  }

  state() {
    if (!this.#last || !this.album) return null;
    const { p } = this.#last;
    const track = p.item;
    const dur = track?.duration_ms ?? 0;
    return { paused: !p.is_playing, index: trackIndexOf(this.album, track), positionMs: Math.min(this.#position(), dur || Infinity), durationMs: dur, track };
  }

  refresh() { return Promise.resolve(); }
  disconnect() { clearInterval(this.#timer); }
}
