/**
 * 블록 하나 실행. 처리 순서 (단순화한 모델):
 * 1) G20/G21 → 나머지 모달 G 코드  2) F, S, T  3) 이동 전 M (M03 M04 M06 M08)
 * 4) 이동 / 특수 지령 (G04 G28 G92 G68 G51, 고정 사이클)  5) 이동 후 M (M05 M09 M00 M01 M02 M30 M98 M99)
 */

import { CYCLE_CODES, getModalGroup, ModalGroup } from '../gcode/codes';
import { angleDeg, feedToMmPerMin, lengthToMm, scaleFactor } from '../gcode/units';
import type { BlockView } from '../gcode/view';
import { InterpCode } from '../messages';
import type { Emitter } from './emitter';
import { runCycle, updateCycleData } from './cycles';
import { copy, vec } from './geom';
import { arcMove, hasAxisWord, linearMove, resolveTarget } from './motion';
import { syncProgrammedFromMachine, type InterpState } from './state';
import { WORK_OFFSET_NAMES, type MachineSetup } from './types';

/** 블록 실행 후 프로그램 흐름 */
export type Flow =
  | { kind: 'next' }
  | { kind: 'end' }
  | { kind: 'call'; program: number; repeats: number }
  | { kind: 'return'; sequence?: number };

const DEG_TO_RAD = Math.PI / 180;
const MS_PER_SECOND = 1000;
/** M98 P 가 4자리를 넘으면 앞자리는 반복 횟수, 뒤 4자리는 프로그램 번호 */
const PROGRAM_NUMBER_DIVISOR = 10000;

export function executeBlock(s: InterpState, setup: MachineSetup, em: Emitter, view: BlockView): Flow {
  const g = (code: number): boolean => view.hasG(code);
  const m = (code: number): boolean => view.hasM(code);

  // 1) 단위 먼저 (다른 값의 해석에 영향)
  if (g(20)) s.units = 'inch';
  if (g(21)) s.units = 'mm';

  let enteringCycle = false;
  for (const w of view.gWords) applyModalG(s, setup, em, view, w.value, () => (enteringCycle = true));

  // 2) F, S, T
  const f = view.get('F');
  if (f) s.feed = feedToMmPerMin(f, s.units);
  const sw = view.get('S');
  if (sw) {
    const changed = sw.value !== s.spindleRpm;
    s.spindleRpm = sw.value;
    if (changed && s.spindleDir !== 'off' && !m(3) && !m(4)) {
      em.event({ kind: 'spindle', dir: s.spindleDir, rpm: s.spindleRpm });
    }
  }
  const t = view.get('T');
  if (t) s.selectedTool = t.value;
  const d = view.get('D');
  if (d) setRadiusOffset(s, setup, em, d.value);
  const h = view.get('H');
  if (h && !view.hasG(43)) {
    s.lengthOffsetNumber = h.value;
    if (s.lengthComp) s.lengthOffset = lookupOffset(setup.lengthOffsets, 'H', h.value, em);
  }

  // 3) 이동 전 M
  if (m(3) || m(4)) {
    s.spindleDir = m(3) ? 'cw' : 'ccw';
    em.event({ kind: 'spindle', dir: s.spindleDir, rpm: s.spindleRpm });
  }
  if (m(6)) {
    if (s.selectedTool === undefined) em.report(InterpCode.ToolChangeWithoutT);
    else s.tool = s.selectedTool;
    em.event({ kind: 'toolChange', tool: s.tool });
  }
  if (m(8)) {
    s.coolant = true;
    em.event({ kind: 'coolant', on: true });
  }

  // 4) 이동
  executeMotion(s, setup, em, view, enteringCycle);

  // 5) 이동 후 M
  if (m(5)) {
    s.spindleDir = 'off';
    em.event({ kind: 'spindle', dir: 'off', rpm: s.spindleRpm });
  }
  if (m(9)) {
    s.coolant = false;
    em.event({ kind: 'coolant', on: false });
  }
  if (m(0)) em.event({ kind: 'stop', optional: false });
  if (m(1)) em.event({ kind: 'stop', optional: true });
  if (m(2) || m(30)) {
    em.event({ kind: 'end' });
    return { kind: 'end' };
  }
  if (m(98)) {
    const p = view.get('P');
    if (!p) return { kind: 'next' }; // 문법 검사에서 보고
    const l = view.get('L');
    const program = p.value % PROGRAM_NUMBER_DIVISOR;
    const packedRepeats = Math.floor(p.value / PROGRAM_NUMBER_DIVISOR);
    const repeats = l ? l.value : packedRepeats > 0 ? packedRepeats : 1;
    return { kind: 'call', program, repeats };
  }
  if (m(99)) {
    const p = view.get('P');
    return p ? { kind: 'return', sequence: p.value } : { kind: 'return' };
  }
  return { kind: 'next' };
}

