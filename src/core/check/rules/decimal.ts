/** 소수점 누락 규칙: 길이 주소의 정수 값은 최소 입력 단위로 해석된다 (X100 → 0.1mm) */

import { angleDeg, LENGTH_ADDRESSES, lengthInProgramUnits } from '../../gcode/units';
import { CheckCode } from '../../messages';
import type { Rule } from '../context';

/** 해석 값 표시 자릿수: mm·deg 는 0.001, inch 는 0.0001 단위 */
const DISPLAY_DIGITS = { mm: 3, inch: 4, deg: 3 } as const;

export const missingDecimalPoint: Rule = ({ view, next, report }) => {
  // G04 X 는 정지 시간(초)이므로 길이로 보지 않는다
  const isDwell = view.hasG(4);
  for (const w of view.block.words) {
    if (!LENGTH_ADDRESSES.has(w.letter) || w.hasDecimalPoint || w.value === 0) continue;
    if (isDwell && w.letter === 'X') continue;
    // G68 R, 극좌표(G16) Y 는 각도
    const isAngle = (w.letter === 'R' && view.hasG(68)) || (w.letter === 'Y' && next.polar && next.plane === 'XY');
    const unit = isAngle ? 'deg' : next.units;
    const value = isAngle ? angleDeg(w) : lengthInProgramUnits(w, next.units);
    report(CheckCode.MissingDecimalPoint, w.column, {
      letter: w.letter,
      raw: w.raw,
      interpreted: `${value.toFixed(DISPLAY_DIGITS[unit])}${unit}`,
      intended: `${w.value}${unit}`,
    });
  }
};
