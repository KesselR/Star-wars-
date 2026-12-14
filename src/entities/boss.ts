import * as THREE from 'three';
import type { Game } from '../game';
import { Enemy, type HitInfo, type HitResult } from './enemy';
import type { ActionPose, RigStyle } from './rig';
import { angleDiff, clamp, lerpAngle } from '../core/math';
import { CORE_R } from '../world/layout';

export const BOSS_STYLE: RigStyle = {
  name: 'boss',
  skin: 0x8a6e5a,
  cloth: 0x15121a,
  armor: 0x26222c,
  accent: 0xa01820,
  scale: 1.14,
  bulk: 1.08,
  weapon: 'saber',
  bladeColor: [5.0, 0.4, 0.3],
  cloak: true,
};
const RED: [number, number, number] = [5.0, 0.4, 0.3];
const HOT: [number, number, number] = [7.0, 5.5, 3.0];

interface Strike {
  pose: ActionPose;
  tele: number;
  dur: number;
  hitAt: number;
  range: number;
  dmg: number;
  knock: number;
  lunge?: number;
  slam?: boolean;
}
const S = (
  pose: ActionPose,
  tele: number,
  dur: number,
  range: number,
  dmg: number,
  knock: number,
  extra: Partial<Strike> = {},
): Strike => ({ pose, tele, dur, hitAt: 0.5, range, dmg, knock, ...extra });
const ATTACKS: Record<string, Strike[]> = {
  combo3: [
    S('light0', 0.55, 0.5, 3.0, 12, 4),
    S('light1', 0.17, 0.5, 3.0, 12, 4),
    S('light2', 0.22, 0.62, 3.2, 16, 9),
  ],
  combo4: [
    S('light0', 0.4, 0.45, 3.0, 12, 4),
    S('light1', 0.14, 0.45, 3.0, 12, 4),
    S('light0', 0.14, 0.45, 3.0, 12, 4),
    S('heavy', 0.3, 0.7, 3.4, 20, 11),
  ],
  lunge: [S('lunge', 0.6, 0.55, 3.8, 17, 7, { lunge: 6.5, hitAt: 0.55 })],
  overhead: [S('heavy', 0.95, 0.8, 3.4, 24, 11, { hitAt: 0.62, slam: true })],
};

type BState =
  | 'intro'
  | 'idle'
  | 'tele'
  | 'swing'
  | 'recover'
  | 'stagger'
  | 'broken'
  | 'castPush'
  | 'castGrab'
  | 'holding'
  | 'roar'
  | 'finisher'
  | 'dead';

export class Boss extends Enemy {
  phase: 'A' | 'B' | 'C' = 'A';
  bstate: BState = 'intro';
  bt = 0;
  private plan: Strike[] = [];
  private idx = 0;
  private didHit = false;
  private cd = 1.2;
  private lungeV = new THREE.Vector3();
  private lastAttack = '';
  mash = 0;
  readonly mashNeed = 13;
  private mashT = 0;
  private finKind: 'force' | 'sword' = 'force';
  private finVel = new THREE.Vector3();
  finished = false;
  brokenFinisherReady = false;
  private idleHit = 0;
  private circle = 1;
  private time2 = 0;

  constructor(g: Game, spawn: THREE.Vector3) {
    super(g, 'boss', spawn, { style: BOSS_STYLE, hp: 560 });
    this.isBoss = true;
    this.k.radius = 0.55;
    this.k.pos.y = 22;
    this.k.grounded = false;
    this.k.vy = -6;
    this.k.snapshot();
  }

