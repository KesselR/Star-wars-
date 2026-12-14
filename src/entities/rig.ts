import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, smoothstep } from '../core/math';
import { tint } from '../render/materials';

/**
 * Prozeduraler Capsule-Rig. Absichtlich hinter einer kleinen Schnittstelle (`pose`, Waffen-Anker) versteckt,
 * damit er später gegen ein glTF-Skelett mit AnimationMixer ausgetauscht werden kann, ohne Spiellogik zu ändern.
 */
export type ActionPose =
  | 'none'
  | 'light0'
  | 'light1'
  | 'light2'
  | 'heavy'
  | 'lunge'
  | 'bash'
  | 'stomp'
  | 'telegraph'
  | 'push'
  | 'grab'
  | 'lightning'
  | 'block'
  | 'roll'
  | 'stagger'
  | 'flail'
  | 'held'
  | 'kneel'
  | 'shoot'
  | 'fall'
  | 'jump'
  | 'cast'
  | 'dead'
  | 'finisher';

export interface PoseInput {
  speed: number; // 0..1 normiert
  action: ActionPose;
  t: number; // 0..1 Fortschritt innerhalb der Aktion
  dt: number;
  time: number;
}

export interface RigStyle {
  name: string;
  skin: number;
  cloth: number;
  armor: number;
  accent: number;
  scale: number;
  bulk: number;
  weapon: 'saber' | 'baton' | 'rifle' | 'pistol' | 'none';
  bladeColor?: [number, number, number];
  shield?: boolean;
  cloak?: boolean;
  heavyArmor?: boolean;
}

