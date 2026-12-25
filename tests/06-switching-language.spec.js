const { test, expect } = require('@playwright/test');
const { noInternet, openApp, button, expectPlaying } = require('./helpers');

test('the language changes while the record plays on', async ({ page }) => {
  await noInternet(page);
  await openApp(page);
  await button(page, 'Play Bach: Goldberg Variations (Selections) by Kimiko Ishizaka').click();
  await expectPlaying(page, '1. Aria');
  await button(page, 'Settings').click();
  await page.getByLabel('Language').selectOption('Français');
  await page.getByRole('dialog').getByRole('button', { name: 'Terminé' }).click();
  await expect(page.getByRole('heading', { name: 'Trouver un disque' })).toBeVisible();
  await expect(button(page, 'Pause')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Choisissez un disque.')).toBeVisible();
  await expect(button(page, 'Écouter Chopin: Nocturnes de Frédéric Chopin')).toBeVisible();
});
