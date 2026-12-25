const { test, expect } = require('@playwright/test');
const { noInternet, openApp, button, expectPlaying, position } = require('./helpers');

test('click a record, and it is put on and plays', async ({ page }) => {
  await noInternet(page);
  await openApp(page, { animated: true });
  await expect(page.getByText('Pick a record.')).toBeVisible();
  await button(page, 'Play Bach: Goldberg Variations (Selections) by Kimiko Ishizaka').click();
  await expectPlaying(page, '1. Aria');
  await expect(page.getByText('Demo record · public domain')).toBeVisible();
  await expect(page.getByText('3 tracks · 9 min')).toBeVisible();
  await expect(page).toHaveTitle('Aria · Kimiko Ishizaka — Turntable');
  await expect.poll(() => position(page)).toBeGreaterThan(1); // it moves along

  await button(page, 'Pause').click();
  await expect(button(page, 'Play')).toBeVisible();
  const at = await position(page);
  await page.waitForTimeout(3500); // long enough for the app to notice music that has not really stopped
  expect(await position(page)).toBeLessThanOrEqual(at + 1); // it may settle on the exact moment, just into the next second
  await button(page, 'Play').click();
  await expectPlaying(page, '1. Aria');
  await expect.poll(() => position(page)).toBeGreaterThan(at + 1);

  await button(page, 'Put the record away').click();
  await expect(page.getByText('Pick a record.')).toBeVisible({ timeout: 15000 });
});
