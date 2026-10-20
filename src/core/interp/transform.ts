/**
 * 프로그램 좌표 변환: 스케일링(G51) → 좌표 회전(G68, XY 평면).
 * 극좌표(G16)는 프로그램 좌표를 정할 때 직교 좌표로 바꾸므로 여기서 다루지 않는다.
 */

import { LENGTH_EPSILON } from '../constants';
import type { Plane, Vec3 } from '../types';
import { PLANE_KEYS, vec } from './geom';

export interface Scaling {
  center: Vec3;
  factors: Vec3;
}

export interface Rotation {
  /** XY 평면 회전 중심 (프로그램 좌표) */
  cx: number;
  cy: number;
  angleRad: number;
}

export interface Transform {
  scaling?: Scaling;
  rotation?: Rotation;
}

export function forward(t: Transform, p: Vec3): Vec3 {
  let q = p;
  if (t.scaling) {
    const { center: c, factors: f } = t.scaling;
    q = vec(c.x + (q.x - c.x) * f.x, c.y + (q.y - c.y) * f.y, c.z + (q.z - c.z) * f.z);
  }
  if (t.rotation) {
    const { cx, cy, angleRad } = t.rotation;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const dx = q.x - cx;
    const dy = q.y - cy;
    q = vec(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, q.z);
  }
  return q;
}

export function inverse(t: Transform, p: Vec3): Vec3 {
  let q = p;
  if (t.rotation) {
    const { cx, cy, angleRad } = t.rotation;
    const cos = Math.cos(-angleRad);
    const sin = Math.sin(-angleRad);
    const dx = q.x - cx;
    const dy = q.y - cy;
    q = vec(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, q.z);
  }
  if (t.scaling) {
    const { center: c, factors: f } = t.scaling;
    // 배율 0 은 G51 처리에서 막는다
    q = vec(c.x + (q.x - c.x) / f.x, c.y + (q.y - c.y) / f.y, c.z + (q.z - c.z) / f.z);
  }
  return q;
}

/** 평면 두 축의 배율이 같은 크기인지 (원호가 원호로 남는지) */
export function isUniformInPlane(t: Transform, plane: Plane): boolean {
  if (!t.scaling) return true;
  const [ka, kb] = PLANE_KEYS[plane];
  return Math.abs(Math.abs(t.scaling.factors[ka]) - Math.abs(t.scaling.factors[kb])) < LENGTH_EPSILON;
}

/** 평면 안에서 미러(뒤집힘)가 되는지. 원호 방향과 반경 보정 방향이 바뀐다. */
export function isMirroredInPlane(t: Transform, plane: Plane): boolean {
  if (!t.scaling) return false;
  const [ka, kb] = PLANE_KEYS[plane];
  return t.scaling.factors[ka] * t.scaling.factors[kb] < 0;
}

/** 평면 배율 크기 (균일하다고 가정) */
export function planeScale(t: Transform, plane: Plane): number {
  if (!t.scaling) return 1;
  return Math.abs(t.scaling.factors[PLANE_KEYS[plane][0]]);
}
