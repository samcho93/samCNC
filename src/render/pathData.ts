/**
 * 공구 경로 표시용 데이터 (Three.js 에 의존하지 않는 순수 계산 — 테스트 가능).
 *
 * 경로는 "컨트롤러가 보는 공구 끝" 위치로 그린다: 기계 좌표(게이지 라인) - 적용 중인 공구 길이 보정값.
 * 즉 프로그램한 경로를 기계 좌표계에 놓은 것이다. 실제 공구 길이와의 차이(G43 누락 등)는 절삭 시뮬레이션에서 보여준다.
 */

import { tessellateMotion } from '../core/interp/tessellate';
import type { Motion } from '../core/interp/types';
import type { Vec3 } from '../core/types';

export { ARC_CHORD_TOLERANCE_MM } from '../core/interp/tessellate';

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
  /** 절삭 이동만의 범위 (화면 맞춤 기준) */
  cutBounds: Bounds | undefined;
}

/** 이동 하나를 공구 끝 좌표(프로그램 경로)의 꺾은선으로 */
export function motionPolyline(m: Motion): Vec3[] {
  return tessellateMotion(m, m.ctx.tipOffset ?? m.ctx.lengthOffset);
}

export function buildPathData(motions: readonly Motion[]): PathData {
  const rapid: number[] = [];
  const cut: number[] = [];
  const rapidOwner: number[] = [];
  const cutOwner: number[] = [];
  const motionBlock = new Int32Array(motions.length);
  let bounds: Bounds | undefined;
  let cutBounds: Bounds | undefined;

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
    for (const p of pts) {
      bounds = extend(bounds, p);
      if (m.kind !== 'rapid') cutBounds = extend(cutBounds, p);
    }
  });

  return {
    rapid: new Float32Array(rapid),
    cut: new Float32Array(cut),
    rapidOwner: new Uint32Array(rapidOwner),
    cutOwner: new Uint32Array(cutOwner),
    motionBlock,
    bounds,
    cutBounds,
  };
}

/** 블록 인덱스에 속한 이동 인덱스들 */
/** 블록 → 이동 목록 (처음 물을 때 한 번 만든다: 재생 중 블록마다 전체를 훑지 않게) */
const blockIndexCache = new WeakMap<PathData, Map<number, number[]>>();

export function motionsOfBlock(data: PathData, blockIndex: number): number[] {
  let index = blockIndexCache.get(data);
  if (!index) {
    const map = new Map<number, number[]>();
    data.motionBlock.forEach((b, i) => {
      const list = map.get(b);
      if (list) list.push(i);
      else map.set(b, [i]);
    });
    blockIndexCache.set(data, map);
    index = map;
  }
  return index.get(blockIndex) ?? [];
}

function extend(b: Bounds | undefined, p: Vec3): Bounds {
  if (!b) return { min: { ...p }, max: { ...p } };
  return {
    min: { x: Math.min(b.min.x, p.x), y: Math.min(b.min.y, p.y), z: Math.min(b.min.z, p.z) },
    max: { x: Math.max(b.max.x, p.x), y: Math.max(b.max.y, p.y), z: Math.max(b.max.z, p.z) },
  };
}
