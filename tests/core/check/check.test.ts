import { describe, expect, it } from 'vitest';
import { checkProgram } from '../../../src/core/check';
import { CheckCode } from '../../../src/core/messages';
import arcAndDrill from '../../fixtures/mill/arc-and-drill.nc?raw';
import checkErrors from '../../fixtures/mill/check-errors.nc?raw';
import squarePocket from '../../fixtures/mill/square-pocket.nc?raw';

/** 위치·주축·이송이 정해진 상태에서 body 를 실행하는 프로그램 */
const PREAMBLE = 'G21 G90 G17 S1000 M03\nG00 X0. Y0. Z0. F100\n';
const prog = (body: string): string => `${PREAMBLE}${body}\nM30`;
const codes = (src: string): string[] => checkProgram(src).diagnostics.map((d) => d.code);
const codesIn = (body: string): string[] => codes(prog(body));

describe('checkProgram: 정상 프로그램', () => {
  it.each([
    ['square-pocket.nc', squarePocket],
    ['arc-and-drill.nc', arcAndDrill],
  ])('%s 는 진단이 없다', (_name, src) => {
    expect(checkProgram(src).diagnostics).toEqual([]);
  });

  it('파서 결과를 함께 돌려준다', () => {
    expect(checkProgram(squarePocket).parse.blocks).toHaveLength(18);
  });
});

describe('코드·주소 (1xx)', () => {
  it(`${CheckCode.UnsupportedGCode}: 미지원 G 코드`, () => {
    const d = checkProgram(prog('G65 P9001')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.UnsupportedGCode]);
    expect(d[0]?.message).toContain('G65');
  });

  it(`${CheckCode.UnsupportedMCode}: 미지원 M 코드`, () => {
    expect(codesIn('M19')).toEqual([CheckCode.UnsupportedMCode]);
  });

  it(`${CheckCode.UnsupportedAddress}: 미지원 주소`, () => {
    expect(codesIn('G00 A90.')).toEqual([CheckCode.UnsupportedAddress]);
  });

  it(`${CheckCode.SameGroupConflict}: 같은 그룹 G 코드 중복`, () => {
    const d = checkProgram(prog('G00 G01 X1.')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.SameGroupConflict]);
    expect(d[0]?.message).toContain('G01');
  });

  it('다른 그룹 G 코드는 함께 써도 된다', () => {
    expect(codesIn('G90 G00 G54 X1.')).toEqual([]);
  });

  it(`${CheckCode.MultipleMCodes}: M 코드 여러 개`, () => {
    expect(codesIn('M05 M09')).toEqual([CheckCode.MultipleMCodes]);
  });
});

describe('소수점 (2xx)', () => {
  it(`${CheckCode.MissingDecimalPoint}: 길이 주소 정수 값`, () => {
    const d = checkProgram(prog('G00 X100 Y10.')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.MissingDecimalPoint]);
    expect(d[0]?.message).toContain('0.100mm');
    expect(d[0]?.hint).toContain('X100.');
  });

  it('인치 모드에서는 0.0001inch 단위로 설명한다', () => {
    const d = checkProgram(prog('G20 G00 X100')).diagnostics;
    expect(d[0]?.message).toContain('0.0100inch');
  });

  it('G68 R 과 극좌표 Y 는 각도(deg)로 설명한다', () => {
    expect(checkProgram(prog('G68 X0. Y0. R90\nG69')).diagnostics[0]?.message).toContain('0.090deg');
    expect(checkProgram(prog('G16 G00 X10. Y45\nG15')).diagnostics[0]?.message).toContain('0.045deg');
  });

  it('0, F, S, P, G04 X 는 소수점 경고를 하지 않는다', () => {
    expect(codesIn('G00 X0 Y0\nG01 X1. F200 S800\nG04 X1\nG04 P500')).toEqual([]);
  });
});

