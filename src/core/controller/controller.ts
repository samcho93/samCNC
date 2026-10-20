/**
 * 머시닝센터 가상 컨트롤러: 공통 엔진(CncController) + 머시닝센터 커널 + 보정 화면 동작
 * (작업 좌표계 G54~G59, 공구 길이 H, 공구 반경 D, 측정 입력).
 */

import { checkProgram } from '../check';
import { interpret } from '../interp';
import { cloneInterpState, initialInterpState, syncProgrammedFromMachine, type InterpState } from '../interp/state';
import type { MachineSetup, WorkOffsetName } from '../interp/types';
import type { ToolTable } from '../sim/mill/tool';
import type { Vec3 } from '../types';
import { CncController } from './cnc';
import { measuredToolLength, measuredWorkOffset } from './display';
import type { ControllerKernel } from './kernel';
import { manualMotion, referenceMotions } from './manual';
import { MANUAL_SPINDLE_RPM, type AxisKey, type MotionSink } from './types';

export interface ControllerOptions {
  /** 공유 기계 설정 (작업 좌표계·공구 보정·이송 범위). 컨트롤러가 직접 고친다. */
  setup: MachineSetup;
  tools: ToolTable;
  /** 전원 투입 시 기계 위치 (원점 복귀 전) */
  powerOnPosition: Vec3;
  /** 전원 투입 때 주축에 꽂혀 있는 공구 (없으면 빈 주축) */
  powerOnTool?: number;
  sink: MotionSink;
}

export function millKernel(setup: MachineSetup): ControllerKernel<InterpState> {
  return {
    axes: ['x', 'y', 'z'],
    handleScale: {},
    travel: setup.travel,
    rapidRate: setup.rapidRateMmPerMin,
    check: checkProgram,
    interpret: (parse, state, blockDelete) => interpret(parse, { ...setup, blockDelete }, state),
    initialState: (powerOn) => initialInterpState({ ...setup, startMachinePosition: powerOn }),
    clone: cloneInterpState,
    sync: (s) => syncProgrammedFromMachine(s, setup),
    abortModal: (s) => {
      s.cutter = { ...s.cutter, side: undefined, pending: undefined };
      s.cycle = undefined;
    },
    offsetsChanged: (s) => {
      // 적용 중인 길이 보정값도 새 값으로
      if (s.lengthComp) s.lengthOffset = setup.lengthOffsets[s.lengthOffsetNumber] ?? 0;
      syncProgrammedFromMachine(s, setup);
    },
    manualMotion: (s, kind, start, end, feed) => manualMotion(kind, start, end, s, setup, feed),
    referenceMotions: (s, axes) => referenceMotions(axes, s, setup),
    setManualSpindle: (s, dir) => {
      s.spindleDir = dir;
      if (dir !== 'off' && s.spindleRpm <= 0) s.spindleRpm = MANUAL_SPINDLE_RPM;
    },
    live: (s) => ({ feed: s.feed, spindleRpm: s.spindleRpm, spindleDir: s.spindleDir, tool: s.tool }),
  };
}

export class Controller extends CncController<InterpState> {
  readonly setup: MachineSetup;
  readonly tools: ToolTable;

  constructor(opts: ControllerOptions) {
    super({ kernel: millKernel(opts.setup), powerOnPosition: opts.powerOnPosition, sink: opts.sink });
    this.setup = opts.setup;
    this.tools = opts.tools;
    if (opts.powerOnTool !== undefined) this.state.tool = opts.powerOnTool;
  }

  setWorkOffset(name: WorkOffsetName, axis: AxisKey, value: number): void {
    this.setup.workOffsets[name][axis] = value;
    this.offsetsChanged();
  }

  /**
   * 측정 입력: 지금 공구 끝이 작업 좌표 value 에 있도록 원점을 정한다.
   * Z 는 현재 공구 번호와 같은 H 보정값(공구 길이)을 뺀다 (H 번호 = T 번호로 쓰는 일반적 관례).
   */
  measureWorkOffset(name: WorkOffsetName, axis: AxisKey, value: number): void {
    const toolLength = axis === 'z' ? (this.setup.lengthOffsets[this.state.tool] ?? 0) : 0;
    this.setWorkOffset(name, axis, measuredWorkOffset(this.state.machine[axis], value, toolLength));
  }

  setLengthOffset(n: number, value: number): void {
    this.setup.lengthOffsets[n] = value;
    this.offsetsChanged();
  }

  /** 측정 입력: 공구 끝이 현재 작업 좌표계 Z = value 인 면에 닿아 있을 때의 공구 길이를 H n 에 넣는다 */
  measureLengthOffset(n: number, value: number): void {
    const w = this.setup.workOffsets[this.state.workOffset];
    this.setLengthOffset(n, measuredToolLength(this.state.machine.z, w.z, value));
  }

  setRadiusOffset(n: number, value: number): void {
    this.setup.radiusOffsets[n] = value;
    this.offsetsChanged();
  }
}
