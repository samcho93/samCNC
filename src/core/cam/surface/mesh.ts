/**
 * 3D 모델 (삼각형 메시): STL 읽기(바이너리·ASCII), 놓기(배율·이동), 예제 모델, 저장용 문자열 변환.
 * 좌표 단위는 mm, positions = [x0 y0 z0 x1 y1 z1 x2 y2 z2, ...] (삼각형마다 9 개).
 */

export interface Mesh {
  positions: Float32Array;
}

export interface MeshBounds {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

/** 작업 파일에 저장하는 모델 놓기: 원본 메시를 scale 배 → 윗면이 topZ, XY 가운데가 (cx, cy) 에 오게 */
export interface ModelPlacement {
  name: string;
  triangles: number;
  scale: number;
  cx: number;
  cy: number;
  topZ: number;
}

export type StlError = 'empty' | 'format';

/** 삼각형 수 상한 (브라우저 저장·계산 시간) */
export const MAX_TRIANGLES = 200_000;

export function parseStl(data: ArrayBuffer): { mesh?: Mesh; error?: StlError } {
  const bytes = new Uint8Array(data);
  if (bytes.length >= 84) {
    const view = new DataView(data);
    const n = view.getUint32(80, true);
    if (n > 0 && 84 + n * 50 === bytes.length) {
      if (n > MAX_TRIANGLES) return { error: 'format' };
      const pos = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) {
        const base = 84 + i * 50 + 12;
        for (let k = 0; k < 9; k++) pos[i * 9 + k] = view.getFloat32(base + k * 4, true);
      }
      return { mesh: { positions: pos } };
    }
  }
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*solid/i.test(text)) return { error: 'format' };
  const nums: number[] = [];
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) nums.push(Number(m[1]), Number(m[2]), Number(m[3]));
  if (nums.length === 0) return { error: 'empty' };
  if (nums.length % 9 !== 0 || nums.some((v) => !Number.isFinite(v)) || nums.length / 9 > MAX_TRIANGLES) return { error: 'format' };
  return { mesh: { positions: Float32Array.from(nums) } };
}

export function meshBounds(p: Float32Array): MeshBounds | undefined {
  if (p.length < 9) return undefined;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] ?? 0;
    const y = p[i + 1] ?? 0;
    const z = p[i + 2] ?? 0;
    if (x < min.x) min.x = x;
    if (y < min.y) min.y = y;
    if (z < min.z) min.z = z;
    if (x > max.x) max.x = x;
    if (y > max.y) max.y = y;
    if (z > max.z) max.z = z;
  }
  return { min, max };
}

/** 놓기를 적용한 메시 (작업 좌표) */
export function placeMesh(mesh: Mesh, pl: ModelPlacement): Mesh {
  const b = meshBounds(mesh.positions);
  const out = new Float32Array(mesh.positions.length);
  if (!b) return { positions: out };
  const s = pl.scale > 0 ? pl.scale : 1;
  const ox = (b.min.x + b.max.x) / 2;
  const oy = (b.min.y + b.max.y) / 2;
  const src = mesh.positions;
  for (let i = 0; i < src.length; i += 3) {
    out[i] = ((src[i] ?? 0) - ox) * s + pl.cx;
    out[i + 1] = ((src[i + 1] ?? 0) - oy) * s + pl.cy;
    out[i + 2] = ((src[i + 2] ?? 0) - b.max.z) * s + pl.topZ;
  }
  return { positions: out };
}

/** 예제 모델: 가운데 돔과 작은 혹이 있는 금형 블록 (w × h, 바닥 높이 base, 돔 높이 dome) */
export function sampleMoldMesh(w = 80, h = 60, base = 10, dome = 8, step = 1): Mesh {
  const nx = Math.round(w / step);
  const ny = Math.round(h / step);
  const top = (x: number, y: number): number => {
    const r1 = Math.hypot(x - w * 0.42, y - h / 2) / 24;
    const r2 = Math.hypot(x - w * 0.8, y - h * 0.3) / 8;
    const d1 = r1 < 1 ? Math.cos((r1 * Math.PI) / 2) ** 2 : 0;
    const d2 = r2 < 1 ? 0.45 * Math.cos((r2 * Math.PI) / 2) ** 2 : 0;
    return base + dome * Math.max(d1, d2);
  };
  const tri: number[] = [];
  const push = (...v: number[]): void => void tri.push(...v);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x0 = i * step;
      const x1 = (i + 1) * step;
      const y0 = j * step;
      const y1 = (j + 1) * step;
      push(x0, y0, top(x0, y0), x1, y0, top(x1, y0), x1, y1, top(x1, y1));
      push(x0, y0, top(x0, y0), x1, y1, top(x1, y1), x0, y1, top(x0, y1));
      // 바닥
      push(x0, y0, 0, x1, y1, 0, x1, y0, 0);
      push(x0, y0, 0, x0, y1, 0, x1, y1, 0);
    }
  }
  // 옆면
  const side = (ax: number, ay: number, bx: number, by: number): void => {
    push(ax, ay, 0, bx, by, 0, bx, by, top(bx, by));
    push(ax, ay, 0, bx, by, top(bx, by), ax, ay, top(ax, ay));
  };
  for (let i = 0; i < nx; i++) {
    side(i * step, 0, (i + 1) * step, 0);
    side((i + 1) * step, h, i * step, h);
  }
  for (let j = 0; j < ny; j++) {
    side(w, j * step, w, (j + 1) * step);
    side(0, (j + 1) * step, 0, j * step);
  }
  return { positions: Float32Array.from(tri) };
}

/** 저장용: Float32 → base64 */
export function meshToBase64(m: Mesh): string {
  const bytes = new Uint8Array(m.positions.buffer, m.positions.byteOffset, m.positions.byteLength);
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function meshFromBase64(b64: string): Mesh | undefined {
  try {
    const s = atob(b64);
    if (s.length % 36 !== 0) return undefined;
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return { positions: new Float32Array(bytes.buffer) };
  } catch {
    return undefined;
  }
}
