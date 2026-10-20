/**
 * 문법 검사: 파서 결과의 블록을 모달 상태와 함께 차례로 검사한다.
 * 파서 진단과 검사 진단을 합쳐 줄/열 순서로 돌려준다.
 */

import type { Block, ParseResult } from '../gcode/ast';
import { parseProgram } from '../gcode/parser';
import { CheckCode, checkMessage, type CheckCodeValue, type MessageParams } from '../messages';
import type { Diagnostic } from '../types';
import type { Rule, RuleContext } from './context';
import { arcRules } from './rules/arc';
import { multipleMCodes, sameGroupConflict, unsupportedCodes } from './rules/codes';
import { cycleRules } from './rules/cycle';
import { missingDecimalPoint } from './rules/decimal';
import { dwellTime, feedAndSpindle, offsetNumbers, subprogramCall } from './rules/motion';
import { advancePosition, applyModal, initialState, unknownState, viewBlock } from './state';

const RULES: readonly Rule[] = [
  unsupportedCodes,
  sameGroupConflict,
  multipleMCodes,
  missingDecimalPoint,
  arcRules,
  cycleRules,
  feedAndSpindle,
  dwellTime,
  offsetNumbers,
  subprogramCall,
];

const PROGRAM_END_CODES: ReadonlySet<number> = new Set([2, 30, 99]);

export interface CheckResult {
  parse: ParseResult;
  /** 파서 + 문법 검사 진단 (줄, 열 순) */
  diagnostics: Diagnostic[];
}

export function checkProgram(source: string): CheckResult {
  const parse = parseProgram(source);
  const diagnostics = [...parse.diagnostics, ...checkBlocks(parse.blocks)];
  // 열이 없는 진단(블록 전체에 대한 것)은 그 줄의 마지막에 둔다
  const col = (d: Diagnostic): number => d.column ?? Number.MAX_SAFE_INTEGER;
  diagnostics.sort((a, b) => a.line - b.line || col(a) - col(b));
  return { parse, diagnostics };
}

export function checkBlocks(blocks: readonly Block[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  let state = initialState();
  let executedAny = false;
  let hasEnd = false;

  for (const block of blocks) {
    if (block.programNumber !== undefined && executedAny) {
      // 같은 파일 안의 다음 프로그램(서브프로그램): 호출한 쪽 상태를 알 수 없다
      state = unknownState();
    }
    if (block.words.length === 0) continue;
    executedAny = true;

    const view = viewBlock(block);
    const prev = state;
    const next = applyModal(prev, view);
    const report = (code: CheckCodeValue, column: number | undefined, params: MessageParams = {}): void => {
      out.push(makeDiagnostic(block, code, column, params));
    };
    const ctx: RuleContext = { view, prev, next, report };
    for (const rule of RULES) rule(ctx);

    advancePosition(prev, next, view);
    state = next;
    if (view.mWords.some((w) => PROGRAM_END_CODES.has(w.value))) hasEnd = true;
  }

  const last = blocks.filter((b) => !b.isTapeMarker).at(-1);
  if (last && !hasEnd) out.push(makeDiagnostic(last, CheckCode.ProgramEndMissing, undefined, {}));
  return out;
}

function makeDiagnostic(
  block: Block,
  code: CheckCodeValue,
  column: number | undefined,
  params: MessageParams,
): Diagnostic {
  const d: Diagnostic = { code, line: block.line, ...checkMessage(code, params) };
  if (column !== undefined) d.column = column;
  if (block.blockNumber !== undefined) d.blockNumber = block.blockNumber;
  return d;
}
