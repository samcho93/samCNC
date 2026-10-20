/** 인터프리터 모달 상태와 좌표 변환 (프로그램 좌표 ↔ 기계 좌표) */

import type { Units } from '../gcode/units';
import type { Plane, Vec3 } from '../types';
import { add, copy, sub, vec } from './geom';
import { forward, inverse, type Transform } from './transform';
import type { CompSide, MachineSetup, SpindleDir, WorkOffsetName } from './types';

export interface CycleModal {
  code: number;
  /** 초기점 Z (사이클을 처음 지정할 때의 프로그램 Z) */
  initialZ: number;
  /** R점, 구멍 바닥 Z (프로그램 절대 좌표, 지정된 적이 없으면 undefined) */
  rZ?: number;
  bottomZ?: number;
  /** 펙 절입량 [mm] */
  q?: number;
  /** 바닥 정지 시간 [ms] */
  p?: number;
}

export interface CutterCompModal {
  side: CompSide | undefined;
  /** 보정 번호 D */
  d: number;
  radius: number;
  /** 다음 평면 이동에서 시작/취소할 예정인지 */
  pending: 'start' | 'cancel' | undefined;
}

export interface InterpState {
  units: Units;
  plane: Plane;
  absolute: boolean;
  /** 01 그룹 이동 모드 0~3 */
  motion: number;
  /** 이송속도 [mm/min] */
  feed: number;
  workOffset: WorkOffsetName;
  /** G92 로 이동한 좌표계 이동량 [mm] */
  g92Shift: Vec3;
  /** 공구 길이 보정 G43 적용 중인지 */
  lengthComp: boolean;
  /** 모달 H 번호와 적용 중인 보정값 (G49 면 0) */
  lengthOffsetNumber: number;
  lengthOffset: number;
  cutter: CutterCompModal;
  cycle: CycleModal | undefined;
  /** G98=initial, G99=r */
  returnLevel: 'initial' | 'r';
  polar: boolean;
  /** 극좌표 반경/각도의 마지막 값 (생략 시 사용) */
  polarRadius: number;
  polarAngleDeg: number;
  transform: Transform;
  /** 프로그램 좌표 (변환 전, 공칭 경로). 절대 좌표 표시값이다. */
  programmed: Vec3;
  /** 기계 좌표 (주축 게이지 라인) */
  machine: Vec3;
  selectedTool: number | undefined;
  tool: number;
  spindleRpm: number;
  spindleDir: SpindleDir;
  coolant: boolean;
}

export function initialInterpState(setup: MachineSetup): InterpState {
  const s: InterpState = {
    units: 'mm',
    plane: 'XY',
    absolute: true,
    motion: 0,
    feed: 0,
    workOffset: 'G54',
    g92Shift: vec(0, 0, 0),
    lengthComp: false,
    lengthOffsetNumber: 0,
    lengthOffset: 0,
    cutter: { side: undefined, d: 0, radius: 0, pending: undefined },
    cycle: undefined,
    returnLevel: 'initial',
    polar: false,
    polarRadius: 0,
    polarAngleDeg: 0,
    transform: {},
    programmed: vec(0, 0, 0),
    machine: copy(setup.startMachinePosition),
    selectedTool: undefined,
    tool: 0,
    spindleRpm: 0,
    spindleDir: 'off',
    coolant: false,
  };
  syncProgrammedFromMachine(s, setup);
  return s;
}

/** 상태 깊은 복사 (MDI·연속 실행에서 이전 상태를 이어받을 때) */
export function cloneInterpState(s: InterpState): InterpState {
  return {
    ...s,
    g92Shift: copy(s.g92Shift),
    cutter: { ...s.cutter },
    cycle: s.cycle ? { ...s.cycle } : undefined,
    transform: {
      ...(s.transform.scaling && {
        scaling: { center: copy(s.transform.scaling.center), factors: copy(s.transform.scaling.factors) },
      }),
      ...(s.transform.rotation && { rotation: { ...s.transform.rotation } }),
    },
    programmed: copy(s.programmed),
    machine: copy(s.machine),
  };
}

/** 작업 좌표계 원점 + G92 이동량 + 공구 길이 보정 (기계 좌표 = 변환된 프로그램 좌표 + 이 값) */
function offsetVector(s: InterpState, setup: MachineSetup): Vec3 {
  const w = setup.workOffsets[s.workOffset];
  return vec(w.x + s.g92Shift.x, w.y + s.g92Shift.y, w.z + s.g92Shift.z + s.lengthOffset);
}

export function toMachine(s: InterpState, setup: MachineSetup, programmed: Vec3): Vec3 {
  return add(forward(s.transform, programmed), offsetVector(s, setup));
}

export function toProgram(s: InterpState, setup: MachineSetup, machine: Vec3): Vec3 {
  return inverse(s.transform, sub(machine, offsetVector(s, setup)));
}

/** 기계 위치는 그대로 두고 좌표계가 바뀌었을 때 프로그램 좌표를 다시 계산한다. */
export function syncProgrammedFromMachine(s: InterpState, setup: MachineSetup): void {
  s.programmed = toProgram(s, setup, s.machine);
}
