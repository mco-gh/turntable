const { expect } = require('@playwright/test');

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

/** Six minutes of silence, for the demo records: Playwright's browser can't play their .m4a files. */
const SILENCE = (() => {
  const rate = 3000, length = rate * 360, wav = Buffer.alloc(44 + length, 128);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + length, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(length, 40);
  return wav;
})();

/**
 * Open the app, after noInternet and any stand-in for an outside service. Records change without the animation, unless `animated` is set.
 */
async function openApp(page, { animated = false, settings = {}, at = '/' } = {}) {
  await page.route('**/music/*.m4a', (route) => {
    const [, from = '0', to] = route.request().headers().range?.match(/bytes=(\d+)-(\d*)/) ?? [];
    const end = Math.min(to ? Number(to) : Infinity, SILENCE.length - 1);
    return route.fulfill({
      status: 206, contentType: 'audio/wav', body: SILENCE.subarray(Number(from), end + 1),
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${end}/${SILENCE.length}` },
    });
  });
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('turntable:settings', JSON.stringify(saved));
  }, { ...(animated ? {} : { anim: 0 }), ...settings });
  await page.goto(at);
}

/** Cut off everything outside the app, so a test never reaches a real service by mistake. */
const noInternet = (page) => page.route((url) => /^https?:$/.test(url.protocol) && !/^(127\.0\.0\.1|turntable\.localhost)$/.test(url.hostname), (route) => route.abort());

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function expectPlaying(page, track) {
  await expect(page.getByText(new RegExp(`^${track}`)).first()).toBeVisible({ timeout: 15000 });
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 15000 });
}

const seek = (page, share) => page.getByRole('slider', { name: 'Position in track' }).fill(String(share * 1000));

/** How far into the track the player says it is, in seconds. */
const position = (page) => page.getByRole('slider', { name: 'Position in track' }).evaluate((slider) => {
  const [m, s] = slider.previousElementSibling.textContent.split(':').map(Number);
  return m * 60 + s;
});

// ───── Spotify ─────
const ALBUM = {
  id: 'alb1', uri: 'spotify:album:alb1', name: 'Harbor', album_type: 'album', release_date: '2019-05-03', total_tracks: 2,
  artists: [{ name: 'Ana Lima' }], images: [], external_urls: { spotify: 'https://open.spotify.com/album/alb1' },
};
const TRACKS = ['Blue Door', 'Slow Train'].map((name, i) => ({
  id: `t${i}`, uri: `spotify:track:t${i}`, name, duration_ms: 200000, track_number: i + 1, disc_number: 1, artists: [{ name: 'Ana Lima' }],
}));

/** Stands in for Spotify's sign-in page, its API, and the player it streams through. */
async function fakeSpotify(page, { premium = true } = {}) {
  const spotify = { searches: [], plays: [] };
  await page.route('https://sdk.scdn.co/spotify-player.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.Spotify = { Player: class {
      on = {}; now = null;
      constructor() { window.fakePlayer = this; }
      addListener(type, fn) { this.on[type] = fn; }
      async connect() { setTimeout(() => ${premium ? "this.on.ready({ device_id: 'here' })" : "this.on.account_error({ message: 'free' })"}); return true; }
      tell(change) { this.now = { ...this.now, ...change }; this.on.player_state_changed(this.now); }
      play(track) { this.tell({ paused: false, position: 0, duration: track.duration_ms, track_window: { current_track: track } }); }
      async pause() { if (this.now) this.tell({ paused: true }); }
      async resume() { this.tell({ paused: false }); }
      async seek(position) { this.tell({ position }); }
      async setVolume() {}
      async getCurrentState() { return null; }
      activateElement() {}
      disconnect() {}
    } };
    window.onSpotifyWebPlaybackSDKReady();` }));
  await page.route('https://accounts.spotify.com/authorize?*', (route) => {
    const ask = new URL(route.request().url()).searchParams;
    spotify.asked = Object.fromEntries(ask);
    return route.fulfill({ contentType: 'text/html', body: `<a href="${ask.get('redirect_uri')}?code=abc&amp;state=${ask.get('state')}">Agree</a>` });
  });
  await page.route('https://accounts.spotify.com/api/token', (route) => route.fulfill({ headers: CORS, json: { access_token: 'token', refresh_token: 'more', expires_in: 3600 } }));
  await page.route('https://api.spotify.com/v1/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/v1', '');
    const answer = (json) => route.fulfill({ headers: CORS, json });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (request.headers().authorization !== 'Bearer token') return route.fulfill({ status: 401, headers: CORS, json: {} });
    if (path === '/me') return answer({ display_name: 'Sam', product: premium ? 'premium' : 'free' });
    if (path === '/me/albums') return answer({ items: [], total: 0 });
    if (path === '/me/player/devices') return answer({ devices: [] });
    if (path === '/search') {
      spotify.searches.push(url.searchParams.get('q'));
      return answer({ albums: { items: [ALBUM, { ...ALBUM, id: 'one', name: 'Blue Door', album_type: 'single', total_tracks: 1 }], total: 2 } });
    }
    if (path === '/albums/alb1') return answer({ ...ALBUM, tracks: { items: TRACKS } });
    if (path === '/me/player/play') {
      const body = request.postDataJSON();
      spotify.plays.push(body);
      await page.evaluate((track) => window.fakePlayer.play(track), TRACKS[body.offset.position]);
    }
    return route.fulfill({ status: 204, headers: CORS });
  });
  return spotify;
}

const ID = '0123456789abcdef0123456789abcdef';

/** Sign in through the app, as somebody new would. */
async function connect(page) {
  await button(page, 'Connect Spotify').click();
  await page.getByLabel('Spotify Client ID').or(page.getByPlaceholder('32 letters and numbers')).first().fill(ID);
  await page.getByRole('dialog').getByRole('button', { name: 'Connect Spotify' }).click();
  await page.getByRole('link', { name: 'Agree' }).click(); // on Spotify's own page
}

module.exports = { CORS, ID, noInternet, openApp, button, expectPlaying, seek, position, fakeSpotify, connect };
