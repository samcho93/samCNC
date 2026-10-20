/** 인터프리터 입력(기계 설정)과 출력(타임라인) 타입 */

import type { Diagnostic, Plane, Vec3 } from '../types';
import type { InterpState } from './state';

export type WorkOffsetName = 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59';
export const WORK_OFFSET_NAMES: readonly WorkOffsetName[] = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];

/**
 * 가상 컨트롤러에 등록된 설정. 학생이 컨트롤러 모드에서 입력하는 값들이다.
 * 좌표는 모두 기계 좌표계 [mm]. 기계 원점(G28 복귀점)이 (0, 0, 0)이다.
 */
export interface MachineSetup {
  /** 작업 좌표계 원점의 기계 좌표 (주축 게이지 라인 기준) */
  workOffsets: Record<WorkOffsetName, Vec3>;
  /** 공구 길이 보정값: H 번호 → 길이 [mm] */
  lengthOffsets: Record<number, number>;
  /** 공구 반경 보정값: D 번호 → 반경 [mm] */
  radiusOffsets: Record<number, number>;
  /** 급속 이송 속도 [mm/min] (시간 추정용) */
  rapidRateMmPerMin: number;
  /** G73/G83 펙 드릴링의 후퇴/접근 여유량 d [mm] */
  peckClearanceMm: number;
  /** 옵셔널 블록 스킵 스위치. true 면 '/' 블록을 건너뛴다. */
  blockDelete: boolean;
  /** 프로그램 시작 시 기계 위치 (기본: 기계 원점) */
  startMachinePosition: Vec3;
  /** 축 이송 범위 (기계 좌표, 게이지 라인 기준) */
  travel: { min: Vec3; max: Vec3 };
}

export function defaultSetup(): MachineSetup {
  const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 });
  return {
    workOffsets: { G54: zero(), G55: zero(), G56: zero(), G57: zero(), G58: zero(), G59: zero() },
    lengthOffsets: {},
    radiusOffsets: {},
    rapidRateMmPerMin: 10000,
    peckClearanceMm: 0.5,
    blockDelete: false,
    startMachinePosition: zero(),
    // 범용 소형 머시닝센터 수준: 기계 원점이 각 축 + 끝, X 600 / Y 450 / Z 500 이송
    travel: { min: { x: -600, y: -450, z: -500 }, max: zero() },
  };
}

/** 타임라인 항목이 나온 블록 (에디터 ↔ 경로 연결용) */
export interface SourceRef {
  /** 파서 결과 blocks 배열의 인덱스 */
  blockIndex: number;
  line: number;
  blockNumber?: number;
}

export type SpindleDir = 'cw' | 'ccw' | 'off';

/** 이동 중의 기계 상태 */
export interface MotionContext {
  /** 현재 공구 번호 (M06 으로 장착된 공구, 없으면 0) */
  tool: number;
  /** 모달 공구 길이 보정 번호 H (없으면 0) */
  lengthOffsetNumber: number;
  /** 적용 중인 공구 길이 보정값 [mm] (G49 면 0). 기계 Z - 이 값 = 컨트롤러가 보는 공구 끝 Z */
  lengthOffset: number;
  /**
   * (선반) 적용 중인 공구 보정 벡터 (x 반경). 기계 좌표 − 이 값 = 컨트롤러가 보는 공구 끝.
   * 있으면 lengthOffset 대신 쓴다.
   */
  tipOffset?: Vec3;
  spindleRpm: number;
  spindleDir: SpindleDir;
  coolant: boolean;
}

export type CompSide = 'left' | 'right';

/** 공구 반경 보정 정보 (보정 후처리에서 사용) */
export interface CompInfo {
  /** 기계 좌표계에서 본 실제 보정 방향 (미러 시 G41/G42 가 바뀐다) */
  side: CompSide;
  radius: number;
  phase: 'start' | 'active' | 'cancel';
}

interface MotionBase {
  source: SourceRef;
  /**
   * 기계 좌표 [mm] — 주축 게이지 라인 위치 (공구 길이 보정 포함).
   * 실제 공구 끝 = 기계 좌표 - 실제 공구 길이 (시뮬레이터가 계산한다)
   */
  start: Vec3;
  end: Vec3;
  /** 끝점의 프로그램(절대) 좌표 — 컨트롤러 절대 좌표 표시값 */
  programEnd: Vec3;
  /** 이송속도 [mm/min]. 급속은 설정의 급속 속도 */
  feed: number;
  ctx: MotionContext;
  /** 고정 사이클 동작이면 그 G 코드 (81 등) */
  cycle?: number;
  /** (선반) 주축과 동기된 나사 절삭 이동이면 리드 [mm/rev] */
  thread?: { lead: number };
  comp?: CompInfo;
  /** 예상 시간 [s] (가감속 무시) */
  timeSec: number;
}

export interface RapidMove extends MotionBase {
  kind: 'rapid';
}

export interface LinearMove extends MotionBase {
  kind: 'linear';
}

export interface ArcMove extends MotionBase {
  kind: 'arc';
  plane: Plane;
  /** 원호 중심의 기계 좌표 (평면 밖 축 값은 의미 없음) */
  center: Vec3;
  clockwise: boolean;
}

export type Motion = RapidMove | LinearMove | ArcMove;

interface EventBase {
  source: SourceRef;
  timeSec: number;
}

export type ProgramEvent = EventBase &
  (
    | { kind: 'dwell'; seconds: number }
    | { kind: 'stop'; optional: boolean }
    | { kind: 'toolChange'; tool: number }
    | { kind: 'spindle'; dir: SpindleDir; rpm: number }
    | { kind: 'coolant'; on: boolean }
    | { kind: 'end' }
  );

export type TimelineItem = Motion | ProgramEvent;

export function isMotion(item: TimelineItem): item is Motion {
  return item.kind === 'rapid' || item.kind === 'linear' || item.kind === 'arc';
}

export interface InterpResult {
  timeline: TimelineItem[];
  diagnostics: Diagnostic[];
  /** 예상 총 가공 시간 [s] */
  totalTimeSec: number;
  /** M30/M02 로 정상 종료했는지 */
  completed: boolean;
  /** 실행을 마친 뒤의 모달 상태·위치 (다음 실행에 이어 쓸 수 있다) */
  finalState: InterpState;
}
