/**
 * 선반 인터프리터: 파서 결과 → 타임라인 (머시닝센터와 같은 Motion 형식, x = 반경).
 *
 * - X/U 는 직경값, I 는 반경 증분, K 는 Z 증분. 절대/증분은 주소(X·Z / U·W)로 구분한다 (G90/G91 없음).
 * - 이송: G99 회전당 [mm/rev] (전원 투입 기본), G98 분당 [mm/min]. 회전당 이송의 시간은 그 이동 중간 지름의 회전수로 계산한다.
 * - 주축: G97 S = rpm, G96 S = 주속 [m/min] → rpm = 1000·V / (π·D), G50 S 또는 기계 최고 회전수로 제한.
 * - 공구: T0101 → 공구 1, 보정 1 (형상 + 마모). 보정은 다음 이동부터 반영된다.
 */

import { estimateTimes, runProgramFlow, type Flow } from '../interp/flow';
import { arcCenterFromRadius, copy, fromPlane, toPlane, vec } from '../interp/geom';
import type { ArcMove, CompInfo, LinearMove, MotionContext, ProgramEvent, RapidMove, SourceRef, TimelineItem } from '../interp/types';
import { isMotion, WORK_OFFSET_NAMES, type WorkOffsetName } from '../interp/types';
import type { Units } from '../gcode/units';
import { feedToMmPerMin, lengthToMm } from '../gcode/units';
import { viewBlock, type BlockView } from '../gcode/view';
import type { Block, ParseResult } from '../gcode/ast';
import { interpMessage, InterpCode, type InterpCodeValue, type MessageParams } from '../messages';
import type { Diagnostic, Vec3 } from '../types';
import { latheGroup, LatheGroup, splitT } from './codes';
import { roughTurnTypeI, type ContourSeg, type RoughError } from './cycles';
import { targetOf } from './target';
import { runG75, runG76 } from './threadRun';
import { applyNoseComp } from './nose';

export { TIP_VECTORS, tipVector } from './nose';
import { defaultLatheSetup, type LatheSetup } from './types';

export interface LatheState {
  units: Units;
  motion: number;
  /** G99 회전당 / G98 분당 */
  feedPerRev: boolean;
  /** 지령한 F (회전당이면 mm/rev, 분당이면 mm/min) */
  feed: number;
  /** G96 주속 일정 제어 중인지, 그때의 주속 [m/min] */
  css: boolean;
  surfaceSpeed: number;
  /** G97 회전수 [rpm] */
  rpm: number;
  /** G50 S 최고 회전수 (없으면 기계 최고) */
  maxRpm: number;
  spindleDir: 'cw' | 'ccw' | 'off';
  coolant: boolean;
  workOffset: WorkOffsetName;
  /** G50 X Z 좌표계 설정 이동량 (x 반경) */
  shift: Vec3;
  tool: number;
  offsetNo: number;
  /** 적용 중인 공구 보정 벡터 (x 반경, 형상 + 마모) */
  toolOffset: Vec3;
  nose: { side: 'left' | 'right' | undefined; pending: 'start' | 'cancel' | undefined };
  /** G71 두 줄 형식 첫 블록 값: 절입량 Δd (반경), 후퇴량 e */
  rough: { depth: number | undefined; retract: number };
  /** G76 두 줄 형식 첫 블록 값: 정삭 횟수 m, 모따기 r (리드의 0.1 배 단위), 날 각도 a, 최소 절입량, 정삭 여유 */
  thread: { finish: number; chamferTenths: number; angleDeg: number; minCut: number; allowance: number };
  /** G75 두 줄 형식 첫 블록 값: 후퇴량 e */
  groove: { retract: number };
  /** 프로그램 좌표 (공구 끝, x 반경) */
  programmed: Vec3;
  /** 기계 좌표 (터렛 기준점, x 반경) */
  machine: Vec3;
}

export interface LatheInterpResult {
  timeline: TimelineItem[];
  diagnostics: Diagnostic[];
  totalTimeSec: number;
  completed: boolean;
  finalState: LatheState;
}

const PI = Math.PI;
const MM_PER_M = 1000;
/** 회전수 계산에서 지름이 이보다 작으면 최고 회전수로 본다 [mm] */
const MIN_CSS_DIAMETER_MM = 0.01;
export function initialLatheState(setup: LatheSetup): LatheState {
  const s: LatheState = {
    units: 'mm',
    motion: 0,
    feedPerRev: true,
    feed: 0,
    css: false,
    surfaceSpeed: 0,
    rpm: 0,
    maxRpm: setup.maxSpindleRpm,
    spindleDir: 'off',
    coolant: false,
    workOffset: 'G54',
    shift: vec(0, 0, 0),
    tool: 0,
    offsetNo: 0,
    toolOffset: vec(0, 0, 0),
    nose: { side: undefined, pending: undefined },
    rough: { depth: undefined, retract: DEFAULT_ROUGH_RETRACT_MM },
    thread: { ...DEFAULT_THREAD },
    groove: { retract: DEFAULT_ROUGH_RETRACT_MM },
    programmed: vec(0, 0, 0),
    machine: copy(setup.startMachinePosition),
  };
  s.programmed = toProgramL(s, setup, s.machine);
  return s;
}

