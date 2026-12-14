import * as THREE from 'three';
import type { Game } from '../game';
import { angleDiff, clamp, damp, smoothstep } from '../core/math';

export interface Shot {
  t: number;
  dur: number;
  fn: (u: number, cam: { pos: THREE.Vector3; look: THREE.Vector3; fov: number }) => void;
  onEnd?: () => void;
}

/**
 * Third-Person-Verfolgerkamera: Schulterversatz, Kollision gegen statische Geometrie (Strahlen),
 * Soft-Lock-Zug zum Ziel, dynamisches FOV und Kinematik-Kameraschwenks.
 */
export class CameraSystem {
  yaw = Math.PI;
  pitch = 0.32;
  dist = 5.8;
  fov = 62;
  holdFov = 0;
  private fovKick = 0;
  private pos = new THREE.Vector3(0, 4, 10);
  private look = new THREE.Vector3();
  private smoothTarget = new THREE.Vector3();
  private idleLook = 0;
  shot: Shot | null = null;
  private tmp = new THREE.Vector3();
  inited = false;

  constructor(private readonly g: Game) {}

  kickFov(a: number): void {
    this.fovKick = Math.max(this.fovKick, a);
  }

  /** Blickrichtung der Kamera (3D, normiert). */
  aimDir(out = new THREE.Vector3()): THREE.Vector3 {
    return this.g.gfx.camera.getWorldDirection(out);
  }
  /** Yaw, den der Spieler einnehmen muss, um in Kamerarichtung zu zeigen. */
  aimYawFacing(): number {
    return Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw));
  }

  play(shot: Shot): void {
    this.shot = shot;
  }

  update(dt: number, alpha: number): void {
    const g = this.g;
    const cam = g.gfx.camera;
    const P = g.player;
    const target = this.tmp.lerpVectors(P.k.prev, P.k.pos, alpha);
    // Kameraziel glätten (vertikal weicher, damit Sprünge nicht ruckeln)
    if (!this.inited) {
      this.smoothTarget.copy(target);
      this.inited = true;
    }
    this.smoothTarget.x = target.x;
    this.smoothTarget.z = target.z;
    this.smoothTarget.y = damp(this.smoothTarget.y, target.y, 9, dt);

    if (this.shot) {
      const s = this.shot;
      s.t += dt;
      const u = clamp(s.t / s.dur, 0, 1);
      const out = { pos: this.pos.clone(), look: this.look.clone(), fov: this.fov };
      s.fn(u, out);
      this.pos.lerp(out.pos, 1 - Math.exp(-14 * dt));
      this.look.lerp(out.look, 1 - Math.exp(-18 * dt));
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      cam.fov = damp(cam.fov, out.fov, 8, dt);
      cam.updateProjectionMatrix();
      if (u >= 1) {
        this.shot = null;
        s.onEnd?.();
      }
      return;
    }

    // Mausbewegung / rechter Stick
    const look = g.input.consumeLook(dt);
    this.yaw -= look.x;
    this.pitch = clamp(this.pitch + look.y, -0.15, 1.15);
    if (Math.abs(look.x) + Math.abs(look.y) > 0.0005) this.idleLook = 0;
    else this.idleLook += dt;

    // Soft-Lock: Kamera zieht sanft zum Ziel, wenn im Kampf und keine Mauseingabe
    const lock = g.lockTarget;
    if (lock && lock.targetable && P.combatTimer > 0 && this.idleLook > 0.5 && !g.input.isDown('grab')) {
      const dx = lock.k.pos.x - P.k.pos.x,
        dz = lock.k.pos.z - P.k.pos.z;
      const want = Math.atan2(-dx, -dz);
      this.yaw += angleDiff(this.yaw, want) * Math.min(1, dt * 1.6);
    }

    // Zielpunkt: Schulterhöhe + Schulterversatz (rechts)
    const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const focus = this.smoothTarget
      .clone()
      .add(new THREE.Vector3(0, 1.55, 0))
      .addScaledVector(right, 0.85);
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    let d = this.dist + (g.combo.inRush ? 0.6 : 0);
    // Kollision
    const hit = g.phys.rayStatic(focus, dir, d + 0.4);
    if (hit !== null) d = Math.max(1.2, hit - 0.4);
    const desired = focus.clone().addScaledVector(dir, d);
    desired.y = Math.max(desired.y, 0.35);
    this.pos.copy(desired);
    this.look
      .copy(focus)
      .addScaledVector(f, 6)
      .addScaledVector(dir, -d * 0.0);
    cam.position.copy(this.pos);
    cam.lookAt(focus.clone().addScaledVector(f, 8));

    // FOV
    this.fovKick = Math.max(0, this.fovKick - dt * 24);
    let tf = 62 + this.fovKick + this.holdFov + (g.combo.inRush ? 9 : 0);
    const spd = P.k.pos.distanceTo(P.k.prev) / Math.max(dt, 1e-4);
    tf += smoothstep(5, 11, spd) * 2;
    this.holdFov = 0;
    this.fov = damp(this.fov, tf, 10, dt);
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
  }

  /** Setzt die Kamera hinter den Spieler (z. B. nach Respawn). */
  snapBehind(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0.32;
    this.inited = false;
  }
}
