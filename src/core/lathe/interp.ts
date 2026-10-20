/**
 * 선반 인터프리터: 파서 결과 → 타임라인 (머시닝센터와 같은 Motion 형식, x = 반경).
 *
 * - X/U 는 직경값, I 는 반경 증분, K 는 Z 증분. 절대/증분은 주소(X·Z / U·W)로 구분한다 (G90/G91 없음).
 * - 이송: G99 회전당 [mm/rev] (전원 투입 기본), G98 분당 [mm/min]. 회전당 이송의 시간은 그 이동 중간 지름의 회전수로 계산한다.
 * - 주축: G97 S = rpm, G96 S = 주속 [m/min] → rpm = 1000·V / (π·D), G50 S 또는 기계 최고 회전수로 제한.
 * - 공구: T0101 → 공구 1, 보정 1 (형상 + 마모). 보정은 다음 이동부터 반영된다.
 * - G32: 주축과 동기된 나사 절삭 직선 이동 (F = 리드).
 * - 상태·출력은 state.ts, 복합 반복 사이클은 roughRun.ts(G71/G72/G73/G70)·threadRun.ts(G76/G75).
 */

import { estimateTimes, runProgramFlow, type Flow } from '../interp/flow';
import { arcCenterFromRadius, copy, fromPlane, toPlane, vec } from '../interp/geom';
import type { TimelineItem } from '../interp/types';
import { WORK_OFFSET_NAMES } from '../interp/types';
import { MM_PER_INCH } from '../constants';
import { feedToMmPerMin, lengthToMm } from '../gcode/units';
import { viewBlock, type BlockView } from '../gcode/view';
import type { ParseResult } from '../gcode/ast';
import { InterpCode } from '../messages';
import type { Diagnostic, Vec3 } from '../types';
import { latheGroup, LatheGroup, splitT } from './codes';
import { targetOf } from './target';
import { runG70, runG73, runRough, type CycleCtx } from './roughRun';
import { runG75, runG76 } from './threadRun';
import { applyNoseComp } from './nose';
import { cloneLatheState, compFor, initialLatheState, LatheEmitter, spindleRpmAt, toProgramL, type LatheState } from './state';
import { defaultLatheSetup, type LatheSetup } from './types';

export { TIP_VECTORS, tipVector } from './nose';
export {
  cloneLatheState,
  DEFAULT_ROUGH_RETRACT_MM,
  DEFAULT_THREAD,
  initialLatheState,
  LatheEmitter,
  spindleRpmAt,
  toMachineL,
  toProgramL,
  type LatheState,
} from './state';

export interface LatheInterpResult {
  timeline: TimelineItem[];
  diagnostics: Diagnostic[];
  totalTimeSec: number;
  completed: boolean;
  finalState: LatheState;
}

export function interpretLathe(
  parse: ParseResult,
  setup: LatheSetup = defaultLatheSetup(),
  initial?: LatheState,
): LatheInterpResult {
  const s = initial ? cloneLatheState(initial) : initialLatheState(setup);
  const em = new LatheEmitter(setup, s);
  const blocks = parse.blocks;
  const indexOf = new Map(blocks.map((b, i) => [b, i] as const));
  const cycles: CycleCtx = {
    blocks,
    indexOf: (b) => indexOf.get(b) ?? -1,
    allowCycles: true,
    exec: executeLatheBlock,
  };
  const completed = runProgramFlow(blocks, setup.blockDelete, {
    setSource: (src) => (em.source = src),
    report: (code, params) => em.report(code, params),
    execute: (block) => executeLatheBlock(s, setup, em, viewBlock(block), cycles),
  });
  const timeline = applyNoseComp(em.timeline, em, setup);
  const totalTimeSec = estimateTimes(timeline);
  return { timeline, diagnostics: em.diagnostics, totalTimeSec, completed, finalState: s };
}

// ───────────── 블록 실행 ─────────────

const PROGRAM_NUMBER_DIVISOR = 10000;
const MS_PER_SECOND = 1000;

