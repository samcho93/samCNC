import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { SyntaxCode } from '../../../src/core/messages';
import squarePocket from '../../fixtures/mill/square-pocket.nc?raw';
import syntaxErrors from '../../fixtures/mill/syntax-errors.nc?raw';

const FIXTURES: Record<string, string> = {
  'square-pocket.nc': squarePocket,
  'syntax-errors.nc': syntaxErrors,
};
const fixture = (name: string): string => FIXTURES[name] ?? '';

const codes = (src: string): string[] => parseProgram(src).diagnostics.map((d) => d.code);

describe('parseProgram: 기본 구조', () => {
  it('워드를 주소/값으로 분해한다', () => {
    const { blocks, diagnostics } = parseProgram('G01 X-12.5 Y+3 Z.5 F100');
    expect(diagnostics).toEqual([]);
    const words = blocks[0]?.words ?? [];
    expect(words.map((w) => [w.letter, w.value])).toEqual([
      ['G', 1],
      ['X', -12.5],
      ['Y', 3],
      ['Z', 0.5],
      ['F', 100],
    ]);
    expect(words.map((w) => w.hasDecimalPoint)).toEqual([false, true, false, true, false]);
    expect(words.map((w) => w.column)).toEqual([1, 5, 12, 16, 20]);
  });

  it('줄 번호와 블록 번호 N을 기록하고 N은 words에서 제외한다', () => {
    const { blocks } = parseProgram('N10 G00 X0.\nN20 Y1.');
    expect(blocks.map((b) => [b.line, b.blockNumber])).toEqual([
      [1, 10],
      [2, 20],
    ]);
    expect(blocks[0]?.words.some((w) => w.letter === 'N')).toBe(false);
  });

  it('공백 없이 붙여 쓴 워드도 분해한다', () => {
    const { blocks, diagnostics } = parseProgram('N5G01X10.Y-2.F200');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.blockNumber).toBe(5);
    expect(blocks[0]?.words.map((w) => `${w.letter}${w.raw}`)).toEqual(['G01', 'X10.', 'Y-2.', 'F200']);
  });

  it('주소와 숫자 사이 공백을 허용하고 소문자를 대문자로 바꾼다', () => {
    const { blocks, diagnostics } = parseProgram('g01 x 10.');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.words.map((w) => [w.letter, w.value])).toEqual([
      ['G', 1],
      ['X', 10],
    ]);
  });

  it('빈 줄은 블록으로 만들지 않는다', () => {
    expect(parseProgram('G00 X0.\n\n   \nG01 X1.').blocks).toHaveLength(2);
  });

  it('CRLF 줄바꿈을 처리한다', () => {
    const { blocks } = parseProgram('G00 X0.\r\nG01 X1.\r\n');
    expect(blocks.map((b) => b.line)).toEqual([1, 2]);
    expect(blocks[0]?.text).toBe('G00 X0.');
  });

  it('EOB ; 로 블록을 끝내고 같은 줄의 뒷부분은 새 블록이 된다', () => {
    const { blocks } = parseProgram('G00 X0.;\nG01 X1.; Y2.;');
    expect(blocks.map((b) => [b.line, b.text])).toEqual([
      [1, 'G00 X0.'],
      [2, 'G01 X1.'],
      [2, 'Y2.'],
    ]);
  });

  it('한 블록에 G 코드 여러 개를 허용한다', () => {
    const { blocks, diagnostics } = parseProgram('G21 G90 G17 G40');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.words.map((w) => w.value)).toEqual([21, 90, 17, 40]);
  });

  it('G54.1 처럼 소수점 있는 G 코드를 읽는다', () => {
    expect(parseProgram('G54.1 P1').blocks[0]?.words[0]?.value).toBe(54.1);
  });
});

describe('parseProgram: 주석, 프로그램 번호, 특수 블록', () => {
  it('주석을 분리해 저장하고 워드에서 제외한다', () => {
    const { blocks, diagnostics } = parseProgram('T01 M06 (FLAT ENDMILL D10) (NOTE)');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.comments).toEqual(['FLAT ENDMILL D10', 'NOTE']);
    expect(blocks[0]?.words.map((w) => w.letter)).toEqual(['T', 'M']);
  });

  it('주석 안의 #, ;, 소문자 등은 검사하지 않는다', () => {
    expect(parseProgram('G00 X0. (depth #1; ok?)').diagnostics).toEqual([]);
  });

  it('주석만 있는 줄도 블록으로 남긴다', () => {
    const { blocks } = parseProgram('(ONLY COMMENT)');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.words).toEqual([]);
  });

  it('프로그램 번호 O를 읽는다', () => {
    const { blocks, diagnostics } = parseProgram('O1234 (MAIN)');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.programNumber).toBe(1234);
    expect(blocks[0]?.words).toEqual([]);
  });

  it('% 를 테이프 표시 블록으로 처리한다', () => {
    const { blocks } = parseProgram('%\nG00 X0.\n%');
    expect(blocks.map((b) => b.isTapeMarker)).toEqual([true, false, true]);
  });

  it('옵셔널 블록 스킵 / 를 인식한다', () => {
    const { blocks, diagnostics } = parseProgram('/N10 M01');
    expect(diagnostics).toEqual([]);
    expect(blocks[0]?.blockDelete).toBe(true);
    expect(blocks[0]?.blockNumber).toBe(10);
  });

  it('정상 샘플 프로그램은 진단 없이 파싱된다', () => {
    const { blocks, diagnostics } = parseProgram(fixture('square-pocket.nc'));
    expect(diagnostics).toEqual([]);
    expect(blocks).toHaveLength(18);
    expect(blocks[1]?.programNumber).toBe(1001);
    expect(blocks.at(-2)?.blockNumber).toBe(150);
  });
});

