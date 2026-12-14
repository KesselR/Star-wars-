import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/** Kollisionsgruppen (Rapier: obere 16 Bit = Zugehörigkeit, untere 16 Bit = Filter). */
export const G = { WORLD: 1, PROP: 2, RAGDOLL: 4, PLANK: 8, DEBRIS: 16, ALL: 0xffff } as const;
export const groups = (member: number, filter: number): number => ((member << 16) | filter) >>> 0;

export interface PhysObject {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Object3D | null;
  prevPos: THREE.Vector3;
  prevQuat: THREE.Quaternion;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  /** Masse (für Schadensberechnung) */
  mass: number;
  /** Nutzdaten, z. B. 'prop' | 'ragdoll' | 'plank' | 'debris' */
  kind: string;
  owner?: unknown;
}

/**
 * Kapselt Rapier. Alle Objekte werden pro Schritt in `prev`/`curr` gesichert,
 * damit der Renderer zwischen Schritten interpolieren kann (kein Ruckeln bei 60-Hz-Sim und anderen Bildraten).
 */
export class Physics {
  world!: RAPIER.World;
  readonly R = RAPIER;
  private objects = new Set<PhysObject>();

  async init(): Promise<void> {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -22, z: 0 });
    this.world.integrationParameters.numSolverIterations = 6;
  }

  addStaticBox(center: THREE.Vector3, half: THREE.Vector3, rotY = 0): RAPIER.Collider {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z).setRotation(yawQuat(rotY)),
    );
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setCollisionGroups(groups(G.WORLD, G.ALL)),
      body,
    );
  }
  addStaticCylinder(center: THREE.Vector3, halfHeight: number, radius: number): RAPIER.Collider {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z),
    );
    return this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(halfHeight, radius)
        .setCollisionGroups(groups(G.WORLD, G.ALL))
        .setFriction(0.9),
      body,
    );
  }

  addDynamic(
    desc: RAPIER.ColliderDesc,
    pos: THREE.Vector3,
    mesh: THREE.Object3D | null,
    kind: string,
    mass: number,
    member: number,
    filter: number,
    opts: { linDamp?: number; angDamp?: number; quat?: THREE.Quaternion; ccd?: boolean } = {},
  ): PhysObject {
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setLinearDamping(opts.linDamp ?? 0.05)
      .setAngularDamping(opts.angDamp ?? 0.2)
      .setCcdEnabled(opts.ccd ?? true);
    if (opts.quat) bd.setRotation({ x: opts.quat.x, y: opts.quat.y, z: opts.quat.z, w: opts.quat.w });
    const body = this.world.createRigidBody(bd);
    desc.setMass(mass).setCollisionGroups(groups(member, filter)).setFriction(0.8).setRestitution(0.15);
    const collider = this.world.createCollider(desc, body);
    const o: PhysObject = {
      body,
      collider,
      mesh,
      prevPos: pos.clone(),
      prevQuat: (opts.quat ?? new THREE.Quaternion()).clone(),
      pos: pos.clone(),
      quat: (opts.quat ?? new THREE.Quaternion()).clone(),
      mass,
      kind,
    };
    this.objects.add(o);
    return o;
  }

  /** Fügt einen bereits erzeugten Körper (z. B. Brückenplanke) der Interpolation hinzu. */
  track(
    body: RAPIER.RigidBody,
    collider: RAPIER.Collider,
    mesh: THREE.Object3D | null,
    kind: string,
    mass: number,
  ): PhysObject {
    const t = body.translation();
    const r = body.rotation();
    const o: PhysObject = {
      body,
      collider,
      mesh,
      prevPos: new THREE.Vector3(t.x, t.y, t.z),
      prevQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      pos: new THREE.Vector3(t.x, t.y, t.z),
      quat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      mass,
      kind,
    };
    this.objects.add(o);
    return o;
  }

  remove(o: PhysObject): void {
    if (!this.objects.delete(o)) return;
    this.world.removeRigidBody(o.body);
  }

  step(dt: number): void {
    for (const o of this.objects) {
      o.prevPos.copy(o.pos);
      o.prevQuat.copy(o.quat);
    }
    this.world.timestep = dt;
    this.world.step();
    for (const o of this.objects) {
      const t = o.body.translation();
      const r = o.body.rotation();
      o.pos.set(t.x, t.y, t.z);
      o.quat.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Mesh-Transformationen für das Rendern interpolieren. */
  interpolate(alpha: number): void {
    for (const o of this.objects) {
      if (!o.mesh) continue;
      o.mesh.position.lerpVectors(o.prevPos, o.pos, alpha);
      o.mesh.quaternion.slerpQuaternions(o.prevQuat, o.quat, alpha);
    }
  }

  get count(): number {
    return this.objects.size;
  }
  forEach(fn: (o: PhysObject) => void): void {
    this.objects.forEach(fn);
  }

  /** Strahl gegen statische Weltgeometrie (für Kamerakollision). Liefert Distanz oder null. */
  rayStatic(from: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number | null {
    const ray = new RAPIER.Ray(from, dir);
    const hit = this.world.castRay(ray, maxDist, true, undefined, groups(G.ALL, G.WORLD));
    return hit ? hit.timeOfImpact : null;
  }
}

export function yawQuat(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}
