/** 작업별 경로 계획의 공통 형태와 보조 계산 */

import type { CamCodeValue, MessageParams } from '../messages';
import type { P } from './geometry';
import type { CamJob } from './job';
import type { GcodeWriter } from './post';

export interface Plan {
  /** 첫 XY 위치 (공구 교환 뒤 급속으로 가는 곳) */
  start: P;
  /** 공구 끝이 가장 깊이 내려가는 깊이 [mm, 양수] (날 길이 확인용) */
  depth?: number;
  emit(w: GcodeWriter, job: CamJob): void;
}

export type Report = (code: CamCodeValue, params: MessageParams) => void;

/** 각 층의 깊이 (양수, 마지막 = 최종 깊이) */
export function depthLevels(depth: number, step: number): number[] {
  const d = Math.max(0, depth);
  const st = step > 0 ? step : d;
  const out: number[] = [];
  for (let z = st; z < d - 1e-6; z += st) out.push(z);
  out.push(d);
  return out;
}

export function add(p: P, v: P, k: number): P {
  return { x: p.x + v.x * k, y: p.y + v.y * k };
}
