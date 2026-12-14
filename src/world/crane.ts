import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { mats } from '../render/materials';
import type { Physics } from '../systems/physics';
import type { Arena } from './arena';
import { type Prop, PropManager, RopeMesh } from './props';
import { CORE_R } from './layout';

interface Crane {
  pivot: THREE.Vector3;
  log: Prop;
  rope: RopeMesh;
  joint: RAPIER.ImpulseJoint | null;
  swingDir: THREE.Vector3;
}

/**
 * Kran-Mechanismus: drei Masten mit Ausleger, an denen schwere Stämme an Seilgelenken (Rapier `rope`) hängen.
 * Ab Welle 3 werden sie „aktiv“: die Stämme schwingen periodisch durch die Arena (Gefahr für alle) und
 * können per Kraftgriff gelöst und als Wurfobjekt benutzt werden.
 */
export class CraneSystem {
  readonly cranes: Crane[] = [];
  active = false;
  private timer = 0;

  constructor(
    private readonly phys: Physics,
    scene: THREE.Scene,
    props: PropManager,
    arena: Arena,
  ) {
    const m = mats();
    const R = phys.R;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.75;
      const mastPos = new THREE.Vector3(Math.cos(a) * (CORE_R - 1.2), 0, Math.sin(a) * (CORE_R - 1.2));
      const inward = mastPos.clone().multiplyScalar(-1).setY(0).normalize();
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 12, 8), m.bark);
      mast.position.set(mastPos.x, 6, mastPos.z);
      mast.castShadow = true;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 5.6), m.bark);
      const pivot = mastPos.clone().addScaledVector(inward, 4.4);
      pivot.y = 11.4;
      arm.position.copy(mastPos).addScaledVector(inward, 2.4);
      arm.position.y = 11.6;
      arm.lookAt(arm.position.clone().add(inward));
      arm.castShadow = true;
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.25, 4.5, 0.25), m.bark);
      brace.position.copy(mastPos).addScaledVector(inward, 1.6);
      brace.position.y = 9.4;
      brace.rotation.set(0, 0, 0);
      brace.lookAt(brace.position.clone().add(inward));
      brace.rotateX(Math.PI / 2 - 0.7);
      scene.add(mast, arm, brace);
      arena.obstacles.push({ x: mastPos.x, z: mastPos.z, r: 0.7 });

      // Stamm hängt an Seil (Länge 6.2) – Mittelpunkt ~ y = 11.4 - 6.2 - 2 = 3.2
      const logPos = pivot.clone();
      logPos.y = pivot.y - 6.2 - 2;
      const log = props.spawn('log', logPos);
      const pivotBody = phys.world.createRigidBody(
        R.RigidBodyDesc.fixed().setTranslation(pivot.x, pivot.y, pivot.z),
      );
      const jd = R.JointData.rope(6.2, { x: 0, y: 0, z: 0 }, { x: 0, y: 2, z: 0 });
      const joint = phys.world.createImpulseJoint(jd, pivotBody, log.obj.body, true);
      log.obj.body.setLinearDamping(0.02);
      log.obj.body.setAngularDamping(0.4);
      const rope = new RopeMesh(scene, 0.07);
      this.cranes.push({ pivot, log, rope, joint, swingDir: new THREE.Vector3(-inward.z, 0, inward.x) });
    }
  }

  activate(): void {
    this.active = true;
    this.timer = 0.5;
  }
  deactivate(): void {
    this.active = false;
  }

  /** Stamm per Kraftgriff lösen. */
  release(p: Prop): void {
    const c = this.cranes.find((x) => x.log === p);
    if (c?.joint) {
      this.phys.world.removeImpulseJoint(c.joint, true);
      c.joint = null;
    }
  }
  isTethered(p: Prop): boolean {
    return !!this.cranes.find((x) => x.log === p && x.joint);
  }

  update(dt: number): void {
    if (this.active) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = 3.2;
        for (const c of this.cranes) {
          if (!c.joint) continue;
          const s = (Math.random() < 0.5 ? -1 : 1) * 1.0;
          c.log.obj.body.applyImpulse({ x: c.swingDir.x * 900 * s, y: 0, z: c.swingDir.z * 900 * s }, true);
        }
      }
    }
  }

  /** Seile nach der Interpolation an die sichtbaren Mesh-Positionen heften. */
  syncVisual(): void {
    for (const c of this.cranes) {
      if (c.joint && !c.log.dead) {
        const top = new THREE.Vector3(0, 2, 0)
          .applyQuaternion(c.log.mesh.quaternion)
          .add(c.log.mesh.position);
        c.rope.set(c.pivot, top);
        c.rope.mesh.visible = true;
      } else c.rope.mesh.visible = false;
    }
  }
}
