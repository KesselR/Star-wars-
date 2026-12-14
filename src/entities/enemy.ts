import * as THREE from 'three';
import type { Game } from '../game';
import { Rig, type ActionPose, type RigStyle } from './rig';
import { Kinematics, yawFromDir } from './actor';
import { angleDiff, clamp, lerpAngle } from '../core/math';
import { G, type PhysObject } from '../systems/physics';
import type { Surface } from '../world/arena';
import { BRIDGE_END, BRIDGE_START, bridgeAngle } from '../world/layout';
import { RopeMesh } from '../world/props';

export type EnemyType = 'scout' | 'pistol' | 'shield' | 'shooter' | 'breaker' | 'boss';
export type HitKind = 'sword' | 'heavy' | 'force' | 'prop' | 'bolt' | 'lightning' | 'env' | 'throw';

export interface HitInfo {
  dmg: number;
  dir: THREE.Vector3; // horizontale Richtung Angreifer → Opfer (normiert)
  knock: number;
  up?: number;
  kind: HitKind;
  ragdoll?: boolean;
  posture?: number;
  stun?: number;
  ignoreShield?: boolean;
}
export interface HitResult {
  landed: boolean;
  blocked: boolean;
  killed: boolean;
}

export type EnemyState =
  | 'drop'
  | 'approach'
  | 'windup'
  | 'recover'
  | 'stagger'
  | 'ragdoll'
  | 'getup'
  | 'held'
  | 'flee'
  | 'aim'
  | 'cooldown'
  | 'stunned'
  | 'dying'
  | 'stranded';

interface Def {
  hp: number;
  armor: number;
  speed: number;
  points: number;
  style: RigStyle;
}
const S = (o: Partial<RigStyle> & Pick<RigStyle, 'name'>): RigStyle => ({
  skin: 0xc9a27a,
  cloth: 0x4b5a3a,
  armor: 0x8a8f7a,
  accent: 0xd0742a,
  scale: 1,
  bulk: 1,
  weapon: 'baton',
  ...o,
});
export const DEFS: Record<Exclude<EnemyType, 'boss'>, Def> = {
  scout: { hp: 40, armor: 0, speed: 5.4, points: 100, style: S({ name: 'scout' }) },
  pistol: {
    hp: 34,
    armor: 0,
    speed: 4.6,
    points: 120,
    style: S({ name: 'scout', weapon: 'pistol', cloth: 0x55503a }),
  },
  shield: {
    hp: 75,
    armor: 0,
    speed: 3.6,
    points: 200,
    style: S({
      name: 'shield',
      cloth: 0x3a4650,
      armor: 0x6c7f89,
      accent: 0x38d0e0,
      bulk: 1.12,
      shield: true,
    }),
  },
  shooter: {
    hp: 48,
    armor: 0,
    speed: 3,
    points: 180,
    style: S({ name: 'shooter', weapon: 'rifle', cloth: 0x5a3d2a, armor: 0x3a3a3a, accent: 0xff4a2a }),
  },
  breaker: {
    hp: 150,
    armor: 110,
    speed: 3.1,
    points: 450,
    style: S({
      name: 'breaker',
      cloth: 0x3a2a2a,
      armor: 0x5b6068,
      accent: 0xb04030,
      scale: 1.32,
      bulk: 1.3,
      heavyArmor: true,
    }),
  },
};

let nextId = 1;

export class Enemy {
  readonly id = nextId++;
  readonly k = new Kinematics();
  readonly rig: Rig;
  hp: number;
  readonly maxHp: number;
  armor: number;
  readonly maxArmor: number;
  stun = 0;
  posture = 0;
  state: EnemyState = 'approach';
  stateT = 0;
  hasToken = false;
  shieldUp: boolean;
  dead = false;
  removed = false;
  surface: Surface | null = null;
  onTower = false;
  towerPos: THREE.Vector3 | null = null;
  ragdoll: PhysObject | null = null;
  ragdollT = 0;
  settleT = 0;
  readonly knockV = new THREE.Vector3();
  thrown = 0; // Restzeit, in der ein Tod dem Kraftgriff gutgeschrieben wird
  lastKind: HitKind = 'sword';
  /** Ursache für Umgebungs-Kills */
  envHit = 0;
  strandedT = 0;
  noPathT = 0;
  fleeT = 0;
  fled = false;
  private attackVariant = 0;
  private attackDidHit = false;
  private shotsLeft = 0;
  private shotT = 0;
  private cooldown = 1 + Math.random() * 1.5;
  private strafeDir = Math.random() < 0.5 ? -1 : 1;
  private retarget = 0;
  private dropRope: RopeMesh | null = null;
  private ticks = 0;
  private time = Math.random() * 10;
  isBoss = false;

