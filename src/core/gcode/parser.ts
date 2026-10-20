/**
 * G-code 파서: NC 텍스트 → 블록/워드 AST.
 *
 * - 한 줄 = 한 블록이 기본이며, EOB ';' 가 나오면 같은 줄에서 새 블록을 시작한다.
 * - 주석 '( )' 은 한 줄 안에서만 유효하다.
 * - 오류가 있어도 멈추지 않는다. 잘못된 워드만 버리고 계속 읽어 모든 진단을 한 번에 돌려준다.
 * - 모달 상태(현재 G 코드 등)는 여기서 다루지 않는다. 인터프리터 책임이다.
 *   G 코드의 모달 그룹 분류는 codes.ts 참고.
 */

import { MAX_BLOCK_NUMBER, MAX_PROGRAM_NUMBER } from '../constants';
import { SyntaxCode, syntaxMessage, type SyntaxCodeValue } from '../messages';
import type { Diagnostic } from '../types';
import type { Block, ParseResult, Word } from './ast';

/** 소수점을 허용하지 않는 주소 (Fanuc 0i 계열 호환) */
const INTEGER_ADDRESSES: ReadonlySet<string> = new Set(['N', 'O', 'M', 'T', 'H', 'D', 'L', 'P', 'S']);

/** 한 블록에 여러 번 쓸 수 있는 주소. M 중복 여부는 문법 검사 단계에서 판단한다. */
const REPEATABLE_ADDRESSES: ReadonlySet<string> = new Set(['G', 'M']);

/** 사용자 매크로 문법에서 쓰는 문자 (미지원) */
const MACRO_CHARS: ReadonlySet<string> = new Set(['#', '[', ']', '=']);

const isLetter = (ch: string): boolean => /^[A-Za-z]$/.test(ch);
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isSpace = (ch: string): boolean => ch === ' ' || ch === '\t';
const isNumberStart = (ch: string): boolean => isDigit(ch) || ch === '.' || ch === '+' || ch === '-';

interface BlockBuilder {
  block: Block;
  /** 블록 원문 시작 인덱스 (줄 안) */
  start: number;
  diagnostics: Diagnostic[];
  seen: Set<string>;
  warnedProgramNumber: boolean;
}

interface NumberToken {
  raw: string;
  end: number;
  digits: number;
  dots: number;
}

/** pos 부터 [부호][숫자/소수점...] 을 읽는다. 공백은 건너뛰지 않는다. */
function readNumber(line: string, pos: number): NumberToken {
  let i = pos;
  let raw = '';
  const sign = line[i];
  if (sign === '+' || sign === '-') {
    raw += sign;
    i++;
  }
  let digits = 0;
  let dots = 0;
  for (; i < line.length; i++) {
    const ch = line[i] ?? '';
    if (isDigit(ch)) digits++;
    else if (ch === '.') dots++;
    else break;
    raw += ch;
  }
  return { raw, end: i, digits, dots };
}

function skipSpaces(line: string, pos: number): number {
  let i = pos;
  while (i < line.length && isSpace(line[i] ?? '')) i++;
  return i;
}

/** 다음 ';' (주석 밖) 또는 줄 끝 위치 */
function findBlockEnd(line: string, pos: number): number {
  let i = pos;
  let inComment = false;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '(') inComment = true;
    else if (ch === ')') inComment = false;
    else if (ch === ';' && !inComment) break;
  }
  return i;
}

