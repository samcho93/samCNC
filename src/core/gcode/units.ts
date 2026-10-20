/**
 * 워드 값 → mm 변환. 문법 검사와 인터프리터가 같은 규칙을 쓰도록 이곳에만 둔다.
 *
 * 실제 컨트롤러(Fanuc 0i 계열, 기본 설정)와 같게, 길이 주소에 소수점이 없으면
 * 최소 입력 단위(0.001mm / 0.0001inch)의 배수로 해석한다. 예: G21 에서 X100 → 0.1mm
 */

import {
  ANGLE_INPUT_INCREMENT_DEG,
  LEAST_INPUT_INCREMENT_INCH,
  LEAST_INPUT_INCREMENT_MM,
  MM_PER_INCH,
  SCALE_INPUT_INCREMENT,
} from '../constants';
import type { Word } from './ast';

export type Units = 'mm' | 'inch';

/** 길이를 나타내는 주소. 소수점 없는 값은 최소 입력 단위로 해석된다. */
export const LENGTH_ADDRESSES: ReadonlySet<string> = new Set(['X', 'Y', 'Z', 'I', 'J', 'K', 'R', 'Q']);

export function leastIncrement(units: Units): number {
  return units === 'inch' ? LEAST_INPUT_INCREMENT_INCH : LEAST_INPUT_INCREMENT_MM;
}

/** 프로그램 단위(mm 또는 inch) 기준의 길이 값 */
export function lengthInProgramUnits(word: Word, units: Units): number {
  return word.hasDecimalPoint ? word.value : word.value * leastIncrement(units);
}

/** 내부 단위 mm 로 변환한 길이 값 */
export function lengthToMm(word: Word, units: Units): number {
  const v = lengthInProgramUnits(word, units);
  return units === 'inch' ? v * MM_PER_INCH : v;
}

/** 각도 값 [deg]. 소수점이 없으면 0.001° 단위 */
export function angleDeg(word: Word): number {
  return word.hasDecimalPoint ? word.value : word.value * ANGLE_INPUT_INCREMENT_DEG;
}

/** 스케일링 배율. 소수점이 없으면 0.001 단위 (P1500 = 1.5배) */
export function scaleFactor(word: Word): number {
  return word.hasDecimalPoint ? word.value : word.value * SCALE_INPUT_INCREMENT;
}

/** 이송속도 F → mm/min (G20 이면 inch/min 을 변환) */
export function feedToMmPerMin(word: Word, units: Units): number {
  return units === 'inch' ? word.value * MM_PER_INCH : word.value;
}
