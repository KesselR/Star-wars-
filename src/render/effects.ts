import * as THREE from 'three';

/** Pool aus expandierenden Kraftwellen-Ringen/Kegeln (additiv, kein Raycast, billig). */
export class WaveRings {
  private pool: { mesh: THREE.Mesh; t: number; life: number; max: number; active: boolean }[] = [];
  private mat: THREE.ShaderMaterial;
  constructor(scene: THREE.Scene) {
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: { uK: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} `,
      fragmentShader: `varying vec2 vUv; uniform float uK; uniform vec3 uColor;
        void main(){ float edge = smoothstep(0.0, 0.15, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y)); float side = smoothstep(0.0,0.12,vUv.x)*smoothstep(1.0,0.88,vUv.x);
        gl_FragColor = vec4(uColor * edge * side * (1.0 - uK) * 2.2, 1.0);} `,
    });
    const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true, -Math.PI / 2, Math.PI);
    geo.translate(0, 0.5, 0);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(geo, this.mat.clone());
      m.visible = false;
      m.renderOrder = 25;
      m.frustumCulled = false;
      scene.add(m);
      this.pool.push({ mesh: m, t: 0, life: 0.5, max: 8, active: false });
    }
  }
  /** Kegelförmige Druckwelle (Halbzylinder-Segment) entlang `yaw`. */
  spawn(p: THREE.Vector3, yaw: number, reach: number, spread: number, color: THREE.Color, life = 0.45): void {
    const w = this.pool.find((x) => !x.active) ?? this.pool[0];
    w.active = true;
    w.t = 0;
    w.life = life;
    w.max = reach;
    w.mesh.visible = true;
    w.mesh.position.copy(p);
    w.mesh.rotation.set(0, -yaw + Math.PI / 2, 0);
    (w.mesh.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(color);
    w.mesh.userData.spread = spread;
  }
  update(dt: number): void {
    for (const w of this.pool) {
      if (!w.active) continue;
      w.t += dt;
      const k = w.t / w.life;
      if (k >= 1) {
        w.active = false;
        w.mesh.visible = false;
        continue;
      }
      const r = 0.5 + k * w.max;
      w.mesh.scale.set(r, 1.8, r);
      (w.mesh.material as THREE.ShaderMaterial).uniforms.uK.value = k;
    }
  }
}

/** Gezackter Blitzbogen als kamerazugewandtes Band (additiv, HDR-Farbe → Bloom). */
export class Bolt {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private seg: number;
  constructor(
    scene: THREE.Scene,
    segments = 20,
    readonly width = 0.16,
  ) {
    this.seg = segments;
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array((segments + 1) * 2 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < segments; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.7, 1.3, 2.6),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 30;
    scene.add(this.mesh);
  }
  set(from: THREE.Vector3, to: THREE.Vector3, camPos: THREE.Vector3, jitter = 0.35): void {
    this.mesh.visible = true;
    const dir = to.clone().sub(from);
    const len = dir.length();
    dir.normalize();
    const view = camPos.clone().sub(from).normalize();
    const side = new THREE.Vector3().crossVectors(dir, view).normalize();
    const up = new THREE.Vector3().crossVectors(dir, side).normalize();
    for (let i = 0; i <= this.seg; i++) {
      const k = i / this.seg;
      const env = Math.sin(k * Math.PI);
      const p = from.clone().lerp(to, k);
      if (i > 0 && i < this.seg) {
        p.addScaledVector(side, (Math.random() - 0.5) * jitter * 2 * env);
        p.addScaledVector(up, (Math.random() - 0.5) * jitter * 2 * env);
      }
      const w = this.width * (0.35 + env * 0.65) * (0.8 + Math.random() * 0.4);
      this.pos.set(
        [
          p.x - side.x * w,
          p.y - side.y * w,
          p.z - side.z * w,
          p.x + side.x * w,
          p.y + side.y * w,
          p.z + side.z * w,
        ],
        i * 6,
      );
    }
    void len;
    (this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
  hide(): void {
    this.mesh.visible = false;
  }
}

/** Klingenspur: Band aus den letzten Positionen von Klingenspitze und -basis. */
export class SwordTrail {
  readonly mesh: THREE.Mesh;
  private pts: { a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private pos: Float32Array;
  private alpha: Float32Array;
  private readonly n = 14;
  constructor(scene: THREE.Scene, color: THREE.Color) {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.n * 2 * 3);
    this.alpha = new Float32Array(this.n * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aA', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < this.n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
        uniforms: { uColor: { value: color.clone() } },
        vertexShader: `attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} `,
        fragmentShader: `varying float vA; uniform vec3 uColor; void main(){ gl_FragColor = vec4(uColor * vA * 1.4, 1.0);} `,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 22;
    scene.add(this.mesh);
  }
  push(tip: THREE.Vector3, base: THREE.Vector3, active: boolean): void {
    if (active) {
      this.pts.unshift({ a: tip.clone(), b: base.clone() });
      if (this.pts.length > this.n) this.pts.pop();
    } else if (this.pts.length) this.pts.pop();
    const m = this.pts.length;
    this.mesh.visible = m > 1;
    for (let i = 0; i < this.n; i++) {
      const p = this.pts[Math.min(i, m - 1)];
      if (!p) continue;
      this.pos.set([p.a.x, p.a.y, p.a.z, p.b.x, p.b.y, p.b.z], i * 6);
      const a = i < m ? 1 - i / this.n : 0;
      this.alpha[i * 2] = a;
      this.alpha[i * 2 + 1] = a * 0.3;
    }
    (this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.mesh.geometry.getAttribute('aA') as THREE.BufferAttribute).needsUpdate = true;
  }
  setColor(c: THREE.Color): void {
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(c);
  }
}
