/**
 * 선반 절삭 조건 추천: 소재 표의 권장 범위에서 고른다 (황삭 35%, 정삭은 속도 높이고 이송 낮게).
 * 홈·나사·드릴은 G97 회전수로 (기준 지름에서 Vc 로 계산, 최고 회전수로 막음).
 */

import type { MaterialDef, Range } from '../../materials';
import type { LatheRec } from './job';

const PICK = 0.35;
const FINISH_VC_PICK = 0.55;
const FINISH_FEED_PICK = 0.15;
/** 나사는 선삭 Vc 의 이 비율 (바이트가 약하고 이송이 커서) */
const THREAD_VC_RATIO = 0.4;
const ROUND_RPM = 10;

const lerp = (r: Range, t: number): number => r[0] + (r[1] - r[0]) * t;
const round = (v: number, step: number): number => Math.max(step, Math.floor(v / step) * step);
const rpmAt = (vc: number, dia: number, max: number): number => Math.min(max, round((vc * 1000) / (Math.PI * Math.max(1, dia)), ROUND_RPM));

/**
 * @param dia 기준 지름 (홈·나사: 그 지름, 드릴: 드릴 지름) [mm]
 */
export function recommendLathe(material: MaterialDef, maxRpm: number, dia: { groove: number; thread: number; drill: number }): LatheRec {
  const vc = Math.round(lerp(material.turn.vc, PICK));
  const feed = Math.round(lerp(material.turn.feed, PICK) * 100) / 100;
  const gVc = lerp(material.groove.vc, PICK);
  return {
    vc,
    feed,
    finishVc: Math.round(lerp(material.turn.vc, FINISH_VC_PICK)),
    finishFeed: Math.round(lerp(material.turn.feed, FINISH_FEED_PICK) * 100) / 100,
    grooveRpm: rpmAt(gVc, dia.groove, maxRpm),
    grooveFeed: Math.round(lerp(material.groove.feed, PICK) * 1000) / 1000,
    threadRpm: rpmAt(vc * THREAD_VC_RATIO, dia.thread, maxRpm),
    drillRpm: rpmAt(lerp(material.drill.vc, PICK), dia.drill, maxRpm),
    drillFeed: Math.round(lerp(material.drill.feed, PICK) * dia.drill * 1000) / 1000,
  };
}
