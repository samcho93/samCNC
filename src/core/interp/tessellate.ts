/** 이동을 꺾은선으로 나누기 (경로 표시·절삭 시뮬레이션 공용). 결과는 기계 좌표(게이지 라인). */

import type { Vec3 } from '../types';
import { arcSweep, PLANE_KEYS, toPlane } from './geom';
import type { Motion } from './types';

/** 원호를 나눌 때 허용하는 최대 현 오차 [mm] */
export const ARC_CHORD_TOLERANCE_MM = 0.01;
/** 원호 한 조각의 최대 각도 [rad] (작은 원호도 매끄럽게) */
export const ARC_MAX_STEP_RAD = Math.PI / 36;
/** 원호 하나의 최대 조각 수 (저사양 PC 보호) */
export const ARC_MAX_SEGMENTS = 720;

/**
 * 이동 하나를 꺾은선으로. offset 만큼 뺀다 (공구 길이·공구 보정을 빼서 공구 끝 좌표로 바꿀 때).
 * 숫자를 주면 Z 만 뺀다.
 */
export function tessellateMotion(m: Motion, offset: number | Vec3 = 0): Vec3[] {
  const o = typeof offset === 'number' ? { x: 0, y: 0, z: offset } : offset;
  const shift = (p: Vec3): Vec3 => ({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z });
  if (m.kind !== 'arc') return [shift(m.start), shift(m.end)];

  const [ka, kb, kn] = PLANE_KEYS[m.plane];
  const s = toPlane(m.start, m.plane);
  const e = toPlane(m.end, m.plane);
  const c = toPlane(m.center, m.plane);
  const r = Math.hypot(s.a - c.a, s.b - c.b);
  const sweep = arcSweep(s, e, c, m.clockwise);
  const chordStep = r > ARC_CHORD_TOLERANCE_MM ? 2 * Math.acos(1 - ARC_CHORD_TOLERANCE_MM / r) : ARC_MAX_STEP_RAD;
  const step = Math.min(chordStep, ARC_MAX_STEP_RAD);
  const n = Math.min(ARC_MAX_SEGMENTS, Math.max(1, Math.ceil(sweep / step)));
  const a0 = Math.atan2(s.b - c.b, s.a - c.a);
  const dir = m.clockwise ? -1 : 1;

  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ang = a0 + dir * sweep * t;
    const p: Vec3 = { x: 0, y: 0, z: 0 };
    p[ka] = c.a + r * Math.cos(ang);
    p[kb] = c.b + r * Math.sin(ang);
    p[kn] = m.start[kn] + (m.end[kn] - m.start[kn]) * t;
    pts.push(shift(p));
  }
  // 끝점은 계산 오차 없이 정확히 맞춘다
  pts[0] = shift(m.start);
  pts[n] = shift(m.end);
  return pts;
}

/** 꺾은선 위에서 길이 비율 f (0~1) 위치의 점과, 그 점까지의 꺾은선 */
export function polylineUpTo(pts: readonly Vec3[], f: number): Vec3[] {
  const first = pts[0];
  if (!first) return [];
  if (f >= 1) return [...pts];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const l = a && b ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : 0;
    lengths.push(l);
    total += l;
  }
  const target = Math.max(0, f) * total;
  const out: Vec3[] = [first];
  let acc = 0;
  for (let i = 0; i < lengths.length; i++) {
    const l = lengths[i] ?? 0;
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) break;
    if (acc + l >= target) {
      const t = l > 0 ? (target - acc) / l : 0;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
      return out;
    }
    out.push(b);
    acc += l;
  }
  return out;
}