describe('원호 (3xx)', () => {
  it(`${CheckCode.ArcCenterMissing}: R/I/J 없음`, () => {
    expect(codesIn('G02 X10. Y10.')).toEqual([CheckCode.ArcCenterMissing]);
  });

  it(`${CheckCode.ArcBothRAndCenter}: R과 I/J 동시 지정`, () => {
    expect(codesIn('G02 X20. Y0. I10. R10.')).toEqual([CheckCode.ArcBothRAndCenter]);
  });

  it(`${CheckCode.ArcCenterWrongPlane}: G17 에서 K`, () => {
    expect(codesIn('G02 X20. Y0. I10. K5.')).toEqual([CheckCode.ArcCenterWrongPlane]);
  });

  it(`${CheckCode.ArcRadiusTooSmall}: R이 시작-끝 거리의 절반보다 작음`, () => {
    const d = checkProgram(prog('G02 X30. Y0. R10.')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.ArcRadiusTooSmall]);
    expect(d[0]?.message).toContain('30.000');
  });

  it(`${CheckCode.ArcRadiusMismatch}: 시작/끝 반경 불일치`, () => {
    const d = checkProgram(prog('G02 X20. Y0. I9. J0.')).diagnostics;
    expect(d.map((x) => x.code)).toEqual([CheckCode.ArcRadiusMismatch]);
    expect(d[0]?.message).toContain('9.000');
    expect(d[0]?.message).toContain('11.000');
  });

  it('반경 차이가 허용값 이내면 통과한다', () => {
    expect(codesIn('G02 X20.01 Y0. I10. J0.')).toEqual([]);
  });

  it(`${CheckCode.ArcFullCircleWithR}: R로 완전한 원`, () => {
    expect(codesIn('G02 X0. Y0. R10.')).toEqual([CheckCode.ArcFullCircleWithR]);
  });

  it(`${CheckCode.ArcRadiusZero}: 반경 0`, () => {
    expect(codesIn('G02 X10. Y0. R0.')).toEqual([CheckCode.ArcRadiusZero]);
    expect(codesIn('G02 X10. Y0. I0. J0.')).toEqual([CheckCode.ArcRadiusZero]);
  });

  it('G91 증분 지령 원호도 계산한다', () => {
    expect(codesIn('G91 G02 X20. Y0. I10. J0.')).toEqual([]);
    expect(codesIn('G91 G02 X20. Y0. I9. J0.')).toEqual([CheckCode.ArcRadiusMismatch]);
  });

  it('G18 평면에서는 I, K 로 중심을 지정한다', () => {
    expect(codesIn('G18 G02 X20. Z0. I10. K0.')).toEqual([]);
    expect(codesIn('G18 G02 X20. Z0. J10.')).toEqual([CheckCode.ArcCenterMissing, CheckCode.ArcCenterWrongPlane]);
  });

  it('원호 모달이 이어지는 블록도 검사한다', () => {
    expect(codesIn('G02 X20. Y0. I10. J0.\nX40.')).toEqual([CheckCode.ArcCenterMissing]);
  });

  it('시작점을 알 수 없으면(G28 이후) 기하 검사를 건너뛴다', () => {
    expect(codesIn('G28 X0. Y0.\nG02 X20. Y0. I9. J0.')).toEqual([]);
  });

  it('반경이 소수점 누락으로 작아진 경우 두 진단을 함께 보여준다', () => {
    expect(codesIn('G02 X20. Y0. R10')).toEqual([CheckCode.MissingDecimalPoint, CheckCode.ArcRadiusTooSmall]);
  });
});

describe('고정 사이클 (4xx)', () => {
  it(`${CheckCode.CycleDepthMissing}: Z 없음`, () => {
    expect(codesIn('G81 X10. R2.\nG80')).toEqual([CheckCode.CycleDepthMissing]);
  });

  it(`${CheckCode.CycleRPointMissing}: R 없음`, () => {
    expect(codesIn('G81 X10. Z-5.\nG80')).toEqual([CheckCode.CycleRPointMissing]);
  });

  it('사이클 모드 안에서는 Z, R 이 유지된다', () => {
    expect(codesIn('G81 X10. Z-5. R2.\nX20.\nG82 X30. P500\nG80')).toEqual([]);
  });

  it('G80 이후 새 사이클은 Z, R 을 다시 지정해야 한다', () => {
    expect(codesIn('G81 X10. Z-5. R2.\nG80\nG81 X20.\nG80')).toEqual([
      CheckCode.CycleDepthMissing,
      CheckCode.CycleRPointMissing,
    ]);
  });

  it(`${CheckCode.CyclePeckMissing}: G83 Q 없음 또는 0 이하`, () => {
    expect(codesIn('G83 X10. Z-20. R2.\nG80')).toEqual([CheckCode.CyclePeckMissing]);
    expect(codesIn('G73 X10. Z-20. R2. Q-1.\nG80')).toEqual([CheckCode.CyclePeckMissing]);
  });

  it(`${CheckCode.CycleDwellMissing}: G82 P 없음`, () => {
    expect(codesIn('G82 X10. Z-5. R2.\nG80')).toEqual([CheckCode.CycleDwellMissing]);
  });

  it(`${CheckCode.TapSpindleNotCw}: 주축 정회전 없이 G84`, () => {
    expect(codesIn('M05\nG84 X10. Z-10. R5.\nG80')).toContain(CheckCode.TapSpindleNotCw);
    expect(codesIn('G84 X10. Z-10. R5.\nG80')).toEqual([]);
  });

  it(`${CheckCode.CycleRBelowBottom}: R점이 구멍 바닥보다 낮음`, () => {
    expect(codesIn('G81 X10. Z-5. R-10.\nG80')).toEqual([CheckCode.CycleRBelowBottom]);
  });

  it('G00~G03 은 사이클을 취소한다', () => {
    expect(codesIn('G81 X10. Z-5. R2.\nG00 X50.\nG81 X20.\nG80')).toEqual([
      CheckCode.CycleDepthMissing,
      CheckCode.CycleRPointMissing,
    ]);
  });
});

