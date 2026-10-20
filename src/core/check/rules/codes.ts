/** 코드·주소 규칙: 미지원 G/M 코드, 미지원 주소, 같은 그룹 G 코드 중복, M 코드 여러 개 */

import { formatCode, getModalGroup, isSupportedMCode, ModalGroup, type ModalGroupValue } from '../../gcode/codes';
import type { Word } from '../../gcode/ast';
import { CheckCode } from '../../messages';
import type { Rule } from '../context';

/** 3축 머시닝센터 모드에서 쓰는 주소 (N, O 는 파서가 따로 처리) */
const MILL_ADDRESSES: ReadonlySet<string> = new Set([
  'G', 'M', 'X', 'Y', 'Z', 'I', 'J', 'K', 'R', 'F', 'S', 'T', 'H', 'D', 'P', 'Q', 'L',
]);

export const unsupportedCodes: Rule = ({ view, report }) => {
  for (const w of view.block.words) {
    if (!MILL_ADDRESSES.has(w.letter)) {
      report(CheckCode.UnsupportedAddress, w.column, { letter: w.letter });
    } else if (w.letter === 'G' && getModalGroup(w.value) === undefined) {
      report(CheckCode.UnsupportedGCode, w.column, { code: formatCode('G', w.value) });
    } else if (w.letter === 'M' && !isSupportedMCode(w.value)) {
      report(CheckCode.UnsupportedMCode, w.column, { code: formatCode('M', w.value) });
    }
  }
};

export const sameGroupConflict: Rule = ({ view, report }) => {
  const firstByGroup = new Map<ModalGroupValue, Word>();
  for (const w of view.gWords) {
    const group = getModalGroup(w.value);
    if (group === undefined || group === ModalGroup.NonModal) continue;
    const first = firstByGroup.get(group);
    if (first) {
      report(CheckCode.SameGroupConflict, w.column, {
        first: formatCode('G', first.value),
        second: formatCode('G', w.value),
      });
    } else {
      firstByGroup.set(group, w);
    }
  }
};

export const multipleMCodes: Rule = ({ view, report }) => {
  const second = view.mWords[1];
  if (second) report(CheckCode.MultipleMCodes, second.column);
};
