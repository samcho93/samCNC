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
import { LATHE_ADDRESSES, LATHE_LENGTH_ADDRESSES, LATHE_M_CODES, LATHE_PLANNED_G, latheGroup, LatheGroup, splitT } from './codes';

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
});

const unknown = (): LState => ({ ...initial(), motion: undefined, feed: 'unknown', spindle: 'unknown', maxRpmSet: true, toolSelected: undefined });

const PROGRAM_END_CODES: ReadonlySet<number> = new Set([2, 30, 99]);
const CUTTING: ReadonlySet<number> = new Set([1, 2, 3]);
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
    arcRule(v, prev, s, report);
    motionRule(v, s, report);
    advance(v, prev, s);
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
  const units = v.hasG(20) ? 'inch' : v.hasG(21) ? 'mm' : s.units;
  for (const w of v.block.words) {
    if (!LATHE_LENGTH_ADDRESSES.has(w.letter) || w.hasDecimalPoint || w.value === 0) continue;
    if (dwell && (w.letter === 'U' || w.letter === 'X')) continue;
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
    else if (group === LatheGroup.WorkCoord) {
      s.r = undefined;
      s.z = undefined;
    } else if (g === 96 && !s.maxRpmSet) report(CheckCode.LatheCssWithoutLimit, w.column);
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