  constructor(
    protected readonly g: Game,
    readonly type: EnemyType,
    spawn: THREE.Vector3,
    opts: { drop?: boolean; tower?: THREE.Vector3; style?: RigStyle; hp?: number } = {},
  ) {
    const def = type === 'boss' ? null : DEFS[type];
    this.rig = new Rig(opts.style ?? def!.style);
    this.hp = this.maxHp = opts.hp ?? def!.hp;
    this.armor = this.maxArmor = def?.armor ?? 0;
    this.shieldUp = !!this.rig.shield;
    this.k.pos.copy(spawn);
    this.k.snapshot();
    this.k.radius = 0.45 * this.rig.style.scale;
    if (opts.tower) {
      this.onTower = true;
      this.towerPos = opts.tower.clone();
      this.k.pos.copy(opts.tower);
    }
    if (opts.drop) {
      this.state = 'drop';
      this.k.pos.y = 28;
      this.k.grounded = false;
      this.k.vy = -8;
      this.dropRope = new RopeMesh(g.gfx.scene, 0.04);
    }
    this.k.snapshot();
    g.gfx.scene.add(this.rig.root);
    this.rig.root.position.copy(this.k.pos);
  }

  get speed(): number {
    return DEFS[this.type as Exclude<EnemyType, 'boss'>]?.speed ?? 4;
  }
  get points(): number {
    return DEFS[this.type as Exclude<EnemyType, 'boss'>]?.points ?? 2000;
  }
  get pos(): THREE.Vector3 {
    return this.k.pos;
  }
  get alive(): boolean {
    return !this.dead;
  }
  /** Kann aktuell vom Spieler angegriffen/anvisiert werden? */
  get targetable(): boolean {
    return !this.dead && this.state !== 'drop' && !this.removed;
  }
  get hitHeight(): number {
    return 1.1 * this.rig.style.scale;
  }
  chest(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.k.pos).add(new THREE.Vector3(0, this.hitHeight, 0));
  }
  get isRagdoll(): boolean {
    return !!this.ragdoll;
  }

  // =============================================================================== Ziel-/Wegfindung
  private surfaceId(s: Surface | null): number {
    return !s ? -1 : s.kind === 'core' ? 0 : s.kind === 'bridge' ? 1 + s.k : 5 + s.k;
  }
  /** Nächster Wegpunkt zum Ziel über das Brückennetz; null = kein Weg. */
  protected waypointTo(tx: number, tz: number): { x: number; z: number } | null {
    const arena = this.g.arena;
    const from = this.surface;
    const to = arena.surfaceAt(tx, tz, 0.0);
    if (!from) return null;
    if (!to || this.surfaceId(from) === this.surfaceId(to)) return { x: tx, z: tz };
    const edge = (k: number, end: 0 | 1): { x: number; z: number } => {
      const a = bridgeAngle(k);
      const d = end === 0 ? BRIDGE_START + 0.4 : BRIDGE_END - 0.4;
      return { x: Math.cos(a) * d, z: Math.sin(a) * d };
    };
    if (from.kind === 'core') {
      const k = to.kind === 'core' ? -1 : to.k;
      if (k < 0 || !arena.bridges[k].intact || (to.kind === 'sat' && !arena.satAlive[k])) return null;
      return edge(k, 0);
    }
    if (from.kind === 'bridge') {
      const k = from.k;
      if (to.kind === 'sat' && to.k === k) return edge(k, 1);
      return edge(k, 0);
    }
    // Satellit: nur über die zugehörige Brücke
    if (!arena.bridges[from.k].intact) return null;
    return edge(from.k, 1);
  }

  /** Bewegung in Richtung (wx,wz) mit Geschwindigkeit; hält auf Brücken die Mittellinie. */
  protected steer(wx: number, wz: number, speed: number, dt: number): void {
    const len = Math.hypot(wx, wz);
    if (len < 1e-4) return;
    let vx = (wx / len) * speed,
      vz = (wz / len) * speed;
    // Separation von anderen Gegnern
    for (const o of this.g.enemies) {
      if (o === this || o.dead || o.isRagdoll) continue;
      const dx = this.k.pos.x - o.k.pos.x,
        dz = this.k.pos.z - o.k.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.4 && d > 1e-3) {
        vx += (dx / d) * (1.4 - d) * 4;
        vz += (dz / d) * (1.4 - d) * 4;
      }
    }
    if (this.surface?.kind === 'bridge') {
      const b = this.g.arena.bridges[this.surface.k];
      const across = this.k.pos.x * b.across.x + this.k.pos.z * b.across.z;
      vx -= b.across.x * across * 3;
      vz -= b.across.z * across * 3;
    }
    this.k.move(vx * dt, vz * dt, this.g.arena, false);
  }

  // ======================================================================================== Update
  update(dt: number): void {
    const g = this.g;
    this.k.snapshot();
    this.time += dt;
    this.stateT += dt;
    this.ticks++;
    if (this.envHit > 0) this.envHit -= dt;
    if (this.thrown > 0) this.thrown -= dt;
    if (this.removed) return;

    if (this.state === 'ragdoll') {
      this.updateRagdoll(dt);
      return;
    }
    if (this.dead) {
      this.updateDying(dt);
      return;
    }
    if (!this.onTower && this.k.grounded) this.surface = g.arena.surfaceAt(this.k.pos.x, this.k.pos.z);
    // Boden unter den Füßen weg → in den Abgrund (Brücke/Satellit eingestürzt)
    if (!this.onTower && this.k.grounded && !this.surface && this.state !== 'held' && this.state !== 'drop') {
      this.envHit = 6;
      this.toRagdoll(new THREE.Vector3(this.knockV.x, -1, this.knockV.z));
      return;
    }
    switch (this.state) {
      case 'drop':
        this.updateDrop(dt);
        break;
      case 'held':
        this.pose('held', 0, dt);
        return;
      case 'stagger':
        this.k.move(this.knockV.x * dt, this.knockV.z * dt, g.arena, false);
        this.knockV.multiplyScalar(Math.exp(-7 * dt));
        if (this.stateT > 0.45) this.enter('approach');
        this.pose('stagger', clamp(this.stateT / 0.45, 0, 1), dt);
        return;
      case 'stunned':
        if (this.stateT > 3.5) {
          this.enter('approach');
          this.stun = 0;
        }
        this.pose('stagger', 0.5 + Math.sin(this.time * 14) * 0.1, dt);
        if (Math.random() < 0.2) g.fx.sparks(this.chest(), 1, [0.6, 1.6, 4], 3);
        return;
      case 'getup':
        if (this.stateT > 0.8) this.enter('approach');
        this.pose('kneel', 0, dt);
        return;
      default:
        break;
    }
    this.vertical(dt);
    if (this.k.grounded) this.think(dt);
    this.animate(dt);
  }

  protected vertical(dt: number): void {
    const landed = this.k.vertical(dt, this.g.arena);
    if (landed) {
      this.g.fx.dust(this.k.pos, 10, 2.5);
      this.g.audio.thud(0.5);
    }
    if (this.onTower) {
      this.k.pos.y = this.towerPos!.y;
      this.k.grounded = true;
      this.k.vy = 0;
    }
  }

  private updateDrop(dt: number): void {
    const k = this.k;
    k.vy = Math.max(k.vy - 12 * dt, -16);
    k.pos.y += k.vy * dt;
    if (this.dropRope)
      this.dropRope.set(
        new THREE.Vector3(k.pos.x, 60, k.pos.z),
        new THREE.Vector3(k.pos.x, k.pos.y + 1.6, k.pos.z),
      );
    if (k.pos.y <= 0) {
      k.pos.y = 0;
      k.vy = 0;
      k.grounded = true;
      this.surface = this.g.arena.surfaceAt(k.pos.x, k.pos.z);
      this.g.fx.dust(k.pos, 16, 3);
      this.g.audio.thud(0.7);
      this.dropRope?.mesh.parent?.remove(this.dropRope.mesh);
      this.dropRope = null;
      this.enter(this.type === 'pistol' || this.type === 'shooter' ? 'cooldown' : 'approach');
    }
    this.pose('fall', 0, dt);
  }

  enter(s: EnemyState): void {
    this.state = s;
    this.stateT = 0;
    if (s !== 'windup' && s !== 'recover' && this.hasToken) this.releaseToken();
    if (s === 'windup') this.attackDidHit = false;
  }
  protected releaseToken(): void {
    this.hasToken = false;
    this.g.tokens.release(this.id);
  }

  private turn(angle: number, rate: number, dt: number): void {
    this.k.yaw = lerpAngle(this.k.yaw, angle, clamp(rate * dt, 0, 1));
  }

  // ----------------------------------------------------------------------------------------- KI
  protected think(dt: number): void {
    const g = this.g;
    const P = g.player;
    const dx = P.k.pos.x - this.k.pos.x,
      dz = P.k.pos.z - this.k.pos.z;
    const dist = Math.hypot(dx, dz);
    const toP = Math.atan2(dx, dz);
    this.retarget -= dt;

    // Panik: Späher fliehen bei hohem Gruppenverlust
    if (
      this.type === 'scout' &&
      !this.fled &&
      g.waves.panic() &&
      this.hp < this.maxHp * 0.75 &&
      this.state === 'approach'
    ) {
      this.fled = true;
      this.fleeT = 3.2;
      this.enter('flee');
    }

    switch (this.state) {
      case 'flee': {
        this.fleeT -= dt;
        this.turn(toP + Math.PI, 8, dt);
        this.steer(-dx, -dz, this.speed * 1.1, dt);
        if (this.fleeT <= 0) this.enter('approach');
        break;
      }
      case 'approach':
      case 'cooldown':
      case 'aim':
        if (this.type === 'pistol' || this.type === 'shooter') this.ranged(dt, dx, dz, dist, toP);
        else this.melee(dt, dx, dz, dist, toP);
        break;
      case 'windup':
        this.attackUpdate(dt, toP, dist);
        break;
      case 'recover':
        this.turn(toP, 3, dt);
        if (this.stateT > (this.type === 'breaker' ? 0.8 : 0.5)) this.enter('approach');
        break;
      case 'stranded': {
        this.turn(toP, 5, dt);
        if (this.type === 'pistol') this.ranged(dt, dx, dz, dist, toP);
        this.strandedT += dt;
        if (this.strandedT > 5 && !this.g.arena.surfaceAt(P.k.pos.x, P.k.pos.z)) this.strandedT = 0;
        if (this.waypointTo(P.k.pos.x, P.k.pos.z)) this.enter('approach');
        else if (this.strandedT > 6) this.g.waves.rescue(this);
        break;
      }
      default:
        break;
    }
  }

  private melee(dt: number, dx: number, dz: number, dist: number, toP: number): void {
    const g = this.g;
    const reach = this.type === 'breaker' ? 2.6 : this.type === 'shield' ? 2.1 : 1.9;
    const wp = this.waypointTo(g.player.k.pos.x, g.player.k.pos.z);
    if (!wp) {
      this.enter('stranded');
      return;
    }
    const direct = Math.hypot(wp.x - g.player.k.pos.x, wp.z - g.player.k.pos.z) < 0.1;
    if (!direct) {
      // Weg über Brücke
      const wx = wp.x - this.k.pos.x,
        wz = wp.z - this.k.pos.z;
      this.turn(Math.atan2(wx, wz), 8, dt);
      this.steer(wx, wz, this.speed, dt);
      return;
    }
    this.turn(toP, this.type === 'breaker' ? 4 : 7, dt);
    const engage = this.type === 'breaker' ? 7 : 6;
    if (dist > reach * 0.85) {
      // Näherung; ab Engage-Distanz erst Token holen, sonst umkreisen
      if (dist < engage && !this.hasToken && !g.tokens.tryAcquire(this.id)) {
        const tang = new THREE.Vector3(-dz, 0, dx).normalize().multiplyScalar(this.strafeDir);
        const radial = (dist - 4.2) * 0.8;
        this.steer(
          tang.x * 3 + (dx / dist) * radial,
          tang.z * 3 + (dz / dist) * radial,
          this.speed * 0.7,
          dt,
        );
        if (this.ticks % 180 === 0) this.strafeDir *= -1;
        return;
      }
      if (dist < engage) this.hasToken = true;
      this.steer(dx, dz, this.speed, dt);
    } else if (this.hasToken || g.tokens.tryAcquire(this.id)) {
      this.hasToken = true;
      this.attackVariant = (this.attackVariant + 1) % 2;
      this.enter('windup');
      g.audio.telegraph(this.type === 'breaker' ? 0.7 : 0.4);
    } else {
      this.steer(-dx, -dz, this.speed * 0.5, dt);
    }
  }

  private attackCfg(): {
    dur: number;
    hitAt: number;
    pose: ActionPose;
    range: number;
    dmg: number;
    knock: number;
    stomp?: boolean;
  } {
    switch (this.type) {
      case 'shield':
        return { dur: 1.15, hitAt: 0.5, pose: 'bash', range: 2.5, dmg: 13, knock: 7 };
      case 'breaker':
        return this.attackVariant === 0
          ? { dur: 1.7, hitAt: 0.6, pose: 'stomp', range: 4.6, dmg: 22, knock: 9, stomp: true }
          : { dur: 1.3, hitAt: 0.55, pose: 'heavy', range: 3.1, dmg: 18, knock: 8 };
      default:
        return {
          dur: 0.85,
          hitAt: 0.5,
          pose: this.attackVariant ? 'light1' : 'light0',
          range: 2.3,
          dmg: 8,
          knock: 3,
        };
    }
  }

  private attackUpdate(dt: number, toP: number, dist: number): void {
    const cfg = this.attackCfg();
    const t = this.stateT / cfg.dur;
    if (t < cfg.hitAt - 0.1) this.turn(toP, 6, dt);
    if (t >= cfg.hitAt && !this.attackDidHit) {
      this.attackDidHit = true;
      this.g.audio.swing(false);
      const P = this.g.player;
      const dir = new THREE.Vector3(P.k.pos.x - this.k.pos.x, 0, P.k.pos.z - this.k.pos.z).normalize();
      if (cfg.stomp) {
        this.g.fx.dust(this.k.pos, 30, 5);
        this.g.gfx.addShake(0.5);
        this.g.audio.thud(1);
        this.g.arena.damageRails(this.k.pos.x, this.k.pos.z, 4.5, 25);
        this.g.damageBridgesNear(this.k.pos, 6, 14);
        if (dist < cfg.range && Math.abs(P.k.pos.y - this.k.pos.y) < 1.5)
          P.hurt(cfg.dmg, this.k.pos, { knock: cfg.knock, unblockable: true, kind: 'stomp' });
      } else {
        const faceDiff = Math.abs(angleDiff(this.k.yaw, toP));
        if (dist < cfg.range && faceDiff < 1.15)
          P.hurt(cfg.dmg, this.k.pos, { knock: cfg.knock, kind: 'melee', attacker: this });
      }
      void dir;
    }
    if (t >= 1) this.enter('recover');
  }

  private ranged(dt: number, dx: number, dz: number, dist: number, toP: number): void {
    const g = this.g;
    this.turn(toP, 7, dt);
    if (this.state === 'approach' || this.state === 'cooldown') {
      if (!this.onTower) {
        const wp = this.waypointTo(g.player.k.pos.x, g.player.k.pos.z);
        if (!wp) {
          // Keine Verbindung: stehen bleiben und weiter schießen; nach 8 s per Rettung zurückholen
          this.cooldown -= dt;
          this.noPathT += dt;
          if (this.noPathT > 8) {
            this.noPathT = 0;
            this.strandedT = 0;
            this.enter('stranded');
            return;
          }
        } else if (Math.hypot(wp.x - g.player.k.pos.x, wp.z - g.player.k.pos.z) > 0.1) {
          this.noPathT = 0;
          this.steer(wp.x - this.k.pos.x, wp.z - this.k.pos.z, this.speed, dt);
          return;
        } else {
          const want = 9;
          if (dist > want + 2) this.steer(dx, dz, this.speed, dt);
          else if (dist < want - 3) this.steer(-dx, -dz, this.speed * 0.8, dt);
          else {
            const tang = new THREE.Vector3(-dz, 0, dx).normalize().multiplyScalar(this.strafeDir);
            this.steer(tang.x, tang.z, this.speed * 0.6, dt);
            if (this.ticks % 150 === 0) this.strafeDir *= -1;
          }
        }
      }
      this.cooldown -= dt;
      if (this.cooldown <= 0 && dist < 26 && g.waves.shooterSlot(this)) {
        this.state = 'aim';
        this.stateT = 0;
        this.shotsLeft = this.type === 'shooter' ? 3 : 1;
      }
    } else if (this.state === 'aim') {
      const aimT = this.type === 'shooter' ? 0.75 : 0.55;
      if (this.stateT < 0.05) g.audio.telegraph(0.3);
      // Telegraph: Mündungsglühen
      if (this.stateT > aimT * 0.5 && Math.random() < 0.5) {
        const m = new THREE.Vector3();
        this.rig.muzzleWorld(m);
        g.fx.sparks(m, 1, [4, 0.5, 0.3], 1.5);
      }
      if (this.stateT >= aimT) {
        this.shotT -= dt;
        if (this.shotT <= 0 && this.shotsLeft > 0) {
          this.fire();
          this.shotsLeft--;
          this.shotT = 0.17;
        }
        if (this.shotsLeft <= 0 && this.shotT <= 0.01) {
          this.cooldown = this.type === 'shooter' ? 2.4 + Math.random() : 1.8 + Math.random() * 1.2;
          this.enter('cooldown');
          g.waves.shooterDone(this);
        }
      }
    }
  }

  private fire(): void {
    const m = new THREE.Vector3();
    this.rig.muzzleWorld(m);
    const target = this.g.player.chest();
    const err = this.type === 'shooter' ? 0.9 : 1.4;
    target.x += (Math.random() - 0.5) * err;
    target.y += (Math.random() - 0.5) * err * 0.6;
    target.z += (Math.random() - 0.5) * err;
    this.g.projectiles.fire(m, target, 22, 7, 'enemy');
    this.g.audio.shot();
    this.g.fx.sparks(m, 4, [4, 1.2, 0.5], 4);
  }

  private animate(dt: number): void {
    let action: ActionPose = 'none';
    let t = 0;
    switch (this.state) {
      case 'windup': {
        const cfg = this.attackCfg();
        action = cfg.pose;
        t = this.stateT / cfg.dur;
        break;
      }
      case 'aim':
        action = 'shoot';
        break;
      case 'cooldown':
        action = this.type === 'pistol' || this.type === 'shooter' ? 'none' : 'none';
        break;
      case 'drop':
        action = 'fall';
        break;
      default:
        break;
    }
    const sp =
      this.state === 'approach' || this.state === 'flee'
        ? 1
        : this.state === 'cooldown' && !this.onTower
          ? 0.6
          : 0;
    this.pose(action, t, dt, sp);
  }

  protected pose(action: ActionPose, t: number, dt: number, speedOverride?: number): void {
    const moveSpeed = speedOverride ?? 0;
    this.rig.pose({ speed: moveSpeed, action, t, dt, time: this.time });
  }

  // ===================================================================================== Schaden
  takeHit(h: HitInfo): HitResult {
    if (this.dead && !this.ragdoll) return { landed: false, blocked: false, killed: false };
    const g = this.g;
    // Schild blockt frontal
    if (this.shieldUp && !h.ignoreShield && ['sword', 'heavy', 'force', 'bolt'].includes(h.kind)) {
      const toAttacker = Math.atan2(-h.dir.x, -h.dir.z);
      if (Math.abs(angleDiff(this.k.yaw, toAttacker)) < 1.15) {
        g.fx.sparks(this.chest().addScaledVector(h.dir, -0.4), 10, [1.2, 3, 4], 6);
        g.audio.clang();
        g.gfx.addShake(0.12);
        this.knockV.copy(h.dir).multiplyScalar(h.kind === 'force' ? h.knock * 0.4 : 2);
        if (h.kind === 'heavy' || h.kind === 'force') {
          this.state = 'stagger';
          this.stateT = 0;
          this.releaseToken();
        }
        return { landed: false, blocked: true, killed: false };
      }
    }
    let dmg = h.dmg;
    this.lastKind = h.kind;
    if (this.armor > 0) {
      const absorb = h.kind === 'lightning' ? 2.6 : h.kind === 'prop' || h.kind === 'throw' ? 1.2 : 0.55;
      this.armor -= dmg * absorb;
      dmg *= 0.12;
      if (this.armor <= 0) {
        this.armor = 0;
        if (this.rig.armor) this.rig.armor.visible = false;
        g.fx.sparks(this.chest(), 40, [3, 2.2, 1.0], 9);
        g.fx.splinters(this.chest(), 14, 8);
        g.gfx.addShake(0.4);
        g.audio.boom(0.6);
        g.ui.hint('Rüstung gebrochen!', 1400);
      }
    }
    if (this.stunned) dmg *= 1.5;
    this.hp -= dmg;
    this.rig.flash(0.9);
    if (h.stun) {
      this.stun = Math.min(100, this.stun + h.stun);
      if (this.stun >= 100 && !this.dead) {
        this.stun = 0;
        this.enter('stunned');
        this.releaseToken();
      }
    }
    if (h.posture) this.posture = Math.max(0, this.posture + h.posture);
    const heavyArmored = this.armor > 0;
    if (this.hp <= 0 && !this.dead) {
      this.die(h);
      return { landed: true, blocked: false, killed: true };
    }
    if (this.state !== 'stunned') {
      if ((h.ragdoll || h.knock > 11) && !heavyArmored && this.state !== 'held') {
        this.toRagdoll(
          h.dir
            .clone()
            .multiplyScalar(h.knock)
            .setY(h.up ?? 4),
        );
      } else if (h.kind !== 'lightning' && this.state !== 'held') {
        const lightHit = h.kind === 'sword' && this.rig.style.scale > 1.2;
        if (!lightHit) {
          this.knockV.copy(h.dir).multiplyScalar(h.knock * (heavyArmored ? 0.3 : 1));
          this.enter('stagger');
        }
      }
    }
    return { landed: true, blocked: false, killed: false };
  }
  get stunned(): boolean {
    return this.state === 'stunned';
  }

  onParried(): void {
    if (this.dead || this.ragdoll) return;
    this.knockV.set(0, 0, 0);
    this.enter('stagger');
    this.stateT = -0.4; // länger benommen
    this.releaseToken();
  }

  protected die(h: HitInfo): void {
    if (this.dead) return;
    this.dead = true;
    this.hp = 0;
    this.releaseToken();
    const how: 'sword' | 'force' | 'env' | 'abyss' =
      this.envHit > 0 || h.kind === 'prop' || h.kind === 'env' || h.kind === 'throw' || this.thrown > 0
        ? 'env'
        : h.kind === 'force' || h.kind === 'lightning'
          ? 'force'
          : 'sword';
    this.g.onEnemyKilled(this, how);
    if (!this.ragdoll)
      this.toRagdoll(
        h.dir
          .clone()
          .multiplyScalar(Math.max(4, h.knock))
          .setY(Math.max(3, h.up ?? 3)),
      );
  }

  // ===================================================================================== Ragdoll
  toRagdoll(vel: THREE.Vector3): void {
    if (this.ragdoll) return;
    const g = this.g;
    this.releaseToken();
    this.state = 'ragdoll';
    this.stateT = 0;
    this.settleT = 0;
    this.onTower = false;
    const R = g.phys.R;
    const sc = this.rig.style.scale;
    const hipY = 0.95 * sc;
    const pos = this.k.pos.clone().add(new THREE.Vector3(0, hipY, 0));
    this.rig.ragdoll = true;
    const desc = R.ColliderDesc.capsule(0.32 * sc, 0.33 * sc);
    const mass = 60 * sc * sc;
    const o = g.phys.addDynamic(
      desc,
      pos,
      this.rig.root,
      'ragdoll',
      mass,
      G.RAGDOLL,
      G.WORLD | G.PROP | G.PLANK | G.DEBRIS | G.RAGDOLL,
      { linDamp: 0.05, angDamp: 0.6 },
    );
    this.ragdoll = o;
    o.owner = this;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, this.k.yaw, 0));
    o.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    o.prevQuat.copy(q);
    o.quat.copy(q);
    o.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    o.body.setAngvel(
      { x: (Math.random() - 0.5) * 8, y: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 8 },
      true,
    );
  }

  /** Von außen gesetzt (z. B. Kraftgriff-Wurf): Ragdoll mit Geschwindigkeit. */
  fling(vel: THREE.Vector3, byForce: boolean): void {
    if (byForce) this.thrown = 4;
    if (this.ragdoll) this.ragdoll.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    else this.toRagdoll(vel);
  }

  private updateRagdoll(dt: number): void {
    const o = this.ragdoll;
    if (!o) return;
    this.ragdollT += dt;
    const v = o.body.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    const g = this.g;
    // Ragdoll liegt "hüfthoch" – Füße = pos.y - hipY
    this.k.pos.set(o.pos.x, o.pos.y - 0.95 * this.rig.style.scale, o.pos.z);
    this.k.prev.copy(this.k.pos);
    this.pose('flail', 0, dt);
    if (this.dead) {
      this.rig.pose({ speed: 0, action: speed > 3 ? 'flail' : 'dead', t: 1, dt, time: this.time });
    }
    // Schlagwirkung auf Geländer
    if (speed > 8) {
      if (g.arena.damageRails(o.pos.x, o.pos.z, 1.2, speed * 2.2)) g.audio.crumble();
    }
    const over = g.arena.surfaceAt(o.pos.x, o.pos.z);
    // Abgrund
    if (o.pos.y < -14) {
      this.fellOff();
      return;
    }
    if (this.dead) {
      if (this.ragdollT > 3.2) this.remove();
      return;
    }
    // Aufstehen, wenn zur Ruhe gekommen und über einer Fläche
    if (over && o.pos.y < 1.6 && speed < 2.4) this.settleT += dt;
    else this.settleT = 0;
    if (this.settleT > 0.7 || (this.ragdollT > 5 && over && o.pos.y < 2)) this.recover();
  }

  private recover(): void {
    const o = this.ragdoll!;
    this.k.pos.set(o.pos.x, 0, o.pos.z);
    this.k.prev.copy(this.k.pos);
    this.k.grounded = true;
    this.k.vy = 0;
    this.surface = this.g.arena.surfaceAt(this.k.pos.x, this.k.pos.z);
    this.dropPhysics();
    this.rig.root.quaternion.identity();
    this.enter('getup');
    this.stateT = 0;
  }

  private dropPhysics(): void {
    if (this.ragdoll) this.g.phys.remove(this.ragdoll);
    this.ragdoll = null;
    this.rig.ragdoll = false;
    this.rig.root.quaternion.identity();
  }

  private fellOff(): void {
    if (!this.dead) {
      this.hp = 0;
      this.dead = true;
      this.g.onEnemyKilled(this, 'abyss');
    }
    this.remove();
  }

  private updateDying(dt: number): void {
    this.pose('dead', 1, dt);
  }

  remove(): void {
    if (this.removed) return;
    this.removed = true;
    this.releaseToken();
    if (this.ragdoll) this.g.phys.remove(this.ragdoll);
    this.ragdoll = null;
    this.dropRope?.mesh.parent?.remove(this.dropRope.mesh);
    this.g.gfx.scene.remove(this.rig.root);
    this.rig.dispose();
  }

  /** Kraftgriff: Gegner wird von Spieler positioniert. */
  setHeld(held: boolean): void {
    if (held) {
      if (this.ragdoll) this.dropPhysics();
      this.onTower = false;
      this.state = 'held';
      this.releaseToken();
      this.k.grounded = false;
      this.k.vy = 0;
      if (this.shieldUp) this.tearShield();
    }
  }
  get isHeld(): boolean {
    return this.state === 'held';
  }
  tearShield(): void {
    if (!this.shieldUp || !this.rig.shield) return;
    this.shieldUp = false;
    this.rig.shield.visible = false;
    const wp = new THREE.Vector3();
    this.rig.shield.getWorldPosition(wp);
    const p = this.g.props.spawn(
      'shield',
      wp,
      new THREE.Vector3(0, 3, 0).addScaledVector(
        new THREE.Vector3(Math.sin(this.k.yaw), 0, Math.cos(this.k.yaw)),
        8,
      ),
    );
    p.hot = 1.5;
    this.g.fx.sparks(wp, 24, [1.2, 3, 4], 8);
    this.g.audio.clang();
    this.g.ui.hint('Schild weggerissen!', 1200);
  }

  // Rendering --------------------------------------------------------------------------------
  renderSync(alpha: number): void {
    if (this.removed) return;
    if (this.ragdoll) return; // Physik interpoliert selbst
    const k = this.k;
    this.rig.root.position.lerpVectors(k.prev, k.pos, alpha);
    this.rig.root.rotation.set(0, lerpAngle(k.prevYaw, k.yaw, alpha), 0);
    const dying = this.dead;
    this.rig.root.visible = !dying || true;
  }

  faceToward(x: number, z: number): void {
    this.k.yaw = yawFromDir(x - this.k.pos.x, z - this.k.pos.z);
  }
}
