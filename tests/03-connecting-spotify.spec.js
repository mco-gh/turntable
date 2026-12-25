const { test, expect } = require('@playwright/test');
const { ID, noInternet, openApp, button, expectPlaying, fakeSpotify, connect } = require('./helpers');

test('connect Spotify, search for an album and play it', async ({ page }) => {
  await noInternet(page);
  const spotify = await fakeSpotify(page);
  await openApp(page);
  await connect(page);
  expect(spotify.asked.client_id).toBe(ID);
  await expect(page.getByText('Connected to Spotify as Sam.')).toBeVisible();
  await expect(button(page, 'Connect Spotify')).toBeHidden();

  await page.getByRole('searchbox', { name: 'Search Spotify for an album' }).fill('ana lima');
  await button(page, 'Search').click();
  await expect(page.getByText('Records for “ana lima”')).toBeVisible();
  expect(spotify.searches).toEqual(['ana lima']);
  await button(page, 'Play Harbor by Ana Lima').click();
  await expectPlaying(page, '1. Blue Door');
  await expect(page.getByRole('link', { name: 'Open in Spotify' })).toHaveAttribute('href', 'https://open.spotify.com/album/alb1');
  await button(page, 'Next track').click();
  await expectPlaying(page, '2. Slow Train');
  expect(spotify.plays.map((p) => [p.context_uri, p.offset.position])).toEqual([['spotify:album:alb1', 0], ['spotify:album:alb1', 1]]);

  await page.reload(); // still connected
  await expect(button(page, 'Connect Spotify')).toBeHidden();
  await button(page, 'Settings').click();
  await button(page, 'Disconnect').click();
  await expect(page.getByText('Disconnected from Spotify.')).toBeVisible();
});

test('without Premium, it says why nothing plays', async ({ page }) => {
  await noInternet(page);
  await fakeSpotify(page, { premium: false });
  await openApp(page);
  await connect(page);
  // Said twice in a row: by the app, then by Spotify's player, whose message replaces it.
  const needsPremium = page.getByText(/playing music needs Spotify Premium\./i);
  await expect(needsPremium).toHaveCSS('opacity', '1');
  await expect(needsPremium).toHaveCSS('opacity', '0', { timeout: 10000 }); // messages fade away
  await page.getByRole('searchbox', { name: 'Search Spotify for an album' }).fill('ana lima');
  await button(page, 'Search').click();
  await button(page, 'Play Harbor by Ana Lima').click();
  await expect(needsPremium).toHaveCSS('opacity', '1');
  await expect(button(page, 'Play')).toBeVisible();
});
