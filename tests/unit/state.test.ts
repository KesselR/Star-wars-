import { describe, expect, it } from 'vitest';
import { StateMachine } from '../../src/core/state';

describe('StateMachine', () => {
  it('erlaubt nur definierte Übergänge', () => {
    const s = new StateMachine();
    expect(s.go('playing')).toBe(false);
    expect(s.go('menu')).toBe(true);
    expect(s.go('playing')).toBe(true);
    expect(s.go('paused')).toBe(true);
    expect(s.previous).toBe('playing');
    expect(s.go('playing')).toBe(true);
    expect(s.go('boss')).toBe(true);
    expect(s.go('result')).toBe(true);
    expect(s.go('playing')).toBe(true);
  });
  it('benachrichtigt Listener', () => {
    const s = new StateMachine();
    const seen: string[] = [];
    s.onChange((to, from) => seen.push(`${from}>${to}`));
    s.go('menu');
    expect(seen).toEqual(['loading>menu']);
  });
});
