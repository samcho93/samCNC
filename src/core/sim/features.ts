/**
 * 화면에 따로 그리는 가공 형상: 시뮬레이션 격자(높이맵·회전 프로파일)는 나선을 나타낼 수 없으므로
 * 탭 구멍(머시닝센터)과 나사 절삭 구간(선반)을 이동 목록에서 뽑아, 다 깎은 뒤 나사산 면을 덧그린다.
 */

import type { Motion } from '../interp/types';
import type { LatheSimSetup } from '../lathe/types';
import type { SimConfig } from './engine';
import { findTapHoles, type TapHole } from './mill/taps';

/** 선반 나사 절삭 한 번 (소재 좌표 Z 구간, 리드) */
export interface ThreadPass {
  motionIndex: number;
  z0: number;
  z1: number;
  lead: number;
}

export type CutFeature = ({ kind: 'tap' } & TapHole) | ({ kind: 'thread' } & ThreadPass);

/** 이동 목록의 가공 형상 (motionIndex 는 motions 안의 번호) */
export function findFeatures(motions: readonly Motion[], config: SimConfig): CutFeature[] {
  if (config.kind === 'mill') return findTapHoles(motions, config.sim.tools).map((h) => ({ kind: 'tap', ...h }));
  return findThreadPasses(motions, config.sim).map((p) => ({ kind: 'thread', ...p }));
}

/** 나사 바이트로 리드를 지정해 Z 방향으로 깎은 이동 */
export function findThreadPasses(motions: readonly Motion[], sim: LatheSimSetup): ThreadPass[] {
  const out: ThreadPass[] = [];
  const oz = sim.stockOrigin.z;
  for (let i = 0; i < motions.length; i++) {
    const m = motions[i];
    const lead = m?.thread?.lead;
    if (!m || m.kind !== 'linear' || !lead || lead <= 0) continue;
    const def = sim.tools[m.ctx.tool];
    if (!def || def.kind !== 'threading') continue;
    const a = m.start.z - def.offsetZ - oz;
    const b = m.end.z - def.offsetZ - oz;
    if (Math.abs(b - a) < lead) continue;
    out.push({ motionIndex: i, z0: Math.min(a, b), z1: Math.max(a, b), lead });
  }
  return out;
}
