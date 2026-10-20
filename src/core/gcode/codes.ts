/**
 * G 코드 모달 그룹 표 (Fanuc 0i 계열 호환 문법, 1단계 지원 범위).
 * 그룹 번호는 이 프로젝트 내부 분류이며, 같은 그룹의 코드는 서로를 대체한다.
 * 그룹 0 은 비모달(원샷) 코드.
 */

import { CODE_NUMBER_EPSILON } from '../constants';

export const ModalGroup = {
  NonModal: 0,
  Motion: 1,
  Plane: 2,
  Distance: 3,
  Units: 6,
  CutterComp: 7,
  LengthComp: 8,
  CannedCycle: 9,
  ReturnLevel: 10,
  Scaling: 11,
  WorkCoord: 14,
  Polar: 17,
  Rotation: 16,
} as const;

export type ModalGroupValue = (typeof ModalGroup)[keyof typeof ModalGroup];

const G_GROUPS: ReadonlyArray<readonly [number, ModalGroupValue]> = [
  [0, ModalGroup.Motion],
  [1, ModalGroup.Motion],
  [2, ModalGroup.Motion],
  [3, ModalGroup.Motion],
  [4, ModalGroup.NonModal],
  [15, ModalGroup.Polar],
  [16, ModalGroup.Polar],
  [17, ModalGroup.Plane],
  [18, ModalGroup.Plane],
  [19, ModalGroup.Plane],
  [20, ModalGroup.Units],
  [21, ModalGroup.Units],
  [28, ModalGroup.NonModal],
  [40, ModalGroup.CutterComp],
  [41, ModalGroup.CutterComp],
  [42, ModalGroup.CutterComp],
  [43, ModalGroup.LengthComp],
  [49, ModalGroup.LengthComp],
  [50, ModalGroup.Scaling],
  [51, ModalGroup.Scaling],
  [54, ModalGroup.WorkCoord],
  [55, ModalGroup.WorkCoord],
  [56, ModalGroup.WorkCoord],
  [57, ModalGroup.WorkCoord],
  [58, ModalGroup.WorkCoord],
  [59, ModalGroup.WorkCoord],
  [68, ModalGroup.Rotation],
  [69, ModalGroup.Rotation],
  [73, ModalGroup.CannedCycle],
  [80, ModalGroup.CannedCycle],
  [81, ModalGroup.CannedCycle],
  [82, ModalGroup.CannedCycle],
  [83, ModalGroup.CannedCycle],
  [84, ModalGroup.CannedCycle],
  [85, ModalGroup.CannedCycle],
  [90, ModalGroup.Distance],
  [91, ModalGroup.Distance],
  [92, ModalGroup.NonModal],
  [98, ModalGroup.ReturnLevel],
  [99, ModalGroup.ReturnLevel],
];

/** 고정 사이클 G 코드 (G80 제외) */
export const CYCLE_CODES: ReadonlySet<number> = new Set([73, 81, 82, 83, 84, 85]);

/** 1단계에서 지원하는 M 코드 */
export const SUPPORTED_M_CODES: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6, 8, 9, 30, 98, 99]);

/** G 코드의 모달 그룹. 지원하지 않는 코드면 undefined (→ "미지원 코드"로 보고할 것). */
export function getModalGroup(gValue: number): ModalGroupValue | undefined {
  for (const [code, group] of G_GROUPS) {
    if (Math.abs(code - gValue) < CODE_NUMBER_EPSILON) return group;
  }
  return undefined;
}

export function isSupportedGCode(gValue: number): boolean {
  return getModalGroup(gValue) !== undefined;
}

export function isSupportedMCode(mValue: number): boolean {
  return Number.isInteger(mValue) && SUPPORTED_M_CODES.has(mValue);
}

/** 사람이 읽는 코드 표기 (예: 1 → "G01", 54.1 → "G54.1") */
export function formatCode(letter: string, value: number): string {
  const [intPart, fracPart] = String(value).split('.');
  const padded = (intPart ?? '').padStart(2, '0');
  return fracPart === undefined ? `${letter}${padded}` : `${letter}${padded}.${fracPart}`;
}
