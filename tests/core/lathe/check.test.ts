import { describe, expect, it } from 'vitest';
import { checkLatheProgram } from '../../../src/core/lathe/check';
import { CheckCode } from '../../../src/core/messages';

const PRE = 'G21 G18 G40 G99\nG50 S2000\nT0101\nG97 S1000 M03\nG00 X60. Z5.\n';
const prog = (body: string): string => `${PRE}${body}\nM30`;
const codes = (src: string): string[] => checkLatheProgram(src).diagnostics.map((d) => d.code);
const codesIn = (body: string): string[] => codes(prog(body));

describe('선반 문법 검사: 정상', () => {
  it('외경 단차 가공 예제는 진단이 없다', () => {
    const src = `%
O0001
G21 G18 G40 G99
G50 S2000
T0101
G96 S180 M03
G00 X52. Z2. M08
G01 Z0. F0.2
X-1.6
G00 X40. Z2.
G01 Z-30.
X50.
G02 X50. Z-40. R10.
G00 X100. Z100. M09
M05
M30
%`;
    expect(checkLatheProgram(src).diagnostics).toEqual([]);
  });

  it('U·W 증분 지령과 G28 U0. W0. 을 쓸 수 있다', () => {
    expect(codesIn('G01 U-10. W-5. F0.1\nG28 U0. W0.')).toEqual([]);
  });
});

describe('선반 문법 검사: 오류·경고', () => {
  it(`${CheckCode.LathePlannedCode}: 아직 실행하지 않는 선반 사이클`, () => {
    const d = checkLatheProgram(prog('G72 W2. R0.5')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.LathePlannedCode]);
    expect(d[0]?.message).toContain('G72');
  });

  it(`${CheckCode.LatheUnsupportedAddress}: Y 축은 선반에서 쓰지 않는다`, () => {
    expect(codesIn('G00 Y10.')).toEqual([CheckCode.LatheUnsupportedAddress]);
  });

  it(`${CheckCode.LatheAbsIncSameAxis}: X 와 U 를 한 블록에`, () => {
    expect(codesIn('G01 X40. U-2. F0.1')).toEqual([CheckCode.LatheAbsIncSameAxis]);
  });

  it(`${CheckCode.LatheCssWithoutLimit}: G50 S 없이 G96`, () => {
    const src = 'G21 G99\nT0101\nG96 S180 M03\nG00 X40. Z2.\nM30';
    expect(codes(src)).toEqual([CheckCode.LatheCssWithoutLimit]);
  });

  it(`${CheckCode.LatheToolWithoutOffset}: T01 처럼 보정 번호 없음`, () => {
    expect(codesIn('T03')).toEqual([CheckCode.LatheToolWithoutOffset]);
  });

  it(`${CheckCode.LatheNoToolSelected}: 공구 선택 없이 절삭`, () => {
    expect(codes('G99 G97 S800 M03\nG00 X40. Z2.\nG01 Z-10. F0.2\nM30')).toEqual([CheckCode.LatheNoToolSelected]);
  });

  it(`${CheckCode.LatheWrongPlane}: G17`, () => {
    expect(codesIn('G17')).toEqual([CheckCode.LatheWrongPlane]);
  });

  it('M06 은 선반에서 쓰지 않는다 (공구는 T 로 바로 선택)', () => {
    expect(codesIn('M06')).toEqual([CheckCode.UnsupportedMCode]);
  });

  it('소수점 누락: X100 → 0.100mm', () => {
    const d = checkLatheProgram(prog('G00 X100')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.MissingDecimalPoint]);
    expect(d[0]?.message).toContain('0.100mm');
  });

  it('F 없이 절삭, 주축 정지 절삭', () => {
    expect(codes('G99\nT0101\nG00 X40. Z2.\nG01 Z-10.\nM30')).toEqual([
      CheckCode.FeedMissing,
      CheckCode.SpindleStoppedCutting,
    ]);
  });
});

describe('선반 원호 검사 (X 직경, I 반경 증분)', () => {
  it('I, K 로 중심 지정: X40 Z-30 → X60 Z-40, 중심 Z-30 반경 10', () => {
    expect(codesIn('G00 X40. Z-30.\nG03 X60. Z-40. I0. K-10. F0.1')).toEqual([]);
  });

  it(`${CheckCode.ArcRadiusMismatch}: I 를 직경값으로 잘못 씀`, () => {
    expect(codesIn('G00 X40. Z-30.\nG03 X60. Z-40. I20. K0. F0.1')).toEqual([CheckCode.ArcRadiusMismatch]);
  });

  it(`${CheckCode.ArcRadiusTooSmall}: R 이 너무 작음`, () => {
    expect(codesIn('G00 X40. Z-30.\nG02 X60. Z-60. R5. F0.1')).toEqual([CheckCode.ArcRadiusTooSmall]);
  });

  it(`${CheckCode.ArcCenterMissing} 와 J 는 무시`, () => {
    expect(codesIn('G00 X40. Z-30.\nG02 X60. Z-40. F0.1')).toEqual([CheckCode.ArcCenterMissing]);
  });
});

