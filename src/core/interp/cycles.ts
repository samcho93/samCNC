/**
 * 고정 사이클 전개 (G73, G81~G85, G98/G99). G17(XY) 평면, Z 축 구멍 가공만 지원한다.
 *
 * 구멍 하나의 동작: XY 급속 위치결정 → R점까지 급속 → 사이클별 가공 → 복귀점(G98 초기점 / G99 R점)
 */

import { LENGTH_EPSILON, MAX_PECK_STEPS } from '../constants';
import { lengthToMm } from '../gcode/units';
import type { BlockView } from '../gcode/view';
import { InterpCode } from '../messages';
import type { Emitter } from './emitter';
import { vec } from './geom';
import { resolveTarget } from './motion';
import type { InterpState } from './state';
import type { MachineSetup } from './types';

const MS_PER_SECOND = 1000;

/** 사이클 블록의 Z/R/Q/P 를 모달 값에 반영한다. (사이클 코드 지정·초기점은 호출 전에 처리됨) */
export function updateCycleData(s: InterpState, view: BlockView): void {
  const c = s.cycle;
  if (!c) return;
  const r = view.get('R');
  const z = view.get('Z');
  const q = view.get('Q');
  const p = view.get('P');
  // G91: R 은 초기점 기준, Z 는 R점 기준 증분
  if (r) c.rZ = s.absolute ? lengthToMm(r, s.units) : c.initialZ + lengthToMm(r, s.units);
  if (z) {
    const base = c.rZ ?? c.initialZ;
    c.bottomZ = s.absolute ? lengthToMm(z, s.units) : base + lengthToMm(z, s.units);
  }
  if (q) c.q = Math.abs(lengthToMm(q, s.units));
  if (p) c.p = p.value;
}

/** 사이클 모드에서 구멍 가공을 실행한다. 반복 횟수 L 을 지원한다. */
export function runCycle(s: InterpState, em: Emitter, view: BlockView, setup: MachineSetup): void {
  const c = s.cycle;
  if (!c) return;
  if (s.plane !== 'XY') {
    em.report(InterpCode.PlaneNotSupported, { feature: '고정 사이클' });
    return;
  }
  if (s.cutter.side !== undefined) em.report(InterpCode.CycleInCompMode);

  const l = view.get('L');
  const repeats = l ? l.value : 1;
  for (let i = 0; i < repeats; i++) {
    const xy = resolveTarget(s, view, false);
    if (c.rZ === undefined || c.bottomZ === undefined) {
      // 필수 값 누락 (문법 검사에서 보고): 위치결정만 한다
      em.line('rapid', xy, { cycle: c.code });
      continue;
    }
    drillHole(s, em, setup, xy.x, xy.y);
  }
}

function drillHole(s: InterpState, em: Emitter, setup: MachineSetup, x: number, y: number): void {
  const c = s.cycle;
  if (!c || c.rZ === undefined || c.bottomZ === undefined) return;
  const code = c.code;
  const rZ = c.rZ;
  const bottom = c.bottomZ;
  const returnZ = s.returnLevel === 'initial' ? c.initialZ : rZ;
  const extra = { cycle: code };
  const rapid = (z: number): void => em.line('rapid', vec(x, y, z), extra);
  const feed = (z: number): void => em.line('linear', vec(x, y, z), extra);
  const dwell = (): void => {
    if (c.p !== undefined && c.p > 0) em.event({ kind: 'dwell', seconds: c.p / MS_PER_SECOND });
  };

  // 위치결정 (현재 높이에서 XY) → R점
  if (Math.hypot(x - s.programmed.x, y - s.programmed.y) > LENGTH_EPSILON) rapid(s.programmed.z);
  if (Math.abs(s.programmed.z - rZ) > LENGTH_EPSILON) rapid(rZ);

  const q = c.q !== undefined && c.q > LENGTH_EPSILON ? c.q : Number.POSITIVE_INFINITY;
  const d = setup.peckClearanceMm;

  switch (code) {
    case 83: {
      // 심공 펙: 매번 R점까지 빠졌다가 직전 깊이 + d 까지 급속으로 들어간다
      let depth = rZ;
      for (let step = 0; step < MAX_PECK_STEPS && depth > bottom + LENGTH_EPSILON; step++) {
        const next = Math.max(depth - q, bottom);
        if (step > 0) rapid(depth + d);
        feed(next);
        depth = next;
        if (depth > bottom + LENGTH_EPSILON) rapid(rZ);
      }
      rapid(returnZ);
      break;
    }
    case 73: {
      // 고속 펙: d 만큼만 후퇴
      let depth = rZ;
      for (let step = 0; step < MAX_PECK_STEPS && depth > bottom + LENGTH_EPSILON; step++) {
        const next = Math.max(depth - q, bottom);
        feed(next);
        depth = next;
        if (depth > bottom + LENGTH_EPSILON) rapid(depth + d);
      }
      rapid(returnZ);
      break;
    }
    case 84: {
      // 탭: 바닥에서 주축 역회전 후 절삭 이송으로 빠진다
      const dir = s.spindleDir;
      feed(bottom);
      dwell();
      s.spindleDir = 'ccw';
      em.event({ kind: 'spindle', dir: 'ccw', rpm: s.spindleRpm });
      feed(rZ);
      s.spindleDir = dir;
      em.event({ kind: 'spindle', dir, rpm: s.spindleRpm });
      if (returnZ !== rZ) rapid(returnZ);
      break;
    }
    case 85: {
      // 보링: 절삭 이송으로 들어가고 절삭 이송으로 R점까지 빠진다
      feed(bottom);
      feed(rZ);
      if (returnZ !== rZ) rapid(returnZ);
      break;
    }
    default: {
      // G81 드릴, G82 카운터보어(바닥 정지)
      feed(bottom);
      if (code === 82) dwell();
      rapid(returnZ);
      break;
    }
  }
}
