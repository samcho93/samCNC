/**
 * 공구 보정 측정을 돕는 거리 계산: 실제 공구 끝(소재 좌표 r, z)과 소재 사이.
 * - radial: 공구 끝 Z 에서 바깥 반경까지 (반경 차, + 는 소재 밖). 그 Z 에 소재가 없으면 없음.
 * - axial: 공구 끝에서 −Z 쪽으로 처음 만나는 소재 끝면(바깥 반경이 공구 끝 r 보다 큰 곳)까지.
 */

import { OUTER_ROW } from './profile';

export interface ProfileGrid {
  originX: number;
  cell: number;
  nx: number;
}

export interface LatheGaps {
  radial?: number;
  axial?: number;
}

export function latheGaps(grid: ProfileGrid, heights: ArrayLike<number>, r: number, z: number): LatheGaps {
  const { originX, cell, nx } = grid;
  const out: LatheGaps = {};
  const i = Math.floor((z - originX) / cell);
  if (i >= 0 && i < nx) {
    const outer = heights[OUTER_ROW * nx + i] ?? 0;
    if (outer > 0) out.radial = r - outer;
  }
  for (let k = Math.min(i, nx - 1); k >= 0; k--) {
    if ((heights[OUTER_ROW * nx + k] ?? 0) > r) {
      out.axial = z - (originX + (k + 1) * cell);
      break;
    }
  }
  return out;
}
