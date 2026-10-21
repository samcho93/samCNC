/**
 * 절삭 조건 추천: 소재 표(materials.ts)의 권장 범위에서 아래쪽 35% 지점을 고른다 (수업용으로 무리 없는 값).
 * 엔드밀 S = Vc·1000/(πD), F = fz × 날 수 × S. 드릴 F = (지름 비율 × D) × S.
 */

import type { MaterialDef, Range } from '../materials';
import type { ToolDef } from '../sim/mill/tool';

/** 범위 안 고르는 지점 (0 = 최소, 1 = 최대) */
const PICK = 0.35;
/** 기계 최고 회전수 [rpm] (시연용 머시닝센터) */
export const MAX_MILL_RPM = 10000;
const ROUND_RPM = 10;
const ROUND_FEED = 5;
/** 내려가는 이송 = 절삭 이송 × 이 비율 */
const PLUNGE_RATIO = 0.3;

const lerp = (r: Range, t: number): number => r[0] + (r[1] - r[0]) * t;

export interface Recommendation {
  rpm: number;
  feed: number;
  plungeFeed: number;
}

export function recommend(tool: ToolDef, material: MaterialDef): Recommendation {
  const drill = tool.kind === 'drill';
  const range = drill ? material.drill : material.endmill;
  const vc = lerp(range.vc, PICK);
  const rawRpm = (vc * 1000) / (Math.PI * tool.diameter);
  const rpm = Math.min(MAX_MILL_RPM, Math.floor(rawRpm / ROUND_RPM) * ROUND_RPM);
  const flutes = tool.flutes ?? (tool.kind === 'ball' || drill ? 2 : 4);
  const perRev = drill ? lerp(range.feed, PICK) * tool.diameter : lerp(range.feed, PICK) * flutes;
  const feed = Math.max(ROUND_FEED, Math.floor((perRev * rpm) / ROUND_FEED) * ROUND_FEED);
  const plungeFeed = Math.max(ROUND_FEED, Math.floor((feed * PLUNGE_RATIO) / ROUND_FEED) * ROUND_FEED);
  return { rpm, feed, plungeFeed };
}
