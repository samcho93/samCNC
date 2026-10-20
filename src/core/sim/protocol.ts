/** 메인 스레드 ↔ 시뮬레이션 워커 메시지 */

import type { Motion } from '../interp/types';
import type { SimConfig } from './engine';
import type { DirtyRect } from './mill/heightmap';
import type { SimCursor, SimSummary } from './mill/simulator';

/** 높이맵의 격자 정보 (높이 값 제외) */
export interface GridInfo {
  originX: number;
  originY: number;
  cell: number;
  nx: number;
  ny: number;
  top: number;
  bottom: number;
}

/**
 * generation: 프로그램을 다시 실행(되감기)할 때마다 늘린다. 이전 세대의 응답은 버린다.
 */
export type ToWorker =
  | { type: 'init'; generation: number; motions: Motion[]; config: SimConfig }
  | { type: 'cutTo'; generation: number; index: number; fraction: number }
  | { type: 'runToEnd'; generation: number }
  | { type: 'append'; generation: number; motions: Motion[] }
  | { type: 'skipTo'; generation: number; index: number };

export type FromWorker =
  | { type: 'ready'; generation: number; grid: GridInfo; heights: Float32Array }
  | { type: 'patch'; generation: number; rect: DirtyRect; data: Float32Array }
  | { type: 'done'; generation: number; cursor: SimCursor; summary: SimSummary };
