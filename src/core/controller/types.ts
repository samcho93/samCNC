/** 가상 컨트롤러 타입과 상수 (범용 CNC 컨트롤러, Fanuc 0i 계열 호환 문법) */

import type { Motion } from '../interp/types';

/** 운전 모드 */
export type ControllerMode = 'edit' | 'auto' | 'mdi' | 'jog' | 'handle' | 'ref';

/** 운전 상태: 정지 / 운전 중 / 일시 정지(피드 홀드·싱글 블록·M00) / 알람 */
export type RunState = 'idle' | 'running' | 'hold' | 'alarm';

export type AxisKey = 'x' | 'y' | 'z';
export const AXIS_KEYS: readonly AxisKey[] = ['x', 'y', 'z'];

/** 급속 오버라이드 단계 (F0 = 아주 느린 급속) */
export const RAPID_OVERRIDES = [0, 25, 50, 100] as const;
export type RapidOverride = (typeof RAPID_OVERRIDES)[number];

export interface Overrides {
  /** 이송 오버라이드 [%] 0~200 */
  feed: number;
  /** 급속 오버라이드 [%] (0 은 F0) */
  rapid: RapidOverride;
  /** 주축 오버라이드 [%] 50~120 */
  spindle: number;
}

export interface Switches {
  singleBlock: boolean;
  /** 드라이 런: 이송 지령 F 를 무시하고 드라이 런 속도로 움직인다 */
  dryRun: boolean;
  optionalStop: boolean;
  /** 옵셔널 블록 스킵 ('/' 블록 건너뜀) */
  blockDelete: boolean;
}

/** 화면에 띄우는 알람 */
export interface ControllerAlarm {
  code: string;
  message: string;
  hint?: string;
  /** 프로그램 줄 (수동 조작 중이면 없음) */
  line?: number;
  blockNumber?: number;
}

/** 핸들(MPG) 1눈금 이동량 [mm] */
export const HANDLE_INCREMENTS = [0.001, 0.01, 0.1] as const;
export type HandleIncrement = (typeof HANDLE_INCREMENTS)[number];

/** 오버라이드·속도 상수 */
export const FEED_OVERRIDE_MAX = 200;
export const FEED_OVERRIDE_STEP = 10;
export const SPINDLE_OVERRIDE_MIN = 50;
export const SPINDLE_OVERRIDE_MAX = 120;
export const SPINDLE_OVERRIDE_STEP = 10;
/** 급속 F0 의 실제 비율 [%] (실제 기계는 파라미터로 정한다) */
export const RAPID_F0_PERCENT = 5;
/** 조그 이송 속도 (이송 오버라이드 100% 기준) [mm/min] */
export const JOG_FEED_MM_PER_MIN = 1000;
/** 드라이 런 속도 (이송 오버라이드 100% 기준) [mm/min] */
export const DRY_RUN_FEED_MM_PER_MIN = 3000;
/** 수동 주축 회전 시 S 가 없을 때 쓰는 회전수 [rpm] */
export const MANUAL_SPINDLE_RPM = 1000;

/** 컨트롤러가 실행한 이동을 받아 절삭 시뮬레이션에 넘기는 쪽 (워커 클라이언트) */
export interface MotionSink {
  append(motions: Motion[]): void;
  cutTo(index: number, fraction: number): void;
  skipTo(index: number): void;
}
