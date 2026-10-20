/** 코어 전역 상수. 공차(epsilon)는 반드시 이곳에서만 정의한다. */

/** 길이 비교 공차 [mm] */
export const LENGTH_EPSILON = 1e-6;

/** G/M 코드 번호 비교 공차 (예: G54.1 과 G54 구분) */
export const CODE_NUMBER_EPSILON = 1e-6;

/** 블록 번호(N) 최대값 (Fanuc 0i 계열 호환: 5자리) */
export const MAX_BLOCK_NUMBER = 99999;

/** 프로그램 번호(O) 최대값 (Fanuc 0i 계열 호환: 4자리) */
export const MAX_PROGRAM_NUMBER = 9999;

/** 1인치 [mm] */
export const MM_PER_INCH = 25.4;

/** 최소 입력 단위: 소수점 없는 값에 곱하는 단위 (Fanuc 0i 계열 호환, IS-B) */
export const LEAST_INPUT_INCREMENT_MM = 0.001;
export const LEAST_INPUT_INCREMENT_INCH = 0.0001;

/** 원호 시작/끝 반경 차이 허용값 [mm] (실제 컨트롤러에서는 파라미터로 바뀌는 값) */
export const ARC_RADIUS_TOLERANCE_MM = 0.02;
