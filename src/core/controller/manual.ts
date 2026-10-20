/** 수동 조작(조그·핸들·원점 복귀)용 이동 만들기 */

import { dist } from '../interp/geom';
import { toProgram, type InterpState } from '../interp/state';
import type { LinearMove, MachineSetup, Motion, RapidMove, SourceRef } from '../interp/types';
import type { Vec3 } from '../types';

/** 프로그램 블록이 아닌 수동 조작 이동의 출처 표시 */
export const MANUAL_SOURCE: SourceRef = { blockIndex: -1, line: 0 };

const SECONDS_PER_MINUTE = 60;

export function manualMotion(
  kind: 'rapid' | 'linear',
  start: Vec3,
  end: Vec3,
  s: InterpState,
  setup: MachineSetup,
  feed: number,
): Motion {
  const move: RapidMove | LinearMove = {
    kind,
    source: MANUAL_SOURCE,
    start: { ...start },
    end: { ...end },
    programEnd: toProgram(s, setup, end),
    feed,
    ctx: {
      tool: s.tool,
      lengthOffsetNumber: s.lengthOffsetNumber,
      lengthOffset: s.lengthOffset,
      spindleRpm: s.spindleRpm,
      spindleDir: s.spindleDir,
      coolant: s.coolant,
    },
    timeSec: feed > 0 ? (dist(start, end) / feed) * SECONDS_PER_MINUTE : 0,
  };
  return move;
}

/** 원점 복귀 이동: Z 를 먼저 올리고 X, Y 를 기계 원점(0)으로 */
export function referenceMotions(
  axes: { x: boolean; y: boolean; z: boolean },
  s: InterpState,
  setup: MachineSetup,
): Motion[] {
  const out: Motion[] = [];
  let p = { ...s.machine };
  if (axes.z && Math.abs(p.z) > 0) {
    const next = { ...p, z: 0 };
    out.push(manualMotion('rapid', p, next, s, setup, setup.rapidRateMmPerMin));
    p = next;
  }
  if ((axes.x && Math.abs(p.x) > 0) || (axes.y && Math.abs(p.y) > 0)) {
    const next = { x: axes.x ? 0 : p.x, y: axes.y ? 0 : p.y, z: p.z };
    out.push(manualMotion('rapid', p, next, s, setup, setup.rapidRateMmPerMin));
  }
  return out;
}
