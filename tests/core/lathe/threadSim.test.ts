import { describe, expect, it } from 'vitest';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import type { HeightMap } from '../../../src/core/sim/mill/heightmap';

const analyze = (src: string) => analyzeLatheProgram(src, demoLatheSetup(), demoLatheSimSetup());
const radiusAt = (p: HeightMap, z: number): number =>
  p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;

describe('G75 홈 모의 가공 (홈 바이트 폭 3, 기준점 = 왼쪽 모서리)', () => {
  const src = 'G21 G18 G40 G99\nT0707\nG97 S600 M03\nG00 X54. Z-23.\nG75 R0.5\nG75 X40. Z-25. P1000 Q2000 F0.05\nG00 X100. Z100.\nM30';

  it('Z−23·Z−25 두 자리에서 Ø40 까지: 홈 폭 = Z−25 ~ Z−20', () => {
    const r = analyze(src);
    expect(r.diagnostics).toEqual([]);
    expect(radiusAt(r.profile, -22.5)).toBeCloseTo(20, 3);
    expect(radiusAt(r.profile, -24)).toBeCloseTo(20, 3);
    expect(radiusAt(r.profile, -19.7)).toBeCloseTo(25, 3);
    expect(radiusAt(r.profile, -25.5)).toBeCloseTo(25, 3);
  });
});

describe('G76 나사 모의 가공 (M50×1.5, 나사산 높이 0.92, 60° 한쪽 날 절입)', () => {
  const src =
    'G21 G18 G40 G99\nT0909\nG97 S500 M03\nG00 X54. Z5.\nG76 P010060 Q50 R0\nG76 X48.16 Z-20. P920 Q300 F1.5\nG00 X100. Z100.\nM30';

  it('진단이 없다', () => {
    expect(analyze(src).diagnostics).toEqual([]);
  });

  it('골 반경 24.08, 산 꼭대기 25 (평평한 꼭대기가 남는다)', () => {
    const p = analyze(src).profile;
    let min = Infinity;
    let max = -Infinity;
    for (let z = -15; z < -13.5; z += p.cell) {
      min = Math.min(min, radiusAt(p, z));
      max = Math.max(max, radiusAt(p, z));
    }
    expect(min).toBeCloseTo(24.08, 1);
    expect(max).toBeCloseTo(25, 3);
  });

  it('프로파일이 피치(1.5mm)마다 반복된다', () => {
    const p = analyze(src).profile;
    for (let z = -15; z < -5; z += 0.37) {
      expect(Math.abs(radiusAt(p, z) - radiusAt(p, z + 1.5))).toBeLessThan(0.06);
    }
  });

  it('나사 끝(Z−20) 너머는 깎지 않는다', () => {
    const p = analyze(src).profile;
    expect(radiusAt(p, -22)).toBeCloseTo(25, 3);
  });
});
