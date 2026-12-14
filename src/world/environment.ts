import * as THREE from 'three';
import { makeRng } from '../core/math';
import { mats } from '../render/materials';
import type { Quality } from '../render/scene';

/** Dekor: Riesenstämme, Blätterdach (Instancing), hängende Lianen, ferne Silhouetten im Dunst. */
export class Environment {
  readonly group = new THREE.Group();
  private canopy: THREE.InstancedMesh;

  constructor(scene: THREE.Scene) {
    const m = mats();
    const rnd = makeRng(1337);

    // Riesenstämme rund um die Arena (ein InstancedMesh)
    const trunkGeo = new THREE.CylinderGeometry(1, 1.25, 260, 14, 1, true);
    trunkGeo.translate(0, 40, 0);
    const N = 34;
    const trunks = new THREE.InstancedMesh(trunkGeo, m.bark, N);
    const tmp = new THREE.Object3D();
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + rnd() * 0.15;
      const r = 62 + rnd() * 90;
      const s = 3 + rnd() * 5.5;
      tmp.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tmp.scale.set(s, 1, s);
      tmp.rotation.set(0, rnd() * 6, 0);
      tmp.updateMatrix();
      trunks.setMatrixAt(i, tmp.matrix);
    }
    trunks.frustumCulled = false;
    this.group.add(trunks);

    // Nahe Stämme (rahmen die Szene): vier mächtige Bäume, zwischen denen die Plattformen hängen
    const near = new THREE.InstancedMesh(trunkGeo, m.bark, 6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.5;
      const r = 40 + rnd() * 10;
      const s = 3.2 + rnd() * 1.6;
      tmp.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tmp.scale.set(s, 1, s);
      tmp.updateMatrix();
      near.setMatrixAt(i, tmp.matrix);
    }
    near.frustumCulled = false;
    this.group.add(near);

    // Blätterdach: flache Ikosaeder-Büschel hoch oben. Wirft Schatten → „Gobo“-Lichtflecken auf der Plattform.
    const leafGeo = new THREE.IcosahedronGeometry(1, 0);
    const COUNT = 150;
    this.canopy = new THREE.InstancedMesh(leafGeo, m.leaf, COUNT);
    for (let i = 0; i < COUNT; i++) {
      const a = rnd() * Math.PI * 2;
      // Ring um die Arena + wenige Blätter über der Arena, die gesprenkelte Schatten werfen
      const overhead = i < 34;
      const r = overhead ? 8 + rnd() * 40 : 45 + rnd() * 80;
      const y = overhead ? 34 + rnd() * 8 : 24 + rnd() * 24;
      const s = overhead ? 2.2 + rnd() * 3.5 : 7 + rnd() * 12;
      tmp.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      tmp.scale.set(s * (1 + rnd() * 0.6), s * 0.45, s * (1 + rnd() * 0.6));
      tmp.rotation.set(rnd(), rnd() * 6, rnd());
      tmp.updateMatrix();
      this.canopy.setMatrixAt(i, tmp.matrix);
    }
    this.canopy.castShadow = true;
    this.canopy.frustumCulled = false;
    this.group.add(this.canopy);

    // Lianen (dünne Zylinder, instanziert)
    const vineGeo = new THREE.CylinderGeometry(0.06, 0.1, 1, 5);
    vineGeo.translate(0, -0.5, 0);
    const V = 70;
    const vines = new THREE.InstancedMesh(vineGeo, m.rope, V);
    for (let i = 0; i < V; i++) {
      const a = rnd() * Math.PI * 2,
        r = 20 + rnd() * 40;
      const len = 6 + rnd() * 22;
      tmp.position.set(Math.cos(a) * r, 26 + rnd() * 6, Math.sin(a) * r);
      tmp.scale.set(1, len, 1);
      tmp.rotation.set(0, 0, 0);
      tmp.updateMatrix();
      vines.setMatrixAt(i, tmp.matrix);
    }
    vines.frustumCulled = false;
    this.group.add(vines);

    scene.add(this.group);
  }

  setQuality(q: Quality): void {
    this.canopy.castShadow = q !== 'low';
  }
}
