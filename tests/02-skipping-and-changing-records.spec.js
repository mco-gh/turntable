const { test, expect } = require('@playwright/test');
const { noInternet, openApp, button, expectPlaying, seek, position } = require('./helpers');

const BACH = 'Play Bach: Goldberg Variations (Selections) by Kimiko Ishizaka';
const CARUSO = 'Play Recondita armonia / Ombra mai fu by Enrico Caruso';

test('tracks can be skipped, picked and searched through', async ({ page }) => {
  await noInternet(page);
  await openApp(page);
  await button(page, BACH).click();
  await expectPlaying(page, '1. Aria');
  await button(page, 'Next track').click();
  await expectPlaying(page, '2. Variation 1');
  await page.getByRole('button', { name: /Variation 2/ }).click();
  await expectPlaying(page, '3. Variation 2');
  await button(page, 'Previous track').click();
  await expectPlaying(page, '2. Variation 1');

  await seek(page, 0.5); // the track lasts 1:55
  await expect.poll(() => position(page)).toBeGreaterThanOrEqual(57);
  await expect.poll(() => position(page)).toBeGreaterThan(58); // and plays on from there
  await button(page, 'Previous track').click(); // back to the start first
  await expect.poll(() => position(page)).toBeLessThan(10);
  await expectPlaying(page, '2. Variation 1');
});

test('another record replaces the one that is on', async ({ page }) => {
  await noInternet(page);
  await openApp(page);
  await button(page, BACH).click();
  await expectPlaying(page, '1. Aria');
  await expect(button(page, '33')).toHaveAttribute('aria-pressed', 'true');
  await button(page, CARUSO).click();
  await expectPlaying(page, '1. Recondita armonia');
  await expect(button(page, '45')).toHaveAttribute('aria-pressed', 'true'); // singles are 45s
});
