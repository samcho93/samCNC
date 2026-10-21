/**
 * 공구 내리기 (drop cutter, 높이 격자 방식):
 * 1) 모델 삼각형을 XY 격자에 래스터화해 칸마다 가장 높은 Z (모델이 없는 칸 = 바닥 floor).
 * 2) 공구 끝 높이 T(x, y) = max over 칸 c (공구 반경 안) [ H(c) − 공구 바닥 높이(|c − (x,y)|) ].
 * 모의 가공과 같은 공구 형상 함수(toolProfile)를 쓰므로 평·볼·코너 R·모따기 공구 모두 된다.
 * 정밀도는 격자 크기만큼 (기본 0.2 mm). 수직 벽은 위 칸의 높이로 잡힌다.
 */

import { toolProfile, type ToolDef } from '../../sim/mill/tool';
import { meshBounds, type Mesh } from './mesh';

export interface HeightGrid {
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  /** 모델이 없는 칸의 높이 (모델 가장 낮은 곳) */
  floor: number;
  top: number;
  h: Float32Array;
}

export const DEFAULT_GRID_MM = 0.2;
/** 격자 칸 수 상한 */
const MAX_CELLS = 4_000_000;

/** 메시 → 높이 격자 (테두리에 margin 만큼 바닥 칸을 더 둔다) */
export function heightGrid(mesh: Mesh, cellMm = DEFAULT_GRID_MM, margin = 0): HeightGrid | undefined {
  const b = meshBounds(mesh.positions);
  if (!b) return undefined;
  let cell = cellMm;
  const w = b.max.x - b.min.x + 2 * margin;
  const d = b.max.y - b.min.y + 2 * margin;
  while ((w / cell) * (d / cell) > MAX_CELLS) cell *= 1.5;
  const nx = Math.max(1, Math.ceil(w / cell));
  const ny = Math.max(1, Math.ceil(d / cell));
  const x0 = b.min.x - margin;
  const y0 = b.min.y - margin;
  const h = new Float32Array(nx * ny).fill(b.min.z);
  const p = mesh.positions;
  for (let t = 0; t + 8 < p.length; t += 9) {
    const ax = p[t] ?? 0, ay = p[t + 1] ?? 0, az = p[t + 2] ?? 0;
    const bx = p[t + 3] ?? 0, by = p[t + 4] ?? 0, bz = p[t + 5] ?? 0;
    const cx = p[t + 6] ?? 0, cy = p[t + 7] ?? 0, cz = p[t + 8] ?? 0;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-12) continue; // 위에서 보면 선 (수직 면)
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - y0) / cell));
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by, cy) - y0) / cell));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * cell;
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
        const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        const z = l1 * az + l2 * bz + l3 * cz;
        const k = j * nx + i;
        if (z > (h[k] ?? -Infinity)) h[k] = z;
      }
    }
  }
  return { x0, y0, cell, nx, ny, floor: b.min.z, top: b.max.z, h };
}

/** 모델 높이 (격자 밖은 바닥) */
export function heightAt(g: HeightGrid, x: number, y: number): number {
  const i = Math.floor((x - g.x0) / g.cell);
  const j = Math.floor((y - g.y0) / g.cell);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return g.floor;
  return g.h[j * g.nx + i] ?? g.floor;
}

/** 공구 하나에 대한 공구 끝 높이 계산기 (반경 안 칸 목록을 미리 만들어 둔다) */
export function dropper(g: HeightGrid, tool: ToolDef): (x: number, y: number) => number {
  const prof = toolProfile(tool);
  const R = tool.diameter / 2;
  const n = Math.ceil(R / g.cell);
  const di: number[] = [];
  const dj: number[] = [];
  const lift: number[] = [];
  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      const r = Math.hypot(i, j) * g.cell;
      const z = prof(r);
      if (z === undefined) continue;
      di.push(i);
      dj.push(j);
      lift.push(z);
    }
  }
  return (x, y) => {
    const ci = Math.floor((x - g.x0) / g.cell);
    const cj = Math.floor((y - g.y0) / g.cell);
    let best = g.floor;
    for (let k = 0; k < di.length; k++) {
      const i = ci + (di[k] ?? 0);
      const j = cj + (dj[k] ?? 0);
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
      const z = (g.h[j * g.nx + i] ?? g.floor) - (lift[k] ?? 0);
      if (z > best) best = z;
    }
    return best;
  };
}
