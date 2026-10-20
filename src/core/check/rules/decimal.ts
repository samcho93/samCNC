/** 소수점 누락 규칙: 길이 주소의 정수 값은 최소 입력 단위로 해석된다 (X100 → 0.1mm) */

import { LENGTH_ADDRESSES, lengthInProgramUnits } from '../../gcode/units';
import { CheckCode } from '../../messages';
import type { Rule } from '../context';

/** 해석 값 표시 자릿수: mm 는 0.001, inch 는 0.0001 단위 */
const DISPLAY_DIGITS = { mm: 3, inch: 4 } as const;
const UNIT_LABEL = { mm: 'mm', inch: 'inch' } as const;

export const missingDecimalPoint: Rule = ({ view, next, report }) => {
  // G04 X 는 정지 시간(초)이므로 길이로 보지 않는다
  const isDwell = view.hasG(4);
  for (const w of view.block.words) {
    if (!LENGTH_ADDRESSES.has(w.letter) || w.hasDecimalPoint || w.value === 0) continue;
    if (isDwell && w.letter === 'X') continue;
    const units = next.units;
    const interpreted = lengthInProgramUnits(w, units).toFixed(DISPLAY_DIGITS[units]);
    report(CheckCode.MissingDecimalPoint, w.column, {
      letter: w.letter,
      raw: w.raw,
      interpreted: `${interpreted}${UNIT_LABEL[units]}`,
      intended: `${w.value}${UNIT_LABEL[units]}`,
    });
  }
};
