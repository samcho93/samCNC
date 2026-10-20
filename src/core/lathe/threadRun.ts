/**
 * G76 복합 나사 절삭 · G75 홈 가공 블록 실행 (두 줄·한 줄 형식).
 *
 * G76 두 줄: G76 P(m r a) Q(Δdmin) R(d)  /  G76 X(U) Z(W) R(i) P(k) Q(Δd) F(리드)
 * G76 한 줄: G76 X(U) Z(W) I(i) K(k) D(Δd) F(리드) A(a)   — m·r·Δdmin·d 는 기본값(또는 앞의 첫 블록 값)
 * G75 두 줄: G75 R(e)  /  G75 X(U) Z(W) P(Δi) Q(Δk) F
 * G75 한 줄: G75 X(U) Z(W) I(Δi) K(Δk) F                  — e 는 기본값(또는 앞의 첫 블록 값)
 * P·Q·D 의 길이 값은 소수점 없이 0.001mm 단위로 쓴다 (P1190 = 1.19mm).
 */

import { MM_PER_INCH } from '../constants';
import type { Word } from '../gcode/ast';
import { lengthToMm } from '../gcode/units';
import type { BlockView } from '../gcode/view';
import type { Flow } from '../interp/flow';
import { vec } from '../interp/geom';
import { InterpCode } from '../messages';
import type { LatheEmitter, LatheState } from './interp';
import { targetOf } from './target';
import { grooveCycle, threadCycle, threadDepths, type ThreadMove } from './threadCycles';

const NEXT: Flow = { kind: 'next' };
/** G76 P 의 자리수: 정삭 횟수 2 + 모따기 2 + 각도 2 */
const THREAD_P_DIGITS = 6;
const CHAMFER_UNIT = 0.1;

const hasEnd = (v: BlockView): boolean => ['X', 'U', 'Z', 'W'].some((l) => v.get(l) !== undefined);

/** 6자리 정수 P(mmrraa) → 정삭 횟수, 모따기, 각도 */
function splitThreadP(w: Word): { finish: number; chamferTenths: number; angleDeg: number } {
  const digits = String(Math.round(Math.abs(w.value))).padStart(THREAD_P_DIGITS, '0').slice(-THREAD_P_DIGITS);
  return { finish: Number(digits.slice(0, 2)), chamferTenths: Number(digits.slice(2, 4)), angleDeg: Number(digits.slice(4, 6)) };
}

function emit(em: LatheEmitter, moves: readonly ThreadMove[]): void {
  for (const m of moves) {
    const to = vec(m.to.r, 0, m.to.z);
    if (m.kind === 'thread') em.line('linear', to, undefined, m.lead);
    else em.line(m.kind, to);
  }
}

export function runG76(s: LatheState, em: LatheEmitter, v: BlockView): Flow {
  const u = s.units;
  const len = (w: Word | undefined): number | undefined => (w ? lengthToMm(w, u) : undefined);
  if (!hasEnd(v)) {
    // 두 줄 형식 첫 블록
    const p = v.get('P');
    if (p) Object.assign(s.thread, splitThreadP(p));
    const q = len(v.get('Q'));
    if (q !== undefined) s.thread.minCut = Math.abs(q);
    const r = len(v.get('R'));
    if (r !== undefined) s.thread.allowance = Math.abs(r);
    return NEXT;
  }
  const oneLine = v.get('K') !== undefined || v.get('D') !== undefined;
  const height = len(oneLine ? v.get('K') : v.get('P'));
  const first = len(oneLine ? v.get('D') : v.get('Q'));
  const taper = len(oneLine ? v.get('I') : v.get('R')) ?? 0;
  const f = v.get('F');
  const lead = f ? f.value * (u === 'inch' ? MM_PER_INCH : 1) : undefined;
  const angle = oneLine ? (v.get('A')?.value ?? s.thread.angleDeg) : s.thread.angleDeg;

  const missing = lead === undefined ? '리드 F' : height === undefined ? '나사산 높이' : first === undefined ? '첫 절입량' : undefined;
  if (missing || lead === undefined || height === undefined || first === undefined) {
    em.report(InterpCode.ThreadValueMissing, { code: 'G76', what: missing ?? '' });
    return NEXT;
  }
  const end = targetOf(s, v);
  const start = { r: s.programmed.x, z: s.programmed.z };
  const res = threadCycle(start, {
    rootR: end.x,
    endZ: end.z,
    taper,
    height: Math.abs(height),
    depths: threadDepths(Math.abs(height), Math.abs(first), s.thread.minCut, s.thread.allowance, s.thread.finish),
    angleDeg: angle,
    lead,
    chamfer: s.thread.chamferTenths * CHAMFER_UNIT * lead,
  });
  if (res.error === 'inner') em.report(InterpCode.ThreadGrooveInner, { code: 'G76' });
  else if (res.error) em.report(InterpCode.ThreadValueMissing, { code: 'G76', what: res.error === 'lead' ? '리드 F' : '나사산 높이' });
  else emit(em, res.moves);
  return NEXT;
}

export function runG75(s: LatheState, em: LatheEmitter, v: BlockView): Flow {
  const u = s.units;
  const len = (w: Word | undefined): number | undefined => (w ? lengthToMm(w, u) : undefined);
  if (!hasEnd(v)) {
    // 두 줄 형식 첫 블록: R = 쪼아 들어갈 때의 후퇴량
    const r = len(v.get('R'));
    if (r !== undefined) s.groove.retract = Math.abs(r);
    return NEXT;
  }
  const oneLine = v.get('I') !== undefined || v.get('K') !== undefined;
  const peck = len(oneLine ? v.get('I') : v.get('P')) ?? 0;
  const step = len(oneLine ? v.get('K') : v.get('Q')) ?? 0;
  const end = targetOf(s, v);
  const start = { r: s.programmed.x, z: s.programmed.z };
  const res = grooveCycle(start, {
    bottomR: end.x,
    endZ: end.z,
    peck: Math.abs(peck),
    step: Math.abs(step),
    retract: s.groove.retract,
  });
  if (res.error) em.report(InterpCode.ThreadGrooveInner, { code: 'G75' });
  else emit(em, res.moves);
  return NEXT;
}
