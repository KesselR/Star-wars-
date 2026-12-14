import { PerfOverlay } from './systems/perf';
import * as THREE from 'three';
import { EventBus } from './core/events';
import { FixedLoop } from './core/loop';
import { StateMachine } from './core/state';
import { ComboCalculator, type ActionKind } from './core/combo';
import { TokenPool } from './core/tokens';
import { computeRank, type RunStats } from './core/scoring';
import { clamp } from './core/math';
import { GameRenderer, type Quality } from './render/scene';
import { Particles } from './render/particles';
import { WaveRings } from './render/effects';
import { Physics } from './systems/physics';
import { Input } from './systems/input';
import { AudioSystem } from './systems/audio';
import { UI } from './systems/ui';
import { CameraSystem } from './systems/camera';
import { Projectiles } from './systems/projectiles';
import { WaveDirector } from './systems/waves';
import { Arena } from './world/arena';
import { Environment } from './world/environment';
import { PropManager } from './world/props';
import { CraneSystem } from './world/crane';
import { Towers } from './world/towers';
import { Player } from './entities/player';
import { Enemy } from './entities/enemy';
import { Boss } from './entities/boss';
import { BRIDGE_COUNT } from './world/layout';

interface Scheduled {
  t: number;
  fn: () => void;
}

const LS = {
  get: (k: string, d: string): string => {
    try {
      return localStorage.getItem(`wipfelfall.${k}`) ?? d;
    } catch {
      return d;
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(`wipfelfall.${k}`, v);
    } catch {
      /* Speicher evtl. gesperrt – Einstellungen gelten nur für diese Sitzung */
    }
  },
};

export class Game {
  readonly bus = new EventBus();
  readonly sm = new StateMachine();
  readonly gfx: GameRenderer;
  readonly input: Input;
  readonly audio = new AudioSystem();
  readonly ui: UI;
  readonly perf: PerfOverlay;
  readonly fx: Particles;
  readonly waveRings: WaveRings;
  readonly arena: Arena;
  readonly env: Environment;
  readonly props: PropManager;
  readonly crane: CraneSystem;
  readonly towers: Towers;
  readonly projectiles: Projectiles;
  readonly tokens = new TokenPool(3);
  readonly combo = new ComboCalculator();
  readonly player: Player;
  readonly camera: CameraSystem;
  readonly waves: WaveDirector;
  readonly loop: FixedLoop;
  enemies: Enemy[] = [];
  boss: Boss | null = null;
  lockTarget: Enemy | null = null;