  get speedScale(): number {
    return this.phase === 'A' ? 1 : this.phase === 'B' ? 0.9 : 0.76;
  }
  override get targetable(): boolean {
    return !this.removed && this.bstate !== 'dead' && this.bstate !== 'intro' && this.bstate !== 'finisher';
  }
  get hitHeight(): number {
    return 1.25;
  }
  override get speed(): number {
    return this.phase === 'C' ? 5.6 : 4.6;
  }
  override get points(): number {
    return 3000;
  }
  get invulnerable(): boolean {
    return (
      this.bstate === 'intro' ||
      this.bstate === 'roar' ||
      this.bstate === 'finisher' ||
      this.bstate === 'dead'
    );
  }
  get alive(): boolean {
    return !this.removed && this.bstate !== 'dead';
  }

  private setBlade(c: [number, number, number]): void {
    this.rig.setBladeColor(c[0], c[1], c[2]);
  }

  private setState(s: BState): void {
    this.bstate = s;
    this.bt = 0;
  }

  // ---------------------------------------------------------------------------- Update
  override update(dt: number): void {
    const g = this.g;
    const P = g.player;
    this.k.snapshot();
    this.time2 += dt;
    this.bt += dt;
    if (this.removed) return;
    const k = this.k;
    const toP = Math.atan2(P.k.pos.x - k.pos.x, P.k.pos.z - k.pos.z);
    const dx = P.k.pos.x - k.pos.x,
      dz = P.k.pos.z - k.pos.z;
    const dist = Math.hypot(dx, dz);
    this.knockV.multiplyScalar(Math.exp(-6 * dt));
    if (this.bstate !== 'finisher' && this.bstate !== 'intro' && this.bstate !== 'dead') {
      k.move(this.knockV.x * dt, this.knockV.z * dt, g.arena, false);
      // Haltung regeneriert sich, wenn lange nicht getroffen
      this.idleHit += dt;
      if (this.idleHit > 2.2 && this.bstate !== 'broken') this.posture = Math.max(0, this.posture - 7 * dt);
    }
    this.surface = g.arena.surfaceAt(k.pos.x, k.pos.z);
    let action: ActionPose = 'none';
    let t = 0;
    let move = 0;

    switch (this.bstate) {
      case 'intro': {
        k.vy = Math.max(k.vy - 14 * dt, -22);
        k.pos.y += k.vy * dt;
        action = 'fall';
        if (k.pos.y <= 0) {
          k.pos.y = 0;
          k.vy = 0;
          k.grounded = true;
          g.fx.dust(k.pos, 50, 7, 2);
          g.gfx.addShake(1);
          g.gfx.addFlash(0.2);
          g.audio.boom(1);
          g.gfx.shockwaveAt(k.pos.clone().setY(1), 1.4);
          this.setState('roar');
        }
        break;
      }
      case 'roar': {
        action = 'cast';
        t = 1;
        this.setBlade(HOT);
        k.yaw = lerpAngle(k.yaw, toP, clamp(4 * dt, 0, 1));
        if (this.bt > 1.2) {
          this.setBlade(RED);
          this.cd = 0.8;
          this.setState('idle');
        }
        break;
      }
      case 'idle': {
        k.yaw = lerpAngle(k.yaw, toP, clamp(7 * dt, 0, 1));
        this.cd -= dt;
        const want = 2.6;
        const sp = this.speed;
        if (dist > want + 0.4) {
          k.move((dx / dist) * sp * dt, (dz / dist) * sp * dt, g.arena, false);
          move = 1;
        } else if (dist < want - 0.8) {
          k.move((-dx / dist) * sp * 0.6 * dt, (-dz / dist) * sp * 0.6 * dt, g.arena, false);
          move = 0.5;
        } else {
          // seitlich umkreisen
          k.move(
            (-dz / dist) * this.circle * sp * 0.5 * dt,
            (dx / dist) * this.circle * sp * 0.5 * dt,
            g.arena,
            false,
          );
          move = 0.6;
          if (Math.random() < 0.004) this.circle *= -1;
        }
        if (this.cd <= 0) this.chooseAttack(dist);
        break;
      }
      case 'tele':
      case 'swing': {
        const s = this.plan[this.idx];
        action = s.pose;
        const tele = s.tele * this.speedScale;
        const dur = s.dur * this.speedScale;
        if (this.bstate === 'tele') {
          k.yaw = lerpAngle(k.yaw, toP, clamp(5 * dt, 0, 1));
          // Klinge glüht auf (Telegraph)
          const pulse = 0.5 + 0.5 * Math.sin(this.bt * 40);
          this.setBlade([
            RED[0] + (HOT[0] - RED[0]) * pulse,
            RED[1] + (HOT[1] - RED[1]) * pulse,
            RED[2] + (HOT[2] - RED[2]) * pulse,
          ]);
          t = clamp(this.bt / (tele + dur), 0, 0.3) * 0 + (this.bt / tele) * s.hitAt * 0.85;
          t = Math.min(t, s.hitAt * 0.9);
          if (this.bt >= tele) {
            this.setBlade(RED);
            this.bstate = 'swing';
            this.bt = 0;
            this.didHit = false;
            if (s.lunge) this.lungeV.set(Math.sin(k.yaw), 0, Math.cos(k.yaw)).multiplyScalar(s.lunge);
            g.audio.swing(true);
          }
        } else {
          t = s.hitAt * 0.9 + (this.bt / dur) * (1 - s.hitAt * 0.9);
          t = clamp(t, 0, 1);
          if (s.lunge && this.bt < 0.3) k.move(this.lungeV.x * dt, this.lungeV.z * dt, g.arena, false);
          if (!this.didHit && this.bt / dur >= s.hitAt) {
            this.didHit = true;
            this.strikePlayer(s, dist, toP);
          }
          if (this.bt >= dur) {
            this.idx++;
            if (this.idx < this.plan.length) {
              this.bstate = 'tele';
              this.bt = 0;
            } else {
              this.cd = (this.phase === 'A' ? 1.1 : this.phase === 'B' ? 0.85 : 0.55) + Math.random() * 0.4;
              this.setState('recover');
            }
          }
        }
        break;
      }
      case 'recover':
        k.yaw = lerpAngle(k.yaw, toP, clamp(3 * dt, 0, 1));
        if (this.bt > 0.35) this.setState('idle');
        break;
      case 'stagger':
        action = 'stagger';
        t = clamp(this.bt / 1.0, 0, 1);
        if (this.bt > 1.05) {
          this.cd = 0.5;
          this.setState('idle');
        }
        break;
      case 'broken': {
        action = 'kneel';
        // blinkender Hinweis, Funken
        if (Math.random() < 0.25) g.fx.sparks(this.chest(), 2, [0.8, 2.0, 4], 4);
        const finisherReady = this.phase === 'C';
        if (finisherReady) {
          if (g.input.pressed('grab')) {
            this.beginFinisher('force');
          } else if (g.input.pressed('light') || g.input.pressed('heavy')) {
            this.beginFinisher('sword');
          }
        }
        if (this.bt > (finisherReady ? 9 : 3.4)) {
          this.posture = 20;
          g.ui.finisherPrompt(false);
          this.cd = 0.6;
          this.setState('idle');
        }
        break;
      }
      case 'castPush': {
        action = 'cast';
        t = 1;
        k.yaw = lerpAngle(k.yaw, toP, clamp(5 * dt, 0, 1));
        const tele = 0.85 * this.speedScale;
        if (this.bt < tele) {
          if (Math.random() < 0.5)
            g.fx.forceBurst(
              this.chest().addScaledVector(this.facing(), 0.8),
              { x: -this.facing().x, z: -this.facing().z },
              3,
              [3, 0.5, 0.4],
            );
          g.fx.sparks(this.chest(), 1, [4, 0.6, 0.4], 3);
        } else if (this.bt >= tele && !this.didHit) {
          this.didHit = true;
          this.castPush(dist);
        }
        if (this.bt > tele + 0.5) {
          this.cd = 0.7;
          this.setState('idle');
        }
        break;
      }
      case 'castGrab': {
        action = 'cast';
        t = 1;
        k.yaw = lerpAngle(k.yaw, toP, clamp(6 * dt, 0, 1));
        const tele = 0.95 * this.speedScale;
        if (Math.random() < 0.5) g.fx.sparks(P.chest(), 1, [4, 0.6, 0.4], 2);
        if (this.bt >= tele) {
          if (dist < 16 && !P.rolling && P.invuln <= 0 && !P.dead) {
            this.beginHold();
          } else {
            g.ui.hint('Griff ausgewichen!', 800);
            this.cd = 0.9;
            this.setState('recover');
          }
        }
        break;
      }
      case 'holding': {
        action = 'cast';
        t = 1;
        this.mashT += dt;
        if (g.input.pressed('jump')) this.mash += 1;
        this.mash = Math.max(0, this.mash - 1.1 * dt);
        P.k.pos.set(
          k.pos.x + Math.sin(k.yaw) * 1.6,
          2.4 + Math.sin(this.time2 * 6) * 0.1,
          k.pos.z + Math.cos(k.yaw) * 1.6,
        );
        P.k.prev.copy(P.k.pos);
        P.k.yaw += 3 * dt;
        g.ui.mash(this.mash / this.mashNeed, true);
        g.gfx.addShake(0.02);
        if (this.mash >= this.mashNeed) {
          this.endHold(true);
        } else if (this.mashT > 2.8) {
          this.endHold(false);
        }
        break;
      }
      case 'finisher':
        action = this.updateFinisher(dt);
        t = clamp(this.bt / 1.5, 0, 1);
        break;
      case 'dead':
        action = 'dead';
        t = 1;
        break;
    }
    this.rig.pose({ speed: move, action, t, dt, time: this.time2 });
    void angleDiff;
  }

