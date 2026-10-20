import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion, type Motion } from '../../../src/core/interp';
import { checkLatheProgram } from '../../../src/core/lathe/check';
import { patternRepeat } from '../../../src/core/lathe/cycles';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import { CheckCode, InterpCode } from '../../../src/core/messages';

const PRE = 'G21 G18 G40 G99\nG50 S2000\nT1111\nG97 S1000 M03\nG00 X54. Z0.\nG01 X-1.6 F0.15\nG00 X54. Z2.\n';
/** Ø20 → 오목 R13 (바닥 반경 약 7.25) → Ø20 → Ø40. 첫 블록은 끝면 앞(Z2)으로 급속, 끝면부터 G01 */
const SHAPE =
  'N10 G00 X16. Z2.\nN20 G01 Z0. F0.1\nN30 X20. Z-2.\nN40 Z-10.\nN50 G02 X20. Z-26. R13.\nN60 G01 Z-32.\nN70 X40.\nN80 Z-40.\nN90 X52.\n';
/** 정삭은 인선 R 보정(G42)으로: 보정 없이는 내려가는 경사를 더 깎는다 */
const TAIL = 'G00 X100. Z100.\nG42 G00 X54. Z2.\nG70 P10 Q90\nG40 G00 X100. Z100.\nM30';
/** 정삭 여유 U1.: 황삭은 인선 R 보정 없이 깎으므로 38° 내려가는 경사에서 R0.4 가 약 0.42mm 더 들어간다 */
const TWO_LINE = `${PRE}G73 U16. W0. R8\nG73 P10 Q90 U1. W0.1 F0.25\n${SHAPE}${TAIL}`;
const ONE_LINE = `${PRE}G73 P10 Q90 I16. K0. U1. W0.1 D8 F0.25\n${SHAPE}${TAIL}`;

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());
const round = (v: number): number => Math.round(v * 1000) / 1000;
const tip = (m: Motion) => {
  const o = m.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
  return { r: round(m.end.x - o.x), z: round(m.end.z - o.z) };
};
const lineOf = (src: string, text: string): number => src.split('\n').findIndex((l) => l.startsWith(text)) + 1;
const cycleOf = (src: string): Motion[] =>
  run(src).timeline.filter(isMotion).filter((m) => m.source.line === lineOf(src, 'G73 P10'));
/** 매회 시작점 = 옮긴 A′ (X16 Z2 → 반경 8, Z2) 으로의 급속 이동 */
const passStarts = (src: string) =>
  cycleOf(src)
    .filter((m, i, all) => m.kind === 'rapid' && all[i + 1]?.kind === 'linear')
    .map(tip);

describe('patternRepeat', () => {
  it('d 회 동안 도피량이 Δi → 0 으로 고르게 줄어든다', () => {
    const contour = [{ kind: 'line' as const, from: { r: 8, z: 0 }, to: { r: 10, z: -2 } }];
    const res = patternRepeat({ r: 27, z: 2 }, contour, { reliefR: 3, reliefZ: 1, count: 4, allowR: 0.2, allowZ: 0.1 });
    const starts = res.moves.filter((m, i) => m.kind === 'rapid' && res.moves[i + 1]?.kind === 'linear').map((m) => m.to);
    expect(starts.map((p) => ({ r: round(p.r), z: round(p.z) }))).toEqual([
      { r: 11.2, z: 1.1 },
      { r: 10.2, z: 0.767 },
      { r: 9.2, z: 0.433 },
      { r: 8.2, z: 0.1 },
    ]);
    expect(res.moves.at(-1)?.to).toEqual({ r: 27, z: 2 });
  });

  it('반복 횟수가 1 보다 작으면 count 오류, 형상이 없으면 empty 오류', () => {
    const contour = [{ kind: 'line' as const, from: { r: 8, z: 0 }, to: { r: 10, z: -2 } }];
    const p = { reliefR: 3, reliefZ: 0, count: 0, allowR: 0, allowZ: 0 };
    expect(patternRepeat({ r: 27, z: 2 }, contour, p).error).toBe('count');
    expect(patternRepeat({ r: 27, z: 2 }, [], { ...p, count: 2 }).error).toBe('empty');
  });
});

describe('G73 형상 반복 (두 줄 형식)', () => {
  it('8 번 반복: 첫 회 반경 8 + 16 + 0.5, 마지막 회 8 + 0.5 (정삭 여유 U1. 의 반경값)', () => {
    expect(run(TWO_LINE).diagnostics).toEqual([]);
    const starts = passStarts(TWO_LINE);
    expect(starts).toHaveLength(8);
    expect(starts[0]).toEqual({ r: 24.5, z: 2.1 });
    expect(starts[7]).toEqual({ r: 8.5, z: 2.1 });
    // 끝나면 시작점으로
    const last = cycleOf(TWO_LINE).at(-1);
    expect(last && tip(last)).toEqual({ r: 27, z: 2 });
  });

  it('문법 검사: 첫 블록의 R 은 횟수이므로 소수점 경고를 내지 않는다', () => {
    expect(checkLatheProgram(TWO_LINE).diagnostics).toEqual([]);
  });
});

describe('G73 (한 줄 형식)', () => {
  it('I·K = 도피량, D = 횟수: 두 줄 형식과 같은 경로', () => {
    expect(run(ONE_LINE).diagnostics).toEqual([]);
    expect(checkLatheProgram(ONE_LINE).diagnostics).toEqual([]);
    expect(cycleOf(ONE_LINE).map(tip)).toEqual(cycleOf(TWO_LINE).map(tip));
  });
});

describe('G73 오류', () => {
  it(`${CheckCode.PatternCountMissing} / ${InterpCode.PatternCountMissing}: 반복 횟수 R 이 없음`, () => {
    const src = TWO_LINE.replace('G73 U16. W0. R8', 'G73 U16. W0.');
    expect(checkLatheProgram(src).diagnostics.map((d) => d.code)).toEqual([
      CheckCode.PatternCountMissing,
      CheckCode.PatternCountMissing,
    ]);
    expect(run(src).diagnostics.map((d) => d.code)).toEqual([InterpCode.PatternCountMissing]);
  });
});

describe('G73/G70 모의 가공', () => {
  const at = (src: string, z: number): number => {
    const p = analyzeLatheProgram(src, demoLatheSetup(), demoLatheSimSetup()).profile;
    return p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
  };

  it('오목 R13 바닥(반경 약 7.25), Ø20, Ø40 정삭 치수, 충돌 없음', () => {
    const r = analyzeLatheProgram(TWO_LINE, demoLatheSetup(), demoLatheSimSetup());
    expect(r.diagnostics).toEqual([]);
    expect(r.sim.collisions).toEqual([]);
    expect(at(TWO_LINE, -18)).toBeCloseTo(20.247 - 13, 1);
    expect(at(TWO_LINE, -6)).toBeCloseTo(10, 2);
    expect(at(TWO_LINE, -36)).toBeCloseTo(20, 2);
  });

  it('부절삭날 여유가 있는 T11 은 내려가는 경사를 형상대로, 평평한 날의 T01 은 더 깎는다', () => {
    // Z−12 의 형상 반경 = 20.247 − √(13² − 6²) ≈ 8.714
    expect(at(TWO_LINE, -12)).toBeCloseTo(8.714, 1);
    const flat = TWO_LINE.replace('T1111', 'T0101');
    expect(at(flat, -12)).toBeLessThan(8.714 - 0.3);
  });
});
