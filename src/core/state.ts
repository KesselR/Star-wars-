export type GameState = 'loading' | 'menu' | 'playing' | 'boss' | 'paused' | 'result';

/** Einfache Zustandsmaschine mit erlaubten Übergängen und Listenern. */
export class StateMachine {
  private _state: GameState = 'loading';
  private prevState: GameState = 'loading';
  private listeners: ((to: GameState, from: GameState) => void)[] = [];
  private static allowed: Record<GameState, GameState[]> = {
    loading: ['menu'],
    menu: ['playing'],
    playing: ['paused', 'boss', 'result', 'menu'],
    boss: ['paused', 'result', 'menu'],
    paused: ['playing', 'boss', 'menu', 'result'],
    result: ['menu', 'playing'],
  };
  get state(): GameState {
    return this._state;
  }
  get previous(): GameState {
    return this.prevState;
  }
  is(...s: GameState[]): boolean {
    return s.includes(this._state);
  }
  go(to: GameState): boolean {
    if (to === this._state) return false;
    if (!StateMachine.allowed[this._state].includes(to)) return false;
    this.prevState = this._state;
    this._state = to;
    this.listeners.forEach((l) => l(to, this.prevState));
    return true;
  }
  onChange(fn: (to: GameState, from: GameState) => void): void {
    this.listeners.push(fn);
  }
}
