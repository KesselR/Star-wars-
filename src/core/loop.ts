/**
 * Fixed-Timestep-Schleife (Gaffer-on-Games-Muster): Simulation läuft in konstanten 1/60-s-Schritten,
 * gerendert wird mit Interpolationsfaktor `alpha`. So bleibt Physik/Kampf deterministisch genug und
 * unabhängig von der Bildrate.
 */
export class FixedLoop {
  readonly step = 1 / 60;
  private acc = 0;
  private last = 0;
  private raf = 0;
  running = false;
  constructor(
    private readonly update: (dt: number) => void,
    private readonly render: (alpha: number, frameDt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number): void => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(tick);
      const frame = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.acc += frame;
      let n = 0;
      while (this.acc >= this.step && n < 5) {
        this.update(this.step);
        this.acc -= this.step;
        n++;
      }
      if (n === 5) this.acc = 0; // Spiral of death verhindern
      this.render(this.acc / this.step, frame);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
  /** Für Tests/Debug: Simulation um `seconds` voranbringen, ohne Rendern. */
  advance(seconds: number): void {
    const n = Math.round(seconds / this.step);
    for (let i = 0; i < n; i++) this.update(this.step);
  }
}
