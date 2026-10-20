/**
 * 선반 문법 검사 (Fanuc 0i-T 계열 호환, G 코드 체계 A). 머시닝센터 검사와 같은 진단 형식·코드 체계를 쓴다.
 * X/U 는 직경값, I 는 반경 증분, K 는 Z 증분이다.
 */

import type { CheckResult } from '../check';
import { ARC_RADIUS_TOLERANCE_MM, LENGTH_EPSILON } from '../constants';
import type { Block, Word } from '../gcode/ast';
import { formatCode } from '../gcode/codes';
import { parseProgram } from '../gcode/parser';
import { lengthInProgramUnits, lengthToMm, type Units } from '../gcode/units';
import { viewBlock, type BlockView } from '../gcode/view';
import { CheckCode, checkMessage, type CheckCodeValue, type MessageParams } from '../messages';
import type { Diagnostic } from '../types';
import {
  LATHE_ADDRESSES,
  LATHE_CYCLE_G,
  LATHE_LENGTH_ADDRESSES,
  LATHE_M_CODES,
  LATHE_PLANNED_G,
  latheGroup,
  LatheGroup,
  splitT,
} from './codes';

interface LState {
  units: Units;
  motion: number | undefined;
  feed: 'set' | 'unset' | 'unknown';
  spindle: 'on' | 'off' | 'unknown';
  maxRpmSet: boolean;
  toolSelected: boolean | undefined;
  /** 반경 r, Z (프로그램 좌표) */
  r: number | undefined;
  z: number | undefined;
  feedWarned: boolean;
  spindleWarned: boolean;
  toolWarned: boolean;
  /** G71/G72 두 줄 형식 첫 블록으로 절입량이 정해졌는지 */
  roughDepthSet: boolean;
  /** G96 주속 일정 제어 중인지 */
  css: boolean;
  /** G73 두 줄 형식 첫 블록으로 반복 횟수가 정해졌는지 */
  patternCountSet: boolean;
  /** G96 중 G32 경고를 이미 냈는지 (G96 을 다시 지령하면 초기화) */
  threadCssWarned: boolean;
}

const initial = (): LState => ({
  units: 'mm',
  motion: 0,
  feed: 'unset',
  spindle: 'off',
  maxRpmSet: false,
  toolSelected: false,
  r: undefined,
  z: undefined,
  feedWarned: false,
  spindleWarned: false,
  toolWarned: false,
  roughDepthSet: false,
  css: false,
  threadCssWarned: false,
  patternCountSet: false,
});

const unknown = (): LState => ({ ...initial(), motion: undefined, feed: 'unknown', spindle: 'unknown', maxRpmSet: true, toolSelected: undefined });

const PROGRAM_END_CODES: ReadonlySet<number> = new Set([2, 30, 99]);
const CUTTING: ReadonlySet<number> = new Set([1, 2, 3, 32]);
const DISPLAY_DIGITS = 3;
const fmt = (v: number): string => v.toFixed(DISPLAY_DIGITS);

export function checkLatheProgram(source: string): CheckResult {
  const parse = parseProgram(source);
  const diagnostics = [...parse.diagnostics, ...checkLatheBlocks(parse.blocks)];
  const col = (d: Diagnostic): number => d.column ?? Number.MAX_SAFE_INTEGER;
  diagnostics.sort((a, b) => a.line - b.line || col(a) - col(b));
  return { parse, diagnostics };
}

