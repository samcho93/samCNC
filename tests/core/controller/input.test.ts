import { describe, expect, it } from 'vitest';
import { parseOffsetInput } from '../../../src/core/controller/input';

describe('parseOffsetInput', () => {
  const XYZ = ['X', 'Y', 'Z'];

  it('주소와 값을 읽는다 (소문자·공백 허용)', () => {
    expect(parseOffsetInput('X10.5', XYZ)).toEqual({ ok: true, letter: 'X', value: 10.5, hasDecimalPoint: true });
    expect(parseOffsetInput(' z -3. ', XYZ)).toMatchObject({ ok: true, letter: 'Z', value: -3 });
    expect(parseOffsetInput('Y.5', XYZ)).toMatchObject({ ok: true, value: 0.5 });
  });

  it('소수점이 없으면 0.001mm 단위 (프로그램과 같은 규칙)', () => {
    expect(parseOffsetInput('Z5', XYZ)).toMatchObject({ ok: true, value: 0.005, hasDecimalPoint: false });
  });

  it('잘못된 입력', () => {
    expect(parseOffsetInput('', XYZ)).toEqual({ ok: false, reason: 'empty' });
    expect(parseOffsetInput('X', XYZ)).toEqual({ ok: false, reason: 'format' });
    expect(parseOffsetInput('X1.2.3', XYZ)).toEqual({ ok: false, reason: 'format' });
    expect(parseOffsetInput('H10.', XYZ)).toEqual({ ok: false, reason: 'letter' });
  });
});
