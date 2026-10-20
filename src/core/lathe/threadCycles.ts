/**
 * 선반 나사(G76)·홈(G75) 사이클의 기하 계산 (순수 함수, 테스트 가능). 좌표: r = 반경, z.
 *
 * G76 복합 나사 절삭 (한쪽 날 절입):
 *   n 번째 절입 깊이 = Δd·√n (직전보다 Δdmin 이상 깊게), 마지막 황삭 깊이 = k − d, 그 뒤 정삭 m 번(깊이 k).
 *   매 패스: 시작 Z(공구 날 각도만큼 옮김)에서 X 진입 → 리드 F 로 나사 절삭 → (모따기) → X 로 빠짐 → 시작점.
 * G75 X 방향 홈 가공: Z 위치마다 Δi 씩 쪼아 들어가며(e 만큼 후퇴) 바닥 X 까지, Z 를 Δk 씩 옮겨 반복.
 */

import { LENGTH_EPSILON } from '../constants';
import type { RZ } from './cycles';

/** 나사·홈 사이클 이동. thread = 주축과 동기된 나사 절삭 (lead = 리드) */
export type ThreadMove = { kind: 'rapid' | 'linear'; to: RZ } | { kind: 'thread'; to: RZ; lead: number };

const MAX_PASSES = 1000;
const DEG_TO_RAD = Math.PI / 180;

/**
 * G76 절입 깊이 목록 (나사산 꼭대기 기준 누적 깊이).
 * @param k 나사산 높이, first 첫 절입량 Δd, min 최소 절입량 Δdmin, allowance 정삭 여유 d, finish 정삭 횟수 m
 */
export function threadDepths(k: number, first: number, min: number, allowance: number, finish: number): number[] {
  const out: number[] = [];
  const roughEnd = Math.max(0, k - allowance);
  let prev = 0;
  for (let n = 1; n <= MAX_PASSES; n++) {
    let d = first * Math.sqrt(n);
    if (d - prev < min) d = prev + min;
    if (d >= roughEnd - LENGTH_EPSILON) {
      if (roughEnd > prev + LENGTH_EPSILON) out.push(roughEnd);
      break;
    }
    out.push(d);
    prev = d;
  }
  for (let i = 0; i < Math.max(1, finish); i++) out.push(k);
  return out;
}

export interface ThreadParams {
  /** 나사 끝점: 골 반경 (나사 끝 Z 에서), 끝 Z */
  rootR: number;
  endZ: number;
  /** 테이퍼량 i: (시작 쪽 반경) − (끝 쪽 반경). 평행 나사면 0 */
  taper: number;
  /** 나사산 높이 k (반경) */
  height: number;
  depths: readonly number[];
  /** 공구 날 각도 a [deg] (한쪽 날 절입의 Z 이동량에 쓰인다, 0 이면 직각 절입) */
  angleDeg: number;
  lead: number;
  /** 끝 모따기 길이 (r × 0.1 × 리드) */
  chamfer: number;
}

export type ThreadError = 'inner' | 'lead' | 'height';

/** G76 외경 나사 이동 */
export function threadCycle(start: RZ, p: ThreadParams): { moves: ThreadMove[]; error?: ThreadError } {
  if (!(p.lead > LENGTH_EPSILON)) return { moves: [], error: 'lead' };
  if (!(p.height > LENGTH_EPSILON)) return { moves: [], error: 'height' };
  const crestEnd = p.rootR + p.height;
  if (crestEnd > start.r + LENGTH_EPSILON) return { moves: [], error: 'inner' };
  const dir = p.endZ < start.z ? -1 : 1;
  const flank = Math.tan(((p.angleDeg / 2) * DEG_TO_RAD));
  const moves: ThreadMove[] = [];
  const c = Math.max(0, p.chamfer);
  for (const depth of p.depths) {
    // 한쪽 날 절입: 깊이만큼 날 각도의 절반 방향으로 Z 를 옮겨 한쪽 플랭크만 깎는다
    const shift = -dir * depth * flank;
    const rEnd = p.rootR + (p.height - depth);
    const rStart = rEnd + p.taper;
    const z0 = start.z + shift;
    const z1 = p.endZ + shift;
    moves.push({ kind: 'rapid', to: { r: rStart, z: z0 } });
    if (c > LENGTH_EPSILON) {
      // 끝에서 45° 로 빠지는 모따기 (나사 끝 불완전 나사부)
      const zc = z1 - dir * c;
      const t = Math.abs(zc - z0) / Math.max(Math.abs(z1 - z0), LENGTH_EPSILON);
      moves.push({ kind: 'thread', to: { r: rStart + (rEnd - rStart) * t, z: zc }, lead: p.lead });
      moves.push({ kind: 'thread', to: { r: rEnd + c, z: z1 }, lead: p.lead });
    } else {
      moves.push({ kind: 'thread', to: { r: rEnd, z: z1 }, lead: p.lead });
    }
    moves.push({ kind: 'rapid', to: { r: start.r, z: z1 } });
    moves.push({ kind: 'rapid', to: start });
  }
  return { moves };
}

export interface GrooveParams {
  /** 홈 바닥 반경 */
  bottomR: number;
  /** 마지막 Z (시작 Z 와 같으면 한 번만) */
  endZ: number;
  /** X 방향 1회 절입량 Δi (0 이면 한 번에) */
  peck: number;
  /** Z 이동량 Δk */
  step: number;
  /** 쪼아 들어갈 때의 후퇴량 e */
  retract: number;
}

/** G75 외경 홈 이동 */
export function grooveCycle(start: RZ, p: GrooveParams): { moves: ThreadMove[]; error?: 'inner' } {
  if (p.bottomR > start.r + LENGTH_EPSILON) return { moves: [], error: 'inner' };
  const moves: ThreadMove[] = [];
  const dir = p.endZ < start.z ? -1 : 1;
  const span = Math.abs(p.endZ - start.z);
  const step = p.step > LENGTH_EPSILON ? p.step : Math.max(span, 1);
  const zs: number[] = [start.z];
  for (let d = step; d < span - LENGTH_EPSILON && zs.length < MAX_PASSES; d += step) zs.push(start.z + dir * d);
  if (span > LENGTH_EPSILON) zs.push(p.endZ);

  zs.forEach((z, j) => {
    if (j > 0) moves.push({ kind: 'rapid', to: { r: start.r, z } });
    let r = start.r;
    for (let n = 0; n < MAX_PASSES && r > p.bottomR + LENGTH_EPSILON; n++) {
      const next = p.peck > LENGTH_EPSILON ? Math.max(r - p.peck, p.bottomR) : p.bottomR;
      moves.push({ kind: 'linear', to: { r: next, z } });
      if (next > p.bottomR + LENGTH_EPSILON && p.retract > LENGTH_EPSILON) {
        moves.push({ kind: 'rapid', to: { r: next + p.retract, z } });
      }
      r = next;
    }
    moves.push({ kind: 'rapid', to: { r: start.r, z } });
  });
  const last = moves.at(-1)?.to;
  if (!last || Math.abs(last.r - start.r) > LENGTH_EPSILON || Math.abs(last.z - start.z) > LENGTH_EPSILON) {
    moves.push({ kind: 'rapid', to: start });
  }
  return { moves };
}
