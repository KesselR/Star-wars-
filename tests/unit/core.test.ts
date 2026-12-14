import { describe, expect, it } from 'vitest';
import { ComboCalculator } from '../../src/core/combo';
import { ForceMeter } from '../../src/core/forcemeter';
import { TokenPool } from '../../src/core/tokens';
import { computeRank } from '../../src/core/scoring';
import { angleDiff, makeRng } from '../../src/core/math';

describe('ComboCalculator', () => {
  it('belohnt Abwechslung stärker als Wiederholung', () => {
    const a = new ComboCalculator();
    a.register('sword');
    a.register('push');
    a.register('lightning');
    const b = new ComboCalculator();
    b.register('sword');
    b.register('sword');
    b.register('sword');
    expect(a.meter).toBeGreaterThan(b.meter);
  });
  it('Abgrund-Kill gibt mehr als Standardaktion', () => {
    const a = new ComboCalculator();
    a.register('abyss');
    const b = new ComboCalculator();
    b.register('sword');
    expect(a.meter).toBeGreaterThan(b.meter);
  });
  it('fällt bei Stillstand ab und bei Treffer', () => {
    const c = new ComboCalculator();
    for (let i = 0; i < 4; i++) c.register(i % 2 ? 'sword' : 'push');
    const before = c.meter;
    c.update(1);
    expect(c.meter).toBe(before); // noch in der Schonfrist
    c.update(5);
    expect(c.meter).toBeLessThan(before);
    const m = c.meter;
    c.onPlayerHit();
    expect(c.meter).toBeLessThanOrEqual(Math.max(0, m - 30));
  });
  it('startet Kraftrausch bei vollem Balken und beendet ihn', () => {
    const c = new ComboCalculator();
    const kinds = ['sword', 'push', 'grab', 'lightning', 'env', 'abyss', 'heavy'] as const;
    for (let i = 0; i < 20 && !c.inRush; i++) c.register(kinds[i % kinds.length]);
    expect(c.inRush).toBe(true);
    expect(c.rushJustStarted).toBe(true);
    c.update(c.rushDuration + 0.1);
    expect(c.inRush).toBe(false);
    expect(c.meter).toBe(0);
  });
  it('Multiplikator liegt zwischen 1 und 5', () => {
    const c = new ComboCalculator();
    expect(c.multiplier).toBe(1);
    c.meter = 100;
    expect(c.multiplier).toBe(5);
  });
});

describe('ForceMeter', () => {
  it('verweigert zu teure Fähigkeiten ohne Zustandsänderung', () => {
    const f = new ForceMeter(100, 5, 10);
    expect(f.spend(20)).toBe(false);
    expect(f.value).toBe(10);
    expect(f.spend(10)).toBe(true);
    expect(f.value).toBe(0);
  });
  it('regeneriert erst nach der Sperrzeit', () => {
    const f = new ForceMeter(100, 10, 50);
    f.spend(10);
    f.update(1);
    expect(f.value).toBe(40); // Sperrzeit (1,2 s) läuft noch
    f.update(1);
    f.update(1);
    expect(f.value).toBeGreaterThan(40);
  });
  it('drain meldet Leerstand', () => {
    const f = new ForceMeter(100, 5, 1);
    expect(f.drain(50, 0.1)).toBe(false);
    expect(f.value).toBe(0);
  });
});

describe('TokenPool', () => {
  it('begrenzt gleichzeitige Angreifer', () => {
    const t = new TokenPool(3);
    expect([1, 2, 3, 4].map((i) => t.tryAcquire(i))).toEqual([true, true, true, false]);
    t.release(2);
    expect(t.tryAcquire(4)).toBe(true);
    expect(t.tryAcquire(4)).toBe(true); // idempotent
    expect(t.used).toBe(3);
  });
});

describe('computeRank / math', () => {
  const base = {
    score: 0,
    maxMultiplier: 1,
    abyssKills: 0,
    envKills: 0,
    seconds: 900,
    damageTaken: 400,
    victory: true,
  };
  it('Niederlage ist D', () => {
    expect(computeRank({ ...base, victory: false, score: 1e6 })).toBe('D');
  });
  it('gute Läufe erreichen S, schwache C/D', () => {
    expect(
      computeRank({
        score: 90000,
        maxMultiplier: 5,
        abyssKills: 12,
        envKills: 6,
        seconds: 400,
        damageTaken: 20,
        victory: true,
      }),
    ).toBe('S');
    expect(['C', 'D']).toContain(computeRank(base));
  });
  it('angleDiff wickelt korrekt', () => {
    expect(angleDiff(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.2, 5);
  });
  it('RNG ist deterministisch', () => {
    const a = makeRng(7),
      b = makeRng(7);
    expect(a()).toBe(b());
  });
});
