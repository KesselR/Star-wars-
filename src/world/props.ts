import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { G, type Physics, type PhysObject } from '../systems/physics';
import { mats } from '../render/materials';

export type PropKind = 'crate' | 'barrel' | 'log' | 'shield' | 'chunk';

export interface Prop {
  kind: PropKind;
  obj: PhysObject;
  mesh: THREE.Mesh;
  radius: number;
  mass: number;
  /** Wird per Kraftgriff gehalten */
  grabbed: boolean;
  /** Restzeit, in der das Objekt als Wurfgeschoss „heiß“ ist (verursacht Schaden). */
  hot: number;
  /** Trifft jedes Ziel höchstens einmal pro Flug. */
  hitIds: Set<number>;
  joint?: RAPIER.ImpulseJoint;
  dead: boolean;
}

const geos: Record<string, THREE.BufferGeometry> = {};
const g = (k: string, f: () => THREE.BufferGeometry): THREE.BufferGeometry => (geos[k] ??= f());

export class PropManager {
  readonly props: Prop[] = [];
  constructor(
    private readonly phys: Physics,
    private readonly scene: THREE.Scene,
  ) {}

  spawn(kind: PropKind, pos: THREE.Vector3, vel?: THREE.Vector3): Prop {
    const m = mats();
    const R = this.phys.R;
    let mesh: THREE.Mesh, desc: RAPIER.ColliderDesc, mass: number, radius: number;
    switch (kind) {
      case 'crate':
        mesh = new THREE.Mesh(
          g('crate', () => new THREE.BoxGeometry(1, 1, 1)),
          m.crate,
        );
        desc = R.ColliderDesc.cuboid(0.5, 0.5, 0.5);
        mass = 22;
        radius = 0.8;
        break;
      case 'barrel':
        mesh = new THREE.Mesh(
          g('barrel', () => new THREE.CylinderGeometry(0.42, 0.46, 1.05, 12)),
          m.barrel,
        );
        desc = R.ColliderDesc.cylinder(0.525, 0.44);
        mass = 30;
        radius = 0.8;
        break;
      case 'log':
        mesh = new THREE.Mesh(
          g('log', () => new THREE.CylinderGeometry(0.5, 0.55, 4, 12)),
          m.bark,
        );
        desc = R.ColliderDesc.cylinder(2, 0.52);
        mass = 140;
        radius = 1.4;
        break;
      case 'shield':
        mesh = new THREE.Mesh(
          g('shield', () => new THREE.BoxGeometry(0.9, 1.3, 0.1)),
          m.metal,
        );
        desc = R.ColliderDesc.cuboid(0.45, 0.65, 0.06);
        mass = 8;
        radius = 0.9;
        break;
      default:
        mesh = new THREE.Mesh(
          g('chunk', () => new THREE.BoxGeometry(0.7, 0.4, 0.7)),
          m.plank,
        );
        desc = R.ColliderDesc.cuboid(0.35, 0.2, 0.35);
        mass = 6;
        radius = 0.5;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    const obj = this.phys.addDynamic(desc, pos, mesh, 'prop', mass, G.PROP, G.ALL, {
      linDamp: 0.08,
      angDamp: 0.3,
    });
    if (vel) obj.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    const p: Prop = { kind, obj, mesh, radius, mass, grabbed: false, hot: 0, hitIds: new Set(), dead: false };
    obj.owner = p;
    this.props.push(p);
    return p;
  }

  remove(p: Prop): void {
    if (p.dead) return;
    p.dead = true;
    this.phys.remove(p.obj);
    this.scene.remove(p.mesh);
  }

  update(dt: number): void {
    for (let i = this.props.length - 1; i >= 0; i--) {
      const p = this.props[i];
      if (p.dead) {
        this.props.splice(i, 1);
        continue;
      }
      if (p.hot > 0) p.hot -= dt;
      const v = p.obj.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed > 5.5) p.hot = Math.max(p.hot, 0.25);
      if (p.obj.pos.y < -45) this.remove(p);
    }
  }

  speed(p: Prop): number {
    const v = p.obj.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }
}

/** Dünner Zylinder zwischen zwei Punkten (Seil). */
export class RopeMesh {
  readonly mesh: THREE.Mesh;
  constructor(scene: THREE.Scene, radius = 0.05) {
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 5), mats().rope);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  set(a: THREE.Vector3, b: THREE.Vector3): void {
    const d = b.clone().sub(a);
    const len = d.length();
    this.mesh.position.copy(a).addScaledVector(d, 0.5);
    this.mesh.scale.set(1, Math.max(len, 0.01), 1);
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  }
}