export function cloneLatheState(s: LatheState): LatheState {
  return {
    ...s,
    shift: copy(s.shift),
    toolOffset: copy(s.toolOffset),
    nose: { ...s.nose },
    rough: { ...s.rough },
    thread: { ...s.thread },
    groove: { ...s.groove },
    programmed: copy(s.programmed),
    machine: copy(s.machine),
  };
}

/** 작업 좌표계(x 직경값 저장) + G50 이동량 + 공구 보정 */
function offsetOf(s: LatheState, setup: LatheSetup): Vec3 {
  const w = setup.workOffsets[s.workOffset];
  return vec(w.x / 2 + s.shift.x + s.toolOffset.x, 0, w.z + s.shift.z + s.toolOffset.z);
}

export function toMachineL(s: LatheState, setup: LatheSetup, p: Vec3): Vec3 {
  const o = offsetOf(s, setup);
  return vec(p.x + o.x, 0, p.z + o.z);
}

export function toProgramL(s: LatheState, setup: LatheSetup, m: Vec3): Vec3 {
  const o = offsetOf(s, setup);
  return vec(m.x - o.x, 0, m.z - o.z);
}

/** 이 이동 중의 회전수 [rpm] (G96 이면 지름 d 에서) */
export function spindleRpmAt(s: LatheState, diameter: number): number {
  if (s.spindleDir === 'off') return 0;
  if (!s.css) return Math.min(s.rpm, s.maxRpm);
  const d = Math.max(Math.abs(diameter), MIN_CSS_DIAMETER_MM);
  return Math.min((MM_PER_M * s.surfaceSpeed) / (PI * d), s.maxRpm);
}

export class LatheEmitter {
  readonly timeline: TimelineItem[] = [];
  readonly diagnostics: Diagnostic[] = [];
  source: SourceRef = { blockIndex: -1, line: 0 };

  constructor(
    private readonly setup: LatheSetup,
    private readonly s: LatheState,
  ) {}

  report(code: InterpCodeValue, params: MessageParams = {}): void {
    const d: Diagnostic = { code, line: this.source.line, ...interpMessage(code, params) };
    if (this.source.blockNumber !== undefined) d.blockNumber = this.source.blockNumber;
    this.diagnostics.push(d);
  }

  private ctx(rpm: number): MotionContext {
    const s = this.s;
    return {
      tool: s.tool,
      lengthOffsetNumber: s.offsetNo,
      lengthOffset: 0,
      tipOffset: copy(s.toolOffset),
      spindleRpm: rpm,
      spindleDir: s.spindleDir,
      coolant: s.coolant,
    };
  }

  /** 분당 이송 [mm/min] (회전당이면 중간 지름의 회전수로) */
  private feedFor(target: Vec3): { feed: number; rpm: number } {
    const s = this.s;
    const midDia = s.programmed.x + target.x; // 반경 합 = 중간 지름
    const rpm = spindleRpmAt(s, midDia);
    if (!s.feedPerRev) return { feed: s.feed, rpm };
    return { feed: s.feed * rpm, rpm };
  }