export function checkLatheBlocks(blocks: readonly Block[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  let s = initial();
  let executedAny = false;
  let hasEnd = false;
  const byNumber = new Map<number, Block>();
  for (const b of blocks) if (b.blockNumber !== undefined && !byNumber.has(b.blockNumber)) byNumber.set(b.blockNumber, b);

  for (const block of blocks) {
    if (block.programNumber !== undefined && executedAny) s = unknown();
    if (block.words.length === 0) continue;
    executedAny = true;
    const v = viewBlock(block);
    const report = (code: CheckCodeValue, column: number | undefined, params: MessageParams = {}): void => {
      const d: Diagnostic = { code, line: block.line, ...checkMessage(code, params) };
      if (column !== undefined) d.column = column;
      if (block.blockNumber !== undefined) d.blockNumber = block.blockNumber;
      out.push(d);
    };

    codesRule(v, report);
    decimalRule(v, s, report);
    const prev = { ...s };
    applyModal(s, v, report);
    if (v.gWords.some((w) => LATHE_CYCLE_G.has(w.value))) {
      // 복합 반복 사이클: U·W·R·D 는 이동이 아니라 사이클 값이므로 위치·원호·이송 검사를 하지 않는다
      cycleRule(v, s, byNumber, report);
    } else {
      arcRule(v, prev, s, report);
      motionRule(v, s, report);
      advance(v, prev, s);
    }
    if (v.mWords.some((w) => PROGRAM_END_CODES.has(w.value))) hasEnd = true;
  }

  const last = blocks.filter((b) => !b.isTapeMarker).at(-1);
  if (last && !hasEnd) {
    const d: Diagnostic = { code: CheckCode.ProgramEndMissing, line: last.line, ...checkMessage(CheckCode.ProgramEndMissing) };
    if (last.blockNumber !== undefined) d.blockNumber = last.blockNumber;
    out.push(d);
  }
  return out;
}

type Report = (code: CheckCodeValue, column: number | undefined, params?: MessageParams) => void;

function codesRule(v: BlockView, report: Report): void {
  const firstByGroup = new Map<number, Word>();
  for (const w of v.block.words) {
    if (!LATHE_ADDRESSES.has(w.letter)) {
      report(CheckCode.LatheUnsupportedAddress, w.column, { letter: w.letter });
    } else if (w.letter === 'G') {
      const code = formatCode('G', w.value);
      const group = latheGroup(w.value);
      if (w.value === 17 || w.value === 19) report(CheckCode.LatheWrongPlane, w.column, { code });
      else if (LATHE_PLANNED_G.has(w.value)) report(CheckCode.LathePlannedCode, w.column, { code });
      else if (group === undefined) report(CheckCode.UnsupportedGCode, w.column, { code });
      else if (group !== LatheGroup.NonModal) {
        const first = firstByGroup.get(group);
        if (first) report(CheckCode.SameGroupConflict, w.column, { first: formatCode('G', first.value), second: code });
        else firstByGroup.set(group, w);
      }
    } else if (w.letter === 'M' && !LATHE_M_CODES.has(w.value)) {
      report(CheckCode.UnsupportedMCode, w.column, { code: formatCode('M', w.value) });
    }
  }
  const second = v.mWords[1];
  if (second) report(CheckCode.MultipleMCodes, second.column);
  for (const [abs, inc] of [
    ['X', 'U'],
    ['Z', 'W'],
  ] as const) {
    const w = v.get(inc);
    if (v.get(abs) && w) report(CheckCode.LatheAbsIncSameAxis, w.column, { abs, inc });
  }
}

function decimalRule(v: BlockView, s: LState, report: Report): void {
  const dwell = v.hasG(4);
  // G75/G76 한 줄 형식의 I·K 는 소수점 없이(0.001mm 단위) 쓰는 값이다
  const threadOrGroove = v.hasG(75) || v.hasG(76);
  // G73 첫 블록의 R 은 길이가 아니라 반복 횟수다
  const patternCount = v.hasG(73) && !v.get('P');
  const units = v.hasG(20) ? 'inch' : v.hasG(21) ? 'mm' : s.units;
  for (const w of v.block.words) {
    if (!LATHE_LENGTH_ADDRESSES.has(w.letter) || w.hasDecimalPoint || w.value === 0) continue;
    if (dwell && (w.letter === 'U' || w.letter === 'X')) continue;
    if (threadOrGroove && (w.letter === 'I' || w.letter === 'K')) continue;
    if (patternCount && w.letter === 'R') continue;
    const label = units === 'inch' ? 'inch' : 'mm';
    report(CheckCode.MissingDecimalPoint, w.column, {
      letter: w.letter,
      raw: w.raw,
      interpreted: `${lengthInProgramUnits(w, units).toFixed(units === 'inch' ? 4 : 3)}${label}`,
      intended: `${w.value}${label}`,
    });
  }
}

function applyModal(s: LState, v: BlockView, report: Report): void {
  for (const w of v.gWords) {
    const g = w.value;
    const group = latheGroup(g);
    if (group === LatheGroup.Motion) s.motion = g;
    else if (group === LatheGroup.Units) s.units = g === 20 ? 'inch' : 'mm';
    else if (group === LatheGroup.SurfaceSpeed) {
      s.css = g === 96;
      s.threadCssWarned = false;
      if (g === 96 && !s.maxRpmSet) report(CheckCode.LatheCssWithoutLimit, w.column);
    } else if (group === LatheGroup.WorkCoord) {
      s.r = undefined;
      s.z = undefined;
    }
  }
  if (v.hasG(50) && v.get('S')) s.maxRpmSet = true;
  for (const w of v.mWords) {
    if (w.value === 3 || w.value === 4) s.spindle = 'on';
    else if (w.value === 5) s.spindle = 'off';
  }
  if (s.spindle === 'on') s.spindleWarned = false;
  const f = v.get('F');
  if (f) {
    s.feed = f.value > 0 ? 'set' : 'unset';
    s.feedWarned = false;
  }
  const t = v.get('T');
  if (t) {
    s.toolSelected = true;
    const { hasOffset, tool } = splitT(t);
    if (!hasOffset && tool !== 0) report(CheckCode.LatheToolWithoutOffset, t.column, { raw: t.raw });
  }
}

function motionRule(v: BlockView, s: LState, report: Report): void {
  if (v.hasG(4)) {
    const g04 = v.gWords.find((w) => w.value === 4);
    if (g04 && !v.get('P') && !v.get('U') && !v.get('X')) report(CheckCode.DwellTimeMissing, g04.column);
    return;
  }
  const m98 = v.mWords.find((w) => w.value === 98);
  if (m98 && !v.get('P')) report(CheckCode.SubprogramNumberMissing, m98.column);
  if (v.hasG(28) || v.hasG(50)) return;
  const moves = ['X', 'Z', 'U', 'W'].some((l) => v.get(l) !== undefined);
  if (!moves || s.motion === undefined || !CUTTING.has(s.motion)) return;
  const code = formatCode('G', s.motion);
  const col = v.block.words[0]?.column;
  if (s.feed === 'unset' && !s.feedWarned) {
    report(CheckCode.FeedMissing, v.get('F')?.column ?? col, { code });
    s.feedWarned = true;
  }
  if (s.spindle === 'off' && !s.spindleWarned) {
    report(CheckCode.SpindleStoppedCutting, col, { code });
    s.spindleWarned = true;
  }
  if (s.toolSelected === false && !s.toolWarned) {
    report(CheckCode.LatheNoToolSelected, col, { code });
    s.toolWarned = true;
  }
  if (s.motion === 32 && s.css && !s.threadCssWarned) {
    report(CheckCode.ThreadWithCss, v.gWords.find((w) => w.value === 32)?.column ?? col);
    s.threadCssWarned = true;
  }
}

/** 블록 끝점 (반경 r, z). 모르면 undefined */
function endpoint(v: BlockView, prev: LState, units: Units): { r: number | undefined; z: number | undefined } {
  const x = v.get('X');
  const u = v.get('U');
  const z = v.get('Z');
  const w = v.get('W');
  let r = prev.r;
  let zz = prev.z;
  if (x) r = lengthToMm(x, units) / 2;
  else if (u) r = r === undefined ? undefined : r + lengthToMm(u, units) / 2;
  if (z) zz = lengthToMm(z, units);
  else if (w) zz = zz === undefined ? undefined : zz + lengthToMm(w, units);
  return { r, z: zz };
}

function arcRule(v: BlockView, prev: LState, s: LState, report: Report): void {
  if (s.motion !== 2 && s.motion !== 3) return;
  if (!['X', 'Z', 'U', 'W', 'I', 'K', 'R'].some((l) => v.get(l) !== undefined)) return;
  const motionWord = v.gWords.find((w) => w.value === s.motion);
  const anchor = motionWord?.column ?? v.block.words[0]?.column;
  const code = formatCode('G', s.motion);
  const centers = 'I, K';
  const plane = 'G18(ZX)';
  const jw = v.get('J');
  if (jw) report(CheckCode.ArcCenterWrongPlane, jw.column, { plane, letter: 'J', centers });

  const rWord = v.get('R');
  const iWord = v.get('I');
  const kWord = v.get('K');
  if (!rWord && !iWord && !kWord) return report(CheckCode.ArcCenterMissing, anchor, { code, centers, plane });
  if (rWord && (iWord || kWord)) report(CheckCode.ArcBothRAndCenter, rWord.column, { centers });

  const end = endpoint(v, prev, s.units);
  if (prev.r === undefined || prev.z === undefined || end.r === undefined || end.z === undefined) return;
  const units = s.units;
  if (rWord) {
    const r = lengthToMm(rWord, units);
    const chord = Math.hypot(end.r - prev.r, end.z - prev.z);
    if (Math.abs(r) < LENGTH_EPSILON) report(CheckCode.ArcRadiusZero, rWord.column, { centers });
    else if (chord < LENGTH_EPSILON) report(CheckCode.ArcFullCircleWithR, rWord.column, { centers });
    else if (chord > 2 * Math.abs(r) + ARC_RADIUS_TOLERANCE_MM) {
      report(CheckCode.ArcRadiusTooSmall, rWord.column, { radius: rWord.raw, chord: fmt(chord), half: fmt(chord / 2) });
    }
    return;
  }
  const ci = iWord ? lengthToMm(iWord, units) : 0; // I 는 반경 증분
  const ck = kWord ? lengthToMm(kWord, units) : 0;
  const startRadius = Math.hypot(ci, ck);
  const endRadius = Math.hypot(end.r - (prev.r + ci), end.z - (prev.z + ck));
  if (startRadius < LENGTH_EPSILON) report(CheckCode.ArcRadiusZero, anchor, { centers });
  else if (Math.abs(startRadius - endRadius) > ARC_RADIUS_TOLERANCE_MM) {
    report(CheckCode.ArcRadiusMismatch, anchor, { startRadius: fmt(startRadius), endRadius: fmt(endRadius), centers });
  }
}

function advance(v: BlockView, prev: LState, s: LState): void {
  if (v.hasM(98)) {
    Object.assign(s, { ...unknown(), units: s.units });
    return;
  }
  if (v.hasG(4)) return;
  if (v.hasG(28)) {
    if (v.get('U') || v.get('X')) s.r = undefined;
    if (v.get('W') || v.get('Z')) s.z = undefined;
    return;
  }
  const end = endpoint(v, prev, s.units);
  s.r = end.r;
  s.z = end.z;
}

/** 미터 나사(60°) 나사산 높이(반경) ≈ 0.6134 × 피치 */
const METRIC_THREAD_HEIGHT_RATIO = 0.6134;
/** 이 비율 이상 다르면 경고 */
const THREAD_HEIGHT_TOLERANCE = 0.25;

/** G76 / G75 블록 검사 */
function threadGrooveRule(v: BlockView, s: LState, g: Word, report: Report): void {
  const code = formatCode('G', g.value);
  const hasEnd = ['X', 'U', 'Z', 'W'].some((l) => v.get(l) !== undefined);
  if (!hasEnd) return; // 두 줄 형식 첫 블록
  const need = (ok: boolean, what: string, example: string): void => {
    if (!ok) report(CheckCode.CycleValueMissing, g.column, { code, what, example });
  };
  need(v.get('X') !== undefined || v.get('U') !== undefined, '끝점 X(U)', `예: ${code} X27.96 Z-20. ...`);
  if (g.value === 75) return;

  const oneLine = v.get('K') !== undefined || v.get('D') !== undefined;
  need(v.get('Z') !== undefined || v.get('W') !== undefined, '나사 끝 Z(W)', '예: G76 X27.96 Z-20. P920 Q350 F1.5');
  const f = v.get('F');
  need(f !== undefined, '리드 F', '예: F1.5 (피치 1.5 의 1줄 나사)');
  const k = oneLine ? v.get('K') : v.get('P');
  need(k !== undefined, oneLine ? '나사산 높이 K' : '나사산 높이 P', oneLine ? '예: K920 (0.92mm)' : '예: P920 (0.92mm, 소수점 없이)');
  need((oneLine ? v.get('D') : v.get('Q')) !== undefined, oneLine ? '첫 절입량 D' : '첫 절입량 Q', oneLine ? '예: D350' : '예: Q350 (0.35mm)');
  if (s.css) report(CheckCode.ThreadWithCss, g.column);

  // 60° 미터 나사의 높이 확인 (한 줄 형식은 A 로 각도를 줄 수 있다)
  const angle = oneLine ? (v.get('A')?.value ?? 60) : 60;
  if (k && f && angle === 60) {
    const height = lengthToMm(k, s.units);
    const lead = f.value;
    const expected = METRIC_THREAD_HEIGHT_RATIO * lead;
    if (expected > 0 && Math.abs(height - expected) > THREAD_HEIGHT_TOLERANCE * expected) {
      report(CheckCode.ThreadHeightOdd, k.column, {
        height: height.toFixed(DISPLAY_DIGITS),
        lead: lead.toString(),
        expected: expected.toFixed(DISPLAY_DIGITS),
      });
    }
  }
}

const ROUGH_FIRST: Readonly<Record<number, { letter: 'U' | 'W'; firstBlock: string }>> = {
  71: { letter: 'U', firstBlock: 'G71 U2. R0.5' },
  72: { letter: 'W', firstBlock: 'G72 W2. R0.5' },
};

/** G71 / G72 / G73 / G70 블록 구조 검사 (두 줄·한 줄 형식), G76 / G75 는 threadGrooveRule */
function cycleRule(v: BlockView, s: LState, byNumber: ReadonlyMap<number, Block>, report: Report): void {
  const g = v.gWords.find((w) => LATHE_CYCLE_G.has(w.value));
  if (!g) return;
  if (g.value === 75 || g.value === 76) return threadGrooveRule(v, s, g, report);
  const code = formatCode('G', g.value);
  const p = v.get('P');
  const q = v.get('Q');
  const rough = ROUGH_FIRST[g.value];
  const depthParams = rough && { code, letter: rough.letter, firstBlock: rough.firstBlock };
  if (g.value === 73 && !p && !q) {
    // 두 줄 형식 첫 블록 (U·W = 첫 회 도피량, R = 반복 횟수)
    if (v.get('R')) s.patternCountSet = true;
    else report(CheckCode.PatternCountMissing, g.column);
    return;
  }
  if (rough && !p && !q) {
    // 두 줄 형식 첫 블록 (U(G71)·W(G72) = 절입량, R = 후퇴량)
    if (v.get(rough.letter)) s.roughDepthSet = true;
    else report(CheckCode.CycleRoughDepthMissing, g.column, depthParams);
    return;
  }
  if (!p || !q) {
    report(CheckCode.CycleShapeRangeMissing, g.column, { code });
    return;
  }
  if (rough && !v.get('D') && !s.roughDepthSet) report(CheckCode.CycleRoughDepthMissing, g.column, depthParams);
  if (g.value === 73 && !v.get('D') && !s.patternCountSet) report(CheckCode.PatternCountMissing, g.column);
  for (const [letter, w] of [
    ['P', p],
    ['Q', q],
  ] as const) {
    if (!byNumber.has(w.value)) report(CheckCode.CycleShapeBlockMissing, w.column, { code, letter, n: w.value });
  }
  const first = byNumber.get(p.value);
  if (first && !first.words.some((w) => w.letter === 'G' && (w.value === 0 || w.value === 1))) {
    report(CheckCode.CycleShapeFirstMotion, p.column, { n: p.value });
  }
}
