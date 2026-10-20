/**
 * 절차적 질감 (코드로 생성, 외부 이미지 없음): 도장면 잔무늬, 주물 얼룩, 헤어라인 스테인리스, 명판·경고 표지.
 * 같은 질감은 한 번만 만들어 재사용한다.
 */

import * as THREE from 'three';

export interface NoiseOptions {
  /** 기본 색 */
  base: number;
  /** 밝기 흔들림 (0~255) */
  spread: number;
  /** 큰 얼룩 수 (주물·콘크리트) */
  blotches?: number;
  size?: number;
}

/** 결정적 의사 난수 (같은 질감이 매번 같게) */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function canvas(w: number, h: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext('2d') };
}

function toTexture(c: HTMLCanvasElement, color = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** 잔무늬·얼룩 질감 (색 지도) */
export function noiseTexture(o: NoiseOptions): THREE.CanvasTexture {
  const size = o.size ?? 256;
  const { c, ctx } = canvas(size, size);
  if (!ctx) return toTexture(c);
  const r0 = (o.base >> 16) & 255;
  const g0 = (o.base >> 8) & 255;
  const b0 = o.base & 255;
  const img = ctx.createImageData(size, size);
  const rand = rng(o.base ^ (o.spread << 8));
  for (let i = 0; i < size * size; i++) {
    const d = (rand() - 0.5) * o.spread;
    img.data[i * 4] = clamp(r0 + d);
    img.data[i * 4 + 1] = clamp(g0 + d);
    img.data[i * 4 + 2] = clamp(b0 + d);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let k = 0; k < (o.blotches ?? 0); k++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = (0.05 + rand() * 0.18) * size;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rand() < 0.5;
    g.addColorStop(0, dark ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 헤어라인(가로 결) 스테인리스 */
export function brushedTexture(base: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const { c, ctx } = canvas(w, h);
  if (!ctx) return toTexture(c);
  ctx.fillStyle = `#${base.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, w, h);
  const rand = rng(base);
  for (let y = 0; y < h; y++) {
    const a = (rand() - 0.5) * 0.18;
    ctx.fillStyle = a > 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${-a})`;
    ctx.fillRect(0, y, w, 1);
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 명판 (자체 모델명, 제조사 이름·로고 없음) */
export function nameplateTexture(model: string, sub: string): THREE.CanvasTexture {
  const { c, ctx } = canvas(512, 160);
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 160);
    g.addColorStop(0, '#d9dde1');
    g.addColorStop(1, '#a9b0b6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = '#3c4146';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 148);
    ctx.fillStyle = '#23282d';
    ctx.font = 'bold 64px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(model, 256, 86);
    ctx.font = '26px Arial, sans-serif';
    ctx.fillStyle = '#d98b2b';
    ctx.fillText(sub, 256, 130);
  }
  return toTexture(c);
}

/** 경고 표지 (노란 삼각형 + 문구) */
export function warningTexture(text: string): THREE.CanvasTexture {
  const { c, ctx } = canvas(256, 256);
  if (ctx) {
    ctx.fillStyle = '#f2f2ee';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#f2c230';
    ctx.strokeStyle = '#1b1b1b';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(128, 18);
    ctx.lineTo(238, 200);
    ctx.lineTo(18, 200);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1b1b1b';
    ctx.font = 'bold 110px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', 128, 180);
    ctx.font = 'bold 28px "Malgun Gothic", sans-serif';
    ctx.fillText(text, 128, 244);
  }
  return toTexture(c);
}

function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
