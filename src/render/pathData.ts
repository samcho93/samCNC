/**
 * 공구 경로 표시용 데이터 (Three.js 에 의존하지 않는 순수 계산 — 테스트 가능).
 *
 * 경로는 "컨트롤러가 보는 공구 끝" 위치로 그린다: 기계 좌표(게이지 라인) - 적용 중인 공구 길이 보정값.
 * 즉 프로그램한 경로를 기계 좌표계에 놓은 것이다. 실제 공구 길이와의 차이(G43 누락 등)는 절삭 시뮬레이션에서 보여준다.
 */

import { arcSweep, PLANE_KEYS, toPlane } from '../core/interp/geom';
import type { Motion } from '../core/interp/types';
import type { Vec3 } from '../core/types';

/** 원호를 나눌 때 허용하는 최대 현 오차 [mm] */
export const ARC_CHORD_TOLERANCE_MM = 0.01;
/** 원호 한 조각의 최대 각도 [rad] (작은 원호도 매끄럽게) */
export const ARC_MAX_STEP_RAD = Math.PI / 36;
/** 원호 하나의 최대 조각 수 (저사양 PC 보호) */
export const ARC_MAX_SEGMENTS = 720;

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface PathData {
  /** 급속 이동 선분 [x0 y0 z0 x1 y1 z1 ...] */
  rapid: Float32Array;
  /** 절삭 이동 선분 */
  cut: Float32Array;
  /** 선분 → 이동(motion) 인덱스 */
  rapidOwner: Uint32Array;
  cutOwner: Uint32Array;
  /** 이동 → 블록 인덱스 */
  motionBlock: Int32Array;
  bounds: Bounds | undefined;
}

/** 이동 하나를 공구 끝 좌표의 꺾은선으로 */
export function motionPolyline(m: Motion): Vec3[] {
  const dz = m.ctx.lengthOffset;
  const tip = (p: Vec3): Vec3 => ({ x: p.x, y: p.y, z: p.z - dz });
  if (m.kind !== 'arc') return [tip(m.start), tip(m.end)];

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
    pts.push(tip(p));
  }
  // 끝점은 계산 오차 없이 정확히 맞춘다
  pts[0] = tip(m.start);
  pts[n] = tip(m.end);
  return pts;
}

export function buildPathData(motions: readonly Motion[]): PathData {
  const rapid: number[] = [];
  const cut: number[] = [];
  const rapidOwner: number[] = [];
  const cutOwner: number[] = [];
  const motionBlock = new Int32Array(motions.length);
  let bounds: Bounds | undefined;

  motions.forEach((m, index) => {
    motionBlock[index] = m.source.blockIndex;
    const pts = motionPolyline(m);
    const target = m.kind === 'rapid' ? rapid : cut;
    const owner = m.kind === 'rapid' ? rapidOwner : cutOwner;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      if (!p || !q) continue;
      target.push(p.x, p.y, p.z, q.x, q.y, q.z);
      owner.push(index);
    }
    for (const p of pts) bounds = extend(bounds, p);
  });

  return {
    rapid: new Float32Array(rapid),
    cut: new Float32Array(cut),
    rapidOwner: new Uint32Array(rapidOwner),
    cutOwner: new Uint32Array(cutOwner),
    motionBlock,
    bounds,
  };
}

/** 블록 인덱스에 속한 이동 인덱스들 */
export function motionsOfBlock(data: PathData, blockIndex: number): number[] {
  const out: number[] = [];
  data.motionBlock.forEach((b, i) => {
    if (b === blockIndex) out.push(i);
  });
  return out;
}

function extend(b: Bounds | undefined, p: Vec3): Bounds {
  if (!b) return { min: { ...p }, max: { ...p } };
  return {
    min: { x: Math.min(b.min.x, p.x), y: Math.min(b.min.y, p.y), z: Math.min(b.min.z, p.z) },
    max: { x: Math.max(b.max.x, p.x), y: Math.max(b.max.y, p.y), z: Math.max(b.max.z, p.z) },
  };
}