export function parseProgram(source: string): ParseResult {
  const blocks: Block[] = [];
  const diagnostics: Diagnostic[] = [];
  const lines = source.split(/\r?\n/);

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    let builder = newBuilder(lineNo, 0);

    const finish = (end: number): void => {
      const { block } = builder;
      block.text = line.slice(builder.start, end).trim();
      for (const d of builder.diagnostics) {
        if (block.blockNumber !== undefined) d.blockNumber = block.blockNumber;
        diagnostics.push(d);
      }
      if (block.text.length > 0) blocks.push(block);
    };

    const report = (code: SyntaxCodeValue, column: number, params: Record<string, string | number> = {}): void => {
      builder.diagnostics.push({ code, line: lineNo, column, ...syntaxMessage(code, params) });
    };

    const hasContent = (): boolean => {
      const { block } = builder;
      return (
        block.words.length > 0 ||
        block.blockNumber !== undefined ||
        block.programNumber !== undefined ||
        block.isTapeMarker
      );
    };

    const addWord = (word: Word): void => {
      const { block, seen } = builder;
      const col = word.column;

      if (INTEGER_ADDRESSES.has(word.letter) && word.hasDecimalPoint) {
        report(SyntaxCode.NonIntegerNumber, col, { letter: word.letter, raw: word.raw });
        return;
      }
      if (seen.has(word.letter) && !REPEATABLE_ADDRESSES.has(word.letter)) {
        report(SyntaxCode.DuplicateAddress, col, { letter: word.letter });
        return;
      }

      if (word.letter === 'N') {
        if (word.value < 1 || word.value > MAX_BLOCK_NUMBER) {
          report(SyntaxCode.BlockNumberOutOfRange, col, { raw: word.raw, max: MAX_BLOCK_NUMBER });
          return;
        }
        if (hasContent() && block.programNumber === undefined) report(SyntaxCode.BlockNumberNotFirst, col);
        warnIfAfterProgramNumber(col);
        seen.add('N');
        block.blockNumber = word.value;
        return;
      }

      if (word.letter === 'O') {
        if (word.value < 1 || word.value > MAX_PROGRAM_NUMBER) {
          report(SyntaxCode.ProgramNumberOutOfRange, col, { raw: word.raw, max: MAX_PROGRAM_NUMBER });
          return;
        }
        if (hasContent()) {
          report(SyntaxCode.ProgramNumberNotFirst, col);
          builder.warnedProgramNumber = true;
        }
        seen.add('O');
        block.programNumber = word.value;
        return;
      }

      warnIfAfterProgramNumber(col);
      seen.add(word.letter);
      block.words.push(word);
    };

    /** O 블록에 다른 워드가 함께 있으면 한 번만 경고 */
    const warnIfAfterProgramNumber = (col: number): void => {
      if (builder.block.programNumber !== undefined && !builder.warnedProgramNumber) {
        report(SyntaxCode.ProgramNumberNotFirst, col);
        builder.warnedProgramNumber = true;
      }
    };

    let i = 0;
    while (i < line.length) {
      const ch = line[i] ?? '';
      const col = i + 1;

      if (isSpace(ch)) {
        i++;
      } else if (ch === ';') {
        finish(i);
        i++;
        builder = newBuilder(lineNo, i);
      } else if (ch === '(') {
        const close = line.indexOf(')', i + 1);
        if (close < 0) {
          report(SyntaxCode.UnclosedComment, col);
          builder.block.comments.push(line.slice(i + 1).trim());
          i = line.length;
        } else {
          builder.block.comments.push(line.slice(i + 1, close).trim());
          i = close + 1;
        }
      } else if (ch === ')') {
        report(SyntaxCode.UnmatchedCloseParen, col);
        i++;
      } else if (ch === '%' && !hasContent()) {
        builder.block.isTapeMarker = true;
        i++;
      } else if (ch === '/' && !hasContent() && !builder.block.blockDelete) {
        builder.block.blockDelete = true;
        i++;
      } else if (MACRO_CHARS.has(ch)) {
        report(SyntaxCode.MacroNotSupported, col, { ch });
        i = findBlockEnd(line, i);
      } else if (isLetter(ch)) {
        i = readWord(line, i);
      } else if (isNumberStart(ch)) {
        const num = readNumber(line, i);
        report(SyntaxCode.NumberWithoutAddress, col, { raw: num.raw });
        i = Math.max(num.end, i + 1);
      } else {
        report(SyntaxCode.InvalidCharacter, col, { ch });
        i++;
      }
    }
    finish(line.length);

    /** 주소 문자 위치에서 워드를 읽고, 다음 읽을 위치를 돌려준다. */
    function readWord(text: string, pos: number): number {
      const letter = (text[pos] ?? '').toUpperCase();
      const col = pos + 1;
      const numPos = skipSpaces(text, pos + 1);
      const next = text[numPos] ?? '';

      if (MACRO_CHARS.has(next)) {
        report(SyntaxCode.MacroNotSupported, numPos + 1, { ch: next });
        return findBlockEnd(text, numPos);
      }
      if (next !== '' && !isNumberStart(next) && !isLetter(next) && !isSpace(next) && next !== ';' && next !== '(') {
        // 주소 뒤에 잘못된 문자: 그 문자 하나만 보고하고 뒤따르는 숫자는 이 워드의 값으로 보고 버린다.
        report(SyntaxCode.InvalidCharacter, numPos + 1, { ch: next });
        return readNumber(text, numPos + 1).end;
      }

      const num = readNumber(text, numPos);
      if (num.digits === 0) {
        report(SyntaxCode.MissingValue, col, { letter });
        return num.end;
      }
      if (num.dots > 1) {
        report(SyntaxCode.InvalidNumber, numPos + 1, { raw: num.raw });
        return num.end;
      }
      addWord({ letter, value: Number(num.raw), raw: num.raw, hasDecimalPoint: num.dots === 1, column: col });
      return num.end;
    }
  });

  return { blocks, diagnostics };
}

function newBuilder(line: number, start: number): BlockBuilder {
  return {
    block: { line, blockDelete: false, isTapeMarker: false, words: [], comments: [], text: '' },
    start,
    diagnostics: [],
    seen: new Set(),
    warnedProgramNumber: false,
  };
}
