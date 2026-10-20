import { describe, expect, it } from 'vitest';
import {
  alterWord,
  deleteWord,
  insertAfter,
  moveLine,
  moveWord,
  searchWord,
  toEditable,
  tokenizeLine,
  toText,
  type EditableProgram,
} from '../../../src/core/controller/programEdit';

const at = (p: EditableProgram, line: number, word: number): EditableProgram => ({ ...p, cursor: { line, word } });

describe('tokenizeLine', () => {
  it('주소+값, 주석, %, 블록 스킵을 워드로', () => {
    expect(tokenizeLine('N10 G00X10.5 Z-2. (FACE CUT) M08')).toEqual(['N10', 'G00', 'X10.5', 'Z-2.', '(FACE CUT)', 'M08']);
    expect(tokenizeLine('/N20 G01')).toEqual(['/', 'N20', 'G01']);
    expect(tokenizeLine('%')).toEqual(['%']);
  });
});

describe('커서 이동', () => {
  const p = toEditable('G00 X10.\nG01 Z-5.');
  it('워드 단위 + 줄 끝 EOB 자리', () => {
    let q = moveWord(p, 1);
    expect(q.cursor).toEqual({ line: 0, word: 1 });
    q = moveWord(moveWord(q, 1), 1);
    expect(q.cursor).toEqual({ line: 1, word: 0 });
    expect(moveWord(q, -1).cursor).toEqual({ line: 0, word: 2 });
  });
  it('줄 단위 (짧은 줄이면 그 줄 끝)', () => {
    expect(moveLine(at(toEditable('G00 X10. Z5.\nM30'), 0, 2), 1).cursor).toEqual({ line: 1, word: 1 });
  });
});

describe('INSERT / ALTER / DELETE', () => {
  it('INSERT: 커서 워드 뒤에, 커서는 넣은 워드로', () => {
    const q = insertAfter(at(toEditable('G00 X10.'), 0, 0), 'Y5.');
    expect(toText(q)).toBe('G00 Y5. X10.');
    expect(q.cursor).toEqual({ line: 0, word: 1 });
  });

  it('INSERT 에 EOB(;) 가 있으면 줄을 나눈다', () => {
    const q = insertAfter(at(toEditable('G00 X10.\nM30'), 0, 2), 'G01 Z-1. F0.1;');
    expect(toText(q)).toBe('G00 X10. G01 Z-1. F0.1\n\nM30');
    const r = insertAfter(at(toEditable('G00 X10.\nM30'), 0, 1), ';G01 Z-1.');
    expect(toText(r)).toBe('G00 X10.\nG01 Z-1.\nM30');
  });

  it('ALTER: 커서 워드를 바꾼다, 소문자는 대문자로', () => {
    expect(toText(alterWord(at(toEditable('G00 X10. Z5.'), 0, 1), 'x12.'))).toBe('G00 X12. Z5.');
    expect(toText(alterWord(at(toEditable('G00 X10.'), 0, 0), 'G01'))).toBe('G01 X10.');
  });

  it('DELETE: 워드를 지우고, EOB 위면 다음 줄을 잇는다', () => {
    expect(toText(deleteWord(at(toEditable('G00 X10. Z5.'), 0, 1)))).toBe('G00 Z5.');
    expect(toText(deleteWord(at(toEditable('G00 X10.\nZ5.'), 0, 2)))).toBe('G00 X10. Z5.');
  });

  it('찾기: 커서 뒤에서 같은 워드', () => {
    const p = toEditable('N10 G00\nN20 G01\nN30 G00');
    const first = searchWord(p, 'g00');
    expect(first?.cursor).toEqual({ line: 0, word: 1 });
    expect(first && searchWord(first, 'G00')?.cursor).toEqual({ line: 2, word: 1 });
    expect(searchWord(p, 'N99')).toBeUndefined();
  });
});
