/** 이송·보정 규칙: F 누락, 주축 정지 중 절삭, G04 시간 누락, G43 H / G41·G42 D 누락, M98 P 누락 */

import { formatCode } from '../../gcode/codes';
import { CheckCode } from '../../messages';
import type { Rule, RuleContext } from '../context';
import { hasAxisWords, isCycleExecuted } from '../state';

const CUTTING_MOTIONS: ReadonlySet<number> = new Set([1, 2, 3]);

/** 이 블록이 절삭 이송을 하는지. 하면 표시용 코드("G01", "G81" 등)를 돌려준다. */
function cuttingCode({ view, next }: RuleContext): string | undefined {
  if (next.cycle && isCycleExecuted(next, view)) return formatCode('G', next.cycle.code);
  if (next.motion !== undefined && CUTTING_MOTIONS.has(next.motion) && hasAxisWords(view)) {
    return formatCode('G', next.motion);
  }
  return undefined;
}

export const feedAndSpindle: Rule = (ctx) => {
  const { view, next, report } = ctx;
  if (view.hasG(4) || view.hasG(28) || view.hasG(92)) return;
  const code = cuttingCode(ctx);
  if (code === undefined) return;
  const col = view.block.words[0]?.column;

  if (next.feed === 'unset' && !next.feedWarned) {
    report(CheckCode.FeedMissing, view.get('F')?.column ?? col, { code });
    next.feedWarned = true;
  }
  if (next.spindle === 'off' && !next.spindleWarned) {
    report(CheckCode.SpindleStoppedCutting, col, { code });
    next.spindleWarned = true;
  }
};

export const dwellTime: Rule = ({ view, report }) => {
  const g04 = view.gWords.find((w) => w.value === 4);
  if (g04 && !view.get('P') && !view.get('X')) report(CheckCode.DwellTimeMissing, g04.column);
};

export const offsetNumbers: Rule = ({ view, report }) => {
  for (const w of view.gWords) {
    if (w.value === 43 && !view.get('H')) report(CheckCode.LengthOffsetMissing, w.column);
    if ((w.value === 41 || w.value === 42) && !view.get('D')) {
      report(CheckCode.RadiusOffsetMissing, w.column, { code: formatCode('G', w.value) });
    }
  }
};

export const subprogramCall: Rule = ({ view, report }) => {
  const m98 = view.mWords.find((w) => w.value === 98);
  if (m98 && !view.get('P')) report(CheckCode.SubprogramNumberMissing, m98.column);
};
