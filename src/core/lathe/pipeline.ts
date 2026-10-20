/** 선반 전체 분석 (동기): 문법 검사 → 인터프리터 → 프로파일 절삭 → 충돌 확인 */

import type { CheckResult } from '../check';
import { isMotion, type Motion } from '../interp/types';
import { mergeStaticDiagnostics } from '../pipeline';
import { collisionDiagnostics } from '../sim/collision/report';
import { checkTravel } from '../sim/collision/travel';
import type { Collision } from '../sim/collision/types';
import type { SimSummary } from '../sim/mill/simulator';
import type { Diagnostic } from '../types';
import { checkLatheProgram } from './check';
import { interpretLathe, type LatheInterpResult } from './interp';
import { LatheSimulator } from './sim/simulator';
import type { LatheSetup, LatheSimSetup } from './types';

export interface LatheAnalysis {
  check: CheckResult;
  interp: LatheInterpResult;
  motions: Motion[];
  sim: SimSummary;
  travel: Collision[];
  diagnostics: Diagnostic[];
  /** 절삭이 끝난 프로파일 (테스트·채점용) */
  profile: LatheSimulator['map'];
}

/** 충돌 진단에 넣을 선반 표시 옵션 (척 면 위치 등) */
export function latheReportOptions(sim: LatheSimSetup): { lathe: true; params: { face: string } } {
  return { lathe: true, params: { face: (-sim.stock.stickOut).toFixed(1) } };
}

export function analyzeLatheProgram(source: string, setup: LatheSetup, sim: LatheSimSetup): LatheAnalysis {
  const check = checkLatheProgram(source);
  const interp = interpretLathe(check.parse, setup);
  const motions = interp.timeline.filter(isMotion);
  const simulator = new LatheSimulator(motions, sim);
  simulator.runToEnd();
  const summary = simulator.summary();
  const travel = checkTravel(motions, setup.travel);
  const diagnostics = [
    ...mergeStaticDiagnostics(check, interp),
    ...collisionDiagnostics(summary, travel, motions, {}, latheReportOptions(sim)),
  ].sort((a, b) => a.line - b.line);
  return { check, interp, motions, sim: summary, travel, diagnostics, profile: simulator.map };
}
