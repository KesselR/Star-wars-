import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { G, groups, type Physics, yawQuat } from '../systems/physics';
import { mats } from '../render/materials';
import { Bridge } from './bridge';
import {
  AREA_BRIDGE,
  AREA_CORE,
  AREA_SAT,
  BRIDGE_COUNT,
  CORE_R,
  RAIL_R,
  RAIL_SEGMENTS,
  SAT_R,
  satCenter,
} from './layout';
import type { EventBus } from '../core/events';
import { angleDiff } from '../core/math';

export type Surface = { kind: 'core' } | { kind: 'sat'; k: number } | { kind: 'bridge'; k: number };

export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

interface RailSeg {
  angle: number;
  hp: number;
  alive: boolean;
  collider: RAPIER.Collider | null;
}

/**
 * Arena = Kernplattform + vier Satelliten + vier Brücken. Bodenabfrage ist analytisch (billig, deterministisch);
 * Rapier kennt dieselbe Geometrie als statische Collider für Requisiten/Ragdolls.
 */
export class Arena {
  readonly group = new THREE.Group();
  readonly bridges: Bridge[] = [];
  readonly obstacles: Obstacle[] = [];
  readonly satAlive: boolean[] = [true, true, true, true];
  private satBodies: (RAPIER.RigidBody | null)[] = [null, null, null, null];
  private satMeshes: THREE.Object3D[] = [];
  readonly rails: RailSeg[] = [];
  private railMesh!: THREE.InstancedMesh;
  private tmp = new THREE.Object3D();
  private coreHeight = 1.4;