  stats = { score: 0, kills: 0, abyssKills: 0, envKills: 0, seconds: 0 };
  private hitstopT = 0;
  private slowT = 0;
  private slowScale = 1;
  private wasRush = false;
  private timers: Scheduled[] = [];
  private frames = 0;
  private fpsAcc = 0;
  fps = 60;
  private elapsed = 0;
  private menuAngle = 0;
  private ambAcc = 0;
  private resultShown = false;
  private finisherActive = false;
  private bossHudShown = false;
  private autostart = false;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    readonly phys: Physics,
  ) {
    const quality = LS.get('quality', 'medium') as Quality;
    this.gfx = new GameRenderer(canvas);
    this.input = new Input(canvas);
    this.input.sensitivity = 0.0024 * parseFloat(LS.get('sens', '1'));
    this.audio.volume = parseFloat(LS.get('vol', '0.7'));
    this.audio.musicVolume = parseFloat(LS.get('music', '0.5'));
    this.ui = new UI(
      uiRoot,
      {
        onStart: () => this.startRun(),
        onResume: () => this.resume(),
        onRestart: () => this.restart(),
        onMenu: () => this.restart(false),
        onQuality: (q) => this.setQuality(q),
        onVolume: (v) => {
          this.audio.setVolume(v);
          LS.set('vol', String(v));
        },
        onMusic: (v) => {
          this.audio.setMusicVolume(v);
          LS.set('music', String(v));
        },
        onSens: (v) => {
          this.input.sensitivity = 0.0024 * v;
          LS.set('sens', String(v));
        },
      },
      quality,
    );
    this.fx = new Particles(this.gfx.scene);
    this.waveRings = new WaveRings(this.gfx.scene);
    this.env = new Environment(this.gfx.scene);
    this.arena = new Arena(phys, this.gfx.scene, this.bus);
    this.props = new PropManager(phys, this.gfx.scene);
    this.crane = new CraneSystem(phys, this.gfx.scene, this.props, this.arena);
    this.towers = new Towers(this.gfx.scene, this.arena);
    this.projectiles = new Projectiles(this);
    this.player = new Player(this);
    this.camera = new CameraSystem(this);
    this.waves = new WaveDirector(this);
    this.loop = new FixedLoop(
      (dt) => this.update(dt),
      (a, fdt) => this.render(a, fdt),
    );
    this.wireEvents();
    this.scatterProps();
    this.setQuality(quality, false);
    (this.ui as UI).loaded();
    this.player.reset();
    this.sm.go('menu');
    this.autostart = sessionStorage.getItem('wipfelfall.autostart') === '1';
    sessionStorage.removeItem('wipfelfall.autostart');
    // Audio erst nach einer Nutzerinteraktion starten
    const unlock = (): void => {
      this.audio.init();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    canvas.addEventListener('mousedown', () => {
      if (this.sm.is('playing', 'boss') && !this.input.pointerLocked) this.input.requestLock();
    });
    document.addEventListener('pointerlockchange', () => {
      if (!this.input.pointerLocked && this.sm.is('playing', 'boss') && !this.finisherActive) this.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.sm.is('playing', 'boss')) this.pause();
    });
    this.perf = new PerfOverlay(document.body, this.gfx.renderer.getContext(), () => ({
      calls: this.gfx.drawStats.calls,
      tris: this.gfx.drawStats.tris,
      quality: this.gfx.quality,
    }));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && this.sm.is('result')) this.restart();
    });
  }

  static async create(canvas: HTMLCanvasElement, uiRoot: HTMLElement): Promise<Game> {
    const phys = new Physics();
    await phys.init();
    const g = new Game(canvas, uiRoot, phys);
    g.loop.start();
    if (g.autostart) g.startRun();
    return g;
  }

  // ====================================================================== Einstellungen / Ablauf
  setQuality(q: Quality, save = true): void {
    this.gfx.setQuality(q);
    this.fx.density = q === 'low' ? 0.4 : q === 'medium' ? 0.8 : 1;
    this.env.setQuality(q);
    if (save) LS.set('quality', q);
  }

  startRun(): void {
    if (!this.sm.is('menu')) return;
    this.sm.go('playing');
    this.ui.showMenu(false);
    this.ui.showHud(true);
    this.audio.init();
    this.input.requestLock();
    this.camera.snapBehind(0);
    this.player.reset();
    this.stats = { score: 0, kills: 0, abyssKills: 0, envKills: 0, seconds: 0 };
    this.later(1.2, () => this.waves.start(1));
    this.ui.banner('Wipfelfall', 'Behaupte die Plattform', 2600);
    this.ui.hint('WASD bewegen · LMB/RMB Schwert · Q Stoß · E Griff · F Blitz · R Block · Shift Rolle', 5000);
  }

  pause(): void {
    if (!this.sm.is('playing', 'boss')) return;
    this.sm.go('paused');
    this.ui.showPause(true);
    this.input.exitLock();
    this.audio.suspend(true);
    this.audio.lightningLoop(false);
    this.audio.stopGrabLoop();
  }
  resume(): void {
    if (!this.sm.is('paused')) return;
    this.sm.go(this.boss ? 'boss' : 'playing');
    this.ui.showPause(false);
    this.input.requestLock();
    this.audio.suspend(false);
  }
  restart(autostart = true): void {
    if (autostart) sessionStorage.setItem('wipfelfall.autostart', '1');
    this.audio.dispose();
    location.reload();
  }
  private later(seconds: number, fn: () => void): void {
    this.timers.push({ t: seconds, fn });
  }
  slow(scale: number, seconds: number): void {
    this.slowScale = scale;
    this.slowT = seconds;
  }
  hitstop(seconds: number): void {
    this.hitstopT = Math.max(this.hitstopT, seconds);
  }

  // ============================================================================ Ereignisse
  private wireEvents(): void {
    const b = this.bus;
    b.on('lightning', (e) => this.audio.lightningLoop(e.on));
    b.on('grabEnd', (e) => {
      if (!e.thrown) this.audio.stopGrabLoop();
    });
    b.on('playerHurt', () => this.ui.damageFlash());
    b.on('hint', (e) => this.ui.hint(e.text, e.ms));
    b.on('banner', (e) => this.ui.banner(e.title, e.sub ?? '', e.ms));
    b.on('crumble', (e) => {
      this.fx.splinters(e, 12, 6);
      this.fx.dust(e, 14, 3);
      this.audio.crumble();
    });
    b.on('boom', (e) => {
      const p = new THREE.Vector3(e.x, e.y, e.z);
      this.fx.dust(p, 30 * e.size, 6 * e.size, 2);
      this.fx.splinters(p, 20 * e.size, 9);
      this.audio.boom(e.size);
      const d = p.distanceTo(this.player.k.pos);
      this.gfx.addShake(clamp(1 - d / 45, 0.1, 0.9) * e.size * 0.6);
    });
    b.on('rush', (e) => {
      if (e.on) {
        this.ui.banner('Kraftrausch', 'Verstärkte Fähigkeiten', 1800);
        this.audio.fanfare();
        this.slow(0.45, 0.5);
        this.gfx.addFlash(0.15);
        this.camera.kickFov(12);
        this.gfx.shockwaveAt(this.player.chest(), 1.4);
      }
    });
  }

  registerAction(kind: ActionKind): void {
    this.combo.register(kind);
  }

  onEnemyKilled(e: Enemy, how: 'sword' | 'force' | 'env' | 'abyss'): void {
    this.stats.kills++;
    let kind: ActionKind | null = null;
    let bonus = 1;
    if (how === 'abyss') {
      this.stats.abyssKills++;
      kind = 'abyss';
      bonus = 1.6;
    } else if (how === 'env') {
      this.stats.envKills++;
      kind = 'env';
      bonus = 1.35;
    }
    if (kind) this.combo.register(kind);
    const pts = Math.round(this.combo.score(e.points) * bonus);
    this.stats.score += pts;
    this.bus.emit('kill', { how, points: pts });
    if (how === 'abyss') this.ui.hint(`Abgrund-Kill  +${pts}`, 1300);
    else if (how === 'env') this.ui.hint(`Umgebungs-Kill  +${pts}`, 1300);
    this.player.heal(e.isBoss ? 0 : 4);
    if (!e.isBoss) this.audio.thud(0.3);
  }

  onBridgeCut(k: number): void {
    this.ui.hint('Brücke gekappt!', 1200);
    const mid = this.arena.bridges[k].midpoint();
    this.fx.dust(mid, 30, 6);
    this.gfx.addShake(0.5);
  }

  /** Wird von Brecher-Stampfern und Ähnlichem aufgerufen: schadet nahen Brückenseilen. */
  damageBridgesNear(pos: THREE.Vector3, radius: number, dmg: number): void {
    for (const { bridge, anchor } of this.arena.allAnchors()) {
      if (Math.hypot(anchor.pos.x - pos.x, anchor.pos.z - pos.z) < radius && bridge.damageAnchor(anchor, dmg))
        this.onBridgeCut(bridge.index);
    }
  }

  onPlayerFell(): void {
    const P = this.player;
    P.hp -= 25;
    P.damageTaken += 25;
    this.combo.onPlayerHit();
    this.ui.damageFlash();
    if (P.hp <= 0) {
      P.hp = 0;
      this.onPlayerDeath();
      return;
    }
    P.respawn();
    this.camera.snapBehind(this.camera.yaw);
    this.ui.hint('Abgestürzt – 25 Lebensverlust', 2200);
  }

  onPlayerDeath(): void {
    if (this.resultShown) return;
    this.slow(0.3, 1.5);
    this.audio.defeat();
    this.bus.emit('defeat', undefined);
    this.later(2.4, () => this.showResult(false));
  }

  private showResult(victory: boolean): void {
    if (this.resultShown) return;
    this.resultShown = true;
    this.stats.seconds = this.elapsed;
    const rs: RunStats = {
      score: this.stats.score,
      maxMultiplier: this.combo.maxMultiplier,
      abyssKills: this.stats.abyssKills,
      envKills: this.stats.envKills,
      seconds: this.elapsed,
      damageTaken: this.player.damageTaken,
      victory,
    };
    const rank = computeRank(rs);
    this.sm.go('result');
    this.input.exitLock();
    this.ui.showHud(false);
    this.ui.bossBar(false);
    this.ui.showResult(victory, rs, rank);
    this.audio.lightningLoop(false);
    this.audio.stopGrabLoop();
  }

  // ============================================================================ Boss-Sequenz
  beginBossSequence(): void {
    const arena = this.arena;
    this.sm.go('boss');
    this.audio.bell();
    this.ui.banner('Der Wächter', 'Die Plattform bricht – nur der Kern bleibt', 4200);
    this.player.setCinematic(true, null);
    this.player.abilities.cancel();
    this.crane.deactivate();
    this.towers.hide();
    this.later(0.2, () => arena.restoreAllRails());
    // Außenbereiche stürzen ein
    let delay = 0.6;
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      const b = arena.bridges[k];
      if (b.intact) {
        this.later(delay, () => b.collapse(Math.random() < 0.5 ? 0 : 1));
        delay += 0.5;
      }
      this.later(delay + 0.3, () => arena.collapseSatellite(k));
      delay += 0.4;
    }
    // Kinematik: Kamera schwenkt über die einbrechende Arena
    const p = this.player.k.pos;
    this.camera.play({
      t: 0,
      dur: 5.2,
      fn: (u, out) => {
        const a = 0.9 + u * 2.2;
        const r = 22 - u * 12;
        out.pos.set(Math.cos(a) * r, 10 - u * 5, Math.sin(a) * r);
        out.look.set(0, 2 + u * 0.5, 0);
        out.fov = 55;
      },
    });
    this.later(2.4, () => {
      this.boss = this.waves.spawnBoss();
      this.audio.telegraph(1);
    });
    this.later(5.4, () => {
      this.player.setCinematic(false);
      this.camera.snapBehind(Math.atan2(-(0 - p.x), -(0 - p.z)));
    });
    this.later(5.2, () =>
      this.ui.hint('Block (R) kurz vor dem Treffer = Parade · Haltung brechen für den Finisher', 5200),
    );
  }

  /** Kinematik für die beiden Finisher: Kamera seitlich-hinter dem Spieler, Boss bleibt im Bild. */
  startFinisher(kind: 'force' | 'sword', boss: Boss): void {
    this.finisherActive = true;
    this.slow(0.55, 6);
    const P = this.player.k.pos;
    const dir = new THREE.Vector3(boss.k.pos.x - P.x, 0, boss.k.pos.z - P.z);
    if (dir.lengthSq() < 0.01) dir.set(0, 0, -1);
    dir.normalize();
    const perp = new THREE.Vector3(-dir.z, 0, dir.x);
    const start = P.clone();
    this.camera.play({
      t: 0,
      dur: 8,
      fn: (u, out) => {
        const bp = boss.k.pos;
        const swing = kind === 'force' ? 0.6 + u * 0.9 : 1.2 + u * 0.5;
        out.pos
          .copy(start)
          .addScaledVector(dir, -3.4 + u * 2.0)
          .addScaledVector(perp, 2.4 * swing);
        out.pos.y = 1.7 + u * 1.2;
        out.look.set(bp.x, Math.max(bp.y, -8) + 1.3, bp.z);
        out.fov = kind === 'force' ? 52 : 46;
      },
    });
  }

  onBossDefeated(kind: 'force' | 'sword'): void {
    this.bus.emit('victory', undefined);
    this.stats.score += this.combo.score(3000);
    this.stats.kills++;
    this.finisherActive = true;
    this.audio.fanfare();
    this.ui.bossBar(false);
    this.ui.banner(
      'Der Wächter ist gefallen',
      kind === 'force' ? 'Kraftgriff-Finisher' : 'Schwert-Finisher',
      3200,
    );
    this.slow(0.4, 1.4);
    this.later(3.6, () => {
      this.player.setCinematic(false);
      this.showResult(true);
    });
  }

  // ============================================================================ Requisiten
  private scatterProps(): void {
    const pts: [number, number, 'crate' | 'barrel'][] = [
      [-5, -3, 'crate'],
      [-5.8, -2.2, 'crate'],
      [6, 4, 'barrel'],
      [6.9, 3.2, 'barrel'],
      [-2, 7.5, 'crate'],
      [3, -7, 'barrel'],
      [8, -4, 'crate'],
      [-8, 4, 'barrel'],
      [0, -9, 'crate'],
      [-9, -6, 'barrel'],
    ];
    for (const [x, z, k] of pts) this.props.spawn(k, new THREE.Vector3(x, 0.7, z));
    this.props.spawn('crate', new THREE.Vector3(-5.4, 1.7, -2.6));
  }

  // ================================================================================ Simulation
  private currentScale(realDt: number): number {
    let s = 1;
    if (this.hitstopT > 0) {
      this.hitstopT -= realDt;
      s = Math.min(s, 0.04);
    }
    if (this.slowT > 0) {
      this.slowT -= realDt;
      s = Math.min(s, this.slowScale);
    }
    if (this.combo.inRush) s = Math.min(s, 0.85);
    return s;
  }

  update(dt: number): void {
    this.input.poll();
    if (this.sm.is('loading', 'menu')) {
      this.input.endStep();
      return;
    }
    if (this.sm.is('playing', 'boss') && this.input.pressed('pause')) this.pause();
    else if (this.sm.is('paused') && this.input.pressed('pause')) this.resume();
    if (this.sm.is('paused')) {
      this.input.endStep();
      return;
    }
    const sdt = dt * this.currentScale(dt);
    // geplante Ereignisse (in Spielzeit)
    for (let i = this.timers.length - 1; i >= 0; i--) {
      this.timers[i].t -= sdt;
      if (this.timers[i].t <= 0) {
        const f = this.timers[i].fn;
        this.timers.splice(i, 1);
        f();
      }
    }
    if (this.sm.is('playing', 'boss')) this.elapsed += sdt;

    this.updateLock();
    for (const e of this.enemies) e.update(sdt);
    if (this.boss) this.boss.clampToArena();
    this.player.update(sdt);
    this.projectiles.update(sdt);
    this.props.update(sdt);
    this.crane.update(sdt);
    this.arena.update(sdt);
    this.phys.step(Math.max(sdt, 1 / 2000));
    this.impacts();
    this.waves.update(sdt);
    this.combo.update(sdt);
    if (this.combo.rushJustStarted) {
      this.combo.rushJustStarted = false;
      this.wasRush = true;
      this.bus.emit('rush', { on: true });
    } else if (this.wasRush && !this.combo.inRush) {
      this.wasRush = false;
      this.bus.emit('rush', { on: false });
    }
    // Aufräumen
    if (this.enemies.some((e) => e.removed)) this.enemies = this.enemies.filter((e) => !e.removed);
    // Musikintensität
    const alive = this.waves.aliveCount();
    this.audio.intensity =
      this.boss && this.boss.alive ? 1 : clamp(alive / 7, 0, 0.9) * (this.sm.is('playing') ? 1 : 0.3);
    this.input.endStep();
  }

  private updateLock(): void {
    const cam = this.gfx.camera;
    const aim = this.camera.aimDir();
    let best: Enemy | null = null;
    let bestScore = 1e9;
    const P = this.player.k.pos;
    for (const e of this.enemies) {
      if (!e.targetable || e.isHeld) continue;
      const c = e.chest();
      const dist = Math.hypot(c.x - P.x, c.z - P.z);
      if (dist > 18) continue;
      const ang = c.sub(cam.position).normalize().angleTo(aim);
      if (ang > 0.85) continue;
      const sc = ang * 4 + dist * 0.12 - (e === this.lockTarget ? 0.9 : 0);
      if (sc < bestScore) {
        bestScore = sc;
        best = e;
      }
    }
    this.lockTarget = best;
  }

  /** Aufprallschaden durch Requisiten, Ragdolls, Kranstämme (Energie ~ ½·m·v²). */
  private impacts(): void {
    const P = this.player;
    const pc = P.chest();
    for (const p of this.props.props) {
      if (p.dead) continue;
      const v = p.obj.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed < 6 || (p.hot <= 0 && speed < 9)) continue;
      const pos = p.obj.pos;
      const dirH = new THREE.Vector3(v.x, 0, v.z);
      if (dirH.lengthSq() > 1e-4) dirH.normalize();
      const dmg = Math.min(95, 0.5 * p.mass * speed * speed * 0.0085);
      for (const e of this.enemies) {
        if (!e.targetable || e.isHeld || p.hitIds.has(e.id)) continue;
        const c = e.chest();
        if (c.distanceTo(pos) > p.radius + 0.55) continue;
        p.hitIds.add(e.id);
        e.takeHit({
          dmg,
          dir: dirH.clone(),
          knock: Math.min(22, speed * 0.9),
          up: 3,
          kind: 'prop',
          ragdoll: true,
          posture: 25,
          stun: 40,
        });
        this.fx.sparks(c, 12, [3, 2, 1], 7);
        this.fx.splinters(c, 8, 6);
        this.gfx.addShake(0.35);
        this.hitstop(0.05);
        this.audio.hit(0.9);
        this.bus.emit('hit', { x: c.x, y: c.y, z: c.z, power: 1, kind: 'prop' });
      }
      // Spieler wird ebenfalls getroffen (Boss-Stoß, schwingende Stämme)
      if (
        !p.grabbed &&
        !p.hitIds.has(-1) &&
        pos.distanceTo(pc) < p.radius + 0.5 &&
        p.obj.body.linvel().y > -30
      ) {
        p.hitIds.add(-1);
        P.hurt(Math.min(28, speed * 1.4), pos, { knock: 6, unblockable: true, kind: 'prop' });
      }
      if (speed > 9) {
        if (this.arena.damageRails(pos.x, pos.z, 1.2, speed * 2.4)) this.audio.crumble();
        for (const { bridge, anchor } of this.arena.allAnchors()) {
          if (anchor.pos.distanceTo(pos) < p.radius + 0.9 && bridge.damageAnchor(anchor, 40))
            this.onBridgeCut(bridge.index);
        }
      }
    }
    // geschleuderte Gegner treffen andere
    for (const e of this.enemies) {
      if (!e.ragdoll || e.thrown <= 0) continue;
      const v = e.ragdoll.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed < 8) continue;
      const pos = e.ragdoll.pos;
      for (const o of this.enemies) {
        if (o === e || !o.targetable || o.isRagdoll || o.isHeld) continue;
        if (o.chest().distanceTo(pos) > 1.4) continue;
        const dir = new THREE.Vector3(v.x, 0, v.z).normalize();
        o.takeHit({
          dmg: speed * 1.8,
          dir,
          knock: speed * 0.6,
          up: 3,
          kind: 'throw',
          ragdoll: true,
          posture: 20,
          stun: 30,
        });
        this.fx.sparks(pos, 10, [3, 2, 1], 7);
        this.gfx.addShake(0.25);
        this.audio.hit(0.7);
      }
    }
  }

  // ================================================================================== Rendern
  render(alpha: number, frameDt: number): void {
    const t0 = this.gfx.camera;
    void t0;
    this.frames++;
    this.perf.frame(frameDt);
    this.fpsAcc += frameDt;
    if (this.fpsAcc >= 0.5) {
      this.fps = this.frames / this.fpsAcc;
      this.frames = 0;
      this.fpsAcc = 0;
    }
    const menu = this.sm.is('loading', 'menu');
    const paused = this.sm.is('paused');
    const sdt = paused ? 0 : frameDt;
    // Kamera
    if (menu) {
      this.menuAngle += frameDt * 0.12;
      const cam = this.gfx.camera;
      cam.position.set(
        Math.cos(this.menuAngle) * 24,
        9 + Math.sin(this.menuAngle * 0.7) * 2,
        Math.sin(this.menuAngle) * 24,
      );
      cam.lookAt(0, 2, 0);
      cam.fov = 58;
      cam.updateProjectionMatrix();
    } else if (!paused) this.camera.update(frameDt, alpha);

    // Entitäten (visuell)
    this.player.renderSync(alpha);
    for (const e of this.enemies) e.renderSync(alpha);
    this.phys.interpolate(alpha);
    this.crane.syncVisual();
    this.fx.update(sdt, window.innerHeight * this.gfx.renderer.getPixelRatio(), this.gfx.camera.fov);
    this.waveRings.update(sdt);
    // Umgebungspartikel
    this.ambAcc += sdt * 7 * this.fx.density;
    while (this.ambAcc > 1) {
      this.ambAcc -= 1;
      this.fx.ambient({ x: this.player.k.pos.x, z: this.player.k.pos.z });
    }
    this.gfx.followShadow(this.player.k.pos);
    this.gfx.setAberration(this.combo.inRush ? 0.8 : 0);
    this.gfx.render(sdt, performance.now() / 1000);
    this.updateHud();
  }

  private updateHud(): void {
    const P = this.player;
    const total = Math.max(1, this.waves.index);
    const waveLabel = this.boss ? 'Boss-Duell' : this.waves.index ? `Welle ${total}/3` : 'Bereit';
    this.ui.update({
      hp: P.hp / P.maxHp,
      stamina: P.stamina / 100,
      force: P.force.ratio,
      mult: this.combo.multiplier,
      comboMeter: this.combo.meter / 100,
      rush: this.combo.inRush,
      score: this.stats.score,
      wave: waveLabel,
      enemies: this.boss ? (this.boss.alive ? 1 : 0) : this.waves.aliveCount(),
      area: this.arena.areaRatio(),
    });
    // Zielmarker
    const lt = this.lockTarget;
    if (lt && this.sm.is('playing', 'boss')) {
      const v = lt
        .chest()
        .add(new THREE.Vector3(0, 0.6, 0))
        .project(this.gfx.camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      this.ui.setTarget(
        (v.x * 0.5 + 0.5) * window.innerWidth,
        (-v.y * 0.5 + 0.5) * window.innerHeight,
        vis,
        lt.hp / lt.maxHp,
        lt.maxArmor ? lt.armor / lt.maxArmor : 0,
      );
    } else this.ui.setTarget(0, 0, false);
    // Boss-HUD
    const b = this.boss;
    if (b && b.alive && this.sm.is('boss', 'paused')) {
      this.ui.bossBar(true, 'Der Wächter', b.hp / b.maxHp, b.posture / 100, b.phase);
      this.bossHudShown = true;
    } else if (this.bossHudShown && (!b || !b.alive)) {
      this.ui.bossBar(false);
      this.bossHudShown = false;
    }
  }

  // ======================================================================= Debug / Testhooks
  /** Nur für Tests/Diagnose (Playwright, Konsole): `window.__wipfel`. */
  debugApi(): Record<string, unknown> {
    return {
      state: () => this.sm.state,
      fps: () => this.fps,
      calls: () => this.gfx.drawStats.calls,
      tris: () => this.gfx.drawStats.tris,
      enemies: () => this.enemies.filter((e) => !e.dead).length,
      wave: () => this.waves.index,
      hp: () => this.player.hp,
      score: () => this.stats.score,
      area: () => this.arena.areaRatio(),
      bodies: () => this.phys.count,
      boss: () =>
        this.boss
          ? { hp: this.boss.hp, posture: this.boss.posture, phase: this.boss.phase, state: this.boss.bstate }
          : null,
      advance: (s: number) => this.loop.advance(s),
      press: (a: Parameters<Input['debugPress']>[0]) => this.input.debugPress(a),
      release: (a: Parameters<Input['debugRelease']>[0]) => this.input.debugRelease(a),
      key: (c: string, d: boolean) => this.input.debugKey(c, d),
      game: this,
    };
  }
}