function applyModalG(
  s: InterpState,
  setup: MachineSetup,
  em: Emitter,
  view: BlockView,
  code: number,
  onEnterCycle: () => void,
): void {
  switch (getModalGroup(code)) {
    case ModalGroup.Motion:
      s.motion = code;
      s.cycle = undefined;
      break;
    case ModalGroup.Plane:
      s.plane = code === 17 ? 'XY' : code === 18 ? 'ZX' : 'YZ';
      break;
    case ModalGroup.Distance:
      s.absolute = code === 90;
      break;
    case ModalGroup.WorkCoord: {
      const name = WORK_OFFSET_NAMES[code - 54];
      if (name && name !== s.workOffset) {
        s.workOffset = name;
        syncProgrammedFromMachine(s, setup);
      }
      break;
    }
    case ModalGroup.LengthComp:
      if (code === 43) {
        s.lengthComp = true;
        const h = view.get('H');
        if (h) s.lengthOffsetNumber = h.value;
        s.lengthOffset = lookupOffset(setup.lengthOffsets, 'H', s.lengthOffsetNumber, em);
      } else {
        s.lengthComp = false;
        s.lengthOffset = 0;
      }
      break;
    case ModalGroup.CutterComp:
      if (code === 40) {
        if (s.cutter.side !== undefined) s.cutter.pending = 'cancel';
      } else {
        if (s.plane !== 'XY') {
          em.report(InterpCode.PlaneNotSupported, { feature: '공구 반경 보정(G41/G42)' });
          break;
        }
        const wasActive = s.cutter.side !== undefined && s.cutter.pending !== 'start';
        s.cutter.side = code === 41 ? 'left' : 'right';
        if (!wasActive) s.cutter.pending = 'start';
      }
      break;
    case ModalGroup.CannedCycle:
      if (code === 80) {
        s.cycle = undefined;
      } else if (CYCLE_CODES.has(code)) {
        if (!s.cycle) {
          s.cycle = { code, initialZ: s.programmed.z };
          onEnterCycle();
        } else {
          s.cycle.code = code;
        }
      }
      break;
    case ModalGroup.ReturnLevel:
      s.returnLevel = code === 98 ? 'initial' : 'r';
      break;
    case ModalGroup.Polar:
      if (code === 16 && s.plane !== 'XY') {
        em.report(InterpCode.PlaneNotSupported, { feature: '극좌표(G16)' });
        break;
      }
      s.polar = code === 16;
      break;
    case ModalGroup.Rotation:
      if (code === 69) {
        s.transform = { ...s.transform };
        delete s.transform.rotation;
        syncProgrammedFromMachine(s, setup);
      }
      // G68 은 executeMotion 에서 (X, Y, R 이 회전 중심/각도)
      break;
    case ModalGroup.Scaling:
      if (code === 50) {
        s.transform = { ...s.transform };
        delete s.transform.scaling;
        syncProgrammedFromMachine(s, setup);
      }
      break;
    default:
      // 비모달(G04 G28 G92)은 executeMotion 에서. 미지원 코드는 문법 검사(E-CHK-101)가 보고한다.
      break;
  }
}

function executeMotion(s: InterpState, setup: MachineSetup, em: Emitter, view: BlockView, enteringCycle: boolean): void {
  if (view.hasG(4)) {
    const p = view.get('P');
    const x = view.get('X');
    // P 는 밀리초, X 는 초 (소수점 없으면 0.001초 단위)
    const seconds = p ? p.value / MS_PER_SECOND : x ? (x.hasDecimalPoint ? x.value : x.value / MS_PER_SECOND) : 0;
    em.event({ kind: 'dwell', seconds });
    return;
  }
  if (view.hasG(92)) return setPosition(s, setup, em, view);
  if (view.hasG(28)) return referenceReturn(s, setup, em, view);
  if (view.hasG(68)) return setRotation(s, setup, em, view);
  if (view.hasG(51)) return setScaling(s, setup, view);

  if (s.cycle) {
    updateCycleData(s, view);
    const executes = enteringCycle || ['X', 'Y', 'Z', 'R'].some((l) => view.get(l) !== undefined);
    if (executes) runCycle(s, em, view, setup);
    return;
  }

  const arcWords = ['I', 'J', 'K', 'R'].some((l) => view.get(l) !== undefined);
  if (s.motion === 2 || s.motion === 3) {
    if (hasAxisWord(view) || arcWords) arcMove(s, em, view);
  } else if (hasAxisWord(view)) {
    linearMove(s, em, view, s.motion === 0 ? 'rapid' : 'linear');
  }
}

