/** 이동 블록 처리: 목표점 계산(절대/증분/극좌표), 직선·원호 출력, 반경 보정 표시 */

import { LENGTH_EPSILON } from '../constants';
import { formatCode } from '../gcode/codes';
import { angleDeg, lengthToMm } from '../gcode/units';
import type { BlockView } from '../gcode/view';
import { InterpCode } from '../messages';
import type { Vec3 } from '../types';
import type { Emitter } from './emitter';
import { arcCenterFromRadius, copy, fromPlane, PLANE_KEYS, toPlane } from './geom';
import type { InterpState } from './state';
import { isMirroredInPlane, isUniformInPlane } from './transform';
import type { CompInfo } from './types';

const AXIS_KEYS = [
  ['X', 'x'],
  ['Y', 'y'],
  ['Z', 'z'],
] as const;

const DEG_TO_RAD = Math.PI / 180;

/** 블록의 축 워드로 목표 프로그램 좌표를 계산한다. includeZ=false 면 Z 는 현재 값 유지 (고정 사이클). */
export function resolveTarget(s: InterpState, view: BlockView, includeZ = true): Vec3 {
  const t = copy(s.programmed);
  if (s.polar && s.plane === 'XY') {
    // 극좌표: X=반경, Y=각도. G90 은 프로그램 원점, G91 은 현재 위치가 극좌표 중심 (단순화)
    const xw = view.get('X');
    const yw = view.get('Y');
    if (xw || yw) {
      if (xw) s.polarRadius = lengthToMm(xw, s.units);
      if (yw) s.polarAngleDeg = angleDeg(yw);
      const cx = s.absolute ? 0 : s.programmed.x;
      const cy = s.absolute ? 0 : s.programmed.y;
      const a = s.polarAngleDeg * DEG_TO_RAD;
      t.x = cx + s.polarRadius * Math.cos(a);
      t.y = cy + s.polarRadius * Math.sin(a);
    }
  } else {
    for (const [letter, key] of AXIS_KEYS) {
      if (key === 'z') continue;
      const w = view.get(letter);
      if (w) t[key] = s.absolute ? lengthToMm(w, s.units) : s.programmed[key] + lengthToMm(w, s.units);
    }
  }
  const zw = view.get('Z');
  if (includeZ && zw) t.z = s.absolute ? lengthToMm(zw, s.units) : s.programmed.z + lengthToMm(zw, s.units);
  return t;
}

export function hasAxisWord(view: BlockView): boolean {
  return AXIS_KEYS.some(([l]) => view.get(l) !== undefined);
}

/** 평면 이동이 있는지 (반경 보정 시작/취소 판단용) */
function movesInPlane(s: InterpState, target: Vec3): boolean {
  return Math.hypot(target.x - s.programmed.x, target.y - s.programmed.y) > LENGTH_EPSILON;
}

/**
 * 이번 이동의 반경 보정 정보. 시작/취소 예약은 평면 이동이 있는 직선 블록에서 소비된다.
 * 원호에서 시작/취소하려 하면 오류를 보고하고 다음 직선 블록으로 미룬다.
 */
function compFor(s: InterpState, em: Emitter, target: Vec3, isArc: boolean): CompInfo | undefined {
  const c = s.cutter;
  if (c.side === undefined) return undefined;
  const side = isMirroredInPlane(s.transform, 'XY') ? (c.side === 'left' ? 'right' : 'left') : c.side;
  const info = (phase: CompInfo['phase']): CompInfo => ({ side, radius: c.radius, phase });

  if (c.pending === undefined) return info('active');
  const inPlane = movesInPlane(s, target);
  if (!inPlane) return c.pending === 'start' ? undefined : info('active');
  if (isArc) {
    em.report(InterpCode.CompOnArcBlock, { code: c.pending === 'start' ? 'G41/G42' : 'G40' });
    return c.pending === 'start' ? undefined : info('active');
  }
  const phase = c.pending;
  c.pending = undefined;
  if (phase === 'cancel') c.side = undefined;
  return info(phase);
}

export function linearMove(s: InterpState, em: Emitter, view: BlockView, kind: 'rapid' | 'linear'): void {
  const target = resolveTarget(s, view);
  em.line(kind, target, {}, compFor(s, em, target, false));
}

/** 원호 이동 (G02/G03). 원호로 그릴 수 없는 조건이면 오류를 보고하고 직선으로 대신한다. */
export function arcMove(s: InterpState, em: Emitter, view: BlockView): void {
  const target = resolveTarget(s, view);
  const plane = s.plane;
  const clockwiseProgrammed = s.motion === 2;
  const rWord = view.get('R');
  const [ka, kb] = PLANE_KEYS[plane];

  const fallback = (): void => em.line('linear', target, {}, compFor(s, em, target, false));

  if (s.polar && !rWord) {
    em.report(InterpCode.PolarArcNeedsR);
    return fallback();
  }
  if (!isUniformInPlane(s.transform, plane)) {
    em.report(InterpCode.ArcWithUnequalScaling);
    return fallback();
  }
  if (s.transform.rotation && plane !== 'XY') {
    em.report(InterpCode.PlaneNotSupported, { feature: `좌표 회전 중 원호(${formatCode('G', s.motion)})` });
    return fallback();
  }

  const start = s.programmed;
  const sp = toPlane(start, plane);
  const ep = toPlane(target, plane);
  let center: Vec3;
  if (rWord) {
    const r = lengthToMm(rWord, s.units);
    // R 지정 완전한 원은 이동하지 않는다 (문법 검사에서 경고)
    if (Math.hypot(ep.a - sp.a, ep.b - sp.b) < LENGTH_EPSILON) return;
    center = fromPlane(arcCenterFromRadius(sp, ep, r, clockwiseProgrammed), plane, start);
  } else {
    const offset = (key: 'x' | 'y' | 'z'): number => {
      const letter = key === 'x' ? 'I' : key === 'y' ? 'J' : 'K';
      const w = view.get(letter);
      return w ? lengthToMm(w, s.units) : 0;
    };
    center = copy(start);
    center[ka] = start[ka] + offset(ka);
    center[kb] = start[kb] + offset(kb);
  }

  const clockwise = isMirroredInPlane(s.transform, plane) ? !clockwiseProgrammed : clockwiseProgrammed;
  em.arc(target, center, plane, clockwise, compFor(s, em, target, true));
}