  private facing(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.k.yaw), 0, Math.cos(this.k.yaw));
  }

  // ------------------------------------------------------------------------- Angriffswahl
  private chooseAttack(dist: number): void {
    const g = this.g;
    let options: string[];
    if (dist > 7.5) options = this.phase === 'A' ? ['lunge'] : ['lunge', 'push', 'grab'];
    else if (this.phase === 'A') options = ['combo3', 'combo3', 'overhead', 'lunge'];
    else if (this.phase === 'B') options = ['combo3', 'overhead', 'push', 'grab', 'lunge'];
    else options = ['combo4', 'combo4', 'overhead', 'push', 'grab', 'lunge'];
    options = options.filter((o) => o !== this.lastAttack || options.length === 1);
    const pick = options[Math.floor(Math.random() * options.length)];
    this.lastAttack = pick;
    this.didHit = false;
    if (pick === 'push') {
      this.setState('castPush');
      g.audio.telegraph(1);
      this.setBlade(RED);
      return;
    }
    if (pick === 'grab') {
      this.setState('castGrab');
      g.audio.telegraph(1);
      g.ui.hint('Der Wächter greift mit der Kraft zu – ausweichen (Shift)!', 1400);
      return;
    }
    this.plan = ATTACKS[pick];
    this.idx = 0;
    this.setState('tele');
    g.audio.telegraph(pick === 'overhead' ? 1 : 0.6);
    if (pick === 'overhead') g.ui.hint('Schwerer Schlag – parieren (R) oder ausweichen', 1200);
  }

  private strikePlayer(s: Strike, dist: number, toP: number): void {
    const g = this.g;
    const P = g.player;
    const facing = Math.abs(angleDiff(this.k.yaw, toP));
    g.fx.sparks(this.rig.bladeTip.getWorldPosition(new THREE.Vector3()), 8, [5, 1.2, 0.6], 6);
    if (s.slam) {
      g.fx.dust(this.k.pos.clone().addScaledVector(this.facing(), 2.2), 26, 5);
      g.gfx.addShake(0.6);
      g.audio.thud(1);
      g.gfx.shockwaveAt(this.k.pos.clone().addScaledVector(this.facing(), 2.2).setY(0.5), 0.9);
      g.arena.damageRails(
        this.k.pos.x + Math.sin(this.k.yaw) * 2.2,
        this.k.pos.z + Math.cos(this.k.yaw) * 2.2,
        2.5,
        30,
      );
    }
    if (dist < s.range && facing < 1.2 && Math.abs(P.k.pos.y - this.k.pos.y) < 1.8) {
      P.hurt(s.dmg, this.k.pos, { knock: s.knock, kind: 'boss', attacker: this });
    }
  }

  private castPush(dist: number): void {
    const g = this.g;
    const P = g.player;
    const f = this.facing();
    g.fx.forceBurst(this.chest().addScaledVector(f, 1), f, 40, [3, 0.5, 0.4]);
    g.waveRings.spawn(this.chest().setY(0.3), this.k.yaw, 14, 0.9, new THREE.Color(2.4, 0.4, 0.3), 0.45);
    g.gfx.shockwaveAt(this.chest().addScaledVector(f, 3), 1.1);
    g.gfx.addShake(0.5);
    g.audio.push(0.8);
    const toP = Math.atan2(P.k.pos.x - this.k.pos.x, P.k.pos.z - this.k.pos.z);
    if (dist < 14 && Math.abs(angleDiff(this.k.yaw, toP)) < 0.8) {
      const dir = new THREE.Vector3(P.k.pos.x - this.k.pos.x, 0, P.k.pos.z - this.k.pos.z).normalize();
      const res = P.hurt(7, this.k.pos, { knock: 0, unblockable: true, kind: 'push' });
      if (res === 'hit') P.kv.copy(dir).multiplyScalar(17);
    }
    // Requisiten fliegen mit
    for (const pr of g.props.props) {
      const dx = pr.obj.pos.x - this.k.pos.x,
        dz = pr.obj.pos.z - this.k.pos.z;
      if (Math.hypot(dx, dz) < 12 && !pr.grabbed) {
        pr.obj.body.setLinvel({ x: f.x * 14, y: 3, z: f.z * 14 }, true);
        pr.hot = 1.5;
      }
    }
  }

  private beginHold(): void {
    const g = this.g;
    this.setState('holding');
    this.mash = 0;
    this.mashT = 0;
    g.player.heldByBoss = true;
    g.player.setCinematic(true, 'held');
    g.player.k.grounded = false;
    g.player.k.vy = 0;
    g.audio.grab();
    g.ui.mash(0, true);
    g.bus.emit('hint', { text: 'SPACE hämmern – befreie dich vom Kraftgriff!', ms: 2800 });
  }
  private endHold(success: boolean): void {
    const g = this.g;
    const P = g.player;
    g.ui.mash(0, false);
    P.heldByBoss = false;
    P.setCinematic(false);
    P.k.vy = 0;
    if (success) {
      this.posture += 22;
      g.fx.sparks(P.chest(), 30, [0.8, 2.2, 4], 9);
      g.gfx.shockwaveAt(P.chest(), 0.9);
      g.audio.parry();
      this.cd = 0.5;
      this.setState('stagger');
      this.checkPosture();
      g.ui.hint('Befreit!', 700);
    } else {
      const dir = new THREE.Vector3(P.k.pos.x - this.k.pos.x, 0, P.k.pos.z - this.k.pos.z).normalize();
      P.invuln = 0;
      P.hurt(18, this.k.pos, { knock: 0, unblockable: true, kind: 'throw' });
      P.kv.copy(dir).multiplyScalar(15);
      this.cd = 0.8;
      this.setState('recover');
    }
  }

  // ------------------------------------------------------------------------------ Schaden
  override takeHit(h: HitInfo): HitResult {
    const g = this.g;
    if (this.invulnerable || this.bstate === 'dead') return { landed: false, blocked: true, killed: false };
    this.idleHit = 0;
    const broken = this.bstate === 'broken';
    const staggered = broken || this.bstate === 'stagger';
    // Frontal-Block des Wächters gegen leichte Angriffe im Duell (nicht im Stagger)
    let dmg = h.dmg * (staggered ? 2.0 : h.kind === 'lightning' ? 0.55 : 0.5);
    if (h.kind === 'prop' || h.kind === 'throw') dmg = h.dmg * 1.2;
    this.hp = Math.max(this.hp - dmg, this.phase === 'C' ? this.maxHp * 0.06 : 1);
    this.rig.flash(0.7);
    g.fx.sparks(this.chest(), 8, [5, 1.5, 0.8], 6);
    let post = h.posture ?? 0;
    if (h.kind === 'prop' || h.kind === 'throw') post = 26;
    if (!broken) this.posture += post * (staggered ? 0.6 : 1);
    if (h.kind === 'force') this.knockV.copy(h.dir).multiplyScalar(Math.min(10, h.knock * 0.5));
    if ((h.kind === 'heavy' || h.kind === 'force') && (this.bstate === 'idle' || this.bstate === 'recover')) {
      this.knockV.copy(h.dir).multiplyScalar(5);
    }
    this.checkPhase();
    this.checkPosture();
    return { landed: true, blocked: false, killed: false };
  }

  override onParried(): void {
    if (this.invulnerable) return;
    const g = this.g;
    this.posture += 30;
    this.hp = Math.max(1, this.hp - 14);
    this.setBlade(RED);
    if (this.bstate === 'tele' || this.bstate === 'swing' || this.bstate === 'castPush') {
      this.setState('stagger');
      g.ui.hint('Parade! Jetzt angreifen', 900);
    }
    this.checkPosture();
    this.checkPhase();
  }

  private checkPosture(): void {
    if (
      this.bstate === 'broken' ||
      this.bstate === 'finisher' ||
      this.bstate === 'dead' ||
      this.bstate === 'intro'
    )
      return;
    // Phase C: HP-Boden erreicht → Haltung bricht zwangsläufig
    const floor = this.phase === 'C' && this.hp <= this.maxHp * 0.065;
    if (this.posture >= 100 || floor) {
      this.posture = 100;
      this.setState('broken');
      this.g.audio.boom(0.8);
      this.g.gfx.addShake(0.5);
      this.g.hitstop(0.12);
      this.g.fx.sparks(this.chest(), 40, [3, 2, 4], 10);
      if (this.phase === 'C') {
        this.g.ui.finisherPrompt(true);
        this.g.bus.emit('banner', {
          title: 'Haltung gebrochen',
          sub: 'E: Kraftgriff-Finisher · LMB: Schwert-Finisher',
          ms: 2600,
        });
      } else this.g.ui.hint('Haltung gebrochen – freie Treffer!', 1500);
    }
  }

  private checkPhase(): void {
    const r = this.hp / this.maxHp;
    const next = r <= 0.34 ? 'C' : r <= 0.67 ? 'B' : 'A';
    if (
      next !== this.phase &&
      ['idle', 'recover', 'stagger', 'tele', 'swing', 'broken'].includes(this.bstate)
    ) {
      this.phase = next;
      this.posture = Math.min(this.posture, 40);
      this.g.bus.emit('bossPhase', { phase: next });
      this.g.audio.boom(0.9);
      if (this.bstate !== 'broken') this.setState('roar');
      this.g.gfx.shockwaveAt(this.chest(), 1.3);
      this.g.gfx.addShake(0.7);
    }
  }

  // ---------------------------------------------------------------------------------- Finisher
  beginFinisher(kind: 'force' | 'sword'): void {
    const g = this.g;
    this.finKind = kind;
    this.setState('finisher');
    g.ui.finisherPrompt(false);
    g.player.setCinematic(true, kind === 'force' ? 'grab' : 'finisher');
    // Wurfrichtung: vom Spieler weg (die Kamera steht beim Spieler, der Boss bleibt im Bild)
    const away = new THREE.Vector3(this.k.pos.x - g.player.k.pos.x, 0, this.k.pos.z - g.player.k.pos.z);
    if (away.lengthSq() < 0.01) away.set(1, 0, 0);
    away.normalize();
    this.finVel.copy(away).multiplyScalar(24).setY(5);
    // Spieler vor dem Boss positionieren
    const f = this.facing().negate();
    void f;
    const P = g.player;
    const toB = new THREE.Vector3(this.k.pos.x - P.k.pos.x, 0, this.k.pos.z - P.k.pos.z);
    P.k.yaw = Math.atan2(toB.x, toB.z);
    if (toB.length() > 3.2) {
      const n = toB.clone().normalize();
      P.k.pos.set(this.k.pos.x - n.x * 2.6, 0, this.k.pos.z - n.z * 2.6);
      P.k.prev.copy(P.k.pos);
    }
    g.startFinisher(kind, this);
    g.bus.emit('finisher', { kind });
  }

  private updateFinisher(dt: number): ActionPose {
    const g = this.g;
    const k = this.k;
    const t = this.bt;
    if (this.finKind === 'force') {
      if (t < 1.3) {
        k.pos.y = 3.4 * Math.sin((Math.min(1, t / 1.3) * Math.PI) / 2);
        k.yaw += dt * 4;
        if (Math.random() < 0.5) g.fx.sparks(this.chest(), 2, [0.8, 2.0, 4.5], 5);
        return 'held';
      }
      if (t < 1.45) return 'held';
      // Wurf in den Abgrund
      if (!this.finished && t >= 1.45 && this.finVel.y > -90) {
        if (t < 1.5) {
          g.audio.throwSound();
          g.gfx.shockwaveAt(this.chest(), 1.4);
          g.gfx.addFlash(0.06);
          g.fx.forceBurst(this.chest(), { x: this.finVel.x / 24, z: this.finVel.z / 24 }, 18);
        }
        this.finVel.y -= 30 * dt;
        k.pos.addScaledVector(this.finVel, dt);
        k.yaw += dt * 9;
        if (k.pos.y < -22 || t > 4.8) {
          this.finished = true;
          this.die2();
        }
      }
      return 'flail';
    }
    // Schwert-Finisher
    if (t < 0.5) return 'kneel';
    if (t >= 0.62 && !this.finished) {
      this.finished = true;
      g.fx.sparks(this.chest(), 50, [3, 2.5, 2], 12);
      g.gfx.addFlash(0.12);
      g.gfx.addShake(1);
      g.audio.boom(1);
      g.audio.hit(1);
      g.gfx.shockwaveAt(this.chest(), 1.5);
      this.setBlade([0.5, 0.3, 0.3]);
      this.die2();
    }
    return 'kneel';
  }

  private die2(): void {
    this.hp = 0;
    this.dead = true;
    this.bstate = 'dead';
    this.g.onBossDefeated(this.finKind);
  }

  override renderSync(alpha: number): void {
    const k = this.k;
    this.rig.root.position.lerpVectors(k.prev, k.pos, alpha);
    this.rig.root.rotation.set(0, lerpAngle(k.prevYaw, k.yaw, alpha), 0);
    if (this.bstate === 'finisher' && this.finKind === 'force' && this.bt > 1.45)
      this.rig.root.rotation.z = this.bt * 6;
  }

  override remove(): void {
    super.remove();
  }
  /** Boss soll nie vom Rand fallen (außer im Finisher). */
  clampToArena(): void {
    if (this.bstate === 'finisher' || this.bstate === 'intro') return;
    const r = Math.hypot(this.k.pos.x, this.k.pos.z);
    const max = CORE_R - 1.4;
    if (r > max) {
      this.k.pos.x *= max / r;
      this.k.pos.z *= max / r;
    }
  }
}
