export type Action = 'light' | 'heavy' | 'push' | 'grab' | 'lightning' | 'jump' | 'roll' | 'block' | 'pause';

const KEY_MAP: Record<string, Action> = {
  KeyQ: 'push',
  KeyE: 'grab',
  KeyF: 'lightning',
  Space: 'jump',
  ShiftLeft: 'roll',
  ShiftRight: 'roll',
  KeyR: 'block',
  Escape: 'pause',
  KeyP: 'pause',
};
// Standard-Gamepad: A Sprung, B Rolle, X leicht, Y schwer, LB Block, RB Stoß, LT Griff, RT Blitz, Start Pause
const PAD_MAP: Record<number, Action> = {
  0: 'jump',
  1: 'roll',
  2: 'light',
  3: 'heavy',
  4: 'block',
  5: 'push',
  6: 'grab',
  7: 'lightning',
  9: 'pause',
};

/**
 * Eingabe-Abstraktion. Kanten (`pressed`/`released`) werden bis zum Ende eines Simulationsschritts
 * gehalten, damit nichts verloren geht, wenn mehrere Frames ohne Sim-Schritt vergehen.
 */
export class Input {
  private held = new Set<Action>();
  private edgeDown = new Set<Action>();
  private edgeUp = new Set<Action>();
  private padHeld = new Set<Action>();
  readonly move = { x: 0, y: 0 }; // y>0 = vorwärts
  private lookDX = 0;
  private lookDY = 0;
  private padLook = { x: 0, y: 0 };
  pointerLocked = false;
  /** Für Tests: erlaubt, Eingaben ohne echte Geräte zu setzen. */
  private keys = new Set<string>();
  sensitivity = 0.0024;

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      const a = KEY_MAP[e.code];
      if (a) this.press(a);
      if (['Space', 'ShiftLeft', 'KeyQ', 'KeyE', 'KeyF'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const a = KEY_MAP[e.code];
      if (a) this.release(a);
    });
    window.addEventListener('blur', () => this.reset());
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.press('light');
      if (e.button === 2) this.press('heavy');
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.release('light');
      if (e.button === 2) this.release('heavy');
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
      if (!this.pointerLocked) this.reset();
    });
  }

  requestLock(): void {
    this.canvas.requestPointerLock?.()?.catch?.(() => undefined);
  }
  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }
  private press(a: Action): void {
    if (!this.held.has(a)) this.edgeDown.add(a);
    this.held.add(a);
  }
  private release(a: Action): void {
    if (this.held.delete(a)) this.edgeUp.add(a);
  }
  reset(): void {
    this.held.clear();
    this.keys.clear();
    this.padHeld.clear();
  }

  isDown(a: Action): boolean {
    return this.held.has(a) || this.padHeld.has(a);
  }
  pressed(a: Action): boolean {
    return this.edgeDown.has(a);
  }
  released(a: Action): boolean {
    return this.edgeUp.has(a);
  }

  /** Pro Frame aufrufen (vor der Simulation): Gamepad abfragen, Bewegungsachsen bilden. */
  poll(): void {
    let mx =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    let my =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    this.padLook.x = 0;
    this.padLook.y = 0;
    const pad = navigator.getGamepads?.().find((p) => p && p.connected) ?? null;
    if (pad) {
      const dz = (v: number): number => (Math.abs(v) < 0.18 ? 0 : v);
      mx += dz(pad.axes[0] ?? 0);
      my -= dz(pad.axes[1] ?? 0);
      this.padLook.x = dz(pad.axes[2] ?? 0);
      this.padLook.y = dz(pad.axes[3] ?? 0);
      const now = new Set<Action>();
      pad.buttons.forEach((b, i) => {
        const a = PAD_MAP[i];
        if (a && b.pressed) now.add(a);
      });
      for (const a of now) if (!this.padHeld.has(a) && !this.held.has(a)) this.edgeDown.add(a);
      for (const a of this.padHeld) if (!now.has(a) && !this.held.has(a)) this.edgeUp.add(a);
      this.padHeld = now;
    } else if (this.padHeld.size) this.padHeld.clear();
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    this.move.x = mx;
    this.move.y = my;
  }

  /** Mausbewegung (und rechter Stick) seit dem letzten Aufruf; wird zurückgesetzt. */
  consumeLook(dt: number): { x: number; y: number } {
    const r = {
      x: this.lookDX * this.sensitivity + this.padLook.x * 2.6 * dt,
      y: this.lookDY * this.sensitivity + this.padLook.y * 2.0 * dt,
    };
    this.lookDX = 0;
    this.lookDY = 0;
    return r;
  }
  /** Am Ende jedes Sim-Schritts aufrufen. */
  endStep(): void {
    this.edgeDown.clear();
    this.edgeUp.clear();
  }
  /** Debug/Test-Hooks. */
  debugPress(a: Action): void {
    this.press(a);
  }
  debugRelease(a: Action): void {
    this.release(a);
  }
  debugKey(code: string, down: boolean): void {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }
}