/** G92: 현재 위치가 지정 값이 되도록 좌표계를 옮긴다 (기계는 움직이지 않음). */
function setPosition(s: InterpState, setup: MachineSetup, em: Emitter, view: BlockView): void {
  if (s.transform.rotation || s.transform.scaling) {
    em.report(InterpCode.SetPositionWithTransform);
    return;
  }
  const w = setup.workOffsets[s.workOffset];
  for (const [letter, key] of [['X', 'x'], ['Y', 'y'], ['Z', 'z']] as const) {
    const word = view.get(letter);
    if (!word) continue;
    const value = lengthToMm(word, s.units);
    const len = key === 'z' ? s.lengthOffset : 0;
    s.g92Shift[key] = s.machine[key] - value - w[key] - len;
    s.programmed[key] = value;
  }
}

/** G28: 중간점을 거쳐 지정 축만 기계 원점(0)으로 급속 복귀 */
function referenceReturn(s: InterpState, setup: MachineSetup, em: Emitter, view: BlockView): void {
  if (!hasAxisWord(view)) return;
  if (s.cutter.side !== undefined) em.report(InterpCode.ReferenceReturnInComp);
  const mid = resolveTarget(s, view);
  em.line('rapid', mid);
  const home = copy(s.machine);
  for (const [letter, key] of [['X', 'x'], ['Y', 'y'], ['Z', 'z']] as const) {
    if (view.get(letter)) home[key] = 0;
  }
  em.rapidToMachine(home);
}

/** G68: 좌표 회전 (XY 평면만). 중심 X, Y 가 없으면 현재 위치, R 은 각도 */
function setRotation(s: InterpState, setup: MachineSetup, em: Emitter, view: BlockView): void {
  if (s.plane !== 'XY') {
    em.report(InterpCode.PlaneNotSupported, { feature: '좌표 회전(G68)' });
    return;
  }
  const x = view.get('X');
  const y = view.get('Y');
  const r = view.get('R');
  s.transform = {
    ...s.transform,
    rotation: {
      cx: x ? lengthToMm(x, s.units) : s.programmed.x,
      cy: y ? lengthToMm(y, s.units) : s.programmed.y,
      angleRad: (r ? angleDeg(r) : 0) * DEG_TO_RAD,
    },
  };
  syncProgrammedFromMachine(s, setup);
}

/** G51: 스케일링. 중심 X Y Z (없으면 현재 위치), 배율 P(전 축) 또는 I J K(축별, 음수면 미러) */
function setScaling(s: InterpState, setup: MachineSetup, view: BlockView): void {
  const center = copy(s.programmed);
  for (const [letter, key] of [['X', 'x'], ['Y', 'y'], ['Z', 'z']] as const) {
    const w = view.get(letter);
    if (w) center[key] = lengthToMm(w, s.units);
  }
  const p = view.get('P');
  const uniform = p ? scaleFactor(p) : 1;
  const factor = (letter: string): number => {
    const w = view.get(letter);
    const v = w ? scaleFactor(w) : uniform;
    return v === 0 ? 1 : v; // 배율 0 은 무시
  };
  s.transform = { ...s.transform, scaling: { center, factors: vec(factor('I'), factor('J'), factor('K')) } };
  syncProgrammedFromMachine(s, setup);
}

function setRadiusOffset(s: InterpState, setup: MachineSetup, em: Emitter, d: number): void {
  s.cutter.d = d;
  s.cutter.radius = lookupOffset(setup.radiusOffsets, 'D', d, em);
}

function lookupOffset(table: Record<number, number>, letter: 'H' | 'D', n: number, em: Emitter): number {
  if (n === 0) return 0;
  const v = table[n];
  if (v === undefined) {
    em.report(InterpCode.OffsetNumberUndefined, { letter, number: n });
    return 0;
  }
  return v;
}
