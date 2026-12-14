import * as THREE from 'three';
import type { Game } from '../game';
import { Rig, type ActionPose, type RigStyle } from './rig';
import { Kinematics } from './actor';
import { angleDiff, clamp, lerpAngle } from '../core/math';
import { ForceMeter } from '../core/forcemeter';
import type { ActionKind } from '../core/combo';
import { SwordTrail } from '../render/effects';
import type { Enemy } from './enemy';
import { ForceAbilities } from './abilities';

export const PLAYER_STYLE: RigStyle = {
  name: 'player',
  skin: 0xd2a47c,
  cloth: 0x6b5a45,
  armor: 0x3c3226,
  accent: 0xcdb072,
  scale: 1,
  bulk: 1,
  weapon: 'saber',
  bladeColor: [0.35, 1.5, 5.0],
};

type PState = 'free' | 'attack' | 'roll' | 'hurt' | 'dead' | 'cine';

interface AtkCfg {
  dur: number;
  hitAt: number;
  dmg: number;
  reach: number;
  arc: number;
  knock: number;
  lunge: number;
  ragdoll: boolean;
  posture: number;
  pose: ActionPose;
  heavy: boolean;
  stun: number;
}
const LIGHT: AtkCfg[] = [
  {
    dur: 0.46,
    hitAt: 0.42,
    dmg: 12,
    reach: 2.7,
    arc: 1.25,
    knock: 5,
    lunge: 2.2,
    ragdoll: false,
    posture: 5,
    pose: 'light0',
    heavy: false,
    stun: 6,
  },
  {
    dur: 0.46,
    hitAt: 0.42,
    dmg: 12,
    reach: 2.7,
    arc: 1.25,
    knock: 5,
    lunge: 2.2,
    ragdoll: false,
    posture: 5,
    pose: 'light1',
    heavy: false,
    stun: 6,
  },
  {
    dur: 0.64,
    hitAt: 0.5,
    dmg: 20,
    reach: 3.0,
    arc: 1.4,
    knock: 13,
    lunge: 2.8,
    ragdoll: true,
    posture: 9,
    pose: 'light2',
    heavy: false,
    stun: 10,
  },
];
const HEAVY: AtkCfg = {
  dur: 0.82,
  hitAt: 0.56,
  dmg: 34,
  reach: 3.2,
  arc: 1.7,
  knock: 12,
  lunge: 2.4,
  ragdoll: true,
  posture: 18,
  pose: 'heavy',
  heavy: true,
  stun: 22,
};

export class Player {
  readonly k = new Kinematics();
  readonly rig = new Rig(PLAYER_STYLE);
  readonly force = new ForceMeter(100, 4);
  readonly abilities: ForceAbilities;
  readonly trail: SwordTrail;
  readonly light: THREE.PointLight;
  hp = 100;
  readonly maxHp = 100;
  stamina = 100;
  state: PState = 'free';
  stateT = 0;
  invuln = 0;
  blocking = false;
  blockT = 99;
  private staminaDelay = 0;
  private atk: {
    cfg: AtkCfg;
    t: number;
    did: boolean;
    queued: 'light' | 'heavy' | null;
    idx: number;
    heavy: boolean;
  } | null = null;
  private comboIdx = 0;
  private comboWindow = 0;
  private rollDir = new THREE.Vector3();
  readonly kv = new THREE.Vector3();
  private doubleUsed = false;
  private time = 0;
  private airT = 0;
  damageTaken = 0;
  combatTimer = 0;
  /** Pose-Override (z. B. Boss-Griff, Finisher) */
  overridePose: ActionPose | null = null;
  heldByBoss = false;
  speedMul = 1;

  constructor(private readonly g: Game) {
    this.abilities = new ForceAbilities(g, this);
    g.gfx.scene.add(this.rig.root);
    this.trail = new SwordTrail(g.gfx.scene, new THREE.Color(0.35, 1.5, 5));
    this.light = new THREE.PointLight(0x66aaff, 6, 9, 2);
    this.rig.root.add(this.light);
    this.light.position.set(0, 1.4, 0.5);
    this.k.radius = 0.42;
  }

