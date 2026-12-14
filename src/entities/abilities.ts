import * as THREE from 'three';
import type { Game } from '../game';
import type { Player } from './player';
import type { Enemy } from './enemy';
import type { Prop } from '../world/props';
import { Bolt } from '../render/effects';
import { angleDiff } from '../core/math';
import type { ActionPose } from './rig';

type Held = { kind: 'enemy'; e: Enemy } | { kind: 'prop'; p: Prop };

/** Kraft-Fähigkeiten des Spielers: Stoß (aufladbar), Griff (halten/werfen), Blitz (gehaltener Strahl mit Kette). */
export class ForceAbilities {
  charging = false;
  charge = 0;
  private castT = -1;
  held: Held | null = null;
  private holdDist = 6;
  lightning = false;
  private bolts: Bolt[] = [];
  private lightningTick = 0;
  private comboTick = 0;
  private holdTimer = 0;
  chain: Enemy[] = [];

  constructor(
    private readonly g: Game,
    private readonly p: Player,
  ) {
    for (let i = 0; i < 4; i++) this.bolts.push(new Bolt(g.gfx.scene, 18, i === 0 ? 0.09 : 0.06));
  }

  get busy(): boolean {
    return this.charging || !!this.held || this.lightning || this.castT >= 0;
  }
  get lightningOn(): boolean {
    return this.lightning;
  }
  get moveSlow(): number {
    return this.lightning ? 0.55 : this.held ? 0.65 : this.charging ? 0.5 : this.castT >= 0 ? 0.3 : 1;
  }
  get facesCamera(): boolean {
    return this.busy;
  }
  poseAction(): { action: ActionPose; t: number } | null {
    if (this.lightning) return { action: 'lightning', t: 0 };
    if (this.held) return { action: 'grab', t: 0 };
    if (this.castT >= 0) return { action: 'push', t: Math.min(1, this.castT / 0.45) };
    if (this.charging) return { action: 'cast', t: this.charge };
    return null;
  }

  cancel(): void {
    if (this.held) this.release(false);
    this.charging = false;
    this.charge = 0;
    this.castT = -1;
    this.setLightning(false);
  }

  private free(cost: number): boolean {
    return this.g.combo.inRush || this.p.force.spend(cost);
  }

  update(dt: number, _wish: THREE.Vector3): void {
    const g = this.g;
    const inp = g.input;
    const p = this.p;
    const canAct = (p.state === 'free' || p.state === 'attack') && !p.heldByBoss;
    if (!canAct && this.busy) {
      this.cancel();
      return;
    }
    if (this.castT >= 0) {
      this.castT += dt;
      if (this.castT > 0.45) this.castT = -1;
    }

    // ---- Kraftstoß
    if (p.state === 'free') {
      if (inp.pressed('push') && !this.charging && !this.held && !this.lightning && this.castT < 0) {
        if (p.force.value >= 14 || g.combo.inRush) {
          this.charging = true;
          this.charge = 0;
        } else this.denied();
      }
      if (this.charging) {
        this.charge = Math.min(1, this.charge + dt / 0.9);
        if (this.charge > 0.2 && Math.random() < 0.3)
          g.fx.forceBurst(p.chest().addScaledVector(p.facing, 0.6), { x: -p.facing.x, z: -p.facing.z }, 2);
        if (!inp.isDown('push') || inp.released('push')) {
          this.charging = false;
          this.executePush(this.charge);
          this.charge = 0;
        }
      }
      // ---- Kraftgriff
      if (inp.pressed('grab') && !this.held && !this.charging && !this.lightning && this.castT < 0)
        this.tryGrab();
      if (this.held) this.updateHold(dt);
      // ---- Kraftblitz
      const wantL = inp.isDown('lightning') && !this.held && !this.charging && this.castT < 0;
      if (wantL && (p.force.value > 6 || g.combo.inRush)) {
        if (!this.lightning) this.setLightning(true);
        this.updateLightning(dt);
      } else if (this.lightning) this.setLightning(false);
    }
  }

  private denied(): void {
    this.g.audio.denied();
    this.g.ui.hint('Kraft zu niedrig – Nahkampftreffer laden das Meter auf', 1400);
  }

