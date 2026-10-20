/**
 * 복합 반복 사이클 블록 실행: G71 외경 황삭, G72 단면 황삭, G70 정삭 (두 줄·한 줄 형식).
 *
 * G71 두 줄: G71 U(Δd) R(e)  /  G71 P(ns) Q(nf) U(Δu) W(Δw) F S T      한 줄: G71 P Q U W D(Δd) F S T
 * G72 두 줄: G72 W(Δd) R(e)  /  G72 P(ns) Q(nf) U(Δu) W(Δw) F S T      한 줄: G72 P Q U W D(Δd) F S T
 * G73 두 줄: G73 U(Δi) W(Δk) R(d)  /  G73 P(ns) Q(nf) U(Δu) W(Δw) F S T  한 줄: G73 P Q I(Δi) K(Δk) U W D(d) F S T
 * G72 는 G71 의 X·Z 를 맞바꾼 것이다: Z 방향으로 Δd 씩 들어가며 −X 방향으로 깎는다.
 * G73 의 Δi 는 반경값, d 는 반복 횟수(소수점 없이 R5, D5)다.
 */

import type { Block } from '../gcode/ast';
import { lengthToMm } from '../gcode/units';
import { viewBlock, type BlockView } from '../gcode/view';
import type { Flow } from '../interp/flow';
import { copy, vec } from '../interp/geom';
import { isMotion } from '../interp/types';
import { InterpCode, type InterpCodeValue } from '../messages';
import type { Vec3 } from '../types';
import { patternRepeat, roughTurnTypeI, type ContourSeg, type CycleMove, type RoughError, type RZ } from './cycles';
import { cloneLatheState, compFor, DEFAULT_ROUGH_RETRACT_MM, LatheEmitter, type LatheState } from './state';
import type { LatheSetup } from './types';

