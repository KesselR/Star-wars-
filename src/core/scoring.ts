export interface RunStats {
  score: number;
  maxMultiplier: number;
  abyssKills: number;
  envKills: number;
  seconds: number;
  damageTaken: number;
  victory: boolean;
}

/** Rang D..S. Siegbedingung ist Voraussetzung für alles über D. Gewichtung siehe docs/ENTSCHEIDUNGEN.md. */
export function computeRank(s: RunStats): 'S' | 'A' | 'B' | 'C' | 'D' {
  if (!s.victory) return 'D';
  let points = 0;
  points += Math.min(40, s.score / 1500); // bis 40 Punkte
  points += Math.min(20, (s.maxMultiplier - 1) * 5); // bis 20
  points += Math.min(15, s.abyssKills * 1.5 + s.envKills);
  points += Math.max(0, 15 - Math.max(0, s.seconds - 360) / 20); // Tempo: ab 6 min Abzug
  points += Math.max(0, 10 - s.damageTaken / 20); // wenig Schaden
  if (points >= 85) return 'S';
  if (points >= 65) return 'A';
  if (points >= 45) return 'B';
  if (points >= 25) return 'C';
  return 'D';
}
