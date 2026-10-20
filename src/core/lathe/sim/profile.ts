/**
 * 선반 소재 프로파일: Z 방향 격자마다 바깥 반경·안쪽 반경. 회전체라 r(z) 두 줄로 충분하다.
 * 머시닝센터 높이맵과 같은 HeightMap 그릇을 쓴다 (워커 전송·부분 갱신 재사용):
 *   nx = Z 격자 수, ny = 2, 0 행 = 바깥 반경, 1 행 = 안쪽 반경 (구멍), originX = Z 시작, top = 처음 바깥 반경.
 */

import type { HeightMap } from '../../sim/mill/heightmap';
import type { LatheStock } from '../types';

/** 기본 Z 격자 크기 [mm] */
export const DEFAULT_LATHE_CELL_MM = 0.05;
/** 격자 수 상한 (저사양 PC 보호) */
export const MAX_LATHE_CELLS = 200_000;

export const OUTER_ROW = 0;
export const INNER_ROW = 1;

/** 소재 좌표계(끝면 Z0, 중심선 r0)의 프로파일. Z 범위 = 척 면(−stickOut) ~ 끝면 여유(+faceAllowance) */
export function createProfile(stock: LatheStock, cellSize: number): HeightMap {
  const zMin = -stock.stickOut;
  const length = stock.stickOut + stock.faceAllowance;
  let cell = cellSize;
  while (Math.ceil(length / cell) > MAX_LATHE_CELLS) cell *= 2;
  const nx = Math.max(1, Math.ceil(length / cell));
  const radius = stock.diameter / 2;
  const heights = new Float32Array(nx * 2);
  heights.fill(radius, 0, nx);
  heights.fill(0, nx, 2 * nx);
  return { originX: zMin, originY: 0, cell, nx, ny: 2, top: radius, bottom: 0, heights };
}

export function zOfCell(p: HeightMap, i: number): number {
  return p.originX + (i + 0.5) * p.cell;
}