  get pos(): THREE.Vector3 {
    return this.k.pos;
  }
  get dead(): boolean {
    return this.state === 'dead';
  }
  get rolling(): boolean {
    return this.state === 'roll';
  }
  get facing(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.k.yaw), 0, Math.cos(this.k.yaw));
  }
  chest(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.k.pos).add(new THREE.Vector3(0, 1.15, 0));
  }
  get attacking(): boolean {
    return this.state === 'attack';
  }
  register(kind: ActionKind): void {
    this.g.registerAction(kind);
  }

  reset(): void {
    this.hp = this.maxHp;
    this.stamina = 100;
    this.force.value = 100;
    this.state = 'free';
    this.k.pos.set(0, 0, 4);
    this.k.yaw = Math.PI;
    this.k.grounded = true;
    this.k.vy = 0;
    this.kv.set(0, 0, 0);
    this.invuln = 0;
    this.damageTaken = 0;
    this.atk = null;
    this.rig.root.visible = true;
    this.abilities.cancel();
    this.k.snapshot();
  }

  // ==================================================================================== Update
  update(dt: number): void {
    const g = this.g;
    const inp = g.input;
    this.k.snapshot();
    this.time += dt;
    this.stateT += dt;
    if (this.invuln > 0) this.invuln -= dt;
    this.combatTimer = Math.max(0, this.combatTimer - dt);
    this.comboWindow = Math.max(0, this.comboWindow - dt);
    if (this.comboWindow === 0 && this.state !== 'attack') this.comboIdx = 0;
    this.blockT += dt;

    if (this.state === 'dead') {
      this.rig.pose({ speed: 0, action: 'dead', t: clamp(this.stateT, 0, 1), dt, time: this.time });
      return;
    }
    this.force.update(dt);
    this.staminaDelay -= dt;
    if (this.staminaDelay <= 0) this.stamina = Math.min(100, this.stamina + 28 * dt);

    const rush = g.combo.inRush;
    if (rush) this.force.gain(10 * dt);

    // Absturz / Respawn
    if (!this.k.grounded && this.k.pos.y < -14) {
      g.onPlayerFell();
      return;
    }

    // Eingabe → Bewegungswunsch relativ zur Kamera
    const yaw = g.camera.yaw;
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const wish = new THREE.Vector3().addScaledVector(f, inp.move.y).addScaledVector(r, inp.move.x);
    const wishLen = Math.min(1, wish.length());
    if (wishLen > 0) wish.normalize();

    if (this.state === 'cine') {
      this.k.vertical(dt, g.arena);
      this.pose(this.overridePose ?? 'none', 0, dt, 0);
      return;
    }

    this.abilities.update(dt, wish);

    // Zustände
    switch (this.state) {
      case 'free':
        this.updateFree(dt, wish, wishLen);
        break;
      case 'attack':
        this.updateAttack(dt, wish);
        break;
      case 'roll':
        this.updateRoll(dt);
        break;
      case 'hurt':
        this.k.move(this.kv.x * dt, this.kv.z * dt, g.arena, true);
        this.kv.multiplyScalar(Math.exp(-8 * dt));
        if (this.stateT > 0.32) this.enter('free');
        break;
    }
    // Knockback-Restgeschwindigkeit (z. B. Boss-Kraftstoß) in allen aktiven Zuständen
    if (this.state !== 'hurt' && this.kv.lengthSq() > 0.01) {
      this.k.move(this.kv.x * dt, this.kv.z * dt, g.arena, true);
      this.kv.multiplyScalar(Math.exp(-6 * dt));
    }
    const landed = this.k.vertical(dt, g.arena);
    if (landed) {
      g.fx.dust(this.k.pos, 8, 2);
      g.audio.thud(0.4);
      this.doubleUsed = false;
    }
    if (this.k.grounded) {
      this.doubleUsed = false;
      this.airT = 0;
    } else this.airT += dt;

    // Sprung & Rolle (aus fast allen Zuständen)
    if (this.state === 'free' || this.state === 'attack') {
      if (
        inp.pressed('roll') &&
        this.k.grounded &&
        this.stamina >= 20 &&
        (this.state === 'free' || this.stateT > this.atk!.cfg.dur * this.atk!.cfg.hitAt)
      ) {
        this.startRoll(wish, wishLen);
      } else if (inp.pressed('jump') && this.state === 'free' && !this.abilities.busy) {
        this.jump();
      }
    }

    this.updatePose(dt, wishLen);
  }

  private enter(s: PState): void {
    this.state = s;
    this.stateT = 0;
  }

  private updateFree(dt: number, wish: THREE.Vector3, wishLen: number): void {
    const g = this.g;
    const inp = g.input;
    // Block
    const wantBlock = inp.isDown('block') && this.stamina > 3 && !this.abilities.busy;
    if (wantBlock && !this.blocking) this.blockT = 0;
    this.blocking = wantBlock;

    const slow = this.blocking ? 0.45 : this.abilities.moveSlow;
    const spd = 6.9 * slow * this.speedMul * (g.combo.inRush ? 1.2 : 1);
    if (wishLen > 0.01 && !this.heldByBoss) {
      this.k.move(wish.x * spd * wishLen * dt, wish.z * spd * wishLen * dt, g.arena, true);
    }
    // Ausrichtung: bei Fähigkeiten/Block zur Kamera, sonst in Laufrichtung
    if (this.abilities.facesCamera || this.blocking) {
      const aim = g.camera.aimYawFacing();
      this.k.yaw = lerpAngle(this.k.yaw, aim, clamp(16 * dt, 0, 1));
    } else if (wishLen > 0.1) {
      this.k.yaw = lerpAngle(this.k.yaw, Math.atan2(wish.x, wish.z), clamp(16 * dt, 0, 1));
    }
    // Angriffe
    if (!this.abilities.busy && !this.blocking) {
      if (inp.pressed('light')) this.startAttack('light', wish, wishLen);
      else if (inp.pressed('heavy')) this.startAttack('heavy', wish, wishLen);
    }
  }

  // ---------------------------------------------------------------------------------- Nahkampf
  private startAttack(kind: 'light' | 'heavy', wish: THREE.Vector3, wishLen: number): void {
    const g = this.g;
    let cfg: AtkCfg;
    let idx = 0;
    if (kind === 'light') {
      idx = this.comboWindow > 0 ? this.comboIdx : 0;
      cfg = LIGHT[idx % 3];
      this.comboIdx = (idx + 1) % 3;
    } else {
      cfg = HEAVY;
      this.comboIdx = 0;
    }
    // Soft-Lock: zum besten Ziel in Eingaberichtung/Blickrichtung drehen
    const dir = wishLen > 0.2 ? wish.clone() : this.facing;
    let best: Enemy | null = null,
      bestScore = 1e9;
    for (const e of g.enemies) {
      if (!e.targetable || e.isRagdoll) continue;
      const dx = e.k.pos.x - this.k.pos.x,
        dz = e.k.pos.z - this.k.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 6 || Math.abs(e.k.pos.y - this.k.pos.y) > 3) continue;
      const a = Math.abs(angleDiff(Math.atan2(dir.x, dir.z), Math.atan2(dx, dz)));
      if (a > 1.1) continue;
      const sc = a * 3 + d * 0.4;
      if (sc < bestScore) {
        bestScore = sc;
        best = e;
      }
    }
    if (best) this.k.yaw = Math.atan2(best.k.pos.x - this.k.pos.x, best.k.pos.z - this.k.pos.z);
    else if (wishLen > 0.2) this.k.yaw = Math.atan2(wish.x, wish.z);
    this.atk = { cfg, t: 0, did: false, queued: null, idx, heavy: kind === 'heavy' };
    this.enter('attack');
    this.combatTimer = 3;
    g.audio.swing(kind === 'heavy');
    g.bus.emit('swing', { heavy: kind === 'heavy' });
    this.lungeDist = best
      ? Math.min(
          cfg.lunge,
          Math.max(0, Math.hypot(best.k.pos.x - this.k.pos.x, best.k.pos.z - this.k.pos.z) - 1.3),
        )
      : cfg.lunge * 0.6;
  }
  private lungeDist = 0;

  private updateAttack(dt: number, wish: THREE.Vector3): void {
    const a = this.atk!;
    const g = this.g;
    a.t += dt;
    const k = a.t / a.cfg.dur;
    // Vorwärtsschritt während der Anlauf-/Schlagphase
    if (k < a.cfg.hitAt + 0.05) {
      const v = (this.lungeDist / (a.cfg.dur * a.cfg.hitAt)) * (1 - k / (a.cfg.hitAt + 0.05));
      this.k.move(Math.sin(this.k.yaw) * v * dt * 1.6, Math.cos(this.k.yaw) * v * dt * 1.6, g.arena, true);
    }
    // Puffern
    if (g.input.pressed('light')) a.queued = 'light';
    else if (g.input.pressed('heavy')) a.queued = 'heavy';
    if (!a.did && k >= a.cfg.hitAt) {
      a.did = true;
      this.strike(a.cfg);
    }
    if (k >= 1) {
      const q = a.queued;
      this.atk = null;
      if (q) {
        this.comboWindow = 0.4;
        this.enter('free');
        this.startAttack(q, wish, wish.lengthSq() > 0.04 ? 1 : 0);
      } else {
        this.comboWindow = 0.45;
        this.enter('free');
      }
    }
  }

  /** Trefferprüfung im Bogen vor dem Spieler. */
  private strike(cfg: AtkCfg): void {
    const g = this.g;
    const origin = this.k.pos;
    const yaw = this.k.yaw;
    let hits = 0;
    const rushMul = g.combo.inRush ? 1.5 : 1;
    for (const e of g.enemies) {
      if (!e.targetable || e.isHeld) continue;
      const dx = e.k.pos.x - origin.x,
        dz = e.k.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > cfg.reach + e.k.radius || Math.abs(e.k.pos.y - origin.y) > 2.4) continue;
      const a = Math.abs(angleDiff(yaw, Math.atan2(dx, dz)));
      if (a > cfg.arc) continue;
      const dir = new THREE.Vector3(dx, 0, dz).normalize();
      const res = e.takeHit({
        dmg: cfg.dmg * rushMul,
        dir,
        knock: cfg.knock,
        up: cfg.ragdoll ? 4 : 0,
        kind: cfg.heavy ? 'heavy' : 'sword',
        ragdoll: cfg.ragdoll && cfg.heavy,
        posture: cfg.posture,
        stun: cfg.stun,
        ignoreShield: this.behind(e, origin),
      });
      if (res.landed) {
        hits++;
        const p = e.chest();
        g.fx.sparks(p, cfg.heavy ? 18 : 10, [3.2, 2.0, 0.8], 7);
        g.bus.emit('hit', {
          x: p.x,
          y: p.y,
          z: p.z,
          power: cfg.heavy ? 1 : 0.5,
          kind: cfg.heavy ? 'heavy' : 'sword',
        });
      } else if (res.blocked) hits += 0;
    }
    // Requisiten wegschlagen
    for (const p of g.props.props) {
      if (p.grabbed || p.dead) continue;
      const dx = p.obj.pos.x - origin.x,
        dz = p.obj.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > cfg.reach + 0.6 || Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) > cfg.arc) continue;
      if (g.crane.isTethered(p)) continue;
      const m = Math.min(1, 40 / p.mass);
      p.obj.body.setLinvel(
        {
          x: (dx / (d || 1)) * 9 * m * (cfg.heavy ? 1.6 : 1),
          y: 3 * m,
          z: (dz / (d || 1)) * 9 * m * (cfg.heavy ? 1.6 : 1),
        },
        true,
      );
    }
    // Halteseile und Geländer
    const reachPt = new THREE.Vector3(
      origin.x + Math.sin(yaw) * cfg.reach * 0.7,
      0,
      origin.z + Math.cos(yaw) * cfg.reach * 0.7,
    );
    for (const { bridge, anchor } of g.arena.allAnchors()) {
      const ad = Math.hypot(anchor.pos.x - origin.x, anchor.pos.z - origin.z);
      if (
        ad > cfg.reach + 0.9 ||
        Math.abs(angleDiff(yaw, Math.atan2(anchor.pos.x - origin.x, anchor.pos.z - origin.z))) > cfg.arc + 0.2
      )
        continue;
      g.fx.splinters(anchor.pos, 6, 5);
      g.audio.hit(0.5);
      if (bridge.damageAnchor(anchor, cfg.heavy ? 30 : 15)) {
        hits++;
        g.onBridgeCut(bridge.index);
      }
    }
    if (g.arena.damageRails(reachPt.x, reachPt.z, 1.2, cfg.heavy ? 28 : 12)) g.audio.crumble();
    // Geschosse abwehren
    const toward = g.camera.aimDir();
    const defl = g.projectiles.deflect(this.chest().addScaledVector(this.facing, 1.2), cfg.reach, toward);
    if (defl) {
      g.audio.clang();
      this.register('sword');
    }
    if (hits > 0) {
      this.register(cfg.heavy ? 'heavy' : 'sword');
      this.force.gain(cfg.heavy ? 10 : 6);
      g.hitstop(cfg.heavy ? 0.09 : 0.05);
      g.gfx.addShake(cfg.heavy ? 0.5 : 0.22);
      g.audio.hit(cfg.heavy ? 1 : 0.6);
    }
  }
  private behind(e: Enemy, from: THREE.Vector3): boolean {
    const toMe = Math.atan2(from.x - e.k.pos.x, from.z - e.k.pos.z);
    return Math.abs(angleDiff(e.k.yaw, toMe)) > 1.9;
  }

  // ------------------------------------------------------------------------------ Rolle/Sprung
  private startRoll(wish: THREE.Vector3, wishLen: number): void {
    this.stamina -= 22;
    this.staminaDelay = 0.7;
    this.rollDir.copy(wishLen > 0.1 ? wish : this.facing);
    this.k.yaw = Math.atan2(this.rollDir.x, this.rollDir.z);
    this.atk = null;
    this.abilities.cancel();
    this.blocking = false;
    this.enter('roll');
    this.invuln = Math.max(this.invuln, 0.42);
    this.g.audio.roll();
    this.g.bus.emit('roll', undefined);
    this.g.fx.dust(this.k.pos, 8, 2);
  }
  private updateRoll(dt: number): void {
    const dur = 0.55;
    const t = this.stateT / dur;
    const v = 10.5 * (1 - t * 0.45);
    this.k.move(this.rollDir.x * v * dt, this.rollDir.z * v * dt, this.g.arena, true);
    if (t >= 1) this.enter('free');
  }
  private jump(): void {
    const g = this.g;
    if (this.k.grounded) {
      this.k.vy = 10.5;
      this.k.grounded = false;
      g.audio.jump(false);
      g.bus.emit('jump', undefined);
    } else if (!this.doubleUsed && (g.combo.inRush || this.force.spend(10))) {
      // Kraftsprung
      this.doubleUsed = true;
      this.k.vy = 11.5;
      g.audio.jump(true);
      g.fx.forceBurst(this.k.pos.clone().setY(this.k.pos.y + 0.2), { x: 0, z: 0 }, 18);
      g.fx.dust(this.k.pos, 10, 3);
      g.gfx.shockwaveAt(this.chest(), 0.5);
    }
  }
  /** Sprung auch in der Luft erlauben (Doppelsprung) – wird in `update` über `free` abgefragt. */

  // ----------------------------------------------------------------------------------- Schaden
  hurt(
    dmg: number,
    from: THREE.Vector3,
    o: {
      knock?: number;
      unblockable?: boolean;
      kind?: string;
      attacker?: Enemy;
      boltDir?: THREE.Vector3;
    } = {},
  ): 'hit' | 'blocked' | 'parried' | 'dodged' | 'invuln' {
    const g = this.g;
    if (this.dead || this.state === 'cine') return 'invuln';
    if (this.state === 'roll' && this.stateT < 0.46) return 'dodged';
    if (this.invuln > 0) return 'invuln';
    const toAttacker = Math.atan2(from.x - this.k.pos.x, from.z - this.k.pos.z);
    const front = Math.abs(angleDiff(this.k.yaw, toAttacker)) < 1.3;
    if (this.blocking && front && !o.unblockable) {
      if (this.blockT < 0.24) {
        g.bus.emit('parry', undefined);
        g.audio.parry();
        g.hitstop(0.1);
        g.gfx.addShake(0.4);
        g.fx.sparks(this.chest().addScaledVector(this.facing, 0.7), 24, [3.5, 3.5, 4.0], 9);
        this.force.gain(14);
        this.register('sword');
        o.attacker?.onParried();
        this.invuln = 0.2;
        return 'parried';
      }
      this.stamina -= dmg * 1.6;
      this.staminaDelay = 1;
      g.audio.clang();
      g.fx.sparks(this.chest().addScaledVector(this.facing, 0.7), 10, [3, 2.4, 1.5], 6);
      g.gfx.addShake(0.15);
      dmg *= 0.12;
      if (this.stamina <= 0) {
        this.stamina = 0;
        this.blocking = false;
        this.kv.copy(this.k.pos).sub(from).setY(0).normalize().multiplyScalar(7);
        this.enter('hurt');
        g.ui.hint('Block gebrochen!', 900);
      }
      this.hp -= dmg;
      this.damageTaken += dmg;
      this.checkDeath();
      return 'blocked';
    }
    this.hp -= dmg;
    this.damageTaken += dmg;
    this.invuln = 0.55;
    this.atk = null;
    this.abilities.cancel();
    this.kv
      .copy(this.k.pos)
      .sub(from)
      .setY(0)
      .normalize()
      .multiplyScalar(o.knock ?? 3);
    if (o.kind !== 'bolt' || dmg >= 12) this.enter('hurt');
    else if (this.state === 'attack') this.enter('free');
    this.comboWindow = 0;
    g.combo.onPlayerHit();
    g.audio.hurt();
    g.gfx.addShake(0.45);
    g.gfx.addFlash(0.05);
    g.bus.emit('playerHurt', { amount: dmg });
    this.rig.flash(1);
    this.checkDeath();
    return 'hit';
  }

  heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
  }
  private checkDeath(): void {
    if (this.hp <= 0 && !this.dead) {
      this.hp = 0;
      this.enter('dead');
      this.abilities.cancel();
      this.g.onPlayerDeath();
    }
  }

  /** Respawn nach Absturz. */
  respawn(): void {
    this.k.pos.set(0, 9, 0);
    this.k.prev.copy(this.k.pos);
    this.k.vy = 0;
    this.k.grounded = false;
    this.kv.set(0, 0, 0);
    this.invuln = 1.8;
    this.enter('free');
    this.stamina = 100;
  }

  setCinematic(on: boolean, pose: ActionPose | null = null): void {
    this.overridePose = pose;
    if (on) {
      this.abilities.cancel();
      this.enter('cine');
    } else if (this.state === 'cine') this.enter('free');
  }

  // ------------------------------------------------------------------------------------- Pose
  private updatePose(dt: number, wishLen: number): void {
    let action: ActionPose = 'none';
    let t = 0;
    const sp = this.state === 'free' && this.k.grounded ? wishLen * (this.blocking ? 0.4 : 1) : 0;
    switch (this.state) {
      case 'attack':
        action = this.atk!.cfg.pose;
        t = clamp(this.atk!.t / this.atk!.cfg.dur, 0, 1);
        break;
      case 'roll':
        action = 'roll';
        t = clamp(this.stateT / 0.55, 0, 1);
        break;
      case 'hurt':
        action = 'stagger';
        t = clamp(this.stateT / 0.32, 0, 1);
        break;
      default: {
        const ab = this.abilities.poseAction();
        if (ab) {
          action = ab.action;
          t = ab.t;
        } else if (this.blocking) action = 'block';
        else if (!this.k.grounded) action = this.k.pos.y < -1 ? 'fall' : 'jump';
        break;
      }
    }
    this.pose(action, t, dt, sp);
  }
  private pose(action: ActionPose, t: number, dt: number, speed: number): void {
    this.rig.pose({ speed, action, t, dt, time: this.time });
  }

  /** Für das Rendern: Transform interpolieren, Klingenspur und Licht aktualisieren. */
  renderSync(alpha: number): void {
    const k = this.k;
    this.rig.root.position.lerpVectors(k.prev, k.pos, alpha);
    this.rig.root.rotation.set(0, lerpAngle(k.prevYaw, k.yaw, alpha), 0);
    this.rig.root.updateMatrixWorld(true);
    const tip = new THREE.Vector3(),
      base = new THREE.Vector3();
    this.rig.bladeWorld(tip, base);
    const swinging =
      this.state === 'attack' && this.atk
        ? this.atk.t / this.atk.cfg.dur > 0.25 && this.atk.t / this.atk.cfg.dur < 0.9
        : false;
    this.trail.push(tip, base, swinging);
    const flick = this.abilities.lightningOn ? 8 + Math.random() * 8 : 5;
    this.light.intensity = flick;
    this.light.color.setRGB(
      this.abilities.lightningOn ? 0.5 : 0.4,
      this.abilities.lightningOn ? 0.7 : 0.7,
      1,
    );
  }
}
