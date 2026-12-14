import * as THREE from 'three';
import type { Arena } from '../world/arena';

export const GRAVITY = 30;

/** Gemeinsame Kinematik für Spieler und Gegner: Position (interpoliert), vertikale Bewegung, Fallen. */
export class Kinematics {
  readonly pos = new THREE.Vector3();
  readonly prev = new THREE.Vector3();
  vy = 0;
  yaw = 0;
  prevYaw = 0;
  grounded = true;
  radius = 0.45;

  snapshot(): void {
    this.prev.copy(this.pos);
    this.prevYaw = this.yaw;
  }

  /**
   * Bewegt horizontal um (dx,dz). `canFall=false`: an Kanten stoppen (KI), sonst läuft man ins Leere und fällt.
   * Gibt true zurück, wenn die Bewegung (teilweise) blockiert wurde.
   */
  move(dx: number, dz: number, arena: Arena, canFall: boolean): boolean {
    const ox = this.pos.x,
      oz = this.pos.z;
    let r = arena.resolveMove(ox, oz, ox + dx, oz + dz, this.radius);
    if (this.grounded && !canFall && !arena.surfaceAt(r.x, r.z, 0.25)) {
      // Achsen einzeln versuchen (an der Kante entlang gleiten)
      const rx = arena.resolveMove(ox, oz, ox + dx, oz, this.radius);
      const rz = arena.resolveMove(ox, oz, ox, oz + dz, this.radius);
      if (arena.surfaceAt(rx.x, rx.z, 0.25)) r = rx;
      else if (arena.surfaceAt(rz.x, rz.z, 0.25)) r = rz;
      else r = { x: ox, z: oz };
    }
    const blocked = Math.abs(r.x - (ox + dx)) + Math.abs(r.z - (oz + dz)) > 1e-3;
    this.pos.x = r.x;
    this.pos.z = r.z;
    return blocked;
  }

  /** Vertikal: Schwerkraft, Landung auf begehbaren Flächen. Gibt true im Moment der Landung zurück. */
  vertical(dt: number, arena: Arena): boolean {
    const surf = arena.surfaceAt(this.pos.x, this.pos.z);
    if (this.grounded) {
      if (!surf && this.pos.y <= 0.01) {
        this.grounded = false; // über die Kante gegangen
        this.vy = 0;
      } else return false;
    }
    this.vy -= GRAVITY * dt;
    this.pos.y += this.vy * dt;
    if (this.pos.y <= 0 && surf && this.vy <= 0) {
      this.pos.y = 0;
      const impact = -this.vy;
      this.vy = 0;
      this.grounded = true;
      return impact > 6;
    }
    return false;
  }
}

export function yawFromDir(x: number, z: number): number {
  return Math.atan2(x, z);
}
