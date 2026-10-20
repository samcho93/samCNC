/**
 * 문법 검사용 모달 상태 추적.
 *
 * 인터프리터만큼 정확하지 않아도 되며, 검사에 필요한 정보(단위, 평면, G90/G91, 현재 위치, 이송, 주축,
 * 고정 사이클)만 다룬다. 정적으로 알 수 없는 값(G28 이후 위치, 좌표계 변경 등)은 undefined 로 두고
 * 그 값에 의존하는 검사는 건너뛴다. (오탐보다 미탐이 낫다)
 */

import type { Block, Word } from '../gcode/ast';
import { getModalGroup, ModalGroup } from '../gcode/codes';
import { lengthToMm, type Units } from '../gcode/units';

export type Plane = 'XY' | 'ZX' | 'YZ';
export type Axis = 'X' | 'Y' | 'Z';
export const AXES: readonly Axis[] = ['X', 'Y', 'Z'];

export type Tri = 'set' | 'unset' | 'unknown';
export type Spindle = 'off' | 'cw' | 'ccw' | 'unknown';

/** 고정 사이클에서 유지되는 값 [mm] */
export interface CycleState {
  code: number;
  zMm?: number;
  rMm?: number;
  qMm?: number;
  p?: number;
}

export interface CheckState {
  units: Units;
  plane: Plane;
  /** G90=true, G91=false, 알 수 없음=undefined */
  absolute: boolean | undefined;
  /** 01 그룹 이동 모드 (0~3), 알 수 없음=undefined */
  motion: number | undefined;
  cycle: CycleState | undefined;
  polar: boolean;
  /** 프로그램 좌표계 기준 현재 위치 [mm] */
  position: Record<Axis, number | undefined>;
  feed: Tri;
  spindle: Spindle;
  /** 같은 경고를 매 블록 반복하지 않기 위한 플래그 */
  feedWarned: boolean;
  spindleWarned: boolean;
}

/** 전원 투입 직후의 기본 모달 (Fanuc 0i 계열 일반적 기본값: G00 G17 G21 G90) */
export function initialState(): CheckState {
  return {
    units: 'mm',
    plane: 'XY',
    absolute: true,
    motion: 0,
    cycle: undefined,
    polar: false,
    position: { X: undefined, Y: undefined, Z: undefined },
    feed: 'unset',
    spindle: 'off',
    feedWarned: false,
    spindleWarned: false,
  };
}

/** 호출한 쪽의 상태를 알 수 없는 서브프로그램 시작 시점의 상태 */
export function unknownState(): CheckState {
  return {
    ...initialState(),
    absolute: undefined,
    motion: undefined,
    feed: 'unknown',
    spindle: 'unknown',
  };
}

export function cloneState(s: CheckState): CheckState {
  return { ...s, position: { ...s.position }, cycle: s.cycle ? { ...s.cycle } : undefined };
}

/** 블록을 읽기 쉽게 정리한 보기 */
export interface BlockView {
  block: Block;
  gWords: Word[];
  mWords: Word[];
  /** G, M 이외 주소의 첫 워드 (파서가 중복을 걸러 주므로 하나뿐) */
  get(letter: string): Word | undefined;
  hasG(code: number): boolean;
  hasM(code: number): boolean;
}

export function viewBlock(block: Block): BlockView {
  const gWords = block.words.filter((w) => w.letter === 'G');
  const mWords = block.words.filter((w) => w.letter === 'M');
  return {
    block,
    gWords,
    mWords,
    get: (letter) => block.words.find((w) => w.letter === letter),
    hasG: (code) => gWords.some((w) => w.value === code),
    hasM: (code) => mWords.some((w) => w.value === code),
  };
}

export const CYCLE_CODES: ReadonlySet<number> = new Set([73, 81, 82, 83, 84, 85]);

