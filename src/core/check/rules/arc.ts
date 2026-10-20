/** 원호 보간(G02/G03) 규칙: 중심/반경 누락, 평면에 맞지 않는 중심, 반경 불일치 */

import { ARC_RADIUS_TOLERANCE_MM, LENGTH_EPSILON } from '../../constants';
import { formatCode } from '../../gcode/codes';
import { lengthToMm } from '../../gcode/units';
import { CheckCode } from '../../messages';
import type { Rule } from '../context';
import type { Axis, Plane } from '../state';

interface PlaneAxes {
  /** 평면의 두 축 (원호가 그려지는 축) */
  axes: readonly [Axis, Axis];
  /** 각 축에 대응하는 중심 주소 */
  centers: readonly [string, string];
  label: string;
}

const PLANES: Record<Plane, PlaneAxes> = {
  XY: { axes: ['X', 'Y'], centers: ['I', 'J'], label: 'G17(XY)' },
  ZX: { axes: ['Z', 'X'], centers: ['K', 'I'], label: 'G18(ZX)' },
  YZ: { axes: ['Y', 'Z'], centers: ['J', 'K'], label: 'G19(YZ)' },
};

const ALL_CENTERS = ['I', 'J', 'K'] as const;

/** 표시용 반올림 자릿수 */
const DISPLAY_DIGITS = 3;
const fmt = (v: number): string => v.toFixed(DISPLAY_DIGITS);

export const arcRules: Rule = ({ view, prev, next, report }) => {
  const motion = next.motion;
  if (motion !== 2 && motion !== 3) return;
  if (next.cycle) return;
  const arcLetters = ['X', 'Y', 'Z', 'I', 'J', 'K', 'R'];
  if (!arcLetters.some((l) => view.get(l) !== undefined)) return;

  const plane = PLANES[next.plane];
  const centersText = plane.centers.join(', ');
  const motionWord = view.gWords.find((w) => w.value === motion);
  const anchor = motionWord?.column ?? view.block.words[0]?.column;
  const code = formatCode('G', motion);

  for (const letter of ALL_CENTERS) {
    const w = view.get(letter);
    if (w && !plane.centers.includes(letter)) {
      report(CheckCode.ArcCenterWrongPlane, w.column, { plane: plane.label, letter, centers: centersText });
    }
  }

  const rWord = view.get('R');
  const centerWords = plane.centers.map((l) => view.get(l));
  const hasCenter = centerWords.some((w) => w !== undefined);

  if (!rWord && !hasCenter) {
    report(CheckCode.ArcCenterMissing, anchor, { code, centers: centersText, plane: plane.label });
    return;
  }
  if (rWord && hasCenter) {
    report(CheckCode.ArcBothRAndCenter, rWord.column, { centers: centersText });
  }

  // 기하 검사: 극좌표 모드이거나 시작점을 모르면 건너뛴다
  if (next.polar) return;
  const units = next.units;
  /** 축 값이 블록에 있으면 G90/G91 에 따라 끝점을 계산, 없으면 시작점 유지 */
  const endpoint = (axis: Axis, from: number | undefined): number | undefined => {
    const w = view.get(axis);
    if (!w) return from;
    const v = lengthToMm(w, units);
    if (next.absolute === true) return v;
    if (next.absolute === false && from !== undefined) return from + v;
    return undefined;
  };

  const [a, b] = plane.axes;
  const start = [prev.position[a], prev.position[b]] as const;
  // next.position 은 아직 갱신 전이므로 끝점은 직접 계산한다
  const endA = endpoint(a, start[0]);
  const endB = endpoint(b, start[1]);
  if (start[0] === undefined || start[1] === undefined || endA === undefined || endB === undefined) return;

  if (rWord) {
    const r = lengthToMm(rWord, units);
    const chord = Math.hypot(endA - start[0], endB - start[1]);
    if (Math.abs(r) < LENGTH_EPSILON) {
      report(CheckCode.ArcRadiusZero, rWord.column, { centers: centersText });
    } else if (chord < LENGTH_EPSILON) {
      report(CheckCode.ArcFullCircleWithR, rWord.column, { centers: centersText });
    } else if (chord > 2 * Math.abs(r) + ARC_RADIUS_TOLERANCE_MM) {
      report(CheckCode.ArcRadiusTooSmall, rWord.column, {
        radius: rWord.raw,
        chord: fmt(chord),
        half: fmt(chord / 2),
      });
    }
    return;
  }

  const [ci, cj] = centerWords.map((w) => (w ? lengthToMm(w, units) : 0));
  const startRadius = Math.hypot(ci ?? 0, cj ?? 0);
  const ca = start[0] + (ci ?? 0);
  const cb = start[1] + (cj ?? 0);
  const endRadius = Math.hypot(endA - ca, endB - cb);
  if (startRadius < LENGTH_EPSILON) {
    report(CheckCode.ArcRadiusZero, anchor, { centers: centersText });
  } else if (Math.abs(startRadius - endRadius) > ARC_RADIUS_TOLERANCE_MM) {
    report(CheckCode.ArcRadiusMismatch, anchor, {
      startRadius: fmt(startRadius),
      endRadius: fmt(endRadius),
      centers: centersText,
    });
  }
};
