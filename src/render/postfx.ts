import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Finaler Grading-Pass (linear, vor Tonemapping):
 *  - Kraftwellen-Verzerrung (bis zu 4 Ringe, Bildschirmraum)
 *  - dezente chromatische Aberration (nur bei Kraftrausch/Treffern)
 *  - Farbkorrektur: kühle Schatten, warme Lichter, leichte Sättigung (analytischer „LUT-Ersatz“)
 *  - Vignette
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uWaves: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uAspect: { value: 1 },
    uCA: { value: 0 },
    uVignette: { value: 0.55 },
    uSat: { value: 1.12 },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec4 uWaves[4]; uniform float uAspect, uCA, uVignette, uSat, uFlash;
    varying vec2 vUv;
    void main(){
      vec2 uv = vUv; vec2 off = vec2(0.0);
      for (int i = 0; i < 4; i++) {
        vec4 w = uWaves[i];
        if (w.w > 0.001) {
          vec2 d = uv - w.xy; d.x *= uAspect;
          float dist = length(d);
          float ring = exp(-pow((dist - w.z) / 0.045, 2.0));
          vec2 dir = dist > 1e-4 ? d / dist : vec2(0.0);
          dir.x /= uAspect;
          off -= dir * ring * w.w * 0.035;
        }
      }
      uv += off;
      vec2 c = uv - 0.5;
      float ca = uCA * (0.4 + dot(c,c) * 3.0) * 0.012;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // Split-Toning: Schatten türkis, Lichter warm
      col = mix(col, col * vec3(0.86, 1.0, 1.02), smoothstep(0.35, 0.0, l) * 0.6);
      col = mix(col, col * vec3(1.08, 1.0, 0.88), smoothstep(0.4, 1.4, l) * 0.55);
      col = mix(vec3(l), col, uSat);
      float v = smoothstep(0.95, 0.25, length(c) * 1.25);
      col *= mix(1.0 - uVignette, 1.0, v);
      col += vec3(uFlash);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  private waves: { x: number; y: number; t: number; max: number; strength: number }[] = [];

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    // Selektiv durch HDR-Schwelle: nur Pixel > 1.0 (Klingen, Blitze, Funken, Sonne) blühen aus.
    this.bloom = new UnrealBloomPass(size, 0.7, 0.5, 1.35);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
  }

  /** Neue Druckwelle am Bildschirmpunkt (uv 0..1). */
  addWave(u: number, v: number, strength = 1): void {
    if (this.waves.length >= 4) this.waves.shift();
    this.waves.push({ x: u, y: v, t: 0, max: 0.7, strength });
  }

  update(dt: number, aberration: number, flash: number): void {
    const u = this.grade.uniforms;
    for (const w of this.waves) w.t += dt;
    this.waves = this.waves.filter((w) => w.t < w.max);
    const arr = u.uWaves.value as THREE.Vector4[];
    for (let i = 0; i < 4; i++) {
      const w = this.waves[i];
      if (w) {
        const k = w.t / w.max;
        arr[i].set(w.x, w.y, k * 0.9, (1 - k) * w.strength);
      } else arr[i].set(0, 0, 0, 0);
    }
    u.uCA.value = aberration;
    u.uFlash.value = flash;
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.grade.uniforms.uAspect.value = w / h;
  }
}
