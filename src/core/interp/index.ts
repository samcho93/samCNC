/**
 * 인터프리터: 파서 결과 → 타임라인(이동 세그먼트 + 이벤트).
 * 프로그램 흐름(서브프로그램 호출/복귀, 끝), 반경 보정 후처리, 시간 추정을 담당한다.
 * 문법 오류·미지원 코드는 문법 검사(check)가 보고하므로 여기서는 실행 중에 알 수 있는 문제만 보고한다.
 */

import type { ParseResult } from '../gcode/ast';
import { viewBlock } from '../gcode/view';
import { executeBlock } from './block';
import { applyCutterComp } from './cutterComp';
import { Emitter } from './emitter';
import { estimateTimes, runProgramFlow } from './flow';
import { cloneInterpState, initialInterpState, type InterpState } from './state';
import { defaultSetup, type InterpResult, type MachineSetup } from './types';

export * from './types';
export { cloneInterpState, initialInterpState, syncProgrammedFromMachine, toMachine, toProgram } from './state';
export type { InterpState } from './state';

/**
 * @param initial 이어서 실행할 상태 (MDI, 연속 운전). 없으면 전원 투입 직후 상태에서 시작한다.
 *                넘긴 객체는 바꾸지 않는다.
 */
export function interpret(
  parse: ParseResult,
  setup: MachineSetup = defaultSetup(),
  initial?: InterpState,
): InterpResult {
  const state = initial ? cloneInterpState(initial) : initialInterpState(setup);
  const em = new Emitter(setup, state);
  const completed = runProgramFlow(parse.blocks, setup.blockDelete, {
    setSource: (src) => (em.source = src),
    report: (code, params) => em.report(code, params),
    execute: (block) => executeBlock(state, setup, em, viewBlock(block)),
  });
  const timeline = applyCutterComp(em.timeline, em);
  const totalTimeSec = estimateTimes(timeline);
  return { timeline, diagnostics: em.diagnostics, totalTimeSec, completed, finalState: state };
}