  constructor(
    private readonly phys: Physics,
    private readonly scene: THREE.Scene,
    private readonly bus: EventBus,
  ) {
    const m = mats();
    // ---- Kernplattform
    const core = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(CORE_R, CORE_R, this.coreHeight, 56), [
      m.bark,
      m.plank,
      m.bark,
    ]);
    top.position.y = -this.coreHeight / 2;
    top.receiveShadow = true;
    top.castShadow = true;
    core.add(top);
    // Randbalken + konzentrische Planken-Ringe (optische Struktur)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(CORE_R, 0.32, 8, 64), m.bark);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.15;
    rim.castShadow = true;
    core.add(rim);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.6, 140, 12), m.bark);
    hub.position.y = -70 - this.coreHeight;
    core.add(hub);
    // Verstrebungen unter der Plattform
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, CORE_R * 1.5, 6), m.bark);
      strut.position.set(Math.cos(a) * CORE_R * 0.55, -3.5, Math.sin(a) * CORE_R * 0.55);
      strut.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
      core.add(strut);
    }
    this.group.add(core);
    phys.addStaticCylinder(new THREE.Vector3(0, -this.coreHeight / 2, 0), this.coreHeight / 2, CORE_R);

    // ---- Satelliten
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      const c = satCenter(k);
      const g = new THREE.Group();
      const slab = new THREE.Mesh(new THREE.CylinderGeometry(SAT_R, SAT_R, 1.2, 28), [
        m.bark,
        m.plank,
        m.bark,
      ]);
      slab.position.y = -0.6;
      slab.receiveShadow = true;
      slab.castShadow = true;
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.8, 90, 10), m.bark);
      stump.position.y = -46;
      g.add(slab, stump);
      g.position.set(c.x, 0, c.z);
      this.group.add(g);
      this.satMeshes.push(g);
      const col = phys.addStaticCylinder(new THREE.Vector3(c.x, -0.6, c.z), 0.6, SAT_R);
      this.satBodies[k] = col.parent();
      // Laternenpfosten am Rand des Satelliten (quer zur Brücke)
      this.lampSpots.push([c.x - Math.sin((k * Math.PI) / 2) * 3.4, c.z + Math.cos((k * Math.PI) / 2) * 3.4]);
    }

    // ---- Brücken
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      const b = new Bridge(k, phys, scene, bus);
      this.bridges.push(b);
    }

    // ---- Geländer (instanziert)
    this.buildRails();

    // ---- Laternen/Hindernisse am Kernplattform-Rand
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.52;
      const x = Math.cos(a) * (CORE_R - 1.6),
        z = Math.sin(a) * (CORE_R - 1.6);
      this.lampSpots.push([x, z]);
      this.obstacles.push({ x, z, r: 0.35 });
    }
    this.buildLamps();
    scene.add(this.group);
  }

  private lampSpots: [number, number][] = [];
  /** Alle Laternen als zwei InstancedMeshes (Pfosten + leuchtende Birne) – 2 statt 20 Draw Calls. */
  private buildLamps(): void {
    const m = mats();
    const n = this.lampSpots.length;
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.14, 2.6, 6), m.bark, n);
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.26, 10, 8), m.lamp, n);
    const o = new THREE.Object3D();
    this.lampSpots.forEach(([x, z], i) => {
      o.position.set(x, 1.3, z);
      o.updateMatrix();
      poles.setMatrixAt(i, o.matrix);
      o.position.set(x, 2.75, z);
      o.updateMatrix();
      bulbs.setMatrixAt(i, o.matrix);
    });
    poles.castShadow = true;
    this.group.add(poles, bulbs);
  }

  // ---------------------------------------------------------------------------------------- Geländer
  private buildRails(): void {
    const m = mats();
    const segW = (2 * Math.PI * RAIL_R) / RAIL_SEGMENTS;
    const post = new THREE.BoxGeometry(0.18, 1.2, 0.18);
    post.translate(0, 0.6, 0);
    const bar = new THREE.BoxGeometry(segW, 0.12, 0.12);
    bar.translate(0, 1.0, 0);
    const bar2 = bar.clone();
    bar2.translate(0, -0.45, 0);
    const post2 = post.clone();
    post2.translate(segW / 2, 0, 0);
    const merged = mergeSimple([post, post2, bar, bar2]);
    this.railMesh = new THREE.InstancedMesh(merged, m.bark, RAIL_SEGMENTS);
    this.railMesh.castShadow = true;
    this.railMesh.frustumCulled = false;
    for (let i = 0; i < RAIL_SEGMENTS; i++) {
      const angle = (i / RAIL_SEGMENTS) * Math.PI * 2;
      const isBridgeGap = i % (RAIL_SEGMENTS / 4) === 0;
      const alive = !isBridgeGap && i % 5 !== 3; // einige Lücken von Beginn an
      this.rails.push({ angle, hp: 45, alive, collider: null });
      if (alive) this.makeRailCollider(i);
      this.writeRail(i);
    }
    this.group.add(this.railMesh);
  }
  private writeRail(i: number): void {
    const r = this.rails[i];
    const o = this.tmp;
    o.position.set(Math.cos(r.angle) * RAIL_R, 0, Math.sin(r.angle) * RAIL_R);
    o.rotation.set(0, -r.angle + Math.PI / 2, 0);
    o.scale.setScalar(r.alive ? 1 : 0.0001);
    o.updateMatrix();
    this.railMesh.setMatrixAt(i, o.matrix);
    this.railMesh.instanceMatrix.needsUpdate = true;
  }
  private makeRailCollider(i: number): void {
    const r = this.rails[i];
    const w = this.phys.world;
    const R = this.phys.R;
    const segW = (2 * Math.PI * RAIL_R) / RAIL_SEGMENTS;
    const body = w.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(Math.cos(r.angle) * RAIL_R, 0.6, Math.sin(r.angle) * RAIL_R)
        .setRotation(yawQuat(-r.angle + Math.PI / 2)),
    );
    r.collider = w.createCollider(
      R.ColliderDesc.cuboid(segW / 2, 0.6, 0.12).setCollisionGroups(groups(G.WORLD, G.ALL)),
      body,
    );
  }
  /** Index des Geländersegments nahe dem Winkel (oder -1). */
  private railIndexAt(angle: number): number {
    const step = (Math.PI * 2) / RAIL_SEGMENTS;
    const a = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.round(a / step) % RAIL_SEGMENTS;
  }
  /** Stellt alle Geländer (auch an den Brückenlücken) für das Boss-Duell wieder her. */
  restoreAllRails(): void {
    for (let i = 0; i < RAIL_SEGMENTS; i++) {
      const r = this.rails[i];
      r.hp = 60;
      if (!r.alive) {
        r.alive = true;
        this.makeRailCollider(i);
      }
      this.writeRail(i);
    }
  }
  railsAlive(): number {
    return this.rails.filter((r) => r.alive).length;
  }
  /** Schaden an Geländer in Reichweite um (x,z). Gibt true zurück, wenn mind. ein Segment zerbrach. */
  damageRails(x: number, z: number, radius: number, dmg: number): boolean {
    const d = Math.hypot(x, z);
    if (d < CORE_R - 4 || d > CORE_R + 2.5) return false;
    let broke = false;
    for (let i = 0; i < RAIL_SEGMENTS; i++) {
      const r = this.rails[i];
      if (!r.alive) continue;
      const px = Math.cos(r.angle) * RAIL_R,
        pz = Math.sin(r.angle) * RAIL_R;
      if (Math.hypot(px - x, pz - z) > radius + 1.6) continue;
      r.hp -= dmg;
      if (r.hp <= 0) {
        r.alive = false;
        if (r.collider) {
          this.phys.world.removeRigidBody(r.collider.parent()!);
          r.collider = null;
        }
        this.writeRail(i);
        this.bus.emit('crumble', { x: px, y: 0.6, z: pz });
        broke = true;
      }
    }
    return broke;
  }

  // ------------------------------------------------------------------------------------ Bodenabfrage
  surfaceAt(x: number, z: number, margin = 0): Surface | null {
    if (x * x + z * z < (CORE_R - margin) ** 2) return { kind: 'core' };
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      if (this.bridges[k].contains(x, z, margin)) return { kind: 'bridge', k };
    }
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      if (!this.satAlive[k]) continue;
      const c = satCenter(k);
      if ((x - c.x) ** 2 + (z - c.z) ** 2 < (SAT_R - margin) ** 2) return { kind: 'sat', k };
    }
    return null;
  }

  /** Bewegungsauflösung für Charaktere: Geländer & Hindernisse. Liefert korrigierte Zielposition. */
  resolveMove(ox: number, oz: number, nx: number, nz: number, radius: number): { x: number; z: number } {
    // Geländer: nur von innen nach außen blockieren
    const rOld = Math.hypot(ox, oz),
      rNew = Math.hypot(nx, nz);
    if (rNew > RAIL_R - radius && rOld <= RAIL_R + 0.3 && rNew < CORE_R + 1) {
      const i = this.railIndexAt(Math.atan2(nz, nx));
      const seg = this.rails[i];
      const near = Math.abs(angleDiff(seg.angle, Math.atan2(nz, nx))) < (Math.PI / RAIL_SEGMENTS) * 1.15;
      if (seg.alive && near) {
        const f = (RAIL_R - radius) / Math.max(rNew, 1e-4);
        nx *= f;
        nz *= f;
      }
    }
    for (const o of this.obstacles) {
      const dx = nx - o.x,
        dz = nz - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + radius;
      if (d < min && d > 1e-4) {
        nx = o.x + (dx / d) * min;
        nz = o.z + (dz / d) * min;
      }
    }
    return { x: nx, z: nz };
  }

  /** Anteil begehbarer Fläche (1 = Ausgangszustand). */
  areaRatio(): number {
    const total = AREA_CORE + 4 * AREA_SAT + 4 * AREA_BRIDGE;
    let a = AREA_CORE;
    for (let k = 0; k < BRIDGE_COUNT; k++) {
      // nur zusammenhängende (erreichbare) Teile zählen
      if (this.satAlive[k] && this.bridges[k].intact) a += AREA_SAT + AREA_BRIDGE;
    }
    return a / total;
  }

  /** Satellit stürzt in den Abgrund (Boss-Phase / Skript). */
  collapseSatellite(k: number): void {
    if (!this.satAlive[k]) return;
    this.satAlive[k] = false;
    const body = this.satBodies[k];
    if (body) {
      body.setBodyType(this.phys.R.RigidBodyType.Dynamic, true);
      body.setLinearDamping(0.05);
      body.applyImpulse({ x: 0, y: -50, z: 0 }, true);
      const c = body.collider(0);
      c.setCollisionGroups(groups(G.DEBRIS, G.DEBRIS));
      const obj = this.phys.track(body, c, this.satMeshes[k], 'chunk', 4000);
      setTimeout(() => this.phys.remove(obj), 7000);
      // Mesh aus der Arena-Gruppe lösen, damit die Interpolation absolute Koordinaten nutzt
      this.group.remove(this.satMeshes[k]);
      this.scene.add(this.satMeshes[k]);
    }
    const c = satCenter(k);
    this.bus.emit('boom', { x: c.x, y: 0, z: c.z, size: 2 });
  }

  update(dt: number): void {
    for (const b of this.bridges) b.update(dt);
  }

  allAnchors(): { bridge: Bridge; anchor: import('./bridge').Anchor }[] {
    const out: { bridge: Bridge; anchor: import('./bridge').Anchor }[] = [];
    for (const b of this.bridges)
      if (b.intact) for (const a of b.anchors) if (a.alive) out.push({ bridge: b, anchor: a });
    return out;
  }
}

/** Minimaler Geometrie-Merge ohne UV-Pflege (nur Position/Normal/UV, nicht-indiziert). */
function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = list.map((x) => (x.index ? x.toNonIndexed() : x));
  const attr = (name: string, size: number): THREE.BufferAttribute => {
    const arrs = g.map((x) => x.getAttribute(name).array as Float32Array);
    const total = arrs.reduce((s, a) => s + a.length, 0);
    const out = new Float32Array(total);
    let o = 0;
    for (const a of arrs) {
      out.set(a, o);
      o += a.length;
    }
    return new THREE.BufferAttribute(out, size);
  };
  const res = new THREE.BufferGeometry();
  res.setAttribute('position', attr('position', 3));
  res.setAttribute('normal', attr('normal', 3));
  res.setAttribute('uv', attr('uv', 2));
  return res;
}