type KF = [t: number, sRx: number, sRz: number, eRx: number, torsoY: number, lean: number];
const IDLE: KF = [0, -0.65, 0, -1.15, 0, 0];
const ATTACKS: Record<string, KF[]> = {
  light0: [
    IDLE,
    [0.3, -1.9, -0.9, -0.9, 0.7, 0.05],
    [0.55, -1.5, 0.9, -0.3, -0.8, 0.12],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  light1: [
    IDLE,
    [0.3, -1.7, 0.9, -0.8, -0.7, 0.05],
    [0.55, -1.4, -0.9, -0.3, 0.8, 0.12],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  light2: [
    IDLE,
    [0.38, -3.0, 0, -0.4, 0, -0.18],
    [0.62, -1.2, 0, -0.2, 0, 0.35],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  heavy: [
    IDLE,
    [0.5, -3.1, -0.3, -0.3, 0.5, -0.28],
    [0.68, -0.9, 0.25, -0.1, -0.4, 0.45],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  lunge: [
    IDLE,
    [0.4, -1.0, 0.2, -0.3, 0.3, -0.25],
    [0.6, -1.55, 0, -0.05, -0.2, 0.5],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  bash: [
    IDLE,
    [0.4, -0.5, -0.2, -1.0, 0.4, -0.2],
    [0.6, -1.4, 0.2, -0.2, -0.4, 0.4],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  telegraph: [IDLE, [0.5, -2.4, -0.2, -0.5, 0.2, -0.2], [1, -2.5, -0.2, -0.5, 0.25, -0.22]],
  stomp: [
    IDLE,
    [0.5, -2.5, -0.4, -0.5, 0, -0.3],
    [0.7, -0.6, 0, -0.6, 0, 0.5],
    [1, IDLE[1], 0, IDLE[3], 0, 0],
  ],
  finisher: [
    IDLE,
    [0.35, -2.9, 0, -0.3, 0, -0.2],
    [0.6, -0.8, 0.1, -0.1, 0, 0.5],
    [1, -0.8, 0.1, -0.1, 0, 0.3],
  ],
};

function sampleKF(kfs: KF[], t: number): KF {
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i],
      b = kfs[i + 1];
    if (t <= b[0]) {
      const k = smoothstep(a[0], b[0], t);
      return a.map((v, j) => (j === 0 ? t : v + (b[j] - v) * k)) as KF;
    }
  }
  return kfs[kfs.length - 1];
}

const cache = new Map<
  string,
  {
    body: THREE.BufferGeometry;
    arm: THREE.BufferGeometry;
    leg: THREE.BufferGeometry;
    extra: THREE.BufferGeometry | null;
  }
>();

function geoms(s: RigStyle): {
  body: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
  extra: THREE.BufferGeometry | null;
} {
  const hit = cache.get(s.name);
  if (hit) return hit;
  const box = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    c: number,
  ): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    return tint(g, c);
  };
  const sph = (r: number, x: number, y: number, z: number, c: number, sy = 1): THREE.BufferGeometry => {
    const g = new THREE.SphereGeometry(r, 12, 10);
    g.scale(1, sy, 1);
    g.translate(x, y, z);
    return tint(g, c);
  };
  const parts: THREE.BufferGeometry[] = [
    box(0.42, 0.34, 0.24, 0, 0.1, 0, s.cloth), // Becken
    box(0.46, 0.4, 0.26, 0, 0.45, 0, s.armor), // Brustpanzer
    box(0.3, 0.1, 0.16, 0, 0.68, 0, s.cloth), // Nacken/Schulterband
    sph(0.14, 0, 0.86, 0, s.skin),
    box(0.3, 0.1, 0.05, 0, 0.88, 0.11, s.accent), // Visier/Augenband
    box(0.46, 0.06, 0.28, 0, 0.27, 0, s.accent), // Gürtel
  ];
  if (s.name === 'player') parts.push(box(0.5, 0.5, 0.06, 0, 0.42, -0.15, 0x2e2418)); // Rucksack/Mantelteil
  if (s.name === 'scout' || s.name === 'shooter') parts.push(sph(0.165, 0, 0.88, 0, s.armor, 0.9));
  if (s.name === 'shield')
    parts.push(sph(0.17, 0, 0.88, 0, s.armor, 0.95), box(0.62, 0.12, 0.3, 0, 0.66, 0, s.armor));
  if (s.name === 'boss')
    parts.push(sph(0.16, 0, 0.9, 0, 0x1a1a1f, 1), box(0.58, 0.14, 0.32, 0, 0.68, 0, 0x1a1a1f));
  const body = mergeGeometries(parts)!;
  const armGeo = new THREE.CapsuleGeometry(0.075, 0.22, 4, 8);
  armGeo.translate(0, -0.19, 0);
  const arm = tint(armGeo, s.cloth);
  const legGeo = new THREE.CapsuleGeometry(0.105, 0.6, 4, 8);
  legGeo.translate(0, -0.45, 0);
  const boot = new THREE.BoxGeometry(0.2, 0.12, 0.34);
  boot.translate(0, -0.9, 0.05);
  const leg = mergeGeometries([tint(legGeo, s.cloth), tint(boot, 0x1c1710)])!;
  let extra: THREE.BufferGeometry | null = null;
  if (s.heavyArmor) {
    extra = mergeGeometries([
      box(0.34, 0.26, 0.34, 0.38, 0.62, 0, s.armor),
      box(0.34, 0.26, 0.34, -0.38, 0.62, 0, s.armor),
      box(0.56, 0.5, 0.34, 0, 0.45, 0.05, s.accent),
    ])!;
  }
  const r = { body, arm, leg, extra };
  cache.set(s.name, r);
  return r;
}

export class Rig {
  readonly root = new THREE.Group();
  readonly pivot = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private shL = new THREE.Group();
  private shR = new THREE.Group();
  private elL = new THREE.Group();
  private elR = new THREE.Group();
  private hipL = new THREE.Group();
  private hipR = new THREE.Group();
  readonly bladeTip = new THREE.Object3D();
  readonly bladeBase = new THREE.Object3D();
  readonly hand = new THREE.Object3D();
  readonly muzzle = new THREE.Object3D();
  readonly mat: THREE.MeshStandardMaterial;
  private blade: THREE.Mesh | null = null;
  private bladeMat: THREE.MeshBasicMaterial | null = null;
  shield: THREE.Mesh | null = null;
  armor: THREE.Mesh | null = null;
  private cloak: THREE.Mesh | null = null;
  private phase = 0;
  private flashV = 0;
  private fall = 0;
  bladeOn = true;
  /** Ragdoll-Modus: Pivot sitzt im Körperzentrum (Physikkörper dreht sich um die Hüfte). */
  ragdoll = false;
  /** Hilfsgröße: Standhöhe der Pivot-Achse (Hüfte) über den Füßen */
  static readonly HIP_Y = 0.95;

  constructor(readonly style: RigStyle) {
    const g = geoms(style);
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1 });
    const mk = (geo: THREE.BufferGeometry): THREE.Mesh => {
      const m = new THREE.Mesh(geo, this.mat);
      m.castShadow = true;
      return m;
    };
    this.root.add(this.pivot);
    this.pivot.position.y = Rig.HIP_Y;
    this.pivot.add(this.hips);
    this.hips.add(this.torso);
    this.torso.add(mk(g.body));
    // Arme
    this.shL.position.set(-0.29, 0.6, 0);
    this.shR.position.set(0.29, 0.6, 0);
    this.elL.position.set(0, -0.38, 0);
    this.elR.position.set(0, -0.38, 0);
    const aL = mk(g.arm),
      aR = mk(g.arm),
      fL = mk(g.arm),
      fR = mk(g.arm);
    for (const a of [aL, aR, fL, fR]) a.castShadow = false; // spart Draw Calls im Schattenpass
    this.shL.add(aL, this.elL);
    this.shR.add(aR, this.elR);
    this.elL.add(fL);
    this.elR.add(fR);
    this.torso.add(this.shL, this.shR);
    // Beine
    this.hipL.position.set(-0.13, 0, 0);
    this.hipR.position.set(0.13, 0, 0);
    this.hipL.add(mk(g.leg));
    this.hipR.add(mk(g.leg));
    this.hips.add(this.hipL, this.hipR);
    // Hand-Anker
    this.hand.position.set(0, -0.4, 0);
    this.elR.add(this.hand);
    // Waffe
    if (style.weapon === 'saber') {
      const c = style.bladeColor ?? [0.4, 1.3, 5];
      const hilt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 0.26, 8),
        new THREE.MeshStandardMaterial({ color: 0x8a8f98, metalness: 0.8, roughness: 0.3 }),
      );
      hilt.position.y = -0.04;
      this.bladeMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(c[0], c[1], c[2]),
        toneMapped: false,
        fog: false,
      });
      this.blade = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 1.1, 3, 8), this.bladeMat);
      this.blade.position.y = -0.74;
      this.bladeBase.position.y = -0.2;
      this.bladeTip.position.y = -1.32;
      this.hand.add(hilt, this.blade, this.bladeBase, this.bladeTip);
    } else if (style.weapon === 'baton') {
      const b = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.04, 0.7, 6),
        new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.5, roughness: 0.4 }),
      );
      b.position.y = -0.3;
      b.castShadow = true;
      this.bladeBase.position.y = -0.0;
      this.bladeTip.position.y = -0.65;
      this.hand.add(b, this.bladeBase, this.bladeTip);
    } else if (style.weapon === 'rifle' || style.weapon === 'pistol') {
      const L = style.weapon === 'rifle' ? 1.0 : 0.32;
      const gun = new THREE.Mesh(
        new THREE.BoxGeometry(0.07, L, 0.1),
        new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.6, roughness: 0.4 }),
      );
      gun.position.y = -L / 2 + 0.1;
      gun.castShadow = true;
      this.muzzle.position.y = -L + 0.1;
      this.hand.add(gun, this.muzzle);
    }
    if (style.shield) {
      const sh = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 1.15, 0.08),
        new THREE.MeshStandardMaterial({
          color: 0x4f6f78,
          metalness: 0.5,
          roughness: 0.35,
          emissive: new THREE.Color(0.0, 0.25, 0.35),
        }),
      );
      sh.position.set(0, 0.3, 0.34);
      sh.castShadow = true;
      this.torso.add(sh);
      this.shield = sh;
    }
    if (g.extra) {
      this.armor = mk(g.extra);
      this.torso.add(this.armor);
    }
    if (style.cloak) {
      const c = new THREE.Mesh(
        new THREE.PlaneGeometry(0.7, 1.35, 1, 4),
        new THREE.MeshStandardMaterial({ color: 0x151118, roughness: 0.9, side: THREE.DoubleSide }),
      );
      c.position.set(0, 0.0, -0.18);
      c.castShadow = true;
      this.torso.add(c);
      this.cloak = c;
    }
    this.root.scale.set(style.scale * style.bulk, style.scale, style.scale * style.bulk);
  }

  setBladeColor(r: number, g: number, b: number): void {
    this.bladeMat?.color.setRGB(r, g, b);
  }
  setBladeVisible(v: boolean): void {
    if (this.blade) this.blade.visible = v;
  }
  flash(v: number): void {
    this.flashV = v;
  }
  get lightColor(): THREE.Color | null {
    return this.bladeMat?.color ?? null;
  }

  /** Weltpositionen für Klingenspur und Treffer. */
  bladeWorld(tip: THREE.Vector3, base: THREE.Vector3): void {
    this.bladeTip.getWorldPosition(tip);
    this.bladeBase.getWorldPosition(base);
  }
  muzzleWorld(out: THREE.Vector3): void {
    this.muzzle.getWorldPosition(out);
  }

  pose(p: PoseInput): void {
    const { speed, action, t, dt, time } = p;
    const run = clamp(speed, 0, 1);
    this.phase += dt * (2 + run * 9) * (run > 0.04 ? 1 : 0.0);
    const ph = this.phase;
    const sw = Math.sin(ph) * run;
    this.fall =
      action === 'fall' || action === 'jump'
        ? Math.min(1, this.fall + dt * 6)
        : Math.max(0, this.fall - dt * 8);

    // ---- Grundhaltung: Idle-Atmung + Laufzyklus
    const breath = Math.sin(time * 2.2) * 0.02;
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.position.set(0, Rig.HIP_Y - Math.abs(Math.sin(ph)) * 0.06 * run + breath * 0.5, 0);
    this.hips.rotation.set(0, 0, 0);
    this.hips.position.set(0, 0, 0);
    this.torso.rotation.set(run * 0.16 + breath, Math.sin(ph) * 0.15 * run, 0);
    this.hipL.rotation.set(sw * 0.95, 0, 0);
    this.hipR.rotation.set(-sw * 0.95, 0, 0);
    this.shL.rotation.set(-0.35 - sw * 0.7, 0, 0.12);
    this.elL.rotation.set(-0.5, 0, 0);
    this.shR.rotation.set(IDLE[1] + sw * 0.15, 0, -0.08);
    this.elR.rotation.set(IDLE[3], 0, 0);
    this.torso.position.set(0, 0, 0);

    const setBoth = (
      sL: [number, number, number],
      eL: number,
      sR: [number, number, number],
      eR: number,
    ): void => {
      this.shL.rotation.set(sL[0], sL[1], sL[2]);
      this.elL.rotation.set(eL, 0, 0);
      this.shR.rotation.set(sR[0], sR[1], sR[2]);
      this.elR.rotation.set(eR, 0, 0);
    };

    const kf = ATTACKS[action];
    if (kf) {
      const k = sampleKF(kf, t);
      this.shR.rotation.set(k[1], 0, k[2]);
      this.elR.rotation.set(k[3], 0, 0);
      this.torso.rotation.set(k[5], k[4], 0);
      this.hips.rotation.y = k[4] * 0.35;
      if (action === 'stomp') {
        this.shL.rotation.set(k[1], 0, 0.4);
        this.hipR.rotation.set(-1.1 * Math.sin(Math.min(1, t * 2) * Math.PI), 0, 0);
      } else if (action === 'lunge' || action === 'heavy') {
        this.hipL.rotation.x = -0.5 * Math.sin(t * Math.PI);
        this.hipR.rotation.x = 0.4 * Math.sin(t * Math.PI);
      }
    } else {
      switch (action) {
        case 'push': {
          const k = smoothstep(0.0, 0.35, t) * (1 - smoothstep(0.7, 1, t));
          const thrust = smoothstep(0.3, 0.45, t);
          setBoth(
            [-0.2 - thrust * 1.35, 0, 0.1 + (1 - thrust) * 0.4],
            -0.3 * (1 - thrust),
            [-0.2 - thrust * 1.35, 0, -0.1 - (1 - thrust) * 0.4],
            -0.3 * (1 - thrust),
          );
          this.torso.rotation.set(0.2 * thrust - 0.2 * (1 - thrust) * k, 0, 0);
          break;
        }
        case 'grab':
          setBoth([-1.2, 0, 0.1], -0.2, [-1.7, 0, -0.2], -0.1);
          this.torso.rotation.set(-0.12, 0, 0);
          this.shR.rotation.z += Math.sin(time * 30) * 0.02;
          break;
        case 'lightning':
          setBoth(
            [-1.5, 0, 0.45 + Math.sin(time * 40) * 0.05],
            -0.1,
            [-1.5, 0, -0.45 + Math.sin(time * 41) * 0.05],
            -0.1,
          );
          this.torso.rotation.set(-0.08, Math.sin(time * 35) * 0.04, 0);
          break;
        case 'cast':
          setBoth([-1.0, 0, 0.5], -0.2, [-2.7, 0, -0.4], -0.1);
          this.torso.rotation.set(-0.2, 0, 0);
          break;
        case 'block':
          setBoth([-1.1, 0, 0.3], -1.4, [-1.2, 0, 0.5], -1.5);
          this.torso.rotation.set(-0.1, -0.2, 0);
          break;
        case 'roll': {
          const a = t * Math.PI * 2;
          this.pivot.rotation.x = a;
          this.pivot.position.y = Rig.HIP_Y * 0.7;
          setBoth([-1.5, 0, 0.3], -1.6, [-1.5, 0, -0.3], -1.6);
          this.hipL.rotation.x = -1.5;
          this.hipR.rotation.x = -1.5;
          this.torso.rotation.x = 0.7;
          break;
        }
        case 'stagger': {
          const k = Math.sin(t * Math.PI);
          this.torso.rotation.set(-0.5 * k, 0, 0.1 * k);
          setBoth([-0.2 - k * 0.8, 0, 0.9 * k], -0.4, [-0.2 - k * 0.8, 0, -0.9 * k], -0.4);
          this.hips.position.z = -0.12 * k;
          break;
        }
        case 'flail': {
          const f = time * 16;
          setBoth(
            [Math.sin(f) * 1.3 - 1.2, 0, 0.6 + Math.sin(f * 1.3) * 0.4],
            -0.4,
            [Math.sin(f * 1.1 + 1) * 1.3 - 1.2, 0, -0.6 + Math.sin(f * 1.7) * 0.4],
            -0.4,
          );
          this.hipL.rotation.x = Math.sin(f * 0.9) * 0.9;
          this.hipR.rotation.x = Math.sin(f * 1.2 + 2) * 0.9;
          this.torso.rotation.set(Math.sin(f * 0.7) * 0.3, 0, Math.sin(f * 0.6) * 0.2);
          break;
        }
        case 'held': {
          const f = time * 3;
          setBoth([-2.8, 0, 0.35], -0.2, [-2.8, 0, -0.35], -0.2);
          this.hipL.rotation.set(Math.sin(f) * 0.25, 0, 0.1);
          this.hipR.rotation.set(Math.sin(f + 2) * 0.25, 0, -0.1);
          this.torso.rotation.set(-0.15, 0, Math.sin(f * 0.8) * 0.15);
          break;
        }
        case 'kneel':
          this.pivot.position.y = Rig.HIP_Y * 0.62;
          this.hipL.rotation.x = -1.4;
          this.hipR.rotation.x = -0.4;
          setBoth([-0.3, 0, 0.2], -0.4, [-0.3, 0, -0.2], -0.4);
          this.torso.rotation.set(0.35 + breath, 0, 0);
          break;
        case 'shoot':
          setBoth([-1.35, 0, 0.35], -0.35, [-1.5, 0, -0.08], -0.08);
          this.torso.rotation.set(-0.05, 0.25, 0);
          break;
        case 'fall':
          setBoth([-2.6, 0, 0.5], -0.2, [-2.6, 0, -0.5], -0.2);
          this.hipL.rotation.set(-0.3, 0, 0.3);
          this.hipR.rotation.set(0.2, 0, -0.3);
          break;
        case 'jump':
          this.hipL.rotation.x = -0.7;
          this.hipR.rotation.x = 0.3;
          this.shL.rotation.set(-1.3, 0, 0.7);
          break;
        case 'dead':
          this.pivot.rotation.x = (-Math.PI / 2) * Math.min(1, t * 3);
          this.pivot.position.y = 0.2 + (Rig.HIP_Y - 0.2) * (1 - Math.min(1, t * 3));
          setBoth([-0.5, 0, 0.6], -0.2, [-0.3, 0, -0.6], -0.2);
          break;
        default:
          if (this.style.weapon === 'rifle' || this.style.weapon === 'pistol') {
            setBoth([-0.9, 0, 0.3], -0.6, [-1.0, 0, -0.1], -0.7);
          }
          break;
      }
    }
    if (this.ragdoll) {
      this.pivot.position.set(0, 0, 0);
      this.pivot.rotation.set(0, 0, 0);
    }
    if (this.cloak) {
      this.cloak.rotation.x = 0.12 + run * 0.4 + Math.sin(time * 2.5) * 0.03;
      this.cloak.position.y = -0.05;
    }
    if (this.flashV > 0.001) {
      this.mat.emissive.setRGB(this.flashV * 1.6, this.flashV * 1.2, this.flashV * 0.9);
      this.flashV = Math.max(0, this.flashV - dt * 7);
    } else this.mat.emissive.setRGB(0, 0, 0);
  }

  dispose(): void {
    this.mat.dispose();
  }
}