describe('선반 문법 검사: G71 / G70', () => {
  const SHAPE = 'N10 G00 X20.\nN20 G01 Z-20.\nN30 X40.\nN40 Z-40.\nN50 X52.';
  const two = (g71: string): string => prog(`G00 X52. Z2.\n${g71}\n${SHAPE}\nG70 P10 Q50`);

  it('두 줄 형식·한 줄 형식 모두 진단이 없다 (U·W 를 이동으로 보지 않는다)', () => {
    expect(codes(two('G71 U2. R0.5\nG71 P10 Q50 U0.4 W0.1 F0.25'))).toEqual([]);
    expect(codes(two('G71 P10 Q50 U0.4 W0.1 D2000 F0.25'))).toEqual([]);
  });

  it(`${CheckCode.CycleShapeRangeMissing}: Q 없음`, () => {
    expect(codes(two('G71 U2. R0.5\nG71 P10 U0.4 W0.1 F0.25'))).toEqual([CheckCode.CycleShapeRangeMissing]);
  });

  it(`${CheckCode.CycleRoughDepthMissing}: 첫 블록도 D 도 없음`, () => {
    expect(codes(two('G71 P10 Q50 U0.4 W0.1 F0.25'))).toEqual([CheckCode.CycleRoughDepthMissing]);
  });

  it(`${CheckCode.CycleShapeBlockMissing}: Q 의 N 번호가 없음`, () => {
    expect(codes(two('G71 U2. R0.5\nG71 P10 Q60 U0.4 W0.1 F0.25'))).toEqual([CheckCode.CycleShapeBlockMissing]);
  });

  it(`${CheckCode.CycleShapeFirstMotion}: 형상 첫 블록에 G00/G01 없음`, () => {
    const src = two('G71 U2. R0.5\nG71 P10 Q50 U0.4 W0.1 F0.25').replace('N10 G00 X20.', 'N10 X20.');
    expect(codes(src)).toEqual([CheckCode.CycleShapeFirstMotion, CheckCode.CycleShapeFirstMotion]);
  });

  it('G71 U2 (소수점 없음) → 0.002mm 절입 경고', () => {
    expect(codes(two('G71 U2 R0.5\nG71 P10 Q50 U0.4 W0.1 F0.25'))).toEqual([CheckCode.MissingDecimalPoint]);
  });
});

describe('선반 문법 검사: G76 / G75', () => {
  const T = 'G21 G18 G40 G99\nT0909\nG97 S800 M03\nG00 X32. Z5.\n';
  const end = '\nG00 X100. Z100.\nM30';

  it('두 줄·한 줄 형식 나사, 홈 가공은 진단이 없다 (P·Q·K·D 는 소수점 없이)', () => {
    expect(codes(`${T}G76 P020060 Q50 R0.05\nG76 X27.96 Z-20. P920 Q350 F1.5${end}`)).toEqual([]);
    expect(codes(`${T}G76 X27.96 Z-20. K920 D350 F1.5 A60${end}`)).toEqual([]);
    expect(codes(`${T}G00 X32. Z-23.\nG75 R0.5\nG75 X26. Z-25. P1000 Q2000 F0.05${end}`)).toEqual([]);
    expect(codes(`${T}G00 X32. Z-23.\nG75 X26. Z-25. I1000 K2000 F0.05${end}`)).toEqual([]);
  });

  it(`${CheckCode.CycleValueMissing}: 리드 F, 나사산 높이 P 없음`, () => {
    expect(codes(`${T}G76 X27.96 Z-20. Q350${end}`)).toEqual([CheckCode.CycleValueMissing, CheckCode.CycleValueMissing]);
  });

  it(`${CheckCode.ThreadWithCss}: G96 상태에서 나사`, () => {
    const src = 'G21 G18 G99\nG50 S2000\nT0909\nG96 S120 M03\nG00 X32. Z5.\nG76 X27.96 Z-20. P920 Q350 F1.5' + end;
    expect(codes(src)).toEqual([CheckCode.ThreadWithCss]);
  });

  it(`${CheckCode.ThreadHeightOdd}: 피치 1.5 에 나사산 높이 1.5 (0.92 가 맞음)`, () => {
    const d = checkLatheProgram(`${T}G76 X27.96 Z-20. P1500 Q350 F1.5${end}`).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.ThreadHeightOdd]);
    expect(d[0]?.message).toContain('0.920');
  });
});