/** 복합 반복 사이클이 형상 블록을 찾고 실행하는 데 필요한 것 */
export interface CycleCtx {
  blocks: readonly Block[];
  indexOf(block: Block): number;
  /** 형상 블록 안에서 다시 사이클을 실행하지 않게 */
  allowCycles: boolean;
  /** 블록 하나 실행 (인터프리터의 블록 실행) */
  exec(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow;
}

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

/** 사이클별 차이: 첫 블록의 절입량 주소, Type I 형상 첫 블록에 올 수 없는 축, 안내 문구 */
const ROUGH_KIND = {
  71: {
    depthLetter: 'U',
    typeIIAxes: ['Z', 'W'],
    axis: 'Z(W)',
    only: 'X(U)',
    example: 'N10 G00 X20.',
    firstBlock: 'G71 U2. R0.5',
    shape: '형상을 따라갈 때 X 는 줄지 않고 Z 는 늘지 않게 하세요.',
    inner: '외경 황삭은 시작점 X 를 소재 지름보다 크게 하세요.',
  },
  72: {
    depthLetter: 'W',
    typeIIAxes: ['X', 'U'],
    axis: 'X(U)',
    only: 'Z(W)',
    example: 'N10 G00 Z-20.',
    firstBlock: 'G72 W2. R0.5',
    shape: '형상을 따라갈 때 X 는 늘지 않고 Z 는 줄지 않게 하세요 (바깥 뒤쪽에서 중심 앞쪽으로).',
    inner: '단면 황삭은 시작점 Z 를 소재 끝면보다 앞(+Z)에 두세요.',
  },
} as const;

/** G72 ↔ G71 좌표 맞바꾸기 (r ↔ z). 거울 대칭이라 원호 방향이 뒤집힌다 */
const swap = (p: RZ): RZ => ({ r: p.z, z: p.r });

function swapContour(contour: readonly ContourSeg[]): ContourSeg[] {
  return contour.map((s) =>
    s.kind === 'line'
      ? { kind: 'line', from: swap(s.from), to: swap(s.to) }
      : { kind: 'arc', from: swap(s.from), to: swap(s.to), center: swap(s.center), clockwise: !s.clockwise },
  );
}

function swapMove(m: CycleMove): CycleMove {
  return m.kind === 'arc' ? { kind: 'arc', to: swap(m.to), center: swap(m.center), clockwise: !m.clockwise } : { kind: m.kind, to: swap(m.to) };
}

/**
 * G71 / G72 황삭 (Type I). 끝나면 형상 마지막 블록(nf) 다음 블록으로 간다.
 */
export function runRough(g: 71 | 72, s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
  const kind = ROUGH_KIND[g];
  const code = `G${g}`;
  const units = s.units;
  const p = v.get('P');
  if (!p) {
    // 두 줄 형식 첫 블록: U(G71)·W(G72) = 절입량, R = 후퇴량
    const dw = v.get(kind.depthLetter);
    if (dw) s.rough.depth = lengthToMm(dw, units);
    const r = v.get('R');
    if (r) s.rough.retract = lengthToMm(r, units);
    return { kind: 'next' };
  }
  const range = shapeRange(v, cyc, em, code);
  if (!range) return { kind: 'next' };
  const [ns, nf] = range;
  const after: Flow = { kind: 'goto', index: nf + 1 };
  const blockNo = (i: number): number => cyc.blocks[i]?.blockNumber ?? i;

  const d = v.get('D');
  const depth = d ? lengthToMm(d, units) : s.rough.depth;
  const retract = d ? DEFAULT_ROUGH_RETRACT_MM : s.rough.retract;
  if (depth === undefined) {
    em.report(InterpCode.CycleDepthMissing, { code, firstBlock: kind.firstBlock });
    return after;
  }
  const first = cyc.blocks[ns];
  if (first?.words.some((w) => (kind.typeIIAxes as readonly string[]).includes(w.letter))) {
    em.report(InterpCode.CycleTypeIINotSupported, { code, n: blockNo(ns), axis: kind.axis, only: kind.only, example: kind.example });
    return after;
  }

  const contour = extractContour(s, setup, cyc, ns, nf);
  const u = v.get('U');
  const w = v.get('W');
  const allowR = u ? lengthToMm(u, units) / 2 : 0;
  const allowZ = w ? lengthToMm(w, units) : 0;
  const start = { r: s.programmed.x, z: s.programmed.z };
  const params = { depth, retract };
  const res =
    g === 71
      ? roughTurnTypeI(start, contour, { ...params, allowR, allowZ })
      : (() => {
          const r = roughTurnTypeI(swap(start), swapContour(contour), { ...params, allowR: allowZ, allowZ: allowR });
          return { ...r, moves: r.moves.map(swapMove) };
        })();
  if (res.error) {
    em.report(ROUGH_ERROR[res.error], { code, ns: blockNo(ns), nf: blockNo(nf), shape: kind.shape, inner: kind.inner, firstBlock: kind.firstBlock });
    return after;
  }
  emitMoves(em, res.moves);
  return after;
}

function emitMoves(em: LatheEmitter, moves: readonly CycleMove[]): void {
  for (const m of moves) {
    const to = vec(m.to.r, 0, m.to.z);
    if (m.kind === 'arc') em.arc(to, vec(m.center.r, 0, m.center.z), m.clockwise);
    else em.line(m.kind, to);
  }
}

/** G73 형상 반복 (두 줄·한 줄 형식). 끝나면 형상 마지막 블록(nf) 다음 블록으로 간다 */
export function runG73(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
  const units = s.units;
  const len = (letter: string): number | undefined => {
    const w = v.get(letter);
    return w ? lengthToMm(w, units) : undefined;
  };
  const p = v.get('P');
  if (!p) {
    // 두 줄 형식 첫 블록: U = X 도피량(반경), W = Z 도피량, R = 반복 횟수
    const u = len('U');
    const w = len('W');
    const r = v.get('R');
    if (u !== undefined) s.pattern.reliefR = u;
    if (w !== undefined) s.pattern.reliefZ = w;
    if (r) s.pattern.count = Math.round(r.value);
    return { kind: 'next' };
  }
  const range = shapeRange(v, cyc, em, 'G73');
  if (!range) return { kind: 'next' };
  const [ns, nf] = range;
  const after: Flow = { kind: 'goto', index: nf + 1 };
  const d = v.get('D');
  const count = d ? d.value : s.pattern.count;
  if (count === undefined || !(Math.round(count) >= 1)) {
    em.report(InterpCode.PatternCountMissing);
    return after;
  }
  const contour = extractContour(s, setup, cyc, ns, nf);
  const res = patternRepeat({ r: s.programmed.x, z: s.programmed.z }, contour, {
    reliefR: len('I') ?? s.pattern.reliefR,
    reliefZ: len('K') ?? s.pattern.reliefZ,
    count,
    allowR: (len('U') ?? 0) / 2,
    allowZ: len('W') ?? 0,
  });
  if (res.error === 'empty') {
    em.report(InterpCode.CycleShapeEmpty, { code: 'G73', ns: cyc.blocks[ns]?.blockNumber ?? ns, nf: cyc.blocks[nf]?.blockNumber ?? nf });
  } else if (res.error) em.report(InterpCode.PatternCountMissing);
  else emitMoves(em, res.moves);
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
    if (b && b.words.length > 0) cyc.exec(scratch, scratchSetup, em, viewBlock(b), sub);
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
export function runG70(s: LatheState, setup: LatheSetup, em: LatheEmitter, v: BlockView, cyc: CycleCtx): Flow {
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
    cyc.exec(s, setup, em, viewBlock(b), sub);
  }
  em.source = here;
  em.line('rapid', start, compFor(s, em, start, false));
  return { kind: 'next' };
}
