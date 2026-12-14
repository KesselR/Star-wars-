/* eslint-disable */
// @ts-nocheck
import { test, expect } from '@playwright/test';

/**
 * Durchgehender Lauf Welle 1 → 3 → Boss → Ergebnis mit einem Test-Bot (Gottmodus).
 * Der Bot nutzt Angriff, Kraftgriff, Kraftstoß und Kraftblitz (Schildträger, Turmschützen).
 * Langsam (Software-Rendering): nur mit FULLRUN=1 ausführen, nicht im Standard-CI.
 */
test.skip(!process.env.FULLRUN, 'FULLRUN=1 setzen');
test.setTimeout(900_000);

test('Bot spielt Welle 1 bis Boss durch und erreicht den Ergebnisbildschirm', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as unknown as { __wipfel?: unknown }).__wipfel), null, {
    timeout: 60_000,
  });
  await page.click('#b-start');
  const result = await page.evaluate(async () => {
    const __wipfel = (window as any).__wipfel;
    const log: string[] = [];
    const g = __wipfel.game,
      w = __wipfel;
    g.player.maxHp = 1e6;
    g.player.hp = 1e6;

    let lastWave = -1,
      lastState = '';
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) {
      const P = g.player;
      // nächsten Gegner suchen
      let best = null,
        bd = 1e9;
      for (const e of g.enemies) {
        if (e.dead || e.removed || !e.targetable) continue;
        const d = Math.hypot(e.k.pos.x - P.k.pos.x, e.k.pos.z - P.k.pos.z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (best && !P.abilities.held) {
        if (bd > 2.4) {
          const dx = best.k.pos.x - P.k.pos.x,
            dz = best.k.pos.z - P.k.pos.z;
          const l = Math.hypot(dx, dz);
          P.k.pos.x += (dx / l) * Math.min(bd - 2, 0.3);
          P.k.pos.z += (dz / l) * Math.min(bd - 2, 0.3);
        }
        P.k.yaw = Math.atan2(best.k.pos.x - P.k.pos.x, best.k.pos.z - P.k.pos.z);
        g.camera.yaw = Math.atan2(-(best.k.pos.x - P.k.pos.x), -(best.k.pos.z - P.k.pos.z));
        if (g.boss && g.boss.alive) {
          // Boss: parieren/ausweichen vereinfacht – Bot greift an und nutzt Blitz zum Haltungsbruch
          if (i % 12 === 0) w.press('lightning');
          else if (i % 12 === 6) w.release('lightning');
        }
        const sh = (best.def && best.def.type === 'shield') || best.type === 'shield';
        const shielded = best.shieldUp;
        g.camera.pitch = 0.32;
        if (best.onTower) {
          const c = i % 16;
          if (c === 0) w.press('grab');
          else if (c === 6) w.release('grab');
          if (c === 8) w.press('lightning');
          else if (c === 14) w.release('lightning');
        }
        if (shielded && !(g.boss && g.boss.alive)) {
          const c = i % 8;
          if (c === 0) w.press('grab');
          else if (c === 4) w.release('grab');
          if (c === 6) w.press('push');
          else w.release('push');
        }
        if (i % 3 === 0) w.press('light');
        else w.release('light');
        if (i % 40 === 5) {
          w.press('heavy');
        } else w.release('heavy');
        if (g.boss && g.boss.alive && i % 5 === 0) w.press('jump');
        else w.release('jump');
      }
      const b = g.boss;
      if (b && b.alive && b.bstate === 'broken') {
        w.press('light');
      }
      if (best && best.onTower) await new Promise((r) => requestAnimationFrame(r));
      w.advance(0.25);
      w.release('light');
      w.release('heavy');
      if (!P.abilities.held) w.release('grab');
      const st = w.state();
      if (w.wave() !== lastWave || st !== lastState) {
        log.push(
          `t=${g.elapsed.toFixed(0)} state=${st} wave=${w.wave()} en=${w.enemies()} area=${w.area().toFixed(2)} score=${w.score()} bodies=${w.bodies()}`,
        );
        lastWave = w.wave();
        lastState = st;
      }
      if (st === 'result') break;
      if (i % 200 === 0)
        log.push(
          `.. i=${i} en=${w.enemies()} boss=${JSON.stringify(w.boss())} ms=${Math.round(performance.now() - t0)}`,
        );
    }
    log.push(
      `END state=${w.state()} stats=${JSON.stringify(g.stats)} combo=${g.combo.maxMultiplier.toFixed(1)}`,
    );
    return { state: __wipfel.state(), log };
  });
  console.log(result.log.join('\n'));
  expect(result.state).toBe('result');
  expect(errors).toEqual([]);
});
