/**
 * 재생 시간 ↔ 타임라인 위치. 싱글 블록 / M00 / M01 정지 지점 계산.
 * 시간은 인터프리터의 예상 시간(가감속 미포함)을 쓴다.
 */

import { polylineUpTo, tessellateMotion } from '../interp/tessellate';
import { isMotion, type Motion, type TimelineItem } from '../interp/types';
import type { Vec3 } from '../types';

export interface Playback {
  items: readonly TimelineItem[];
  /** 항목별 시작 시간 [s] */
  starts: Float64Array;
  total: number;
  /** 항목 → 이동 인덱스 (이벤트는 그 앞까지의 이동 수) */
  motionIndex: Int32Array;
  motions: Motion[];
}

export interface PlaybackOptions {
  singleBlock: boolean;
  /** 옵셔널 스톱 스위치 (M01 에서 정지) */
  optionalStop: boolean;
  /** 충돌 등 알람 시각 [s] (오름차순). 그 시각에 멈춘다 */
  alarms?: readonly number[];
}

export type PauseReason = 'singleBlock' | 'programStop' | 'optionalStop' | 'end' | 'alarm';

export interface PausePoint {
  time: number;
  reason: PauseReason;
  /** 정지를 일으킨 항목 */
  itemIndex: number;
  /** reason 이 alarm 일 때 alarms 배열의 인덱스 */
  alarmIndex?: number;
}

/** 이동 인덱스와 그 안의 진행 비율 (시뮬레이터 cutTo 인자) */
export interface MotionCursor {
  index: number;
  fraction: number;
}

export function buildPlayback(timeline: readonly TimelineItem[]): Playback {
  const starts = new Float64Array(timeline.length);
  const motionIndex = new Int32Array(timeline.length);
  const motions: Motion[] = [];
  let t = 0;
  timeline.forEach((item, k) => {
    starts[k] = t;
    motionIndex[k] = motions.length;
    if (isMotion(item)) motions.push(item);
    t += item.timeSec;
  });
  return { items: timeline, starts, total: t, motionIndex, motions };
}

/** 시간 t 에 진행 중인 항목 (t 이전에 시작한 마지막 항목). 시간이 0인 항목은 지나간 것으로 본다. */
export function itemAt(pb: Playback, t: number): number {
  let lo = 0;
  let hi = pb.items.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((pb.starts[mid] ?? 0) <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** 시간 t 까지 실행된 이동 위치 */
export function motionCursorAt(pb: Playback, t: number): MotionCursor {
  if (t >= pb.total) return { index: pb.motions.length, fraction: 0 };
  const k = itemAt(pb, t);
  if (k < 0) return { index: 0, fraction: 0 };
  const item = pb.items[k];
  const start = pb.starts[k] ?? 0;
  const mi = pb.motionIndex[k] ?? 0;
  if (!item || !isMotion(item)) return { index: mi, fraction: 0 };
  const f = item.timeSec > 0 ? Math.min(1, (t - start) / item.timeSec) : 1;
  return { index: mi, fraction: f };
}

/** 시간 t 의 기계 좌표(게이지 라인) */
export function machinePositionAt(pb: Playback, t: number): Vec3 | undefined {
  const { index, fraction } = motionCursorAt(pb, t);
  const m = pb.motions[index];
  if (!m) return pb.motions.at(-1)?.end;
  if (fraction <= 0) return m.start;
  return polylineUpTo(tessellateMotion(m), fraction).at(-1);
}

/** 이동 index 의 비율 fraction 지점의 시각 [s] */
export function motionTime(pb: Playback, motionIndex: number, fraction: number): number {
  const m = pb.motions[motionIndex];
  if (!m) return pb.total;
  const k = pb.items.indexOf(m);
  return (pb.starts[k] ?? 0) + m.timeSec * Math.min(1, Math.max(0, fraction));
}

/** 시간 t 에 실행 중인 항목의 블록 인덱스 */
export function blockAt(pb: Playback, t: number): number | undefined {
  const k = itemAt(pb, Math.min(t, pb.total));
  return pb.items[Math.max(0, k)]?.source.blockIndex;
}

/**
 * (from, to] 사이에서 처음 멈춰야 할 지점. 없으면 undefined.
 * - M00: 항상 정지, M01: 옵셔널 스톱일 때, 싱글 블록: 블록이 끝날 때마다, 프로그램 끝
 */
export function nextPause(pb: Playback, from: number, to: number, opts: PlaybackOptions): PausePoint | undefined {
  const regular = nextRegularPause(pb, from, to, opts);
  const alarms = opts.alarms ?? [];
  // 알람은 지금 시각과 같아도 멈춘다 (이동 시작점에서 바로 한계를 넘는 경우)
  const a = alarms.findIndex((t) => t >= from && t <= to);
  const alarmTime = alarms[a];
  if (a >= 0 && alarmTime !== undefined && (!regular || alarmTime <= regular.time)) {
    return { time: alarmTime, reason: 'alarm', itemIndex: Math.max(0, itemAt(pb, alarmTime)), alarmIndex: a };
  }
  return regular;
}

function nextRegularPause(pb: Playback, from: number, to: number, opts: PlaybackOptions): PausePoint | undefined {
  const n = pb.items.length;
  for (let k = Math.max(0, itemAt(pb, from)); k < n; k++) {
    const item = pb.items[k];
    if (!item) break;
    const start = pb.starts[k] ?? 0;
    const end = start + item.timeSec;
    if (start > to) break;

    if (item.kind === 'stop' && start > from && start <= to) {
      if (!item.optional) return { time: start, reason: 'programStop', itemIndex: k };
      if (opts.optionalStop) return { time: start, reason: 'optionalStop', itemIndex: k };
    }
    if (item.kind === 'end' && start <= to && start >= from) return { time: start, reason: 'end', itemIndex: k };

    if (opts.singleBlock && end > from && end <= to) {
      const next = pb.items[k + 1];
      const blockEnds = !next || next.source.blockIndex !== item.source.blockIndex;
      if (blockEnds && item.timeSec > 0) return { time: end, reason: 'singleBlock', itemIndex: k };
    }
  }
  if (to >= pb.total && from < pb.total) return { time: pb.total, reason: 'end', itemIndex: n - 1 };
  return undefined;
}
