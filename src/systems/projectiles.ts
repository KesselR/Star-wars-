import * as THREE from 'three';
import type { Game } from '../game';
import type { Anchor } from '../world/bridge';

interface Bolt {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  dmg: number;
  owner: 'enemy' | 'player';
  active: boolean;
  from: THREE.Vector3;
}

interface Cannon {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  target: THREE.Vector3;
  anchor: Anchor | null;
  life: number;
  onHit: (() => void) | null;
}

const UP = new THREE.Vector3(0, 1, 0);

export class Projectiles {
  private bolts: Bolt[] = [];
  private cannons: Cannon[] = [];
  private matEnemy = new THREE.MeshBasicMaterial({
    color: new THREE.Color(4.5, 0.55, 0.35),
    toneMapped: false,
    fog: false,
  });
  private matPlayer = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.6, 3.0, 4.5),
    toneMapped: false,
    fog: false,
  });
  private geo = new THREE.CapsuleGeometry(0.06, 0.55, 2, 6);

  constructor(private readonly g: Game) {
    for (let i = 0; i < 40; i++) {
      const mesh = new THREE.Mesh(this.geo, this.matEnemy);
      mesh.visible = false;
      g.gfx.scene.add(mesh);
      this.bolts.push({
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        dmg: 0,
        owner: 'enemy',
        active: false,
        from: new THREE.Vector3(),
      });
    }
  }

  fire(from: THREE.Vector3, to: THREE.Vector3, speed: number, dmg: number, owner: 'enemy' | 'player'): void {
    const b = this.bolts.find((x) => !x.active);
    if (!b) return;
    b.active = true;
    b.owner = owner;
    b.dmg = dmg;
    b.life = 3;
    b.from.copy(from);
    b.vel.copy(to).sub(from).normalize().multiplyScalar(speed);
    b.mesh.material = owner === 'enemy' ? this.matEnemy : this.matPlayer;
    b.mesh.position.copy(from);
    b.mesh.visible = true;
    b.mesh.quaternion.setFromUnitVectors(UP, b.vel.clone().normalize());
  }

  /** Schwere Artilleriegranate (Skript: zerstört ein Brückenseil). */
  fireCannon(target: THREE.Vector3, anchor: Anchor | null, onHit: () => void): void {
    const dir = new THREE.Vector3(Math.cos(0.6), 0.28, Math.sin(0.6)).normalize();
    const start = target.clone().addScaledVector(dir, 150);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 12, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.2, 0.8), toneMapped: false, fog: false }),
    );
    mesh.position.copy(start);
    this.g.gfx.scene.add(mesh);
    const vel = target.clone().sub(start).normalize().multiplyScalar(90);
    this.cannons.push({ mesh, pos: start, vel, target: target.clone(), anchor, life: 4, onHit });
    this.g.audio.cannon();
  }

  deflect(center: THREE.Vector3, radius: number, toward: THREE.Vector3, speed = 32, dmgMul = 2.5): number {
    let n = 0;
    for (const b of this.bolts) {
      if (!b.active || b.owner !== 'enemy') continue;
      if (b.mesh.position.distanceTo(center) > radius) continue;
      b.owner = 'player';
      b.dmg *= dmgMul;
      b.vel.copy(toward).normalize().multiplyScalar(speed);
      b.mesh.material = this.matPlayer;
      b.mesh.quaternion.setFromUnitVectors(UP, b.vel.clone().normalize());
      b.life = 2;
      n++;
    }
    return n;
  }

  /** Kraftstoß/Blitz räumt Geschosse im Kegel ab. */
  clearCone(origin: THREE.Vector3, dir: THREE.Vector3, reach: number, halfAngle: number): void {
    for (const b of this.bolts) {
      if (!b.active) continue;
      const rel = b.mesh.position.clone().sub(origin);
      const d = rel.length();
      if (d > reach) continue;
      if (rel.normalize().angleTo(dir) < halfAngle) this.kill(b);
    }
  }

  private kill(b: Bolt): void {
    b.active = false;
    b.mesh.visible = false;
    this.g.fx.sparks(b.mesh.position, 6, b.owner === 'enemy' ? [4, 1, 0.5] : [0.8, 2.5, 4], 4);
  }

  update(dt: number): void {
    const g = this.g;
    for (const b of this.bolts) {
      if (!b.active) continue;
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      const p = b.mesh.position;
      if (b.life <= 0 || Math.abs(p.x) > 90 || Math.abs(p.z) > 90 || p.y < -5) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      if (b.owner === 'enemy') {
        const P = g.player;
        const dx = p.x - P.k.pos.x,
          dz = p.z - P.k.pos.z;
        if (dx * dx + dz * dz < 0.5 * 0.5 && p.y > P.k.pos.y + 0.1 && p.y < P.k.pos.y + 1.9) {
          const res = P.hurt(b.dmg, b.from, { knock: 2, kind: 'bolt', boltDir: b.vel.clone().normalize() });
          if (res === 'parried') {
            b.owner = 'player';
            b.dmg *= 2.5;
            b.vel.copy(b.from).sub(p).setY(0.05).normalize().multiplyScalar(34);
            b.mesh.material = this.matPlayer;
            b.mesh.quaternion.setFromUnitVectors(UP, b.vel.clone().normalize());
            b.life = 2;
            g.fx.sparks(p, 12, [0.8, 2.5, 4], 6);
          } else if (res !== 'dodged') this.kill(b);
        }
      } else {
        for (const e of g.enemies) {
          if (!e.targetable) continue;
          const ex = p.x - e.k.pos.x,
            ez = p.z - e.k.pos.z;
          if (ex * ex + ez * ez < 0.55 * 0.55 && p.y > e.k.pos.y && p.y < e.k.pos.y + 2 * e.rig.style.scale) {
            const dir = b.vel.clone().setY(0).normalize();
            e.takeHit({ dmg: b.dmg, dir, knock: 3, kind: 'bolt', stun: 10 });
            g.player.register('sword');
            this.kill(b);
            break;
          }
        }
      }
    }
    for (let i = this.cannons.length - 1; i >= 0; i--) {
      const c = this.cannons[i];
      c.life -= dt;
      c.pos.addScaledVector(c.vel, dt);
      c.mesh.position.copy(c.pos);
      g.fx.embers(c.pos, 1);
      if (c.pos.distanceTo(c.target) < 1.6 || c.life <= 0) {
        g.fx.sparks(c.target, 40, [4, 2.4, 1], 12);
        g.fx.embers(c.target, 30);
        g.fx.splinters(c.target, 24, 11);
        g.gfx.addShake(0.8);
        g.gfx.addFlash(0.25);
        g.audio.boom(1);
        c.onHit?.();
        g.gfx.scene.remove(c.mesh);
        this.cannons.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const b of this.bolts) {
      b.active = false;
      b.mesh.visible = false;
    }
  }
}
