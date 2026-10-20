import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion, type Motion } from '../../../src/core/interp';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import { InterpCode } from '../../../src/core/messages';

const PRE = 'G21 G18 G40 G99\nG50 S2000\nT0101\nG97 S1000 M03\nG00 X52. Z2.\n';
/** 형상: Ø20 × 20, Ø40 × 20 (끝 X52 로 빠짐) */
const SHAPE = 'N10 G00 X20.\nN20 G01 Z-20.\nN30 X40.\nN40 Z-40.\nN50 X52.\n';
const TWO_LINE = `${PRE}G71 U2. R0.5\nG71 P10 Q50 U0.4 W0.1 F0.25\n${SHAPE}G70 P10 Q50\nG00 X100. Z100.\nM30`;
const ONE_LINE = `${PRE}G71 P10 Q50 U0.4 W0.1 D2000 F0.25\n${SHAPE}G70 P10 Q50\nG00 X100. Z100.\nM30`;

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());
/** 공구 끝 (프로그램 좌표, x 반경) */
const tip = (m: Motion) => {
  const o = m.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
  return { r: Math.round((m.end.x - o.x) * 1000) / 1000, z: Math.round((m.end.z - o.z) * 1000) / 1000 };
};
const lines = (src: string) => src.split('\n');
const lineOf = (src: string, text: string): number => lines(src).findIndex((l) => l.startsWith(text)) + 1;

describe('G71 / G70 (두 줄 형식)', () => {
  it('황삭 이동은 G71 블록에서 나오고, 형상 블록은 G71 뒤에 다시 실행되지 않는다', () => {
    const r = run(TWO_LINE);
    expect(r.diagnostics).toEqual([]);
    const ms = r.timeline.filter(isMotion);
    const g71Line = lineOf(TWO_LINE, 'G71 P10');
    const g70Line = lineOf(TWO_LINE, 'G70');
    const rough = ms.filter((m) => m.source.line === g71Line);
    // 단 24·22 (Z−39.9 까지), 20~12 (Z−19.9 까지) = 7 단 × 4 이동 + 마무리 윤곽·복귀
    const cuts = rough.filter((m, i) => m.kind === 'linear' && rough[i + 1]?.kind === 'linear' && tip(rough[i + 1] as Motion).r - tip(m).r === 0.5);
    expect(cuts.map(tip)).toEqual([
      { r: 24, z: -39.9 },
      { r: 22, z: -39.9 },
      { r: 20, z: -19.9 },
      { r: 18, z: -19.9 },
      { r: 16, z: -19.9 },
      { r: 14, z: -19.9 },
      { r: 12, z: -19.9 },
    ]);
    // 형상 블록(N10~N50) 이동은 G70 에서만 나온다: 블록마다 1번씩
    const shapeLines = ['N10', 'N20', 'N30', 'N40', 'N50'].map((n) => lineOf(TWO_LINE, n));
    for (const l of shapeLines) expect(ms.filter((m) => m.source.line === l)).toHaveLength(1);
    // G70 은 끝나고 시작점(X52 Z2)으로 돌아간다
    const back = ms.find((m) => m.source.line === g70Line);
    expect(back && tip(back)).toEqual({ r: 26, z: 2 });
  });

  it('G70 정삭은 형상 그대로 (정삭 여유 없이), 형상 블록의 이송을 쓴다', () => {
    const src = TWO_LINE.replace('N20 G01 Z-20.', 'N20 G01 Z-20. F0.1');
    const ms = run(src).timeline.filter(isMotion);
    const n20 = ms.find((m) => m.source.line === lineOf(src, 'N20'));
    expect(n20 && tip(n20)).toEqual({ r: 10, z: -20 });
    // F0.1 × 1000rpm
    expect(n20?.feed).toBeCloseTo(100);
    // 황삭은 G71 블록의 F0.25
    const rough = ms.find((m) => m.source.line === lineOf(src, 'G71 P10') && m.kind === 'linear');
    expect(rough?.feed).toBeCloseTo(250);
  });
});

describe('G71 (한 줄 형식)', () => {
  it('D 가 절입량(소수점 없이 0.001mm 단위: D2000 = 2mm), 후퇴량은 기본 0.5 — 두 줄 형식과 같은 황삭 경로', () => {
    expect(run(ONE_LINE).diagnostics).toEqual([]);
    const a = run(TWO_LINE).timeline.filter(isMotion).filter((m) => m.source.line === lineOf(TWO_LINE, 'G71 P10'));
    const b = run(ONE_LINE).timeline.filter(isMotion).filter((m) => m.source.line === lineOf(ONE_LINE, 'G71 P10'));
    expect(b.map(tip)).toEqual(a.map(tip));
  });

  it('D 에 소수점을 쓰면 문법 오류 (E-SYN-013), 절입량이 없어 황삭하지 않는다', () => {
    const src = ONE_LINE.replace('D2000', 'D2.');
    const a = analyzeLatheProgram(src, demoLatheSetup(), demoLatheSimSetup());
    const codes = a.diagnostics.map((d) => d.code);
    expect(codes).toContain('E-SYN-013');
    expect(codes).toContain(InterpCode.CycleDepthMissing);
  });
});

describe('G71 오류', () => {
  it(`${InterpCode.CycleBlockNotFound}: Q 의 N 번호가 없음`, () => {
    const r = run(TWO_LINE.replace('P10 Q50 U0.4', 'P10 Q60 U0.4'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleBlockNotFound);
  });

  it(`${InterpCode.CycleTypeIINotSupported}: 형상 첫 블록에 Z`, () => {
    const r = run(TWO_LINE.replace('N10 G00 X20.', 'N10 G00 X20. Z0.'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleTypeIINotSupported);
  });

  it(`${InterpCode.CycleNotMonotone}: 지름이 다시 작아지는 형상`, () => {
    const r = run(TWO_LINE.replace('N40 Z-40.', 'N40 X30. Z-40.'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleNotMonotone);
  });

  it(`${InterpCode.CycleInnerNotSupported}: 시작점이 형상 안쪽`, () => {
    const r = run(TWO_LINE.replace('G00 X52. Z2.\nG71', 'G00 X10. Z2.\nG71'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleInnerNotSupported);
  });

  it(`${InterpCode.CycleDepthMissing}: 절입량 없음 (첫 블록도 D 도 없음)`, () => {
    const r = run(TWO_LINE.replace('G71 U2. R0.5\n', ''));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleDepthMissing);
  });
});

describe('G71/G70 모의 가공', () => {
  it('황삭 후 정삭 치수: Ø20, Ø40', () => {
    const r = analyzeLatheProgram(TWO_LINE, demoLatheSetup(), demoLatheSimSetup());
    expect(r.diagnostics).toEqual([]);
    const p = r.profile;
    const at = (z: number): number => p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
    // T01 (R0.8, 보정 없음): 원통부는 가상 인선점 그대로
    expect(at(-10)).toBeCloseTo(10, 2);
    expect(at(-30)).toBeCloseTo(20, 2);
    expect(at(-50)).toBeCloseTo(25, 3);
  });
});
