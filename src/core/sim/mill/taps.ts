/**
 * 탭 구멍 찾기: 높이맵은 위에서 본 깊이만 담아 나사산을 나타낼 수 없으므로,
 * 화면에서 나사산 면을 따로 그리도록 탭 공구가 들어간 곳(구멍 중심·바닥·지름·피치)을 이동 목록에서 뽑는다.
 */

import type { Motion } from '../../interp/types';
import type { ToolDef } from './tool';

export interface TapHole {
  /** 탭이 바닥까지 들어간 이동 번호 (이 이동을 다 깎으면 나사산이 보인다) */
  motionIndex: number;
  /** 구멍 중심 (기계 좌표) */
  x: number;
  y: number;
  /** 탭 끝이 닿은 가장 낮은 Z (기계 좌표, 실제 공구 끝) */
  bottom: number;
  diameter: number;
  pitch: number;
}

const SAME_AXIS_MM = 1e-6;

/** 이동 start 번째부터 탭 구멍들 (탭 공구가 X·Y 그대로 Z 아래로 이송한 이동) */
export function findTapHoles(motions: readonly Motion[], tools: Readonly<Record<number, ToolDef>>, start = 0): TapHole[] {
  const out: TapHole[] = [];
  for (let i = start; i < motions.length; i++) {
    const m = motions[i];
    if (!m || m.kind !== 'linear') continue;
    const t = tools[m.ctx.tool];
    if (!t || t.kind !== 'tap') continue;
    if (Math.abs(m.end.x - m.start.x) > SAME_AXIS_MM || Math.abs(m.end.y - m.start.y) > SAME_AXIS_MM) continue;
    if (m.end.z >= m.start.z - SAME_AXIS_MM) continue;
    out.push({ motionIndex: i, x: m.end.x, y: m.end.y, bottom: m.end.z - t.length, diameter: t.diameter, pitch: t.pitch ?? 1 });
  }
  return out;
}