  // =================================================================================== Kraftstoß
  private executePush(charge: number): void {
    const g = this.g;
    const p = this.p;
    const cost = 16 + 22 * charge;
    if (!g.combo.inRush && !p.force.spend(cost)) {
      this.denied();
      return;
    }
    const rush = g.combo.inRush ? 1.35 : 1;
    const reach = (7 + 6 * charge) * rush;
    const half = 0.7 + 0.35 * charge;
    const speed = (15 + 14 * charge) * rush;
    const origin = p.chest();
    const aim = g.camera.aimDir();
    const dir = new THREE.Vector3(aim.x, 0, aim.z).normalize();
    // Soft-Lock: auf anvisiertes Ziel nachschärfen
    const lock = g.lockTarget;
    if (lock && lock.targetable) {
      const d = new THREE.Vector3(lock.k.pos.x - origin.x, 0, lock.k.pos.z - origin.z).normalize();
      if (Math.abs(angleDiff(Math.atan2(dir.x, dir.z), Math.atan2(d.x, d.z))) < 0.5) dir.copy(d);
    }
    const yaw = Math.atan2(dir.x, dir.z);
    p.k.yaw = yaw;
    this.castT = 0;
    let hit = 0;
    for (const e of g.enemies) {
      if (!e.targetable) continue;
      const dx = e.k.pos.x - origin.x,
        dz = e.k.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (
        d > reach ||
        Math.abs(e.k.pos.y - p.k.pos.y) > 2.6 ||
        Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) > half
      )
        continue;
      const fall = 1 - (d / reach) * 0.5;
      const kdir = new THREE.Vector3(dx, 0, dz).normalize().lerp(dir, 0.5).normalize();
      const res = e.takeHit({
        dmg: (8 + 16 * charge) * fall * rush,
        dir: kdir,
        knock: speed * fall,
        up: 3 + 3 * charge,
        kind: 'force',
        ragdoll: true,
        posture: 10 + 12 * charge,
        stun: 14 + 20 * charge,
      });
      if (res.landed) hit++;
    }
    for (const pr of g.props.props) {
      if (pr.grabbed || pr.dead) continue;
      const dx = pr.obj.pos.x - origin.x,
        dz = pr.obj.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > reach || Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) > half || pr.obj.pos.y > 4) continue;
      g.crane.release(pr);
      const m = Math.min(1.3, 60 / pr.mass);
      const f = (1 - (d / reach) * 0.4) * m;
      pr.obj.body.setLinvel(
        { x: (dx / (d || 1)) * speed * f, y: 3 + 3 * charge, z: (dz / (d || 1)) * speed * f },
        true,
      );
      pr.obj.body.setAngvel(
        { x: (Math.random() - 0.5) * 6, y: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 6 },
        true,
      );
      pr.hot = 2.5;
      pr.hitIds.clear();
      hit++;
    }
    // Halteseile & Geländer im Kegel
    for (const { bridge, anchor } of g.arena.allAnchors()) {
      const dx = anchor.pos.x - origin.x,
        dz = anchor.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > reach || Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) > half + 0.15) continue;
      if (bridge.damageAnchor(anchor, 22 + 34 * charge)) {
        g.onBridgeCut(bridge.index);
        hit++;
      }
    }
    for (let s = 2; s <= reach; s += 2.5) {
      if (g.arena.damageRails(origin.x + dir.x * s, origin.z + dir.z * s, 1.8, 22 + 30 * charge))
        g.audio.crumble();
    }
    g.projectiles.clearCone(origin, dir, reach, half);
    // Effekte
    const fx = g.fx;
    fx.forceBurst(origin.clone().addScaledVector(dir, 0.8), dir, 28 + charge * 30);
    fx.leaves(origin.clone().addScaledVector(dir, 2), dir, 22 + charge * 30, 8 + charge * 8);
    fx.dust(p.k.pos.clone().addScaledVector(dir, 2), 10 + charge * 16, 3 + charge * 3);
    g.waveRings.spawn(
      origin.clone().setY(p.k.pos.y + 0.3),
      yaw,
      reach,
      half,
      new THREE.Color(0.4, 1.2, 2.6),
      0.42,
    );
    g.gfx.shockwaveAt(origin.clone().addScaledVector(dir, 3), 0.8 + charge * 0.8);
    g.gfx.addShake(0.3 + charge * 0.5);
    g.camera.kickFov(5 + charge * 8);
    g.audio.push(charge);
    g.bus.emit('push', { x: origin.x, y: origin.y, z: origin.z, charge });
    p.register('push');
    if (hit > 0) g.hitstop(0.04 + charge * 0.04);
  }

  // ==================================================================================== Kraftgriff
  private tryGrab(): void {
    const g = this.g;
    const p = this.p;
    const cam = g.gfx.camera.position;
    const aim = g.camera.aimDir();
    const pick: { held: Held | null } = { held: null };
    let bestScore = 1e9;
    let blockedBy: string | null = null;
    const consider = (pos: THREE.Vector3, held: Held, bonus: number): void => {
      const v = pos.clone().sub(cam);
      const dist = Math.hypot(pos.x - p.k.pos.x, pos.z - p.k.pos.z);
      if (dist > 22) return;
      const ang = v.normalize().angleTo(aim);
      if (ang > 0.42) return;
      const sc = ang * 6 + dist * 0.05 + bonus;
      if (sc < bestScore) {
        bestScore = sc;
        pick.held = held;
      }
    };
    for (const e of g.enemies) {
      if (!e.targetable || e.isBoss || e.isHeld) continue;
      if (e.armor > 0) {
        blockedBy = 'Rüstung zuerst mit dem Kraftblitz brechen!';
        continue;
      }
      consider(e.chest(), { kind: 'enemy', e }, g.lockTarget === e ? -0.6 : -0.2);
    }
    for (const pr of g.props.props) {
      if (pr.dead || pr.grabbed || pr.kind === 'chunk') continue;
      consider(pr.obj.pos, { kind: 'prop', p: pr }, 0);
    }
    const best = pick.held;
    if (!best) {
      if (g.boss && g.boss.alive) g.ui.hint(blockedBy ?? 'Der Wächter widersteht dem Griff', 1300);
      else if (blockedBy) g.ui.hint(blockedBy, 1500);
      g.audio.denied();
      return;
    }
    if (!this.free(12)) {
      this.denied();
      return;
    }
    const target: Held = best;
    this.held = target;
    const pos = target.kind === 'enemy' ? target.e.chest() : target.p.obj.pos.clone();
    this.holdDist = THREE.MathUtils.clamp(pos.distanceTo(p.chest()), 3.2, 8);
    if (target.kind === 'enemy') {
      target.e.setHeld(true);
      g.fx.sparks(pos, 14, [0.8, 2.2, 4], 6);
    } else {
      g.crane.release(target.p);
      target.p.grabbed = true;
      target.p.obj.body.setGravityScale(0, true);
    }
    g.audio.grab();
    g.bus.emit('grabStart', undefined);
    p.register('grab');
    p.combatTimer = 3;
  }

  private updateHold(dt: number): void {
    const g = this.g;
    const p = this.p;
    const h = this.held!;
    const heavy = h.kind === 'prop' && h.p.mass > 100;
    this.holdTimer += dt;
    const cost = heavy ? 16 : 10;
    const stillHolding = g.input.isDown('grab');
    if (!stillHolding || g.input.pressed('light')) {
      this.release(true);
      return;
    }
    if (!g.combo.inRush && !p.force.drain(cost, dt)) {
      g.ui.hint('Kraft erschöpft – Griff verloren', 1000);
      this.release(false);
      return;
    }
    const aim = g.camera.aimDir();
    const eye = p.k.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
    const tgt = eye.clone().addScaledVector(aim, this.holdDist);
    tgt.y = Math.max(tgt.y, 1.0);
    if (h.kind === 'enemy') {
      const e = h.e;
      if (e.removed || e.dead) {
        this.held = null;
        return;
      }
      const goal = tgt.clone().add(new THREE.Vector3(0, -1.0 * e.rig.style.scale, 0));
      e.k.pos.lerp(goal, 1 - Math.exp(-14 * dt));
      e.k.yaw += 6 * dt;
      if (Math.random() < 0.3) g.fx.sparks(e.chest(), 1, [0.6, 1.8, 4], 3);
    } else {
      const body = h.p.obj.body;
      const cur = body.translation();
      const f = heavy ? 6 : 11;
      body.setLinvel({ x: (tgt.x - cur.x) * f, y: (tgt.y - cur.y) * f, z: (tgt.z - cur.z) * f }, true);
      body.setAngvel({ x: 0.8, y: 1.6, z: 0.4 }, true);
    }
    g.camera.holdFov = 6;
  }

  release(thrown: boolean): void {
    const h = this.held;
    if (!h) return;
    const g = this.g;
    const aim = g.camera.aimDir();
    this.held = null;
    if (h.kind === 'enemy') {
      const e = h.e;
      const v = thrown
        ? aim
            .clone()
            .multiplyScalar(30)
            .add(new THREE.Vector3(0, 1.5, 0))
        : new THREE.Vector3(0, -1, 0);
      e.fling(v, true);
    } else {
      const pr = h.p;
      pr.grabbed = false;
      pr.obj.body.setGravityScale(1, true);
      const v = thrown ? aim.clone().multiplyScalar(Math.max(18, 36 - pr.mass * 0.08)) : new THREE.Vector3();
      pr.obj.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
      pr.hot = thrown ? 4 : 0;
      pr.hitIds.clear();
    }
    if (thrown) {
      g.audio.throwSound();
      g.gfx.addShake(0.25);
      g.camera.kickFov(5);
      g.gfx.shockwaveAt(this.p.chest().addScaledVector(aim, 2), 0.5);
    }
    g.bus.emit('grabEnd', { thrown });
  }

  // ==================================================================================== Kraftblitz
  private setLightning(on: boolean): void {
    if (this.lightning === on) return;
    this.lightning = on;
    this.g.bus.emit('lightning', { on });
    if (!on) {
      for (const b of this.bolts) b.hide();
      this.chain.length = 0;
    }
  }

  private updateLightning(dt: number): void {
    const g = this.g;
    const p = this.p;
    if (!g.combo.inRush && !p.force.drain(22, dt)) {
      this.setLightning(false);
      return;
    }
    const cam = g.gfx.camera.position;
    const aim = g.camera.aimDir();
    // Primärziel
    let primary: Enemy | null = null;
    let bestScore = 1e9;
    for (const e of g.enemies) {
      if (!e.targetable || e.isHeld) continue;
      const pos = e.chest();
      const dist = pos.distanceTo(p.chest());
      if (dist > 15) continue;
      const ang = pos.clone().sub(cam).normalize().angleTo(aim);
      if (ang > 0.5) continue;
      const sc = ang * 5 + dist * 0.06 - (e === g.lockTarget ? 0.8 : 0);
      if (sc < bestScore) {
        bestScore = sc;
        primary = e;
      }
    }
    const hand = p
      .chest()
      .addScaledVector(p.facing, 0.55)
      .add(new THREE.Vector3(0, 0.15, 0));
    this.chain.length = 0;
    let bi = 0;
    this.lightningTick += dt;
    const doFx = this.lightningTick > 0.07;
    if (doFx) this.lightningTick = 0;
    if (primary) {
      this.chain.push(primary);
      let last = primary;
      for (let i = 0; i < 3; i++) {
        let next: Enemy | null = null;
        let nd = 6.5;
        for (const e of g.enemies) {
          if (!e.targetable || this.chain.includes(e) || e.isHeld) continue;
          const d = e.chest().distanceTo(last.chest());
          if (d < nd) {
            nd = d;
            next = e;
          }
        }
        if (!next) break;
        this.chain.push(next);
        last = next;
      }
      let from = hand;
      this.chain.forEach((e, i) => {
        const to = e.chest();
        if (bi < this.bolts.length) this.bolts[bi++].set(from, to, cam, 0.45);
        const dir = new THREE.Vector3(to.x - p.k.pos.x, 0, to.z - p.k.pos.z).normalize();
        const mul = i === 0 ? 1 : 0.7;
        const rush = g.combo.inRush ? 1.5 : 1;
        e.takeHit({
          dmg: 20 * dt * mul * rush,
          dir,
          knock: 0,
          kind: 'lightning',
          stun: 55 * dt * mul,
          posture: 22 * dt * mul,
          ignoreShield: true,
        });
        if (doFx) g.fx.sparks(to, 3, [0.7, 1.9, 4.5], 5);
        from = to;
      });
      this.comboTick += dt;
      if (this.comboTick > 0.7) {
        this.comboTick = 0;
        p.register('lightning');
        g.gfx.addShake(0.12);
      }
    } else {
      const end = hand.clone().addScaledVector(aim, 6);
      this.bolts[0].set(hand, end, cam, 0.7);
      bi = 1;
      if (doFx) g.fx.sparks(end, 2, [0.7, 1.9, 4.5], 4);
    }
    for (let i = bi; i < this.bolts.length; i++) this.bolts[i].hide();
    p.combatTimer = 3;
    g.camera.holdFov = 4;
  }
}
