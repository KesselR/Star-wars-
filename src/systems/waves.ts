import * as THREE from 'three';
import type { Game } from '../game';
import { Enemy, type EnemyType } from '../entities/enemy';
import { CORE_R, satCenter } from '../world/layout';
import { Boss } from '../entities/boss';

type SpawnFn = () => void;
interface Timed {
  t: number;
  fn: SpawnFn;
}

const BRIDGE_NAMES = ['Ostbrücke', 'Südbrücke', 'Westbrücke', 'Nordbrücke'];

/** Wellenregie: zeitgesteuerte Spawns, Skript-Ereignisse (Beschuss, Beben), Boss-Übergang. */
export class WaveDirector {
  index = 0;
  total = 0;
  private queue: Timed[] = [];
  private t = 0;
  active = false;
  private clearTimer = -1;
  private aiming = new Set<Enemy>();
  bossSpawned = false;
  allSpawned = false;

  constructor(private readonly g: Game) {}

  reset(): void {
    this.index = 0;
    this.queue = [];
    this.active = false;
    this.clearTimer = -1;
    this.aiming.clear();
  }

  // ----------------------------------------------------------------------------- Spawn-Helfer
  private add(type: EnemyType, pos: THREE.Vector3, opts: ConstructorParameters<typeof Enemy>[3] = {}): Enemy {
    const e = new Enemy(this.g, type, pos, opts);
    this.g.enemies.push(e);
    return e;
  }
  private sat(type: EnemyType, k: number): void {
    const arena = this.g.arena;
    if (!arena.satAlive[k] || !arena.bridges[k].intact) return this.drop(type);
    const c = satCenter(k);
    const a = Math.random() * Math.PI * 2;
    const e = this.add(type, new THREE.Vector3(c.x + Math.cos(a) * 2.2, 0, c.z + Math.sin(a) * 2.2));
    e.faceToward(0, 0);
    e.surface = arena.surfaceAt(e.k.pos.x, e.k.pos.z);
  }
  private drop(type: EnemyType): void {
    // möglichst abseits des Spielers
    const P = this.g.player.k.pos;
    let best = new THREE.Vector3(),
      score = -1;
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2,
        r = 4 + Math.random() * 6.5;
      const v = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
      const d = Math.hypot(v.x - P.x, v.z - P.z);
      if (d > score) {
        score = d;
        best = v;
      }
    }
    const e = this.add(type, best, { drop: true });
    e.faceToward(P.x, P.z);
  }
  private tower(j: number): void {
    const spot = this.g.towers.spots[j];
    const e = this.add('shooter', spot.clone(), { tower: spot });
    e.faceToward(0, 0);
  }
  rescue(e: Enemy): void {
    // Gestrandete Gegner werden per Seilrutsche zum Kampf zurückgebracht.
    const a = Math.random() * Math.PI * 2;
    e.k.pos.set(Math.cos(a) * 8, 28, Math.sin(a) * 8);
    e.k.prev.copy(e.k.pos);
    e.k.grounded = false;
    e.k.vy = -8;
    e.strandedT = 0;
    e.enter('drop');
  }

  // ------------------------------------------------------------------------ Wellenskripte
  start(i: number): void {
    const g = this.g;
    this.index = i;
    this.t = 0;
    this.active = true;
    this.allSpawned = false;
    this.clearTimer = -1;
    const q: Timed[] = [];
    const at = (t: number, fn: SpawnFn): void => void q.push({ t, fn });
    const arenaScript = (): void => undefined;
    void arenaScript;
    if (i === 1) {
      this.total = 6;
      at(0.5, () => this.sat('scout', 0));
      at(1.4, () => this.sat('scout', 1));
      at(2.3, () => this.sat('scout', 2));
      at(3.2, () => this.sat('scout', 3));
      at(7, () => this.drop('pistol'));
      at(9, () => this.drop('pistol'));
      g.ui.banner('Welle 1', 'Späher nähern sich über die Brücken', 3200);
      at(2.5, () =>
        g.ui.hint(
          'Tipp: Brückenseil-Pfosten mit dem Schwert kappen – Gegner auf der Brücke stürzen ab',
          4500,
        ),
      );
    } else if (i === 2) {
      this.total = 8;
      at(0.5, () => this.sat('shield', 0));
      at(1.0, () => this.sat('shield', 2));
      at(2.0, () => this.sat('scout', 3));
      at(5, () => this.drop('scout'));
      at(6, () => this.drop('scout'));
      at(8, () => this.drop('pistol'));
      at(10, () => this.drop('pistol'));
      at(12, () => this.drop('pistol'));
      at(1.5, () =>
        g.ui.hint('Schildträger: Kraftgriff (E) reißt das Schild weg · oder von hinten angreifen', 5000),
      );
      g.ui.banner('Welle 2', 'Druck von allen Seiten', 3200);
      // Skript: Beschuss auf die Südbrücke
      at(9, () => g.ui.hint('Warnung: Artilleriebeschuss auf die Südbrücke!', 2500));
      at(11.5, () => this.shell(1, 1));
    } else if (i === 3) {
      this.total = 10;
      at(0.2, () => this.tower(0));
      at(0.2, () => this.tower(1));
      at(1.2, () => this.sat('shield', 0));
      at(2.0, () => this.sat('scout', 0));
      at(3.0, () => this.sat('scout', 0));
      at(4.5, () => this.drop('breaker'));
      at(6.5, () => this.drop('scout'));
      at(8, () => this.drop('pistol'));
      at(9.5, () => this.drop('pistol'));
      at(12, () => this.drop('shield'));
      g.ui.banner('Welle 3', 'Chaos – die Arena schrumpft', 3600);
      at(0.8, () =>
        g.ui.hint('Artillerie zerstört die West- und Nordbrücke – Krane aktiv: Stämme sind Waffen (E)', 5200),
      );
      at(1.5, () => this.shell(2, 1));
      at(3.0, () => this.shell(3, 1));
      at(1.0, () => g.crane.activate());
      at(7, () =>
        g.ui.hint('Brecher: Rüstung mit dem Kraftblitz (F) brechen, dann Schwert oder Griff', 4500),
      );
    }
    q.sort((a, b) => a.t - b.t);
    this.queue = q;
    g.bus.emit('waveStart', { index: i });
  }

  /** Granate auf das Halteseil einer Brücke. */
  private shell(bridge: number, end: 0 | 1): void {
    const g = this.g;
    const b = g.arena.bridges[bridge];
    if (!b.intact) return;
    const a = b.anchors.find((x) => x.end === end && x.alive);
    if (!a) return;
    g.ui.hint(`${BRIDGE_NAMES[bridge]} unter Beschuss!`, 1800);
    g.projectiles.fireCannon(a.pos.clone(), a, () => {
      b.damageAnchor(a, 999);
      g.onBridgeCut(bridge);
    });
  }

  /** Gegner-Panik, wenn nur noch wenige übrig sind (Späher fliehen). */
  panic(): boolean {
    const alive = this.g.enemies.filter((e) => !e.dead).length;
    return this.total >= 6 && alive <= Math.ceil(this.total * 0.34) && alive > 0 && this.index < 3;
  }
  shooterSlot(e: Enemy): boolean {
    for (const x of [...this.aiming]) if (x.dead || x.removed || x.state !== 'aim') this.aiming.delete(x);
    if (this.aiming.size >= 2) return false;
    this.aiming.add(e);
    return true;
  }
  shooterDone(e: Enemy): void {
    this.aiming.delete(e);
  }

  aliveCount(): number {
    let n = 0;
    for (const e of this.g.enemies) if (!e.dead && !e.removed) n++;
    return n;
  }

  update(dt: number): void {
    const g = this.g;
    if (!this.active) {
      if (this.clearTimer >= 0) {
        this.clearTimer -= dt;
        if (this.clearTimer <= 0) {
          this.clearTimer = -1;
          if (this.index < 3) this.start(this.index + 1);
          else this.beginBoss();
        }
      }
      return;
    }
    this.t += dt;
    while (this.queue.length && this.queue[0].t <= this.t) this.queue.shift()!.fn();
    if (!this.queue.length) this.allSpawned = true;
    if (this.allSpawned && this.aliveCount() === 0) {
      this.active = false;
      g.bus.emit('waveClear', { index: this.index });
      g.player.heal(25);
      g.audio.bell();
      g.ui.banner(`Welle ${this.index} bezwungen`, '', 2200);
      this.clearTimer = 4.5;
    }
  }

  // ------------------------------------------------------------------------------ Boss
  beginBoss(): void {
    const g = this.g;
    if (this.bossSpawned) return;
    this.bossSpawned = true;
    g.beginBossSequence();
  }

  spawnBoss(): Boss {
    const b = new Boss(this.g, new THREE.Vector3(0, 0, -1));
    b.k.pos.set(0, 24, -2);
    b.k.prev.copy(b.k.pos);
    b.surface = null;
    this.g.enemies.push(b);
    return b;
  }
  static coreRadius = CORE_R;
}
