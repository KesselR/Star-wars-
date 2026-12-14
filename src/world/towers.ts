import * as THREE from 'three';
import { mats } from '../render/materials';
import type { Arena } from './arena';

/** Erhöhte Schützenpositionen (Holztürme) am Rand der Kernplattform. */
export class Towers {
  readonly spots: THREE.Vector3[] = [];
  private meshes: THREE.Group[] = [];
  static readonly HEIGHT = 4.2;

  constructor(scene: THREE.Scene, arena: Arena) {
    const m = mats();
    [Math.PI * 0.64, Math.PI * 1.83].forEach((a) => {
      const r = 10.6;
      const x = Math.cos(a) * r,
        z = Math.sin(a) * r;
      const g = new THREE.Group();
      for (const [dx, dz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, Towers.HEIGHT, 6), m.bark);
        leg.position.set(dx * 1.1, Towers.HEIGHT / 2, dz * 1.1);
        leg.castShadow = true;
        g.add(leg);
      }
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.25, 3.0), m.plank);
      deck.position.y = Towers.HEIGHT;
      deck.castShadow = true;
      deck.receiveShadow = true;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.5, 0.1), m.bark);
      rail.position.set(0, Towers.HEIGHT + 0.5, 1.45);
      const rail2 = rail.clone();
      rail2.position.z = -1.45;
      g.add(deck, rail, rail2);
      g.position.set(x, 0, z);
      g.lookAt(new THREE.Vector3(0, 0, 0));
      scene.add(g);
      this.meshes.push(g);
      this.spots.push(new THREE.Vector3(x, Towers.HEIGHT + 0.12, z));
      arena.obstacles.push({ x, z, r: 1.7 });
    });
  }
  hide(): void {
    this.meshes.forEach((m) => (m.visible = false));
  }
}
