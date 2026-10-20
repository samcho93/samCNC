import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion, type Motion } from '../../../src/core/interp';
import { checkLatheProgram } from '../../../src/core/lathe/check';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import { CheckCode, InterpCode } from '../../../src/core/messages';

const PRE = 'G21 G18 G40 G99\nG50 S2000\nT0101\nG97 S1000 M03\nG00 X52. Z2.\n';
/** 단면 형상 (바깥 뒤 → 중심 앞): Ø40 × Z−10~−4, Ø20 × Z−4~0, 끝면 Z0 */
const SHAPE = 'N10 G00 Z-10.\nN20 G01 X40.\nN30 Z-4.\nN40 X20.\nN50 Z0.\nN60 X0.\n';
const TWO_LINE = `${PRE}G72 W2. R0.5\nG72 P10 Q60 U0.4 W0.1 F0.25\n${SHAPE}G70 P10 Q60\nG00 X100. Z100.\nM30`;
const ONE_LINE = `${PRE}G72 P10 Q60 U0.4 W0.1 D2000 F0.25\n${SHAPE}G70 P10 Q60\nG00 X100. Z100.\nM30`;

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());
const round = (v: number): number => Math.round(v * 1000) / 1000;
const tip = (m: Motion) => {
  const o = m.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
  return { r: round(m.end.x - o.x), z: round(m.end.z - o.z) };
};
const lineOf = (src: string, text: string): number => src.split('\n').findIndex((l) => l.startsWith(text)) + 1;
const roughOf = (src: string): Motion[] =>
  run(src).timeline.filter(isMotion).filter((m) => m.source.line === lineOf(src, 'G72 P10'));

describe('G72 단면 황삭 (두 줄 형식)', () => {
  it('Z 로 2mm 씩 들어가며 −X 로 정삭 여유 윤곽(U0.4 → 반경 0.2, W0.1)까지 깎는다', () => {
    expect(run(TWO_LINE).diagnostics).toEqual([]);
    const rough = roughOf(TWO_LINE);
    // 절삭 끝 = 다음 이동이 45° 후퇴(+0.5, +0.5)인 직선
    const cuts = rough.filter((m, i) => {
      const n = rough[i + 1];
      return m.kind === 'linear' && n?.kind === 'linear' && round(tip(n).z - tip(m).z) === 0.5;
    });
    expect(cuts.map(tip)).toEqual([
      { r: 10.2, z: 0 },
      { r: 10.2, z: -2 },
      { r: 20.2, z: -4 },
      { r: 20.2, z: -6 },
      { r: 20.2, z: -8 },
    ]);
    const last = rough.at(-1);
    expect(last && tip(last)).toEqual({ r: 26, z: 2 });
  });

  it('형상 블록은 G70 에서만 한 번씩 실행된다', () => {
    const ms = run(TWO_LINE).timeline.filter(isMotion);
    for (const n of ['N10', 'N20', 'N30', 'N40', 'N50', 'N60']) {
      expect(ms.filter((m) => m.source.line === lineOf(TWO_LINE, n))).toHaveLength(1);
    }
  });
});

describe('G72 (한 줄 형식)', () => {
  it('D2000 = 2mm, 두 줄 형식과 같은 황삭 경로', () => {
    expect(run(ONE_LINE).diagnostics).toEqual([]);
    expect(roughOf(ONE_LINE).map(tip)).toEqual(roughOf(TWO_LINE).map(tip));
  });
});

describe('G72 오류', () => {
  it(`${InterpCode.CycleTypeIINotSupported}: 형상 첫 블록에 X`, () => {
    const d = run(TWO_LINE.replace('N10 G00 Z-10.', 'N10 G00 X52. Z-10.')).diagnostics;
    expect(d.map((x) => x.code)).toContain(InterpCode.CycleTypeIINotSupported);
    expect(d[0]?.message).toContain('G72');
    expect(d[0]?.message).toContain('X(U)');
  });

  it(`${InterpCode.CycleNotMonotone}: Z 가 다시 뒤로 가는 형상`, () => {
    const r = run(TWO_LINE.replace('N50 Z0.', 'N50 Z-6.'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleNotMonotone);
  });

  it(`${InterpCode.CycleInnerNotSupported}: 시작점 Z 가 형상보다 뒤`, () => {
    const r = run(TWO_LINE.replace('G00 X52. Z2.\nG72', 'G00 X52. Z-12.\nG72'));
    expect(r.diagnostics.map((d) => d.code)).toContain(InterpCode.CycleInnerNotSupported);
  });

  it(`${InterpCode.CycleDepthMissing} / ${CheckCode.CycleRoughDepthMissing}: 절입량 없음`, () => {
    const src = TWO_LINE.replace('G72 W2. R0.5\n', '');
    expect(run(src).diagnostics.map((d) => d.code)).toContain(InterpCode.CycleDepthMissing);
    const c = checkLatheProgram(src).diagnostics;
    expect(c.map((d) => d.code)).toEqual([CheckCode.CycleRoughDepthMissing]);
    expect(c[0]?.hint).toContain('G72 W2. R0.5');
  });

  it('첫 블록의 절입량은 W (U 를 쓰면 절입량이 없다)', () => {
    const src = TWO_LINE.replace('G72 W2. R0.5', 'G72 U2. R0.5');
    expect(checkLatheProgram(src).diagnostics.map((d) => d.code)).toContain(CheckCode.CycleRoughDepthMissing);
  });
});

describe('G72/G70 모의 가공', () => {
  it('정삭 치수: Ø20 (Z−4~0), Ø40 (Z−10~−4), 그 뒤는 소재 Ø50', () => {
    const r = analyzeLatheProgram(TWO_LINE, demoLatheSetup(), demoLatheSimSetup());
    expect(r.diagnostics).toEqual([]);
    const p = r.profile;
    const at = (z: number): number => p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
    expect(at(-2)).toBeCloseTo(10, 2);
    expect(at(-7)).toBeCloseTo(20, 2);
    expect(at(-15)).toBeCloseTo(25, 3);
    // 끝면 Z0 보다 앞은 중심의 인선 R 자국(반경 0.1 미만)만 남는다
    expect(at(0.5)).toBeLessThan(0.1);
  });
});
