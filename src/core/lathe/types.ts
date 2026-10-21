/**
 * CNC 선반 설정 타입 (Fanuc 0i-T 계열 호환 문법, G 코드 체계 A).
 *
 * 좌표 규칙 (내부):
 * - Motion 의 x = **반경** [mm] (주축 중심선 0), y = 0, z = Z [mm]. 화면·프로그램의 X 는 직경.
 * - 기계 좌표 = 터렛 기준점. 기계 좌표 = 프로그램 좌표(공구 끝) + 작업 좌표계 + 공구 보정(형상 + 마모).
 * - 실제 공구 끝 = 기계 좌표 − 공구 목록의 실제 공구 벡터 (모의 가공이 계산). 보정값이 실제와 다르면 과삭/미삭.
 */

import type { WorkOffsetName } from '../interp/types';
import type { Vec3 } from '../types';

/** 공구 보정 한 줄 (보정 번호마다). X 는 직경값 [mm] */
export interface LatheOffset {
  x: number;
  z: number;
  /** 인선 반경 R [mm] (인선 R 보정에 사용) */
  r: number;
  /** 가상 인선 번호 0~9 */
  tip: number;
  wearX: number;
  wearZ: number;
}

export interface LatheSetup {
  workOffsets: Record<WorkOffsetName, Vec3>;
  /** 보정 번호 → 보정값 */
  toolOffsets: Record<number, LatheOffset>;
  rapidRateMmPerMin: number;
  /** 기계 최고 회전수 [rpm] (G50 S 가 없을 때의 한계) */
  maxSpindleRpm: number;
  blockDelete: boolean;
  /** 프로그램 시작 시 기계 위치 (x 반경) */
  startMachinePosition: Vec3;
  /** 이송 범위 (기계 좌표, x 반경) */
  travel: { min: Vec3; max: Vec3 };
}

/** 외경 바이트 / 드릴 / 홈 바이트 / 나사 바이트 / 내경 보링 바 */
export type LatheToolKind = 'turning' | 'drill' | 'grooving' | 'threading' | 'boring';

/** 선반 공구 (교수자가 정한 실제 공구) */
export interface LatheToolDef {
  kind: LatheToolKind;
  name?: string;
  /** 공구 끝(가상 인선점) → 터렛 기준점 실제 벡터. x 는 직경값 [mm] (보정 표와 같은 단위) */
  offsetX: number;
  offsetZ: number;
  /** 실제 인선 반경 [mm] */
  noseRadius: number;
  /** 실제 가상 인선 번호 0~9 */
  tip: number;
  /** 드릴 지름 [mm] (drill 만) */
  diameter?: number;
  /** 드릴 선단각 [deg] (drill 만, 기본 118°) */
  pointAngleDeg?: number;
  /** 홈 바이트 폭 [mm] (grooving 만). 기준점(가상 인선점)에서 몸통 쪽(+Z)으로 이 폭만큼 깎는다 */
  width?: number;
  /** 나사 바이트 날 각도 [deg] (threading 만, 기본 60°) */
  threadAngleDeg?: number;
  /** 보링 바 지름 [mm] (boring 만). 이보다 작은 구멍에는 들어가지 못한다 */
  barDiameter?: number;
  /**
   * 외경 바이트 부절삭날(몸통 쪽 날)의 여유각 [deg] (turning 만). 없으면 0 = 평평한 바닥 날.
   * 클수록 내려가는 경사(오목 형상)를 깎을 수 있다. 예: 35° 인서트 + 93° 홀더 ≈ 52°
   */
  endClearanceDeg?: number;
}

/** 봉재와 척 (작업 좌표계 G54 기준: 소재 끝면 Z0, 주축 중심선 X0) */
export interface LatheStock {
  /** 소재 지름 [mm] */
  diameter: number;
  /** 끝면 가공 여유: 소재 오른쪽 끝 Z [mm] */
  faceAllowance: number;
  /** 척에서 나온 길이 [mm] — 척 면은 Z = −stickOut */
  stickOut: number;
  /** 척(조) 바깥 지름 [mm] */
  chuckDiameter: number;
  /** 척 두께 (Z 방향, 표시·충돌용) [mm] */
  chuckLength: number;
}

export interface LatheSimSetup {
  stock: LatheStock;
  /**
   * 소재 기준점(끝면 Z0, 중심선 X0)에 실제 공구 끝이 있을 때의 "공구 끝 기계 좌표" (x 반경).
   * 실제 공구 끝 기계 좌표 = 기계 좌표 − 실제 공구 벡터. 작업 좌표계 값과 무관하게 고정된다.
   */
  stockOrigin: Vec3;
  tools: Record<number, LatheToolDef>;
  /** 프로파일 격자 크기 (Z 방향) [mm] */
  cellSize: number;
}

const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 });

export function defaultLatheSetup(): LatheSetup {
  return {
    workOffsets: { G54: zero(), G55: zero(), G56: zero(), G57: zero(), G58: zero(), G59: zero() },
    toolOffsets: {},
    rapidRateMmPerMin: 12000,
    maxSpindleRpm: 4000,
    blockDelete: false,
    startMachinePosition: zero(),
    // 범용 소형 CNC 선반 수준: 기계 원점이 각 축 + 끝, X 반경 250 / Z 500 이송
    travel: { min: { x: -250, y: 0, z: -500 }, max: zero() },
  };
}