describe('이송·보정·프로그램 (5xx)', () => {
  it(`${CheckCode.FeedMissing}: F 없이 절삭 (처음 한 번만 보고)`, () => {
    const src = 'S1000 M03\nG00 X0. Y0. Z0.\nG01 X10.\nX20.\nM30';
    const d = checkProgram(src).diagnostics;
    expect(d.map((x) => [x.line, x.code])).toEqual([[3, CheckCode.FeedMissing]]);
  });

  it('고정 사이클도 F 가 필요하다', () => {
    expect(codes('S1000 M03\nG81 X10. Z-5. R2.\nG80\nM30')).toEqual([CheckCode.FeedMissing]);
  });

  it('급속 이송(G00)은 F 가 필요 없다', () => {
    expect(codes('G00 X10. Y10.\nM30')).toEqual([]);
  });

  it(`${CheckCode.SpindleStoppedCutting}: 주축 정지 상태 절삭`, () => {
    expect(codesIn('M05\nG01 X10.\nX20.')).toEqual([CheckCode.SpindleStoppedCutting]);
  });

  it(`${CheckCode.DwellTimeMissing}: G04 시간 없음`, () => {
    expect(codesIn('G04')).toEqual([CheckCode.DwellTimeMissing]);
  });

  it(`${CheckCode.LengthOffsetMissing}: G43 H 없음`, () => {
    expect(codesIn('G43 Z50.')).toEqual([CheckCode.LengthOffsetMissing]);
  });

  it(`${CheckCode.RadiusOffsetMissing}: G41 D 없음`, () => {
    expect(codesIn('G41 G01 X10.')).toEqual([CheckCode.RadiusOffsetMissing]);
  });

  it(`${CheckCode.SubprogramNumberMissing}: M98 P 없음`, () => {
    expect(codesIn('M98')).toEqual([CheckCode.SubprogramNumberMissing]);
    expect(codesIn('M98 P1001')).toEqual([]);
  });

  it(`${CheckCode.ProgramEndMissing}: M30 없음`, () => {
    const d = checkProgram('G00 X0.\nG00 Y0.\n%').diagnostics;
    expect(d.map((x) => [x.line, x.code])).toEqual([[2, CheckCode.ProgramEndMissing]]);
  });

  it('같은 파일의 서브프로그램은 호출한 쪽 상태를 모르므로 F 누락을 보고하지 않는다', () => {
    const src = 'O0001\nS1000 M03\nG00 X0. Y0.\nM98 P0002\nM30\nO0002\nG01 X10.\nM99';
    expect(codes(src)).toEqual([]);
  });
});

describe('checkProgram: 진단 통합', () => {
  it('파서 진단과 검사 진단을 줄 순서로 합친다', () => {
    const d = checkProgram('M03 G00 X0.)\nG01 X10\nM30').diagnostics;
    // 같은 줄 안에서는 열 순서: G01(1열)의 F 누락 → X10(5열)의 소수점
    expect(d.map((x) => x.code)).toEqual(['E-SYN-002', CheckCode.FeedMissing, CheckCode.MissingDecimalPoint]);
  });

  it('진단에 블록 번호를 붙인다', () => {
    const d = checkProgram(prog('N70 G04')).diagnostics;
    expect(d[0]).toMatchObject({ code: CheckCode.DwellTimeMissing, blockNumber: 70 });
  });

  it('연습용 오류 프로그램의 오류를 모두 보고한다', () => {
    const d = checkProgram(checkErrors).diagnostics;
    expect(d.map((x) => [x.line, x.code])).toEqual([
      [4, CheckCode.FeedMissing],
      [4, CheckCode.SpindleStoppedCutting],
      [5, CheckCode.MissingDecimalPoint],
      [6, CheckCode.ArcCenterMissing],
      [7, CheckCode.CycleDepthMissing],
      [9, CheckCode.UnsupportedGCode],
      [9, CheckCode.ProgramEndMissing],
    ]);
    expect(d.every((x) => x.message.length > 0 && x.hint !== undefined)).toBe(true);
  });
});
