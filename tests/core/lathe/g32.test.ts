import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion } from '../../../src/core/interp';
import { checkLatheProgram } from '../../../src/core/lathe/check';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import { CheckCode } from '../../../src/core/messages';

/** M50×1.5 를 G32 로 네 번 (골 지름 48.16) */
const PASSES = ['49.4', '48.8', '48.4', '48.16'];
const SRC = [
  'G21 G18 G40 G99',
  'T0909',
  'G97 S500 M03',
  'G00 X54. Z5.',
  ...PASSES.flatMap((x) => [`X${x}`, 'G32 Z-20. F1.5', 'G00 X54.', 'Z5.']),
  'G00 X100. Z100.',
  'M30',
].join('\n');

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());

describe('G32 나사 절삭', () => {
  it('이송 = 리드 × 회전수, 이동에 리드가 붙는다', () => {
    const r = run(SRC);
    expect(r.diagnostics).toEqual([]);
    const threads = r.timeline.filter(isMotion).filter((m) => m.thread !== undefined);
    expect(threads).toHaveLength(4);
    expect(threads[0]?.thread?.lead).toBe(1.5);
    expect(threads[0]?.feed).toBeCloseTo(750);
  });

  it('G98(분당 이송) 상태에서도 F 는 리드다', () => {
    const t = run(SRC.replace('G99', 'G98')).timeline.filter(isMotion).find((m) => m.thread !== undefined);
    expect(t?.feed).toBeCloseTo(750);
  });

  it('G32 는 모달: 다음 블록에 Z 만 써도 나사 절삭, G00 으로 풀린다', () => {
    const r = run('G21 G99\nT0909\nG97 S500 M03\nG00 X49. Z5.\nG32 Z-5. F1.5\nZ-10.\nG00 X54.\nM30');
    const ms = r.timeline.filter(isMotion);
    expect(ms.map((m) => m.thread?.lead ?? m.kind)).toEqual(['rapid', 1.5, 1.5, 'rapid']);
  });

  it('인치 지령의 리드는 mm 로 환산한다', () => {
    const r = run('G20 G99\nT0909\nG97 S500 M03\nG00 X1.9 Z0.2\nG32 Z-0.5 F0.0625\nM30');
    const t = r.timeline.filter(isMotion).find((m) => m.thread !== undefined);
    expect(t?.thread?.lead).toBeCloseTo(1.5875);
  });
});

describe('G32 문법 검사', () => {
  it(`${CheckCode.ThreadWithCss}: G96 상태의 G32 는 한 번만 경고`, () => {
    const src = SRC.replace('G97 S500 M03', 'G50 S1500\nG96 S100 M03');
    expect(checkLatheProgram(src).diagnostics.map((d) => d.code)).toEqual([CheckCode.ThreadWithCss]);
  });

  it(`${CheckCode.FeedMissing}: 리드 F 가 없는 G32`, () => {
    const src = 'G21 G99\nT0909\nG97 S500 M03\nG00 X49. Z5.\nG32 Z-20.\nM30';
    expect(checkLatheProgram(src).diagnostics.map((d) => d.code)).toEqual([CheckCode.FeedMissing]);
  });
});

describe('G32 모의 가공', () => {
  it('골 반경 24.08, 산 꼭대기 25 의 톱니 단면, 골은 Z5 에서 리드 간격', () => {
    const r = analyzeLatheProgram(SRC, demoLatheSetup(), demoLatheSimSetup());
    expect(r.diagnostics).toEqual([]);
    const p = r.profile;
    const at = (z: number): number => p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
    let min = Infinity;
    let max = -Infinity;
    for (let z = -15; z < -13.5; z += p.cell) {
      min = Math.min(min, at(z));
      max = Math.max(max, at(z));
    }
    expect(min).toBeCloseTo(24.08, 1);
    expect(max).toBeCloseTo(25, 3);
    expect(at(-14.5 + p.cell / 2)).toBeCloseTo(24.08, 1);
  });
});
