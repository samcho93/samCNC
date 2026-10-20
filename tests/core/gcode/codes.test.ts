import { describe, expect, it } from 'vitest';
import { formatCode, getModalGroup, isSupportedGCode, isSupportedMCode, ModalGroup } from '../../../src/core/gcode/codes';

describe('G 코드 모달 그룹', () => {
  it('같은 그룹의 코드를 분류한다', () => {
    expect([0, 1, 2, 3].map(getModalGroup)).toEqual(Array(4).fill(ModalGroup.Motion));
    expect(getModalGroup(54)).toBe(ModalGroup.WorkCoord);
    expect(getModalGroup(81)).toBe(ModalGroup.CannedCycle);
    expect(getModalGroup(4)).toBe(ModalGroup.NonModal);
  });

  it('지원하지 않는 코드는 미지원으로 판정한다', () => {
    expect(isSupportedGCode(54.1)).toBe(false);
    expect(isSupportedGCode(65)).toBe(false);
    expect(isSupportedMCode(19)).toBe(false);
    expect(isSupportedMCode(30)).toBe(true);
  });

  it('코드를 두 자리로 표기한다', () => {
    expect(formatCode('G', 1)).toBe('G01');
    expect(formatCode('G', 54.1)).toBe('G54.1');
    expect(formatCode('M', 30)).toBe('M30');
  });
});
