/**
 * 공구 스윕으로 높이맵 깎기 + 접촉 검사.
 *
 * 이동을 격자 크기의 1/2 이하 간격으로 샘플링하고, 샘플마다
 * 1) (깎기 전) 생크·홀더가 소재에 닿는지 검사하고
 * 2) 공구 바닥 아래 격자 높이를 min(현재 높이, 공구 끝 Z + 공구 바닥 높이) 로 갱신한다.
 * 소재 바닥 아래로는 깎지 않는다(관통).
 */

import type { Vec3 } from '../../types';
import type { DirtyRect, HeightMap } from './heightmap';
import { unionRect } from './heightmap';
import type { ToolProfile } from './tool';

/** 샘플 간격 = 격자 크기 × 이 값 (CLAUDE.md 8장: 1/2 이하) */
export const SAMPLE_STEP_RATIO = 0.5;

/** 높이 변화가 이보다 작으면 깎인 것으로 보지 않는다 [mm] */
const CUT_EPSILON_MM = 1e-4;
/** 생크·홀더 접촉 판정 여유 [mm] (격자 오차로 인한 오탐 방지) */
const CONTACT_EPSILON_MM = 1e-3;
/** 생크 검사에서 공구 반경 바깥으로 더 보는 격자 수 */
const SHANK_RING_CELLS = 2;

/** 깎는 공구 (기하만) */
export interface CutTool {
  radius: number;
  profile: ToolProfile;
  /** 날 길이: 공구 끝에서 이 높이 위는 생크 */
  fluteLength: number;
  /** 공구 길이: 공구 끝에서 이 높이가 게이지 라인(홀더 아래면) */
  length: number;
  holderRadius: number;
}

/** 꺾은선 위의 접촉 지점. fraction 은 꺾은선 전체 길이에 대한 비율 */
export interface ContactPoint {
  fraction: number;
  /** 공구 끝 위치 (기계 좌표) */
  point: Vec3;
}

export interface CutResult {
  /** 제거한 부피 [mm³] */
  removed: number;
  dirty: DirtyRect | undefined;
  /** 처음 소재를 깎은 지점 */
  firstRemoval?: ContactPoint;
  /** 생크(날 길이 위)가 처음 소재에 닿은 지점 */
  shankHit?: ContactPoint;
  /** 홀더가 처음 소재에 닿은 지점 */
  holderHit?: ContactPoint;
}

/** 공구 끝이 지나간 꺾은선(기계 좌표 공구 끝)을 따라 깎는다 */
export function cutPolyline(map: HeightMap, pts: readonly Vec3[], tool: CutTool): CutResult {
  const result: CutResult = { removed: 0, dirty: undefined };
  const first = pts[0];
  if (!first) return result;

  const lengths: number[] = [];
  let total = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const l = a && b ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : 0;
    lengths.push(l);
    total += l;
  }

  const visit = (x: number, y: number, z: number, travelled: number): void => {
    const fraction = total > 0 ? travelled / total : 0;
    const point = { x, y, z };
    // 깎기 전에 생크·홀더 검사.
    // 생크: 공구 둘레 바로 바깥의 소재가 날 길이보다 높으면 공구가 날 길이보다 깊이 묻힌 것이다.
    if (!result.shankHit && z + tool.fluteLength < map.top - CONTACT_EPSILON_MM) {
      const ring = tool.radius + map.cell * SHANK_RING_CELLS;
      if (anyAbove(map, x, y, ring, z + tool.fluteLength)) result.shankHit = { fraction, point };
    }
    if (!result.holderHit && z + tool.length < map.top - CONTACT_EPSILON_MM) {
      if (anyAbove(map, x, y, tool.holderRadius, z + tool.length)) result.holderHit = { fraction, point };
    }
    const r = stamp(map, x, y, z, tool.radius, tool.profile);
    if (r.removed > 0) {
      result.removed += r.removed;
      result.dirty = unionRect(result.dirty, r.dirty);
      if (!result.firstRemoval) result.firstRemoval = { fraction, point };
    }
  };

  const step = map.cell * SAMPLE_STEP_RATIO;
  visit(first.x, first.y, first.z, 0);
  let travelled = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (!a || !b) continue;
    const segLen = lengths[k] ?? 0;
    // XY 와 Z 모두 샘플 간격 이하로 (수직 이동의 충돌 위치도 정확하게)
    const dxy = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(Math.max(dxy, Math.abs(b.z - a.z)) / step));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      visit(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, travelled + segLen * t);
    }
    travelled += segLen;
  }
  return result;
}

/** 원 (x, y, radius) 안의 격자 중 높이가 z 보다 높은 것이 있는지 */
function anyAbove(map: HeightMap, x: number, y: number, radius: number, z: number): boolean {
  const { cell, nx, ny, originX, originY, heights } = map;
  const i0 = Math.max(0, Math.floor((x - radius - originX) / cell));
  const i1 = Math.min(nx - 1, Math.floor((x + radius - originX) / cell));
  const j0 = Math.max(0, Math.floor((y - radius - originY) / cell));
  const j1 = Math.min(ny - 1, Math.floor((y + radius - originY) / cell));
  const r2 = radius * radius;
  const limit = z + CONTACT_EPSILON_MM;
  for (let j = j0; j <= j1; j++) {
    const cy = originY + (j + 0.5) * cell - y;
    const row = j * nx;
    for (let i = i0; i <= i1; i++) {
      const cx = originX + (i + 0.5) * cell - x;
      if (cx * cx + cy * cy > r2) continue;
      if ((heights[row + i] ?? 0) > limit) return true;
    }
  }
  return false;
}

/** 한 위치에 공구를 찍는다 */
function stamp(
  map: HeightMap,
  x: number,
  y: number,
  z: number,
  radius: number,
  profile: ToolProfile,
): { removed: number; dirty: DirtyRect | undefined } {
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