/** 이 블록의 모달 코드(G/M/F)를 적용한 다음 상태. 위치는 바꾸지 않는다 (advancePosition 담당). */
export function applyModal(prev: CheckState, view: BlockView): CheckState {
  const next = cloneState(prev);

  for (const w of view.gWords) {
    const g = w.value;
    switch (getModalGroup(g)) {
      case ModalGroup.Motion:
        next.motion = g;
        next.cycle = undefined; // G00~G03 은 고정 사이클을 취소한다
        break;
      case ModalGroup.Plane:
        next.plane = g === 17 ? 'XY' : g === 18 ? 'ZX' : 'YZ';
        break;
      case ModalGroup.Distance:
        next.absolute = g === 90;
        break;
      case ModalGroup.Units:
        next.units = g === 20 ? 'inch' : 'mm';
        break;
      case ModalGroup.CannedCycle:
        if (g === 80) next.cycle = undefined;
        else next.cycle = { ...(prev.cycle ?? {}), code: g };
        break;
      case ModalGroup.Polar:
        next.polar = g === 16;
        if (next.polar) clearXY(next);
        break;
      case ModalGroup.WorkCoord:
      case ModalGroup.Rotation:
      case ModalGroup.Scaling:
        // 좌표계가 바뀌면 프로그램 좌표 기준 현재 위치를 정적으로 알 수 없다
        clearPosition(next);
        break;
      default:
        break;
    }
  }

  for (const w of view.mWords) {
    if (w.value === 3) next.spindle = 'cw';
    else if (w.value === 4) next.spindle = 'ccw';
    else if (w.value === 5) next.spindle = 'off';
  }
  if (next.spindle !== prev.spindle) next.spindleWarned = false;

  const f = view.get('F');
  if (f) {
    next.feed = f.value > 0 ? 'set' : 'unset';
    next.feedWarned = false;
  }

  if (next.cycle) {
    const units = next.units;
    const z = view.get('Z');
    const r = view.get('R');
    const q = view.get('Q');
    const p = view.get('P');
    if (z) next.cycle.zMm = lengthToMm(z, units);
    if (r) next.cycle.rMm = lengthToMm(r, units);
    if (q) next.cycle.qMm = lengthToMm(q, units);
    if (p) next.cycle.p = p.value;
  }

  return next;
}

/** 이 블록에서 고정 사이클 구멍 가공이 실행되는지 */
export function isCycleExecuted(next: CheckState, view: BlockView): boolean {
  if (!next.cycle) return false;
  const entered = view.gWords.some((w) => CYCLE_CODES.has(w.value));
  return entered || ['X', 'Y', 'Z', 'R'].some((l) => view.get(l) !== undefined);
}

export function hasAxisWords(view: BlockView): boolean {
  return AXES.some((a) => view.get(a) !== undefined);
}

/** 블록 실행 후의 위치를 next 에 반영한다. */
export function advancePosition(prev: CheckState, next: CheckState, view: BlockView): void {
  if (view.hasM(98)) {
    // 서브프로그램이 무엇을 바꿨는지 알 수 없다
    Object.assign(next, { ...unknownState(), units: next.units, plane: next.plane });
    return;
  }
  if (view.hasG(4)) return;

  const units = next.units;
  for (const axis of AXES) {
    const w = view.get(axis);
    if (!w) continue;
    const v = lengthToMm(w, units);
    if (view.hasG(28)) {
      next.position[axis] = undefined; // 기계 원점으로 이동: 프로그램 좌표로는 알 수 없음
    } else if (view.hasG(92)) {
      next.position[axis] = v;
    } else if (next.absolute === true) {
      next.position[axis] = v;
    } else {
      const p = prev.position[axis];
      next.position[axis] = next.absolute === false && p !== undefined ? p + v : undefined;
    }
  }

  if (next.polar) clearXY(next);
  if (isCycleExecuted(next, view)) next.position.Z = undefined; // 초기점 또는 R점으로 복귀
}

function clearXY(s: CheckState): void {
  s.position.X = undefined;
  s.position.Y = undefined;
}

function clearPosition(s: CheckState): void {
  for (const a of AXES) s.position[a] = undefined;
}
