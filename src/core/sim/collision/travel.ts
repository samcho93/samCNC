/**
 * 축 이송 한계 검사. 기계 좌표(게이지 라인) 경로가 이송 범위를 벗어나는 첫 지점을 이동마다 찾는다.
 * 소재 시뮬레이션 없이 인터프리터 결과만으로 계산한다.
 */

import { LENGTH_EPSILON } from '../../constants';
import { tessellateMotion } from '../../interp/tessellate';
import type { MachineSetup, Motion } from '../../interp/types';
import type { Vec3 } from '../../types';
import type { Collision, TravelAxis } from './types';

const AXES = [
  ['x', 'X'],
  ['y', 'Y'],
  ['z', 'Z'],
] as const;

/** 점이 이송 범위를 벗어난 첫 축 */
function outside(p: Vec3, travel: MachineSetup['travel']): { axis: TravelAxis; limit: number; value: number } | undefined {
  for (const [key, name] of AXES) {
    if (p[key] > travel.max[key] + LENGTH_EPSILON) return { axis: `${name}+`, limit: travel.max[key], value: p[key] };
    if (p[key] < travel.min[key] - LENGTH_EPSILON) return { axis: `${name}-`, limit: travel.min[key], value: p[key] };
  }
  return undefined;
}

export function checkTravel(motions: readonly Motion[], travel: MachineSetup['travel']): Collision[] {
  const out: Collision[] = [];
  motions.forEach((m, motionIndex) => {
    const pts = tessellateMotion(m);
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      if (!p) continue;
      const hit = outside(p, travel);
      if (!hit) continue;
      // 시작점부터 밖이면 앞 이동에서 이미 보고했다 (같은 한계 초과를 반복 보고하지 않음)
      if (k === 0) break;
      // 직선 구간이면 한계를 넘는 정확한 지점을 계산한다
      const prev = pts[k - 1];
      let point = p;
      let fraction = pts.length > 1 ? k / (pts.length - 1) : 0;
      if (prev) {
        const key = hit.axis[0]?.toLowerCase() as 'x' | 'y' | 'z';
        const span = p[key] - prev[key];
        const t = Math.abs(span) > LENGTH_EPSILON ? (hit.limit - prev[key]) / span : 0;
        const tc = Math.min(1, Math.max(0, t));
        point = { x: prev.x + (p.x - prev.x) * tc, y: prev.y + (p.y - prev.y) * tc, z: prev.z + (p.z - prev.z) * tc };
        fraction = (k - 1 + tc) / (pts.length - 1);
      }
      const c: Collision = {
        kind: 'travel',
        motionIndex,
        blockIndex: m.source.blockIndex,
        line: m.source.line,
        fraction,
        point,
        tool: m.ctx.tool,
        axis: hit.axis,
        limit: hit.limit,
        value: hit.value,
      };
      if (m.source.blockNumber !== undefined) c.blockNumber = m.source.blockNumber;
      out.push(c);
      break;
    }
  });
  return out;
}
