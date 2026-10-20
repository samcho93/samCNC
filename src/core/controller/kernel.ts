/**
 * 컨트롤러가 기계 종류(머시닝센터 / 선반)마다 다르게 해야 하는 일.
 * 운전·재생·알람·오버라이드·조그는 CncController 가 공통으로 하고, 문법 검사·인터프리터·상태·수동 이동은 이 커널에 맡긴다.
 */

import type { CheckResult } from '../check';
import type { ParseResult } from '../gcode/ast';
import type { Motion, TimelineItem } from '../interp/types';
import type { Diagnostic, Vec3 } from '../types';
import type { AxisKey } from './types';

/** 컨트롤러가 직접 읽고 쓰는 상태 (기계 좌표·프로그램 좌표) */
export interface KernelState {
  machine: Vec3;
  programmed: Vec3;
  tool: number;
  coolant: boolean;
  spindleDir: 'cw' | 'ccw' | 'off';
}

export interface LiveState {
  /** 지금 이송 속도 [mm/min] */
  feed: number;
  spindleRpm: number;
  spindleDir: string;
  tool: number;
}

export interface ControllerKernel<S extends KernelState> {
  /** 조작반에 있는 축 */
  readonly axes: readonly AxisKey[];
  /** 핸들 1눈금 이동량 배율 (선반 X 는 직경값으로 눈금을 읽으므로 0.5) */
  readonly handleScale: Partial<Record<AxisKey, number>>;
  readonly travel: { min: Vec3; max: Vec3 };
  readonly rapidRate: number;
  check(source: string): CheckResult;
  interpret(parse: ParseResult, state: S, blockDelete: boolean): { timeline: TimelineItem[]; diagnostics: Diagnostic[]; finalState: S };
  initialState(powerOn: Vec3): S;
  clone(s: S): S;
  /** 기계 좌표에서 프로그램 좌표를 다시 계산 */
  sync(s: S): void;
  /** 리셋으로 작업을 중단했을 때: 보정·사이클 같은 진행 중이던 모달을 취소 */
  abortModal(s: S): void;
  /** 보정 표가 바뀐 뒤: 적용 중인 보정값을 새 값으로 */
  offsetsChanged(s: S): void;
  manualMotion(s: S, kind: 'rapid' | 'linear', start: Vec3, end: Vec3, feed: number): Motion;
  referenceMotions(s: S, axes: Record<AxisKey, boolean>): Motion[];
  setManualSpindle(s: S, dir: 'cw' | 'ccw' | 'off'): void;
  live(s: S): LiveState;
}
