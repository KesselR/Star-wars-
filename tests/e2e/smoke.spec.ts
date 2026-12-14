import { test, expect } from '@playwright/test';

test('Spiel startet, rendert und läuft ohne Konsolenfehler', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __wipfel?: unknown }).__wipfel), null, {
    timeout: 60_000,
  });
  await expect(page.locator('canvas#game')).toBeVisible();
  await page.click('#b-start');

  const state = await page.evaluate(() => {
    const w = (
      window as unknown as { __wipfel: { advance(s: number): void; state(): string; enemies(): number } }
    ).__wipfel;
    for (let i = 0; i < 40; i++) w.advance(0.25);
    return { state: w.state(), enemies: w.enemies() };
  });
  expect(state.state).toBe('playing');
  expect(errors).toEqual([]);
});
