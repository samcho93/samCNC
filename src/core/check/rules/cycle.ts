/** 고정 사이클(G73, G81~G85) 규칙: Z/R/Q/P 누락, R점 위치, 탭 주축 방향 */

import { LENGTH_EPSILON } from '../../constants';
import { formatCode } from '../../gcode/codes';
import { CheckCode } from '../../messages';
import type { Rule } from '../context';
import { CYCLE_CODES } from '../state';

const PECK_CYCLES: ReadonlySet<number> = new Set([73, 83]);
const DWELL_CYCLE = 82;
const TAP_CYCLE = 84;

/** 표시용 반올림 자릿수 */
const DISPLAY_DIGITS = 3;

export const cycleRules: Rule = ({ view, next, report }) => {
  const cycle = next.cycle;
  if (!cycle) return;
  // 사이클을 지정(또는 다른 사이클로 변경)한 블록에서만 필수 값을 검사한다
  const cycleWord = view.gWords.find((w) => CYCLE_CODES.has(w.value));
  if (!cycleWord) return;

  const col = cycleWord.column;
  const code = formatCode('G', cycle.code);

  if (cycle.zMm === undefined) report(CheckCode.CycleDepthMissing, col, { code });
  if (cycle.rMm === undefined) report(CheckCode.CycleRPointMissing, col, { code });
  if (PECK_CYCLES.has(cycle.code) && (cycle.qMm === undefined || cycle.qMm <= 0)) {
    report(CheckCode.CyclePeckMissing, view.get('Q')?.column ?? col, { code });
  }
  if (cycle.code === DWELL_CYCLE && cycle.p === undefined) report(CheckCode.CycleDwellMissing, col, { code });
  if (cycle.code === TAP_CYCLE && next.spindle !== 'cw' && next.spindle !== 'unknown') {
    report(CheckCode.TapSpindleNotCw, col);
  }

  // R점 위치 비교는 절대 지령(G90)일 때만 의미가 있다
  if (next.absolute === true && cycle.zMm !== undefined && cycle.rMm !== undefined) {
    if (cycle.rMm < cycle.zMm - LENGTH_EPSILON) {
      report(CheckCode.CycleRBelowBottom, view.get('R')?.column ?? col, {
        r: cycle.rMm.toFixed(DISPLAY_DIGITS),
        z: cycle.zMm.toFixed(DISPLAY_DIGITS),
      });
    }
  }
};