describe('parseProgram: 오류 코드별 진단', () => {
  it(`${SyntaxCode.UnclosedComment}: 닫히지 않은 주석`, () => {
    const { diagnostics } = parseProgram('G00 X0. (NOT CLOSED');
    expect(diagnostics).toMatchObject([{ code: SyntaxCode.UnclosedComment, line: 1, column: 9, severity: 'error' }]);
  });

  it(`${SyntaxCode.UnmatchedCloseParen}: 여는 괄호 없는 닫는 괄호`, () => {
    expect(codes('G00 X0.)')).toEqual([SyntaxCode.UnmatchedCloseParen]);
  });

  it(`${SyntaxCode.InvalidCharacter}: 허용되지 않는 문자`, () => {
    const { diagnostics } = parseProgram('G00 Z@5.');
    expect(diagnostics[0]).toMatchObject({ code: SyntaxCode.InvalidCharacter, column: 6 });
    expect(diagnostics[0]?.message).toContain('@');
  });

  it(`${SyntaxCode.MissingValue}: 주소 뒤 값 없음`, () => {
    expect(codes('G00 X Y10.')).toEqual([SyntaxCode.MissingValue]);
    expect(codes('G00 X-')).toEqual([SyntaxCode.MissingValue]);
    expect(codes('G00 X.')).toEqual([SyntaxCode.MissingValue]);
  });

  it(`${SyntaxCode.InvalidNumber}: 소수점 두 개`, () => {
    const { diagnostics, blocks } = parseProgram('X1.2.3 Y0.');
    expect(diagnostics.map((d) => d.code)).toEqual([SyntaxCode.InvalidNumber]);
    // 잘못된 워드는 버리고 나머지는 계속 읽는다
    expect(blocks[0]?.words.map((w) => w.letter)).toEqual(['Y']);
  });

  it(`${SyntaxCode.DuplicateAddress}: 같은 주소 중복`, () => {
    const { diagnostics } = parseProgram('N40 X10. X20.');
    expect(diagnostics).toMatchObject([{ code: SyntaxCode.DuplicateAddress, blockNumber: 40, column: 10 }]);
  });

  it(`${SyntaxCode.NumberWithoutAddress}: 주소 없는 숫자`, () => {
    expect(codes('G01 100 F100')).toEqual([SyntaxCode.NumberWithoutAddress]);
  });

  it(`${SyntaxCode.BlockNumberNotFirst}: N이 블록 맨 앞이 아님`, () => {
    const { diagnostics, blocks } = parseProgram('G00 N10 X0.');
    expect(diagnostics).toMatchObject([{ code: SyntaxCode.BlockNumberNotFirst, severity: 'warning' }]);
    expect(blocks[0]?.blockNumber).toBe(10);
  });

  it(`${SyntaxCode.MacroNotSupported}: 매크로 변수/연산식`, () => {
    expect(codes('G01 X#1')).toEqual([SyntaxCode.MacroNotSupported]);
    expect(codes('#1=10.')).toEqual([SyntaxCode.MacroNotSupported]);
    expect(codes('X[1+2]')).toEqual([SyntaxCode.MacroNotSupported]);
  });

  it(`${SyntaxCode.BlockNumberOutOfRange}: N 범위 초과`, () => {
    expect(codes('N123456 G00')).toEqual([SyntaxCode.BlockNumberOutOfRange]);
    expect(codes('N0 G00')).toEqual([SyntaxCode.BlockNumberOutOfRange]);
  });

  it(`${SyntaxCode.ProgramNumberOutOfRange}: O 범위 초과`, () => {
    expect(codes('O12345')).toEqual([SyntaxCode.ProgramNumberOutOfRange]);
  });

  it(`${SyntaxCode.ProgramNumberNotFirst}: O가 맨 앞이 아니거나 다른 워드와 함께 있음`, () => {
    expect(codes('G00 O1234')).toEqual([SyntaxCode.ProgramNumberNotFirst]);
    expect(codes('O1234 G00')).toEqual([SyntaxCode.ProgramNumberNotFirst]);
  });

  it(`${SyntaxCode.NonIntegerNumber}: 정수 주소에 소수`, () => {
    expect(codes('N10.5 G00')).toEqual([SyntaxCode.NonIntegerNumber]);
    expect(codes('M3.5')).toEqual([SyntaxCode.NonIntegerNumber]);
    expect(codes('T1.')).toEqual([SyntaxCode.NonIntegerNumber]);
  });

  it('오류가 있어도 멈추지 않고 모든 오류를 한 번에 보고한다', () => {
    const { diagnostics } = parseProgram(fixture('syntax-errors.nc'));
    expect(diagnostics.map((d) => [d.line, d.code])).toEqual([
      [1, SyntaxCode.UnclosedComment],
      [2, SyntaxCode.UnmatchedCloseParen],
      [3, SyntaxCode.MissingValue],
      [4, SyntaxCode.InvalidNumber],
      [5, SyntaxCode.DuplicateAddress],
      [6, SyntaxCode.NumberWithoutAddress],
      [7, SyntaxCode.MacroNotSupported],
      [8, SyntaxCode.InvalidCharacter],
    ]);
    expect(diagnostics.every((d) => d.message.length > 0)).toBe(true);
  });
});
