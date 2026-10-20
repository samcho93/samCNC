/** 진단(오류/경고) 공통 타입. 코어는 예외를 던지지 않고 진단을 수집해 반환한다. */

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  /** 자체 정의 오류 코드 (예: E-SYN-001). 제조사 알람 번호를 모방하지 않는다. */
  code: string;
  severity: Severity;
  /** 1부터 시작하는 줄 번호 */
  line: number;
  /** 1부터 시작하는 열 번호 (알 수 있을 때) */
  column?: number;
  /** 블록 번호 N (있을 때) */
  blockNumber?: number;
  /** 학생에게 보여줄 한국어 설명 */
  message: string;
  /** 고치는 방법 힌트 */
  hint?: string;
}

/** 원호/보정 평면: G17=XY, G18=ZX, G19=YZ (축 순서는 오른손 좌표계 기준 첫째·둘째 축) */
export type Plane = 'XY' | 'ZX' | 'YZ';

export type Axis = 'X' | 'Y' | 'Z';

/** 3차원 점/벡터 [mm] */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