  /**
   * 직선 이동. lead 를 주면 주축과 동기된 나사 절삭: 이송 = 리드 × 회전수 (G98/G99 와 무관).
   */
  line(kind: 'rapid' | 'linear', target: Vec3, comp?: CompInfo, lead?: number): void {
    const s = this.s;
    const end = toMachineL(s, this.setup, target);
    const f = this.feedFor(target);
    const feed = kind === 'rapid' ? this.setup.rapidRateMmPerMin : lead !== undefined ? lead * f.rpm : f.feed;
    const item: RapidMove | LinearMove = {
      kind,
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed,
      ctx: this.ctx(f.rpm),
      timeSec: 0,
    };
    if (comp) item.comp = comp;
    if (lead !== undefined) item.thread = { lead };
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  arc(target: Vec3, center: Vec3, clockwise: boolean, comp?: CompInfo): void {
    const s = this.s;
    const end = toMachineL(s, this.setup, target);
    const f = this.feedFor(target);
    const item: ArcMove = {
      kind: 'arc',
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed: f.feed,
      ctx: this.ctx(f.rpm),
      timeSec: 0,
      plane: 'ZX',
      center: toMachineL(s, this.setup, center),
      clockwise,
    };
    if (comp) item.comp = comp;
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  event(body: ProgramEvent extends infer E ? (E extends ProgramEvent ? Omit<E, 'source' | 'timeSec'> : never) : never): void {
    const timeSec = body.kind === 'dwell' ? body.seconds : 0;
    this.timeline.push({ ...body, source: this.source, timeSec } as ProgramEvent);
  }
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
/** G71 한 줄 형식(또는 첫 블록이 없을 때)의 후퇴량 e [mm]. 실제 기계는 파라미터로 정한다 */
export const DEFAULT_ROUGH_RETRACT_MM = 0.5;
/**
 * G76 값을 첫 블록 없이(한 줄 형식) 쓸 때의 기본값 (실제 기계는 파라미터로 정한다):
 * 정삭 1회, 모따기 없음, 날 각도 60°, 최소 절입량 0.05mm, 정삭 여유 0
 */
export const DEFAULT_THREAD = { finish: 1, chamferTenths: 0, angleDeg: 60, minCut: 0.05, allowance: 0 } as const;
const MS_PER_SECOND = 1000;

/** 복합 반복 사이클이 형상 블록을 찾고 실행하는 데 필요한 것 */
interface CycleCtx {
  blocks: readonly Block[];
  indexOf(block: Block): number;
  /** 형상 블록 안에서 다시 사이클을 실행하지 않게 */
  allowCycles: boolean;
}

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
  if (f) s.feed = s.feedPerRev ? f.value : feedToMmPerMin(f, s.units);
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

  if (v.hasG(71) || v.hasG(70)) {
    if (!cyc.allowCycles) return { kind: 'next' };
    return v.hasG(71) ? runG71(s, setup, em, v, cyc) : runG70(s, setup, em, v, cyc);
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

/**
 * 인선 R 보정 정보 (머시닝센터 반경 보정과 같은 시작/취소 규칙).
 * 반경·가상 인선 번호는 후처리(applyNoseComp)에서 보정 번호로 찾아 넣는다.
 */
function compFor(s: LatheState, em: LatheEmitter, target: Vec3, isArc: boolean): CompInfo | undefined {
  const n = s.nose;
  if (n.side === undefined) return undefined;
  const info = (phase: CompInfo['phase']): CompInfo => ({ side: n.side ?? 'left', radius: 0, phase });
  if (n.pending === undefined) return info('active');
  const inPlane = Math.hypot(target.x - s.programmed.x, target.z - s.programmed.z) > 1e-9;
  if (!inPlane) return n.pending === 'start' ? undefined : info('active');
  if (isArc) {
    em.report(InterpCode.CompOnArcBlock, { code: n.pending === 'start' ? 'G41/G42' : 'G40' });
    return n.pending === 'start' ? undefined : info('active');
  }
  const phase = n.pending;
  n.pending = undefined;
  if (phase === 'cancel') n.side = undefined;
  return info(phase);
}

// ───────────── 복합 반복 사이클 (G71 / G70) ─────────────

/** 형상 블록 N(ns) ~ N(nf) 의 인덱스. 사이클 블록 다음에서 먼저 찾고, 없으면 처음부터 */
function shapeRange(v: BlockView, cyc: CycleCtx, em: LatheEmitter, code: string): [number, number] | undefined {
  const p = v.get('P');
  const q = v.get('Q');
  if (!p || !q) return undefined; // 문법 검사(E-CHK-608)가 보고한다
  const here = cyc.indexOf(v.block);
  const find = (n: number): number => {
    const after = cyc.blocks.findIndex((b, i) => i > here && b.blockNumber === n);
    return after >= 0 ? after : cyc.blocks.findIndex((b) => b.blockNumber === n);
  };
  const ns = find(p.value);
  const nf = find(q.value);
  if (ns < 0) em.report(InterpCode.CycleBlockNotFound, { code, n: p.value });
  else if (nf < 0) em.report(InterpCode.CycleBlockNotFound, { code, n: q.value });
  if (ns < 0 || nf < 0 || nf < ns) return undefined;
  return [ns, nf];
}

const ROUGH_ERROR: Record<RoughError, InterpCodeValue> = {
  empty: InterpCode.CycleShapeEmpty,
  notMonotone: InterpCode.CycleNotMonotone,
  inner: InterpCode.CycleInnerNotSupported,
  depth: InterpCode.CycleDepthMissing,
};

/**
 * G71 외경 황삭 (Type I). 두 줄 형식: G71 U(Δd) R(e) / G71 P Q U(Δu) W(Δw) F, 한 줄 형식: G71 P Q U W D(Δd) F.
 * 끝나면 형상 마지막 블록(nf) 다음 블록으로 간다.
 */
function runG71(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
  const units = s.units;
  const p = v.get('P');
  const u = v.get('U');
  if (!p) {
    // 두 줄 형식 첫 블록: U = 절입량(반경), R = 후퇴량
    if (u) s.rough.depth = lengthToMm(u, units);
    const r = v.get('R');
    if (r) s.rough.retract = lengthToMm(r, units);
    return { kind: 'next' };
  }
  const range = shapeRange(v, cyc, em, 'G71');
  if (!range) return { kind: 'next' };
  const [ns, nf] = range;
  const after: Flow = { kind: 'goto', index: nf + 1 };

  const d = v.get('D');
  const depth = d ? lengthToMm(d, units) : s.rough.depth;
  const retract = d ? DEFAULT_ROUGH_RETRACT_MM : s.rough.retract;
  if (depth === undefined) {
    em.report(InterpCode.CycleDepthMissing);
    return after;
  }
  const first = cyc.blocks[ns];
  if (first && (first.words.some((w) => w.letter === 'Z' || w.letter === 'W'))) {
    em.report(InterpCode.CycleTypeIINotSupported, { n: first.blockNumber ?? ns });
    return after;
  }

  const contour = extractContour(s, setup, cyc, ns, nf);
  const w = v.get('W');
  const start = { r: s.programmed.x, z: s.programmed.z };
  const res = roughTurnTypeI(start, contour, {
    depth,
    retract,
    allowR: u ? lengthToMm(u, units) / 2 : 0,
    allowZ: w ? lengthToMm(w, units) : 0,
  });
  if (res.error) {
    em.report(ROUGH_ERROR[res.error], { code: 'G71', ns: cyc.blocks[ns]?.blockNumber ?? ns, nf: cyc.blocks[nf]?.blockNumber ?? nf });
    return after;
  }
  for (const m of res.moves) {
    const to = vec(m.to.r, 0, m.to.z);
    if (m.kind === 'arc') em.arc(to, vec(m.center.r, 0, m.center.z), m.clockwise);
    else em.line(m.kind, to);
  }
  return after;
}

/** 형상 블록을 실행하지 않고 읽어 윤곽(A′ → B)을 얻는다. 첫 블록의 A → A′ 이동은 뺀다 */
function extractContour(s: LatheState, setup: LatheSetup, cyc: CycleCtx, ns: number, nf: number): ContourSeg[] {
  const zero = (): Vec3 => vec(0, 0, 0);
  const scratchSetup: LatheSetup = {
    ...setup,
    workOffsets: { G54: zero(), G55: zero(), G56: zero(), G57: zero(), G58: zero(), G59: zero() },
  };
  const scratch = cloneLatheState(s);
  scratch.toolOffset = zero();
  scratch.shift = zero();
  scratch.nose = { side: undefined, pending: undefined };
  scratch.machine = copy(scratch.programmed);
  const em = new LatheEmitter(scratchSetup, scratch);
  const sub: CycleCtx = { ...cyc, allowCycles: false };
  for (let i = ns; i <= nf; i++) {
    const b = cyc.blocks[i];
    if (b && b.words.length > 0) executeLatheBlock(scratch, scratchSetup, em, viewBlock(b), sub);
  }
  const motions = em.timeline.filter(isMotion);
  const out: ContourSeg[] = [];
  motions.slice(1).forEach((m) => {
    const from = { r: m.start.x, z: m.start.z };
    const to = { r: m.end.x, z: m.end.z };
    if (m.kind === 'arc') out.push({ kind: 'arc', from, to, center: { r: m.center.x, z: m.center.z }, clockwise: m.clockwise });
    else out.push({ kind: 'line', from, to });
  });
  return out;
}

/** G70 정삭: 형상 블록을 그대로 실행하고 (F·인선 R 보정 포함) 시작점으로 돌아간다 */
function runG70(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
  const range = shapeRange(v, cyc, em, 'G70');
  if (!range) return { kind: 'next' };
  const [ns, nf] = range;
  const start = copy(s.programmed);
  const here = em.source;
  const sub: CycleCtx = { ...cyc, allowCycles: false };
  for (let i = ns; i <= nf; i++) {
    const b = cyc.blocks[i];
    if (!b || b.words.length === 0) continue;
    em.source = { blockIndex: i, line: b.line, ...(b.blockNumber !== undefined && { blockNumber: b.blockNumber }) };
    executeLatheBlock(s, setup, em, viewBlock(b), sub);
  }
  em.source = here;
  em.line('rapid', start, compFor(s, em, start, false));
  return { kind: 'next' };
}
