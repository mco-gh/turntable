const { test, expect } = require('@playwright/test');
const { CORS, noInternet, openApp, button, expectPlaying, seek, position } = require('./helpers');

const LYRICS = '[00:05.00] First light\n[01:00.00] Second wind\n[02:00.00] Third time';

test('synced lyrics follow the song, and a line jumps to its place', async ({ page }) => {
  await noInternet(page);
  await page.route('https://lrclib.net/api/**', (route) => {
    const track = new URL(route.request().url()).searchParams.get('track_name');
    return track.startsWith('Recondita') ? route.fulfill({ headers: CORS, json: { syncedLyrics: LYRICS } }) : route.fulfill({ status: 404, headers: CORS, json: [] });
  });
  await openApp(page);
  await button(page, 'Lyrics').click();
  await expect(page.getByText('Put a record on to see its lyrics.')).toBeVisible();
  await button(page, 'Close lyrics').click();
  await button(page, 'Play Recondita armonia / Ombra mai fu by Enrico Caruso').click();
  await expectPlaying(page, '1. Recondita armonia');
  await button(page, 'Lyrics').click();
  const line = (text) => page.getByRole('button', { name: text, exact: true });
  await seek(page, 0.45); // 65 of 145 seconds
  await expect(line('Second wind')).toHaveClass(/current/);
  await expect(line('First light')).not.toHaveClass(/current/);

  await line('Third time').click();
  await expect.poll(() => position(page)).toBeGreaterThanOrEqual(120);
  await expect(line('Third time')).toHaveClass(/current/);
  await button(page, 'Next track').click();
  await expect(page.getByText('No lyrics found for this track.')).toBeVisible();
});
