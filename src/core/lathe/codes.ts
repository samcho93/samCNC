/**
 * 선반 G 코드 표 (Fanuc 0i-T 계열 호환, G 코드 체계 A).
 * 머시닝센터와 같은 번호라도 뜻이 다르다: G98/G99 = 분당/회전당 이송, G50 = 좌표계 설정·최고 회전수 제한,
 * G90/G92/G94 = 단일형 고정 사이클 (이 시뮬레이터에서는 아직 미지원).
 */

import { CODE_NUMBER_EPSILON } from '../constants';

export const LatheGroup = {
  NonModal: 0,
  Motion: 1,
  Plane: 2,
  SurfaceSpeed: 3,
  FeedMode: 5,
  Units: 6,
  NoseComp: 7,
  WorkCoord: 14,
} as const;

export type LatheGroupValue = (typeof LatheGroup)[keyof typeof LatheGroup];

/** 지원하는 G 코드 → 그룹 */
const LATHE_G: ReadonlyArray<readonly [number, LatheGroupValue]> = [
  [0, LatheGroup.Motion],
  [1, LatheGroup.Motion],
  [2, LatheGroup.Motion],
  [3, LatheGroup.Motion],
  [4, LatheGroup.NonModal],
  [18, LatheGroup.Plane],
  [20, LatheGroup.Units],
  [21, LatheGroup.Units],
  [28, LatheGroup.NonModal],
  [32, LatheGroup.Motion],
  [40, LatheGroup.NoseComp],
  [41, LatheGroup.NoseComp],
  [42, LatheGroup.NoseComp],
  [50, LatheGroup.NonModal],
  [70, LatheGroup.NonModal],
  [71, LatheGroup.NonModal],
  [72, LatheGroup.NonModal],
  [73, LatheGroup.NonModal],
  [75, LatheGroup.NonModal],
  [76, LatheGroup.NonModal],
  [54, LatheGroup.WorkCoord],
  [55, LatheGroup.WorkCoord],
  [56, LatheGroup.WorkCoord],
  [57, LatheGroup.WorkCoord],
  [58, LatheGroup.WorkCoord],
  [59, LatheGroup.WorkCoord],
  [96, LatheGroup.SurfaceSpeed],
  [97, LatheGroup.SurfaceSpeed],
  [98, LatheGroup.FeedMode],
  [99, LatheGroup.FeedMode],
];

/** 선반 문법이지만 이 단계에서는 아직 시뮬레이션하지 않는 코드 (다음 단계에서 지원 예정) */
export const LATHE_PLANNED_G: ReadonlySet<number> = new Set([74, 90, 92, 94]);

export const LATHE_M_CODES: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 8, 9, 30, 98, 99]);

/** 선반에서 쓰는 주소 (N, O 는 파서가 처리) */
export const LATHE_ADDRESSES: ReadonlySet<string> = new Set([
  'G', 'M', 'X', 'Z', 'U', 'W', 'I', 'K', 'R', 'F', 'S', 'T', 'P', 'Q', 'D', 'A', 'L',
]);

/**
 * 길이 주소 (소수점 없으면 0.001mm 단위 → 소수점 누락 경고 대상).
 * D(한 줄 형식 사이클의 절입량)는 원래 소수점 없이 쓰는 주소라 경고하지 않는다 (D2000 = 2mm, D2. 는 문법 오류).
 */
export const LATHE_LENGTH_ADDRESSES: ReadonlySet<string> = new Set(['X', 'Z', 'U', 'W', 'I', 'K', 'R']);

/** 복합 반복 사이클 (U·W·R·D 가 이동이 아니라 사이클 값) */
export const LATHE_CYCLE_G: ReadonlySet<number> = new Set([70, 71, 72, 73, 75, 76]);

export function latheGroup(g: number): LatheGroupValue | undefined {
  for (const [code, group] of LATHE_G) if (Math.abs(code - g) < CODE_NUMBER_EPSILON) return group;
  return undefined;
}

/** T 워드 → 공구 번호, 보정 번호. T0101 = 공구 1 보정 1. 두 자리 이하(T1, T01)는 보정 번호 0 */
export function splitT(word: { value: number; raw: string }): { tool: number; offset: number; hasOffset: boolean } {
  const digits = word.raw.replace(/^[+-]/, '').length;
  if (digits <= 2) return { tool: word.value, offset: 0, hasOffset: false };
  return { tool: Math.floor(word.value / 100), offset: word.value % 100, hasOffset: true };
}