function executeLatheBlock(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
  const m = (c: number): boolean => v.hasM(c);
  if (v.hasG(20)) s.units = 'inch';
  if (v.hasG(21)) s.units = 'mm';

  for (const w of v.gWords) {
    const g = w.value;
    switch (latheGroup(g)) {
      case LatheGroup.Motion:
        s.motion = g;
        break;
      case LatheGroup.FeedMode:
        s.feedPerRev = g === 99;
        break;
      case LatheGroup.SurfaceSpeed:
        s.css = g === 96;
        break;
      case LatheGroup.WorkCoord: {
        const name = WORK_OFFSET_NAMES[g - 54];
        if (name && name !== s.workOffset) {
          s.workOffset = name;
          s.programmed = toProgramL(s, setup, s.machine);
        }
        break;
      }
      case LatheGroup.NoseComp:
        if (g === 40) {
          if (s.nose.side !== undefined) s.nose.pending = 'cancel';
        } else {
          const active = s.nose.side !== undefined && s.nose.pending !== 'start';
          s.nose.side = g === 41 ? 'left' : 'right';
          if (!active) s.nose.pending = 'start';
        }
        break;
      default:
        break;
    }
  }

  const f = v.get('F');
  if (f) {
    s.feed = s.feedPerRev ? f.value : feedToMmPerMin(f, s.units);
    s.lead = f.value * (s.units === 'inch' ? MM_PER_INCH : 1);
  }
  const sw = v.get('S');
  if (sw) {
    if (v.hasG(50)) s.maxRpm = Math.min(sw.value, setup.maxSpindleRpm);
    else if (s.css) s.surfaceSpeed = sw.value;
    else s.rpm = sw.value;
  }
  const t = v.get('T');
  if (t) {
    const { tool, offset } = splitT(t);
    s.tool = tool;
    s.offsetNo = offset;
    s.toolOffset = toolOffsetVec(setup, offset, em);
    em.event({ kind: 'toolChange', tool });
  }

  if (m(3) || m(4)) {
    s.spindleDir = m(3) ? 'cw' : 'ccw';
    em.event({ kind: 'spindle', dir: s.spindleDir, rpm: spindleRpmAt(s, 2 * s.programmed.x) });
  }
  if (m(8)) {
    s.coolant = true;
    em.event({ kind: 'coolant', on: true });
  }

  if (v.hasG(71) || v.hasG(72) || v.hasG(73) || v.hasG(70)) {
    if (!cyc.allowCycles) return { kind: 'next' };
    if (v.hasG(70)) return runG70(s, setup, em, v, cyc);
    if (v.hasG(73)) return runG73(s, setup, em, v, cyc);
    return runRough(v.hasG(71) ? 71 : 72, s, setup, em, v, cyc);
  }
  if (v.hasG(76)) return runG76(s, em, v);
  if (v.hasG(75)) return runG75(s, em, v);

  executeMotion(s, setup, em, v);

  if (m(5)) {
    s.spindleDir = 'off';
    em.event({ kind: 'spindle', dir: 'off', rpm: 0 });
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
    const p = v.get('P');
    if (!p) return { kind: 'next' };
    const l = v.get('L');
    const packed = Math.floor(p.value / PROGRAM_NUMBER_DIVISOR);
    return { kind: 'call', program: p.value % PROGRAM_NUMBER_DIVISOR, repeats: l ? l.value : packed > 0 ? packed : 1 };
  }
  if (m(99)) {
    const p = v.get('P');
    return p ? { kind: 'return', sequence: p.value } : { kind: 'return' };
  }
  return { kind: 'next' };
}

/** 보정 번호의 형상 + 마모 (x 직경값 → 반경) */
function toolOffsetVec(setup: LatheSetup, n: number, em: LatheEmitter): Vec3 {
  if (n === 0) return vec(0, 0, 0);
  const o = setup.toolOffsets[n];
  if (!o) {
    em.report(InterpCode.OffsetNumberUndefined, { letter: 'T', number: `${n} (보정)` });
    return vec(0, 0, 0);
  }
  return vec((o.x + o.wearX) / 2, 0, o.z + o.wearZ);
}

const hasAxis = (v: BlockView): boolean => ['X', 'U', 'Z', 'W'].some((l) => v.get(l) !== undefined);

function executeMotion(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView): void {
  if (v.hasG(4)) {
    const p = v.get('P');
    const u = v.get('U') ?? v.get('X');
    const seconds = p ? p.value / MS_PER_SECOND : u ? (u.hasDecimalPoint ? u.value : u.value / MS_PER_SECOND) : 0;
    em.event({ kind: 'dwell', seconds });
    return;
  }
  if (v.hasG(50)) {
    // G50 X Z: 지금 위치가 지정 좌표가 되도록 좌표계를 옮긴다 (G50 S 는 위에서 처리)
    const w = setup.workOffsets[s.workOffset];
    const x = v.get('X');
    const z = v.get('Z');
    if (x) {
      const r = lengthToMm(x, s.units) / 2;
      s.shift.x = s.machine.x - r - w.x / 2 - s.toolOffset.x;
      s.programmed.x = r;
    }
    if (z) {
      const zz = lengthToMm(z, s.units);
      s.shift.z = s.machine.z - zz - w.z - s.toolOffset.z;
      s.programmed.z = zz;
    }
    return;
  }
  if (v.hasG(28)) {
    if (!hasAxis(v)) return;
    em.line('rapid', targetOf(s, v));
    const home = copy(s.machine);
    if (v.get('U') || v.get('X')) home.x = 0;
    if (v.get('W') || v.get('Z')) home.z = 0;
    em.line('rapid', toProgramL(s, setup, home));
    return;
  }

  const arcWords = ['I', 'K', 'R'].some((l) => v.get(l) !== undefined);
  if (s.motion === 2 || s.motion === 3) {
    if (hasAxis(v) || arcWords) arcMove(s, em, v);
  } else if (s.motion === 32) {
    // 나사 절삭: 인선 R 보정은 적용하지 않는다
    if (hasAxis(v)) em.line('linear', targetOf(s, v), undefined, s.lead);
  } else if (hasAxis(v)) {
    const target = targetOf(s, v);
    em.line(s.motion === 0 ? 'rapid' : 'linear', target, compFor(s, em, target, false));
  }
}

function arcMove(s: LatheState, em: LatheEmitter, v: BlockView): void {
  const target = targetOf(s, v);
  const cw = s.motion === 2;
  const rWord = v.get('R');
  const start = s.programmed;
  let center: Vec3;
  if (rWord) {
    const sp = toPlane(start, 'ZX');
    const ep = toPlane(target, 'ZX');
    if (Math.hypot(ep.a - sp.a, ep.b - sp.b) < 1e-9) return;
    center = fromPlane(arcCenterFromRadius(sp, ep, lengthToMm(rWord, s.units), cw), 'ZX', start);
  } else {
    const i = v.get('I');
    const k = v.get('K');
    center = vec(start.x + (i ? lengthToMm(i, s.units) : 0), 0, start.z + (k ? lengthToMm(k, s.units) : 0));
  }
  em.arc(target, center, cw, compFor(s, em, target, true));
}
