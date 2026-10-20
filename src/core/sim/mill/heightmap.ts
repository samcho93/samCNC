/**
 * 소재 높이맵(Z-map): XY 격자마다 소재 윗면의 Z [mm, 기계 좌표]. 3축 가공은 언더컷이 없어 높이맵으로 충분하다.
 * 격자 (i, j) 의 중심 = (originX + (i + 0.5) * cell, originY + (j + 0.5) * cell)
 */

export interface HeightMap {
  originX: number;
  originY: number;
  /** 격자 크기 [mm] */
  cell: number;
  nx: number;
  ny: number;
  /** 소재 원래 윗면 / 바닥 Z */
  top: number;
  bottom: number;
  /** 행 우선: index = j * nx + i */
  heights: Float32Array;
}

/** 변경된 격자 영역 (포함 범위) */
export interface DirtyRect {
  i0: number;
  j0: number;
  i1: number;
  j1: number;
}

/** 격자가 너무 많으면 저사양 PC 에서 멈추므로 상한을 둔다 */
export const MAX_CELLS = 4_000_000;

export interface StockBox {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

/** 직육면체 소재 높이맵. 격자가 MAX_CELLS 를 넘으면 격자 크기를 키운다. */
export function createHeightMap(box: StockBox, cellSize: number): HeightMap {
  const sx = box.max.x - box.min.x;
  const sy = box.max.y - box.min.y;
  let cell = cellSize;
  while (Math.ceil(sx / cell) * Math.ceil(sy / cell) > MAX_CELLS) cell *= 2;
  const nx = Math.max(1, Math.ceil(sx / cell));
  const ny = Math.max(1, Math.ceil(sy / cell));
  return {
    originX: box.min.x,
    originY: box.min.y,
    cell,
    nx,
    ny,
    top: box.max.z,
    bottom: box.min.z,
    heights: new Float32Array(nx * ny).fill(box.max.z),
  };
}

export function unionRect(a: DirtyRect | undefined, b: DirtyRect | undefined): DirtyRect | undefined {
  if (!a) return b;
  if (!b) return a;
  return { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1) };
}

/** 영역의 높이 값을 잘라 복사 (워커 → 메인 전송용) */
export function extractRect(map: HeightMap, r: DirtyRect): Float32Array {
  const w = r.i1 - r.i0 + 1;
  const h = r.j1 - r.j0 + 1;
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const row = (r.j0 + j) * map.nx + r.i0;
    out.set(map.heights.subarray(row, row + w), j * w);
  }
  return out;
}

export function applyRect(map: HeightMap, r: DirtyRect, data: Float32Array): void {
  const w = r.i1 - r.i0 + 1;
  const h = r.j1 - r.j0 + 1;
  for (let j = 0; j < h; j++) {
    map.heights.set(data.subarray(j * w, (j + 1) * w), (r.j0 + j) * map.nx + r.i0);
  }
}
