import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { G, groups, type Physics, type PhysObject, yawQuat } from '../systems/physics';
import { mats, tint } from '../render/materials';
import { BRIDGE_END, BRIDGE_START, BRIDGE_W, bridgeAngle } from './layout';
import type { EventBus } from '../core/events';

const PLANKS = 14;
const LEN = BRIDGE_END - BRIDGE_START;
const PL = LEN / PLANKS;

export interface Anchor {
  bridge: number;
  end: 0 | 1; // 0 = Kernplattform, 1 = Satellit
  pos: THREE.Vector3;
  hp: number;
  alive: boolean;
  mesh: THREE.Group;
}

let plankGeoPlain: THREE.BufferGeometry | null = null;
let plankGeoPost: THREE.BufferGeometry | null = null;

/** Brettchen + Handlaufseile (+ optional Pfosten) zu EINER Geometrie verschmolzen → wenig Draw Calls. */
function plankGeometries(): { plain: THREE.BufferGeometry; post: THREE.BufferGeometry } {
  if (plankGeoPlain && plankGeoPost) return { plain: plankGeoPlain, post: plankGeoPost };
  const board = tint(new THREE.BoxGeometry(PL * 0.94, 0.16, BRIDGE_W), 0xffffff);
  const mkRope = (z: number): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(PL, 0.07, 0.07);
    g.translate(0, 1.05, z);
    return tint(g, 0xcdb88a);
  };
  const ropes = [mkRope(BRIDGE_W / 2 - 0.05), mkRope(-BRIDGE_W / 2 + 0.05)];
  const lower = (z: number): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(PL, 0.05, 0.05);
    g.translate(0, 0.55, z);
    return tint(g, 0xcdb88a);
  };
  const lowers = [lower(BRIDGE_W / 2 - 0.05), lower(-BRIDGE_W / 2 + 0.05)];
  const mkPost = (z: number): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(0.14, 1.2, 0.14);
    g.translate(0, 0.6, z);
    return tint(g, 0x6e5233);
  };
  const posts = [mkPost(BRIDGE_W / 2 - 0.05), mkPost(-BRIDGE_W / 2 + 0.05)];
  plankGeoPlain = mergeGeometries([board, ...ropes, ...lowers])!;
  plankGeoPost = mergeGeometries([
    board.clone(),
    ...ropes.map((g) => g.clone()),
    ...lowers.map((g) => g.clone()),
    ...posts,
  ])!;
  return { plain: plankGeoPlain, post: plankGeoPost };
}

/**
 * Seilbrücke aus 14 Segmenten. Intakt = statische Körper (stabil, billig). Wird ein Halteseil-Anker zerstört,
 * wechseln die Segmente zu dynamischen Körpern, werden per Revolute-Gelenken verkettet und fallen/schwingen
 * ein; nach kurzer Zeit werden Gelenk und Körper entfernt (Pooling/Aufräumen).
 */
export class Bridge {
  readonly group = new THREE.Group();
  readonly anchors: Anchor[] = [];
  private planks: {
    mesh: THREE.Mesh | null;
    kind: 0 | 1;
    obj: PhysObject;
    body: RAPIER.RigidBody;
    collider: RAPIER.Collider;
    q: THREE.Quaternion;
    center: THREE.Vector3;
  }[] = [];
  private instPlain: THREE.InstancedMesh;
  private instPost: THREE.InstancedMesh;
  private joints: RAPIER.ImpulseJoint[] = [];
  state: 'intact' | 'collapsing' | 'gone' = 'intact';
  private timer = 0;
  readonly dir: THREE.Vector3;
  readonly across: THREE.Vector3;
  onCollapse: ((k: number) => void) | null = null;

