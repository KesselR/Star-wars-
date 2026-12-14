import * as THREE from 'three';
import { makeRng } from '../core/math';

/** Prozedurale „handbemalte“ Texturen: Rauschen + Pinselstriche. Keine externen Assets nötig (CC0-frei, urheberrechtsfrei). */
function paint(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number, rnd: () => number) => void,
  seed: number,
  repeat = 1,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  draw(ctx, size, makeRng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

function strokes(
  ctx: CanvasRenderingContext2D,
  s: number,
  rnd: () => number,
  base: string,
  tones: string[],
  n: number,
  vertical: boolean,
  len = 0.25,
  width = 5,
): void {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) {
    ctx.strokeStyle = tones[Math.floor(rnd() * tones.length)];
    ctx.globalAlpha = 0.12 + rnd() * 0.28;
    ctx.lineWidth = 1 + rnd() * width;
    const x = rnd() * s,
      y = rnd() * s,
      l = len * s * (0.3 + rnd());
    ctx.beginPath();
    ctx.moveTo(x, y);
    if (vertical) ctx.quadraticCurveTo(x + (rnd() - 0.5) * 14, y + l / 2, x + (rnd() - 0.5) * 10, y + l);
    else ctx.quadraticCurveTo(x + l / 2, y + (rnd() - 0.5) * 14, x + l, y + (rnd() - 0.5) * 10);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function barkTexture(): THREE.CanvasTexture {
  return paint(
    256,
    (ctx, s, rnd) => {
      strokes(
        ctx,
        s,
        rnd,
        '#5a4331',
        ['#3b2b1f', '#7a5b3f', '#4a3a2a', '#6b5a3a', '#2f3a22'],
        700,
        true,
        0.4,
        6,
      );
      // Moos-Flecken
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = `rgba(${60 + rnd() * 30},${100 + rnd() * 40},${40},${0.15 + rnd() * 0.2})`;
        ctx.beginPath();
        ctx.arc(rnd() * s, rnd() * s, 4 + rnd() * 18, 0, 7);
        ctx.fill();
      }
    },
    11,
    1,
  );
}

export function plankTexture(): THREE.CanvasTexture {
  return paint(
    512,
    (ctx, s, rnd) => {
      strokes(ctx, s, rnd, '#8a6a46', ['#6d5236', '#a58559', '#7c5d3c', '#5a432b'], 900, false, 0.5, 4);
      const rows = 8;
      for (let i = 0; i < rows; i++) {
        const y = (i * s) / rows;
        ctx.fillStyle = 'rgba(30,20,10,0.55)';
        ctx.fillRect(0, y, s, 3);
        ctx.fillStyle = `rgba(255,220,160,${0.04 + rnd() * 0.08})`;
        ctx.fillRect(0, y + 3, s, s / rows - 6);
        // Nagelköpfe
        ctx.fillStyle = 'rgba(25,20,16,0.6)';
        ctx.beginPath();
        ctx.arc(10 + rnd() * 20, y + s / rows / 2, 2.2, 0, 7);
        ctx.fill();
      }
    },
    21,
    1,
  );
}

export function leafTexture(): THREE.CanvasTexture {
  return paint(
    256,
    (ctx, s, rnd) => {
      strokes(
        ctx,
        s,
        rnd,
        '#2f6b2a',
        ['#1e4d22', '#4a9a35', '#7bbf45', '#245a2f', '#d7b84a'],
        900,
        false,
        0.12,
        9,
      );
    },
    31,
    1,
  );
}

export function ropeTexture(): THREE.CanvasTexture {
  return paint(
    64,
    (ctx, s, rnd) => {
      strokes(ctx, s, rnd, '#8c7a55', ['#6a5a3a', '#b19c6e', '#54472c'], 120, false, 0.25, 3);
      ctx.strokeStyle = 'rgba(40,30,15,0.7)';
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 8, 0);
        ctx.lineTo(i * 8 + 8, s);
        ctx.stroke();
      }
    },
    41,
    1,
  );
}

/** Vertikaler Alpha-Verlauf für Lichtschäfte. */
export function shaftTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  // seitliche Weichzeichnung
  const h = ctx.createLinearGradient(0, 0, 64, 0);
  h.addColorStop(0, 'rgba(0,0,0,1)');
  h.addColorStop(0.5, 'rgba(0,0,0,0)');
  h.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = h;
  ctx.fillRect(0, 0, 64, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Weicher Radial-Verlauf (für Nebelschichten, Glow-Sprites). */
export function softDiscTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
