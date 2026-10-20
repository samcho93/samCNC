/**
 * 공구 스윕으로 높이맵 깎기.
 * 이동을 격자 크기의 1/2 이하 간격으로 샘플링하고, 샘플마다 공구 바닥 아래 격자 높이를
 * min(현재 높이, 공구 끝 Z + 공구 바닥 높이) 로 갱신한다. 소재 바닥 아래로는 깎지 않는다(관통).
 */

import type { Vec3 } from '../../types';
import type { DirtyRect, HeightMap } from './heightmap';
import { unionRect } from './heightmap';
import type { ToolProfile } from './tool';

/** 샘플 간격 = 격자 크기 × 이 값 (CLAUDE.md 8장: 1/2 이하) */
export const SAMPLE_STEP_RATIO = 0.5;

/** 높이 변화가 이보다 작으면 깎인 것으로 보지 않는다 [mm] */
const CUT_EPSILON_MM = 1e-4;

export interface CutResult {
  /** 제거한 부피 [mm³] */
  removed: number;
  dirty: DirtyRect | undefined;
}

/** 공구 끝이 지나간 꺾은선(기계 좌표 공구 끝)을 따라 깎는다 */
export function cutPolyline(map: HeightMap, pts: readonly Vec3[], radius: number, profile: ToolProfile): CutResult {
  let removed = 0;
  let dirty: DirtyRect | undefined;
  const step = map.cell * SAMPLE_STEP_RATIO;

  const stampAt = (x: number, y: number, z: number): void => {
    const r = stamp(map, x, y, z, radius, profile);
    removed += r.removed;
    dirty = unionRect(dirty, r.dirty);
  };

  const first = pts[0];
  if (!first) return { removed, dirty };
  stampAt(first.x, first.y, first.z);
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (!a || !b) continue;
    const dxy = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(dxy / step));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      stampAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
    }
  }
  return { removed, dirty };
}

/** 한 위치에 공구를 찍는다 */
function stamp(map: HeightMap, x: number, y: number, z: number, radius: number, profile: ToolProfile): CutResult {
  const { cell, nx, ny, originX, originY, heights, bottom } = map;
  // 소재 위에 있으면 빠르게 건너뛴다
  if (z >= map.top) return { removed: 0, dirty: undefined };

  const i0 = Math.max(0, Math.floor((x - radius - originX) / cell));
  const i1 = Math.min(nx - 1, Math.floor((x + radius - originX) / cell));
  const j0 = Math.max(0, Math.floor((y - radius - originY) / cell));
  const j1 = Math.min(ny - 1, Math.floor((y + radius - originY) / cell));
  if (i0 > i1 || j0 > j1) return { removed: 0, dirty: undefined };

  const area = cell * cell;
  let removed = 0;
  let di0 = Number.POSITIVE_INFINITY;
  let dj0 = Number.POSITIVE_INFINITY;
  let di1 = -1;
  let dj1 = -1;

  for (let j = j0; j <= j1; j++) {
    const cy = originY + (j + 0.5) * cell - y;
    const row = j * nx;
    for (let i = i0; i <= i1; i++) {
      const cx = originX + (i + 0.5) * cell - x;
      const dz = profile(Math.hypot(cx, cy));
      if (dz === undefined) continue;
      const idx = row + i;
      const cur = heights[idx] ?? bottom;
      const next = Math.max(bottom, z + dz);
      if (next < cur - CUT_EPSILON_MM) {
        heights[idx] = next;
        removed += (cur - next) * area;
        if (i < di0) di0 = i;
        if (i > di1) di1 = i;
        if (j < dj0) dj0 = j;
        if (j > dj1) dj1 = j;
      }
    }
  }
  return { removed, dirty: di1 < 0 ? undefined : { i0: di0, j0: dj0, i1: di1, j1: dj1 } };
}
