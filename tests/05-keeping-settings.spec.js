const { test, expect } = require('@playwright/test');
const { noInternet, openApp, button, expectPlaying, seek } = require('./helpers');

test('the deck, the speed and the volume are as you left them', async ({ page }) => {
  await noInternet(page);
  await openApp(page);
  await button(page, 'Settings').click();
  await page.locator('label').filter({ hasText: 'Midnight' }).click();
  await page.getByRole('combobox', { name: 'Speed' }).selectOption('Always 45');
  await page.getByLabel('Vinyl', { exact: true }).selectOption('Clear');
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await button(page, 'Play Bach: Goldberg Variations (Selections) by Kimiko Ishizaka').click();
  await expectPlaying(page, '1. Aria');
  await page.getByRole('slider', { name: 'Volume' }).fill('30');
  await button(page, 'Repeat: off').click();
  await expect(button(page, 'Repeat: the whole album')).toBeVisible();
  await page.waitForTimeout(300); // the volume is saved a moment later

  await page.reload();
  await button(page, 'Play Bach: Goldberg Variations (Selections) by Kimiko Ishizaka').click();
  await expectPlaying(page, '1. Aria');
  await expect(button(page, '45')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveValue('30');
  await expect(button(page, 'Repeat: the whole album')).toBeVisible();
  await button(page, 'Settings').click();
  await expect(page.getByRole('radio', { name: 'Midnight' })).toBeChecked();
  await expect(page.getByLabel('Vinyl', { exact: true })).toHaveValue('clear');
});
