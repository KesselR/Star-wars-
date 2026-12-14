/**
 * Angriffs-Token: höchstens `max` Gegner dürfen gleichzeitig im Nahkampf angreifen.
 * Alle anderen kreisen/flankieren, bis ein Token frei wird (klassische Action-Spiel-Technik).
 */
export class TokenPool {
  private holders = new Set<number>();
  constructor(public readonly max = 3) {}
  get used(): number {
    return this.holders.size;
  }
  has(id: number): boolean {
    return this.holders.has(id);
  }
  tryAcquire(id: number): boolean {
    if (this.holders.has(id)) return true;
    if (this.holders.size >= this.max) return false;
    this.holders.add(id);
    return true;
  }
  release(id: number): void {
    this.holders.delete(id);
  }
}
