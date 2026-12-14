/** Kraft-Meter: lädt sich durch Nahkampftreffer, regeneriert langsam, Fähigkeiten verbrauchen es. */
export class ForceMeter {
  value: number;
  /** Sekunden bis die passive Regeneration nach einer Ausgabe wieder einsetzt. */
  private regenDelay = 0;
  constructor(
    public readonly max = 100,
    public readonly regenPerSecond = 5,
    start = max,
  ) {
    this.value = start;
  }
  get ratio(): number {
    return this.value / this.max;
  }
  canAfford(cost: number): boolean {
    return this.value >= cost;
  }
  /** Zieht Kosten ab; gibt false zurück (und ändert nichts), wenn zu wenig vorhanden ist. */
  spend(cost: number): boolean {
    if (this.value < cost) return false;
    this.value -= cost;
    this.regenDelay = 1.2;
    return true;
  }
  /** Kontinuierlicher Verbrauch (pro Frame). Gibt false zurück, wenn leer. */
  drain(perSecond: number, dt: number): boolean {
    const need = perSecond * dt;
    this.regenDelay = 1.2;
    if (this.value < need) {
      this.value = 0;
      return false;
    }
    this.value -= need;
    return true;
  }
  gain(amount: number): void {
    this.value = Math.min(this.max, this.value + amount);
  }
  update(dt: number): void {
    if (this.regenDelay > 0) this.regenDelay -= dt;
    else this.gain(this.regenPerSecond * dt);
  }
}
