/** 인터프리터용 기하 유틸 (평면 축 매핑, 원호 중심·각도·길이) */

import { LENGTH_EPSILON } from '../constants';
import type { Plane, Vec3 } from '../types';

export type Key = keyof Vec3;

/** 평면의 첫째·둘째 축과 법선 축 (오른손 좌표계: G17=XY, G18=ZX, G19=YZ) */
export const PLANE_KEYS: Record<Plane, readonly [Key, Key, Key]> = {
  XY: ['x', 'y', 'z'],
  ZX: ['z', 'x', 'y'],
  YZ: ['y', 'z', 'x'],
};

export const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const dist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const copy = (a: Vec3): Vec3 => vec(a.x, a.y, a.z);

/** 2차원 점 (평면 좌표) */
export interface P2 {
  a: number;
  b: number;
}

export function toPlane(p: Vec3, plane: Plane): P2 {
  const [ka, kb] = PLANE_KEYS[plane];
  return { a: p[ka], b: p[kb] };
}

/** 평면 좌표 (a, b) 를 base 의 법선 축 값과 합쳐 3차원 점으로 */
export function fromPlane(q: P2, plane: Plane, base: Vec3): Vec3 {
  const [ka, kb] = PLANE_KEYS[plane];
  const out = copy(base);
  out[ka] = q.a;
  out[kb] = q.b;
  return out;
}

/**
 * R 지정 원호의 중심 (평면 좌표). R>0 은 180° 이하, R<0 은 180° 초과 원호.
 * 시작-끝 거리가 2|R| 보다 크면 (문법 검사에서 보고됨) 중점을 중심으로 본다.
 */
export function arcCenterFromRadius(s: P2, e: P2, r: number, clockwise: boolean): P2 {
  const da = e.a - s.a;
  const db = e.b - s.b;
  const d = Math.hypot(da, db);
  const mid = { a: (s.a + e.a) / 2, b: (s.b + e.b) / 2 };
  if (d < LENGTH_EPSILON) return mid;
  const h = Math.sqrt(Math.max(0, r * r - (d / 2) * (d / 2)));
  // 진행 방향 왼쪽 단위 법선
  const nl = { a: -db / d, b: da / d };
  // 작은 원호(R>0): CW 는 중심이 오른쪽, CCW 는 왼쪽. R<0 이면 반대.
  const sign = (clockwise ? -1 : 1) * (r >= 0 ? 1 : -1);
  return { a: mid.a + sign * h * nl.a, b: mid.b + sign * h * nl.b };
}

/** 원호의 회전 각도 [rad] (항상 양수). 시작점=끝점이면 완전한 원(2π). */
export function arcSweep(s: P2, e: P2, c: P2, clockwise: boolean): number {
  const a0 = Math.atan2(s.b - c.b, s.a - c.a);
  const a1 = Math.atan2(e.b - c.b, e.a - c.a);
  let sweep = clockwise ? a0 - a1 : a1 - a0;
  while (sweep <= LENGTH_EPSILON) sweep += 2 * Math.PI;
  while (sweep > 2 * Math.PI + LENGTH_EPSILON) sweep -= 2 * Math.PI;
  return sweep;
}

/** 원호 길이 (나선 보간 포함) */
export function arcLength(start: Vec3, end: Vec3, center: Vec3, plane: Plane, clockwise: boolean): number {
  const s = toPlane(start, plane);
  const e = toPlane(end, plane);
  const c = toPlane(center, plane);
  const r = Math.hypot(s.a - c.a, s.b - c.b);
  const sweep = arcSweep(s, e, c, clockwise);
  const normal = PLANE_KEYS[plane][2];
  return Math.hypot(r * sweep, end[normal] - start[normal]);
}
