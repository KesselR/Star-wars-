/** Minimaler typisierter Event-Bus: entkoppelt Kampf, Audio, UI und Effekte voneinander. */
export interface GameEvents {
  hit: {
    x: number;
    y: number;
    z: number;
    power: number;
    kind: 'sword' | 'heavy' | 'force' | 'prop' | 'bolt';
  };
  swing: { heavy: boolean };
  push: { x: number; y: number; z: number; charge: number };
  grabStart: undefined;
  grabEnd: { thrown: boolean };
  lightning: { on: boolean };
  kill: { how: 'sword' | 'force' | 'env' | 'abyss'; points: number };
  boom: { x: number; y: number; z: number; size: number };
  crumble: { x: number; y: number; z: number };
  shot: { x: number; y: number; z: number };
  playerHurt: { amount: number };
  parry: undefined;
  roll: undefined;
  jump: undefined;
  rush: { on: boolean };
  banner: { title: string; sub?: string; ms?: number };
  hint: { text: string; ms?: number };
  waveStart: { index: number };
  waveClear: { index: number };
  bossIntro: undefined;
  bossPhase: { phase: 'A' | 'B' | 'C' };
  finisher: { kind: 'force' | 'sword' };
  victory: undefined;
  defeat: undefined;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<never>>>();
  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set.delete(fn as Handler<never>);
  }
  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    this.handlers.get(type)?.forEach((fn) => (fn as Handler<GameEvents[K]>)(payload));
  }
}
