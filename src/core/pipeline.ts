/**
 * 전체 분석 파이프라인 (동기): NC 텍스트 → 문법 검사 → 인터프리터 → 절삭 시뮬레이션 → 충돌 확인.
 * 브라우저에서는 시뮬레이션을 워커로 나누어 돌리지만, 테스트·채점기(CLI)·MCP 도구는 이 함수 하나로 결과를 얻는다.
 */

import { checkProgram, type CheckResult } from './check';
import { interpret, isMotion, type InterpResult, type MachineSetup, type Motion } from './interp';
import { CheckCode, InterpCode } from './messages';
import { collisionDiagnostics } from './sim/collision/report';
import { checkTravel } from './sim/collision/travel';
import type { Collision } from './sim/collision/types';
import { MillSimulator, type SimSetup, type SimSummary } from './sim/mill/simulator';
import type { Diagnostic } from './types';

export interface AnalysisResult {
  check: CheckResult;
  interp: InterpResult;
  motions: Motion[];
  sim: SimSummary;
  travel: Collision[];
  /** 모든 단계의 진단 (줄 순서, 중복 제거) */
  diagnostics: Diagnostic[];
}

/**
 * 문법 검사 + 실행 단계 진단을 합친다.
 * 프로그램 끝 누락은 문법 검사(W-CHK-506)가 이미 알려 주면 실행 단계 경고(W-INT-005)는 뺀다.
 */
export function mergeStaticDiagnostics(check: CheckResult, interp: { diagnostics: readonly Diagnostic[] }): Diagnostic[] {
  const endReported = check.diagnostics.some((d) => d.code === CheckCode.ProgramEndMissing);
  const runDiags = interp.diagnostics.filter((d) => !(endReported && d.code === InterpCode.ProgramEndNotReached));
  return [...check.diagnostics, ...runDiags];
}

export function analyzeProgram(source: string, setup: MachineSetup, sim: SimSetup): AnalysisResult {
  const check = checkProgram(source);
  const interp = interpret(check.parse, setup);
  const motions = interp.timeline.filter(isMotion);
  const simulator = new MillSimulator(motions, setup, sim);
  simulator.runToEnd();
  const summary = simulator.summary();
  const travel = checkTravel(motions, setup.travel);
  const diagnostics = [
    ...mergeStaticDiagnostics(check, interp),
    ...collisionDiagnostics(summary, travel, motions, sim.tools),
  ].sort((a, b) => a.line - b.line);
  return { check, interp, motions, sim: summary, travel, diagnostics };
}
