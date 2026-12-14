export type ActionKind = 'sword' | 'heavy' | 'push' | 'grab' | 'lightning' | 'env' | 'abyss';

/**
 * Kombo-Rechner (rein, testbar).
 * - `meter` 0..100 füllt sich bei Aktionen; Abwechslung (andere Aktion als die letzten zwei) gibt Bonus,
 *   Wiederholung wenig. Umgebungs- und Abgrund-Kills geben Bonus-Multiplikator.
 * - Multiplikator = 1 + meter/25  (1x .. 5x)
 * - Bei vollem Balken startet der Kraftrausch (Rush) für `rushDuration` Sekunden.
 */
export class ComboCalculator {
  meter = 0;
  rushTimer = 0;
  readonly rushDuration = 8;
  readonly idleGrace = 2.5;
  readonly decayPerSecond = 14;
  maxMultiplier = 1;
  private idle = 0;
  private recent: ActionKind[] = [];
  /** Wird gesetzt, sobald ein Rausch beginnt; vom Aufrufer abgeholt. */
  rushJustStarted = false;

  get multiplier(): number {
    return 1 + this.meter / 25;
  }
  get inRush(): boolean {
    return this.rushTimer > 0;
  }

  register(kind: ActionKind): number {
    let gain: number;
    const repeats = this.recent.slice(-2).filter((k) => k === kind).length;
    switch (kind) {
      case 'abyss':
        gain = 18;
        break;
      case 'env':
        gain = 14;
        break;
      default:
        gain = repeats === 0 ? 9 : repeats === 1 ? 4 : 1.5;
    }
    this.recent.push(kind);
    if (this.recent.length > 6) this.recent.shift();
    this.idle = 0;
    if (!this.inRush) {
      this.meter = Math.min(100, this.meter + gain);
      if (this.meter >= 100) {
        this.rushTimer = this.rushDuration;
        this.rushJustStarted = true;
      }
    }
    this.maxMultiplier = Math.max(this.maxMultiplier, this.multiplier);
    return gain;
  }

  /** Spieler wird getroffen: Kombo bricht teilweise ein. */
  onPlayerHit(): void {
    if (this.inRush) return;
    this.meter = Math.max(0, this.meter - 30);
    this.recent.length = 0;
  }

  update(dt: number): void {
    if (this.inRush) {
      this.rushTimer = Math.max(0, this.rushTimer - dt);
      // Der Balken leert sich proportional zum Rest des Rauschs.
      this.meter = 100 * (this.rushTimer / this.rushDuration);
      this.maxMultiplier = Math.max(this.maxMultiplier, 5);
      if (this.rushTimer === 0) this.meter = 0;
      return;
    }
    this.idle += dt;
    if (this.idle > this.idleGrace) this.meter = Math.max(0, this.meter - this.decayPerSecond * dt);
  }

  /** Punkte mit aktuellem Multiplikator (im Rausch zusätzlich x1.5). */
  score(base: number): number {
    return Math.round(base * this.multiplier * (this.inRush ? 1.5 : 1));
  }
}
