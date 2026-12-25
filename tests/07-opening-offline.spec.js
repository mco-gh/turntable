const { test, expect } = require('@playwright/test');
const { button } = require('./helpers');

test.use({ serviceWorkers: 'allow' });

// The music itself always needs a network: Spotify streams it, and the demo
// records are too big to keep.
test('after one visit the app opens without a network', async ({ page, context }) => {
  // The app keeps no offline copy at 127.0.0.1, to stay out of the way of development.
  await page.goto(`http://turntable.localhost:${process.env.TEST_PORT}/`);
  await page.evaluate(() => navigator.serviceWorker.ready); // the offline copy is saved
  await context.setOffline(true);
  await page.reload();
  await expect(button(page, 'Play Chopin: Nocturnes by Frédéric Chopin')).toBeVisible();
  await page.locator('label').filter({ hasText: /^Singles$/ }).click();
  await expect(button(page, 'Play Recondita armonia / Ombra mai fu by Enrico Caruso')).toBeVisible();
  await expect(button(page, 'Play Chopin: Nocturnes by Frédéric Chopin')).toBeHidden();
  await button(page, 'Settings').click(); // a language never used before works too
  await page.getByLabel('Language').selectOption('Français');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Terminé' })).toBeVisible();
});
