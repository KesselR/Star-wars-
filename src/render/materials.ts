import * as THREE from 'three';
import { barkTexture, leafTexture, plankTexture, ropeTexture } from './textures';

let cache: ReturnType<typeof build> | null = null;

function build() {
  const bark = barkTexture();
  const plank = plankTexture();
  const leaf = leafTexture();
  const rope = ropeTexture();
  plank.repeat.set(2, 2);
  return {
    bark: new THREE.MeshStandardMaterial({ map: bark, roughness: 0.95, metalness: 0 }),
    plank: new THREE.MeshStandardMaterial({ map: plank, roughness: 0.85, metalness: 0 }),
    plankVC: new THREE.MeshStandardMaterial({ map: plank, roughness: 0.85, vertexColors: true }),
    rope: new THREE.MeshStandardMaterial({ map: rope, roughness: 1 }),
    leaf: new THREE.MeshStandardMaterial({
      map: leaf,
      roughness: 0.8,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
    lamp: new THREE.MeshStandardMaterial({
      color: 0x331a08,
      emissive: new THREE.Color(3.0, 1.4, 0.45),
      emissiveIntensity: 1,
    }),
    metal: new THREE.MeshStandardMaterial({ color: 0x59606a, roughness: 0.45, metalness: 0.7 }),
    crate: new THREE.MeshStandardMaterial({ map: plank, color: 0xc9a56f, roughness: 0.8 }),
    barrel: new THREE.MeshStandardMaterial({ map: plank, color: 0x8a5a38, roughness: 0.7 }),
    anchorGlow: new THREE.MeshStandardMaterial({
      color: 0x2a1408,
      emissive: new THREE.Color(2.6, 0.8, 0.25),
      roughness: 0.6,
    }),
  };
}

export const mats = (): ReturnType<typeof build> => (cache ??= build());

/** Fügt Vertexfarben hinzu (für verschmolzene Geometrien mit einem Material). */
export function tint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