  constructor(
    readonly index: number,
    private readonly phys: Physics,
    scene: THREE.Scene,
    private readonly bus: EventBus,
  ) {
    const a = bridgeAngle(index);
    this.dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    this.across = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const { plain, post } = plankGeometries();
    const m = mats();
    const R = phys.R;
    for (let i = 0; i < PLANKS; i++) {
      const along = BRIDGE_START + PL * (i + 0.5);
      const center = this.dir.clone().multiplyScalar(along);
      center.y = -0.08;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a);
      const body = phys.world.createRigidBody(
        R.RigidBodyDesc.fixed()
          .setTranslation(center.x, center.y, center.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      );
      const collider = phys.world.createCollider(
        R.ColliderDesc.cuboid(PL / 2, 0.08, BRIDGE_W / 2)
          .setCollisionGroups(groups(G.PLANK, G.PROP | G.RAGDOLL | G.PLANK | G.DEBRIS | G.WORLD))
          .setFriction(0.9)
          .setDensity(60),
        body,
      );
      const obj = phys.track(body, collider, null, 'plank', 20);
      obj.mesh = null; // Interpolation erst nach Kollaps (vorher statisch)
      this.planks.push({ mesh: null, kind: i % 3 === 1 ? 1 : 0, obj, body, collider, q, center });
    }
    // Intakter Zustand: pro Brücke nur 2 Draw Calls (Instancing); einzelne Meshes entstehen erst beim Einsturz.
    this.instPlain = new THREE.InstancedMesh(
      plain,
      m.plankVC,
      this.planks.filter((p) => p.kind === 0).length,
    );
    this.instPost = new THREE.InstancedMesh(post, m.plankVC, this.planks.filter((p) => p.kind === 1).length);
    let ip = 0,
      iq = 0;
    const mtx = new THREE.Matrix4();
    for (const p of this.planks) {
      mtx.compose(p.center, p.q, new THREE.Vector3(1, 1, 1));
      if (p.kind === 0) this.instPlain.setMatrixAt(ip++, mtx);
      else this.instPost.setMatrixAt(iq++, mtx);
    }
    for (const im of [this.instPlain, this.instPost]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.frustumCulled = false;
      this.group.add(im);
    }
    // Anker (Halteseil-Punkte)
    for (const end of [0, 1] as const) {
      const along = end === 0 ? BRIDGE_START - 0.2 : BRIDGE_END + 0.2;
      const pos = this.dir
        .clone()
        .multiplyScalar(along)
        .addScaledVector(this.across, BRIDGE_W / 2 + 0.55);
      pos.y = 0.9;
      const g = new THREE.Group();
      const postMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 1.9, 8), m.bark);
      postMesh.position.y = 0.0;
      postMesh.castShadow = true;
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.08, 6, 14), m.anchorGlow);
      coil.rotation.x = Math.PI / 2;
      coil.position.y = 0.45;
      g.add(postMesh, coil);
      g.position.copy(pos);
      this.group.add(g);
      this.anchors.push({ bridge: index, end, pos, hp: 30, alive: true, mesh: g });
    }
    scene.add(this.group);
  }

  get intact(): boolean {
    return this.state === 'intact';
  }

  /** Liegt (x,z) auf der begehbaren Brückenfläche? */
  contains(x: number, z: number, margin = 0): boolean {
    if (!this.intact) return false;
    const along = x * this.dir.x + z * this.dir.z;
    const across = x * this.across.x + z * this.across.z;
    return along > BRIDGE_START - 0.3 && along < BRIDGE_END + 0.3 && Math.abs(across) < BRIDGE_W / 2 - margin;
  }

  damageAnchor(a: Anchor, dmg: number): boolean {
    if (!a.alive) return false;
    a.hp -= dmg;
    if (a.hp <= 0) {
      a.alive = false;
      a.mesh.visible = false;
      this.bus.emit('crumble', { x: a.pos.x, y: a.pos.y, z: a.pos.z });
      this.collapse(a.end);
      return true;
    }
    return false;
  }

  collapse(cutEnd: 0 | 1): void {
    if (this.state !== 'intact') return;
    this.state = 'collapsing';
    this.timer = 0;
    for (const a of this.anchors) {
      if (a.end === cutEnd) {
        a.alive = false;
        a.mesh.visible = false;
      }
    }
    const R = this.phys.R;
    const w = this.phys.world;
    this.instPlain.visible = false;
    this.instPost.visible = false;
    const { plain, post } = plankGeometries();
    for (const p of this.planks) {
      p.body.setBodyType(R.RigidBodyType.Dynamic, true);
      p.body.setAngularDamping(0.6);
      p.body.setLinearDamping(0.1);
      const mesh = new THREE.Mesh(p.kind ? post : plain, mats().plankVC);
      mesh.castShadow = true;
      mesh.position.copy(p.center);
      mesh.quaternion.copy(p.q);
      this.group.add(mesh);
      p.mesh = mesh;
      p.obj.mesh = mesh;
    }
    // Segmente per Revolute-Gelenk (Achse = quer zur Brücke) verketten.
    const axis = { x: 0, y: 0, z: 1 };
    for (let i = 0; i < PLANKS - 1; i++) {
      const j = R.JointData.revolute({ x: PL / 2, y: 0, z: 0 }, { x: -PL / 2, y: 0, z: 0 }, axis);
      this.joints.push(w.createImpulseJoint(j, this.planks[i].body, this.planks[i + 1].body, true));
    }
    // Das nicht gekappte Ende bleibt zunächst am Anker hängen → Brücke schwingt weg.
    const heldIdx = cutEnd === 0 ? PLANKS - 1 : 0;
    const heldPlank = this.planks[heldIdx];
    const sign = cutEnd === 0 ? 1 : -1;
    const endPos = this.dir.clone().multiplyScalar(cutEnd === 0 ? BRIDGE_END : BRIDGE_START);
    endPos.y = -0.08;
    const q = yawQuat(-bridgeAngle(this.index));
    const anchorBody = w.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(endPos.x, endPos.y, endPos.z).setRotation(q),
    );
    const jd = R.JointData.revolute({ x: sign * (PL / 2), y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, axis);
    this.joints.push(w.createImpulseJoint(jd, heldPlank.body, anchorBody, true));
    this.heldAnchor = anchorBody;
    // Initial-Impuls: leichtes Wegkippen, damit es sofort „losgeht“
    for (const p of this.planks) p.body.applyImpulse({ x: 0, y: -4 * p.obj.mass * 0.05, z: 0 }, true);
    this.bus.emit('boom', {
      x: this.dir.x * (BRIDGE_START + LEN / 2),
      y: 0,
      z: this.dir.z * (BRIDGE_START + LEN / 2),
      size: 1,
    });
    this.onCollapse?.(this.index);
  }
  private heldAnchor: RAPIER.RigidBody | null = null;

  /** Lässt die letzte Verbindung los – danach stürzt alles ab. */
  private release(): void {
    for (const j of this.joints) this.phys.world.removeImpulseJoint(j, true);
    this.joints.length = 0;
    if (this.heldAnchor) this.phys.world.removeRigidBody(this.heldAnchor);
    this.heldAnchor = null;
    for (const p of this.planks) p.body.wakeUp();
  }

  update(dt: number): void {
    if (this.state !== 'collapsing') return;
    this.timer += dt;
    if (this.timer > 3.2 && this.heldAnchor) this.release();
    if (this.timer > 9) {
      for (const p of this.planks) {
        this.phys.remove(p.obj);
        if (p.mesh) this.group.remove(p.mesh);
      }
      this.planks.length = 0;
      for (const a of this.anchors) a.mesh.visible = false;
      this.state = 'gone';
    }
  }

  /** Mittelpunkt (für Effekte/Zielmarken) */
  midpoint(): THREE.Vector3 {
    return this.dir.clone().multiplyScalar(BRIDGE_START + LEN / 2);
  }
  /** Weltposition des Segments, das einer Stelle am nächsten liegt (für Einschläge etc.) */
  segmentPositions(): THREE.Vector3[] {
    return this.planks.map((p) => p.obj.pos.clone());
  }
}
