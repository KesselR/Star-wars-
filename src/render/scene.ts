import * as THREE from 'three';
import { PostFX } from './postfx';
import { shaftTexture, softDiscTexture } from './textures';
import { makeRng } from '../core/math';

export type Quality = 'low' | 'medium' | 'high';

const SUN_DIR = new THREE.Vector3(-0.85, 0.38, 0.28).normalize();

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SKY_FRAG = /* glsl */ `
varying vec3 vDir; uniform vec3 uSun;
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 orange = vec3(1.0, 0.56, 0.26);
  vec3 gold   = vec3(1.0, 0.78, 0.45);
  vec3 turq   = vec3(0.27, 0.72, 0.72);
  vec3 deep   = vec3(0.10, 0.40, 0.50);
  vec3 col = mix(orange, gold, smoothstep(-0.1, 0.12, h));
  col = mix(col, turq, smoothstep(0.1, 0.45, h));
  col = mix(col, deep, smoothstep(0.45, 1.0, h));
  col = mix(col, vec3(0.55,0.42,0.28), smoothstep(0.0, -0.2, vDir.y));
  float s = max(dot(normalize(vDir), normalize(uSun)), 0.0);
  col += vec3(1.0, 0.8, 0.5) * pow(s, 14.0) * 0.28;
  col += vec3(2.2, 1.7, 1.1) * pow(s, 900.0);   // Sonnenscheibe (HDR -> Bloom)
  col *= 0.82;
  gl_FragColor = vec4(col, 1.0);
}`;

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.1, 600);
  post: PostFX | null = null;
  sun: THREE.DirectionalLight;
  quality: Quality = 'medium';
  readonly shafts = new THREE.Group();
  private pixelRatioCap = 1.25;
  private shadowFollow = new THREE.Vector3();
  private shake = 0;
  private flash = 0;
  private aberration = 0;
  readonly drawStats = { calls: 0, tris: 0 };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.fog = new THREE.FogExp2(0x77804f, 0.0036);
    this.scene.background = null;

    // Himmel
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(500, 24, 16),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: { uSun: { value: SUN_DIR } },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.scene.add(sky);

    // Licht: warme Sonne durch das Blätterdach, kühle Himmelsfüllung, orangenes Gegenlicht (Rim)
    this.scene.add(new THREE.HemisphereLight(0x9fd6cf, 0x5a4326, 0.6));
    this.sun = new THREE.DirectionalLight(0xffd29a, 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.camera.left = -26;
    this.sun.shadow.camera.right = 26;
    this.sun.shadow.camera.top = 26;
    this.sun.shadow.camera.bottom = -26;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 140;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight(0xff8a4a, 0.9);
    rim.position.set(40, 12, -20);
    this.scene.add(rim);

    this.buildShafts();
    this.setQuality('medium');
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** Fake-Lichtschäfte: additive Quads mit weichem Verlauf, leicht animiert. */
  private buildShafts(): void {
    const tex = shaftTexture();
    const rnd = makeRng(5);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color(1.0, 0.78, 0.45),
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.5 + rnd() * 3.5, 38), mat);
      const a = rnd() * Math.PI * 2,
        r = 4 + rnd() * 26;
      m.position.set(Math.cos(a) * r, 15, Math.sin(a) * r);
      // entlang der Sonnenrichtung geneigt
      m.lookAt(m.position.clone().add(SUN_DIR));
      m.rotateX(Math.PI / 2);
      m.userData.phase = rnd() * 6;
      this.shafts.add(m);
    }
    this.scene.add(this.shafts);
    // weiche Nebelschichten unterhalb der Plattform
    const disc = softDiscTexture();
    for (let i = 0; i < 4; i++) {
      const fogMat = new THREE.MeshBasicMaterial({
        map: disc,
        color: new THREE.Color(0.7, 0.66, 0.42).multiplyScalar(0.8 - i * 0.12),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        fog: false,
      });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), fogMat);
      p.rotation.x = -Math.PI / 2;
      p.position.y = -16 - i * 22;
      p.renderOrder = -5;
      this.scene.add(p);
    }
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const cfg = {
      low: { shadows: false, map: 512, cap: 1.0, post: false },
      medium: { shadows: true, map: 1024, cap: 1.25, post: true },
      high: { shadows: true, map: 2048, cap: 2.0, post: true },
    }[q];
    this.renderer.shadowMap.enabled = cfg.shadows;
    this.sun.castShadow = cfg.shadows;
    this.sun.shadow.mapSize.set(cfg.map, cfg.map);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.pixelRatioCap = cfg.cap;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
    if (cfg.post) {
      if (!this.post) this.post = new PostFX(this.renderer, this.scene, this.camera);
      this.post.bloom.strength = q === 'high' ? 0.5 : 0.36;
      this.post.bloom.resolution.set(
        innerWidth * (q === 'high' ? 1 : 0.5),
        innerHeight * (q === 'high' ? 1 : 0.5),
      );
    } else this.post = null;
    document.body.classList.toggle('lowfx', q === 'low');
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth,
      h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post?.setSize(w, h, pr);
  }

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }
  addFlash(a: number): void {
    this.flash = Math.min(0.6, this.flash + a);
  }
  setAberration(a: number): void {
    this.aberration = a;
  }
  shockwaveAt(world: THREE.Vector3, strength = 1): void {
    if (!this.post) return;
    const p = world.clone().project(this.camera);
    if (p.z > 1) return;
    this.post.addWave(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, strength);
  }

  /** Sonne und Schattenkamera dem Fokus nachführen (hält Schattenauflösung hoch). */
  followShadow(target: THREE.Vector3): void {
    this.shadowFollow.set(Math.round(target.x / 2) * 2, 0, Math.round(target.z / 2) * 2);
    this.sun.target.position.copy(this.shadowFollow);
    this.sun.position.copy(this.shadowFollow).addScaledVector(SUN_DIR, 70);
  }

  render(dt: number, time: number): void {
    // Kamera-Shake additiv (nach Kamerasystem) – wird danach wieder zurückgenommen
    const s = this.shake;
    const ox = (Math.random() - 0.5) * s * 0.35,
      oy = (Math.random() - 0.5) * s * 0.35;
    this.camera.position.x += ox;
    this.camera.position.y += oy;
    this.shake = Math.max(0, this.shake - dt * 3.2);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    for (const m of this.shafts.children) {
      ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.07;
      m.scale.x = 1 + Math.sin(time * 0.4 + (m.userData.phase as number)) * 0.12;
    }
    this.renderer.info.reset();
    if (this.post) {
      this.post.update(dt, this.aberration, this.flash);
      this.post.composer.render(dt);
    } else this.renderer.render(this.scene, this.camera);
    this.camera.position.x -= ox;
    this.camera.position.y -= oy;
    this.drawStats.calls = this.renderer.info.render.calls;
    this.drawStats.tris = this.renderer.info.render.triangles;
  }
}
