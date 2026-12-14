import * as THREE from 'three';

const VERT = /* glsl */ `
attribute vec3 aVel; attribute vec4 aT; attribute vec4 aColor; attribute vec4 aMisc;
uniform float uTime; uniform float uScale;
varying vec4 vColor; varying float vShape; varying float vAngle; varying float vLife;
void main(){
  float age = uTime - aT.x;
  float t = age / aT.y;
  if (age < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  float drag = aMisc.y;
  float k = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;   // Luftwiderstand analytisch
  vec3 p = position + aVel * k + vec3(0.0, aMisc.x, 0.0) * 0.5 * age * age;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 0.01);
  // Partikel direkt vor der Kamera ausblenden (sonst riesige Sprites / Weißblende)
  float nearFade = smoothstep(1.2, 4.0, depth);
  float fade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.55, 1.0, t)) * nearFade;
  vColor = vec4(aColor.rgb, aColor.a * fade);
  vShape = aT.w; vAngle = aMisc.w + aMisc.z * age; vLife = t;
  gl_PointSize = min(aT.z * uScale / max(0.5, depth), uScale * 0.22);
}`;
const FRAG = /* glsl */ `
varying vec4 vColor; varying float vShape; varying float vAngle; varying float vLife;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float cs = cos(vAngle), sn = sin(vAngle);
  vec2 r = vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y);
  float a;
  if (vShape < 0.5) a = smoothstep(0.5, 0.05, length(c));                 // weicher Punkt (Staub, Glut)
  else if (vShape < 1.5) a = smoothstep(0.5, 0.35, abs(r.x)) * smoothstep(0.06, 0.0, abs(r.y)) ; // Funke/Strich
  else if (vShape < 2.5) { float e = length(vec2(r.x * 1.0, r.y * 2.8)); a = smoothstep(0.5, 0.38, e); a *= 0.7 + 0.3 * step(0.0, r.y); } // Blatt
  else { a = smoothstep(0.5, 0.42, abs(r.x)) * smoothstep(0.5, 0.2, abs(r.y) * 3.0); } // Splitter
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

export const SHAPE = { SOFT: 0, SPARK: 1, LEAF: 2, SHARD: 3 } as const;

export interface EmitOpts {
  pos: THREE.Vector3 | { x: number; y: number; z: number };
  vel?: { x: number; y: number; z: number };
  life: number;
  size: number;
  color: THREE.Color | [number, number, number];
  alpha?: number;
  shape?: number;
  gravity?: number;
  drag?: number;
  spin?: number;
}

/** Ein Partikelpool (Ringpuffer). Bewegung wird komplett im Vertex-Shader berechnet („GPU-Partikel“). */
class Pool {
  readonly points: THREE.Points;
  private cursor = 0;
  private dirty = false;
  private pos: Float32Array;
  private vel: Float32Array;
  private t: Float32Array;
  private col: Float32Array;
  private misc: Float32Array;
  private geo = new THREE.BufferGeometry();
  readonly mat: THREE.ShaderMaterial;

  constructor(
    readonly capacity: number,
    additive: boolean,
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.t = new Float32Array(capacity * 4);
    this.col = new Float32Array(capacity * 4);
    this.misc = new Float32Array(capacity * 4);
    this.t.fill(-1000);
    const mk = (a: Float32Array, n: number): THREE.BufferAttribute =>
      new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', mk(this.pos, 3));
    this.geo.setAttribute('aVel', mk(this.vel, 3));
    this.geo.setAttribute('aT', mk(this.t, 4));
    this.geo.setAttribute('aColor', mk(this.col, 4));
    this.geo.setAttribute('aMisc', mk(this.misc, 4));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 20 : 15;
  }

  emit(time: number, o: EmitOpts): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const c = o.color;
    const p = o.pos;
    this.pos.set([p.x, p.y, p.z], i * 3);
    const v = o.vel ?? { x: 0, y: 0, z: 0 };
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.t.set([time, o.life, o.size, o.shape ?? 0], i * 4);
    if (Array.isArray(c)) this.col.set([c[0], c[1], c[2], o.alpha ?? 1], i * 4);
    else this.col.set([c.r, c.g, c.b, o.alpha ?? 1], i * 4);
    this.misc.set([o.gravity ?? 0, o.drag ?? 0, o.spin ?? 0, Math.random() * 6.28], i * 4);
    this.dirty = true;
  }

  flush(time: number, scale: number): void {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uScale.value = scale;
    if (!this.dirty) return;
    for (const n of ['position', 'aVel', 'aT', 'aColor', 'aMisc'])
      (this.geo.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
    this.dirty = false;
  }
}

export class Particles {
  private add: Pool;
  private norm: Pool;
  time = 0;
  /** Qualitätsfaktor (0..1) skaliert die Menge je Burst. */
  density = 1;

  constructor(scene: THREE.Scene) {
    this.add = new Pool(5000, true);
    this.norm = new Pool(7000, false);
    scene.add(this.norm.points, this.add.points);
  }

  emit(additive: boolean, o: EmitOpts): void {
    (additive ? this.add : this.norm).emit(this.time, o);
  }

  update(dt: number, viewportHeight: number, fov: number): void {
    this.time += dt;
    const scale = viewportHeight / (2 * Math.tan((fov * Math.PI) / 360));
    this.add.flush(this.time, scale);
    this.norm.flush(this.time, scale);
  }

  // ---- fertige Effekte -------------------------------------------------------------------------
  private n(count: number): number {
    return Math.max(1, Math.round(count * this.density));
  }

  dust(p: { x: number; y: number; z: number }, count = 12, spread = 2.5, up = 1.2): void {
    for (let i = 0; i < this.n(count); i++) {
      const a = Math.random() * 6.28,
        s = Math.random() * spread;
      this.emit(false, {
        pos: p,
        vel: { x: Math.cos(a) * s, y: Math.random() * up, z: Math.sin(a) * s },
        life: 0.8 + Math.random() * 0.8,
        size: 38 + Math.random() * 40,
        color: [0.78, 0.68, 0.5],
        alpha: 0.35,
        shape: SHAPE.SOFT,
        drag: 2.2,
        gravity: 0.4,
      });
    }
  }
  sparks(
    p: { x: number; y: number; z: number },
    count = 14,
    color: [number, number, number] = [3.0, 2.0, 0.8],
    speed = 7,
  ): void {
    for (let i = 0; i < this.n(count); i++) {
      const a = Math.random() * 6.28,
        e = Math.random() * 1.6 - 0.2,
        s = speed * (0.4 + Math.random());
      this.emit(true, {
        pos: p,
        vel: { x: Math.cos(a) * s, y: e * s * 0.8 + 1, z: Math.sin(a) * s },
        life: 0.25 + Math.random() * 0.35,
        size: 20 + Math.random() * 16,
        color,
        shape: SHAPE.SPARK,
        gravity: -14,
        drag: 1.2,
        spin: 0,
      });
    }
  }
  splinters(p: { x: number; y: number; z: number }, count = 16, speed = 7): void {
    for (let i = 0; i < this.n(count); i++) {
      const a = Math.random() * 6.28,
        s = speed * (0.3 + Math.random());
      this.emit(false, {
        pos: p,
        vel: { x: Math.cos(a) * s, y: 2 + Math.random() * s * 0.7, z: Math.sin(a) * s },
        life: 1 + Math.random() * 0.8,
        size: 22 + Math.random() * 16,
        color: [0.45 + Math.random() * 0.2, 0.3, 0.18],
        shape: SHAPE.SHARD,
        gravity: -16,
        drag: 0.4,
        spin: (Math.random() - 0.5) * 14,
      });
    }
  }
  leaves(p: { x: number; y: number; z: number }, dir: { x: number; z: number }, count = 24, speed = 9): void {
    for (let i = 0; i < this.n(count); i++) {
      const j = (Math.random() - 0.5) * 1.2;
      const c: [number, number, number] =
        Math.random() < 0.25
          ? [0.7, 0.55, 0.15]
          : [0.2 + Math.random() * 0.2, 0.5 + Math.random() * 0.25, 0.15];
      this.emit(false, {
        pos: {
          x: p.x + (Math.random() - 0.5) * 2,
          y: p.y + Math.random() * 1.2,
          z: p.z + (Math.random() - 0.5) * 2,
        },
        vel: {
          x: (dir.x + j * dir.z) * speed * (0.4 + Math.random()),
          y: 1 + Math.random() * 4,
          z: (dir.z - j * dir.x) * speed * (0.4 + Math.random()),
        },
        life: 1.4 + Math.random() * 1.2,
        size: 26 + Math.random() * 18,
        color: c,
        shape: SHAPE.LEAF,
        gravity: -2.2,
        drag: 1.6,
        spin: (Math.random() - 0.5) * 10,
      });
    }
  }
  /** Ambiente Blätter/Pollen im Licht. */
  ambient(center: { x: number; z: number }): void {
    this.emit(true, {
      pos: {
        x: center.x + (Math.random() - 0.5) * 40,
        y: 1 + Math.random() * 10,
        z: center.z + (Math.random() - 0.5) * 40,
      },
      vel: { x: (Math.random() - 0.5) * 0.8, y: 0.2 + Math.random() * 0.4, z: (Math.random() - 0.5) * 0.8 },
      life: 5 + Math.random() * 4,
      size: 10 + Math.random() * 10,
      color: [1.0, 0.85, 0.5],
      alpha: 0.35,
      shape: SHAPE.SOFT,
    });
  }
  embers(p: { x: number; y: number; z: number }, count = 20): void {
    for (let i = 0; i < this.n(count); i++) {
      this.emit(true, {
        pos: p,
        vel: { x: (Math.random() - 0.5) * 6, y: Math.random() * 6, z: (Math.random() - 0.5) * 6 },
        life: 0.6 + Math.random() * 0.8,
        size: 24,
        color: [3, 1.2, 0.4],
        shape: SHAPE.SOFT,
        gravity: -4,
        drag: 1,
      });
    }
  }
  forceBurst(
    p: { x: number; y: number; z: number },
    dir: { x: number; z: number },
    count = 28,
    color: [number, number, number] = [0.6, 1.6, 3.2],
  ): void {
    for (let i = 0; i < this.n(count); i++) {
      const j = (Math.random() - 0.5) * 1.2;
      this.emit(true, {
        pos: p,
        vel: {
          x: (dir.x + j * dir.z) * 14 * (0.4 + Math.random()),
          y: (Math.random() - 0.3) * 3,
          z: (dir.z - j * dir.x) * 14 * (0.4 + Math.random()),
        },
        life: 0.4 + Math.random() * 0.3,
        size: 34,
        color,
        shape: SHAPE.SOFT,
        drag: 3,
      });
    }
  }
}
