import { describe, expect, it } from 'vitest';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { INNER_ROW, OUTER_ROW } from '../../../src/core/lathe/sim/profile';
import type { HeightMap } from '../../../src/core/sim/mill/heightmap';
import { CollisionCode } from '../../../src/core/messages';

/** 공구 T03 (정삭 R0.4, 가상 인선 3) 준비 */
const T03 = 'G21 G18 G40 G99\nG50 S2000\nT0303\nG97 S1000 M03\n';
const T01 = 'G21 G18 G40 G99\nG50 S2000\nT0101\nG97 S1000 M03\n';

const analyze = (src: string, patch?: (s: ReturnType<typeof demoLatheSetup>) => void) => {
  const setup = demoLatheSetup();
  patch?.(setup);
  return analyzeLatheProgram(src, setup, demoLatheSimSetup());
};

/** 소재 좌표 z 의 바깥/안쪽 반경 */
const radiusAt = (p: HeightMap, z: number, row = OUTER_ROW): number => {
  const i = Math.floor((z - p.originX) / p.cell);
  return p.heights[row * p.nx + i] ?? Number.NaN;
};

describe('선반 절삭: 알려진 형상', () => {
  it('외경 Ø50 → Ø40, 길이 20: 지름과 부피', () => {
    const r = analyze(`${T03}G00 X40. Z2.\nG01 Z-20. F0.1\nG00 X60.\nM30`);
    expect(r.diagnostics).toEqual([]);
    expect(radiusAt(r.profile, -10)).toBeCloseTo(20, 3);
    expect(radiusAt(r.profile, -25)).toBeCloseTo(25, 3);
    // 소재 끝(Z+1) ~ 인선 중심(Z−19.6) 구간
    const expected = Math.PI * (25 * 25 - 20 * 20) * 20.6;
    expect(Math.abs(r.sim.removedVolume - expected) / expected).toBeLessThan(0.02);
  });

  it('끝면 가공: Z0 까지 1mm 여유를 모두 깎는다 (인서트 몸통 포함)', () => {
    const r = analyze(`${T03}G00 X54. Z0.\nG01 X-1. F0.1\nG00 Z5.\nM30`);
    expect(radiusAt(r.profile, 0.5)).toBeCloseTo(0, 3);
    expect(radiusAt(r.profile, 0.95)).toBeCloseTo(0, 3);
    expect(radiusAt(r.profile, -0.5)).toBeCloseTo(25, 3);
  });

  it('센터 드릴 D5: 구멍(안쪽 반경)과 선단 원뿔', () => {
    const r = analyze('G21 G18 G99\nT0505\nG97 S1500 M03\nG00 X0. Z2.\nG01 Z-5. F0.05\nG00 Z5.\nM30');
    expect(radiusAt(r.profile, -1, INNER_ROW)).toBeCloseTo(2.5, 3);
    // 선단에서 0.125mm(격자 중심) 위: 0.125·tan59° ≈ 0.208
    expect(radiusAt(r.profile, -4.9, INNER_ROW)).toBeCloseTo(0.125 * Math.tan((59 * Math.PI) / 180), 2);
    expect(radiusAt(r.profile, -6, INNER_ROW)).toBe(0);
  });

  it('공구 보정 X 가 실제보다 1mm(직경) 크면 지름이 1mm 크게 깎인다 (미삭)', () => {
    const r = analyze(`${T03}G00 X40. Z2.\nG01 Z-20. F0.1\nG00 X60.\nM30`, (s) => {
      const o = s.toolOffsets[3];
      if (o) o.x += 1;
    });
    expect(radiusAt(r.profile, -10)).toBeCloseTo(20.5, 3);
  });

  it('마모 보정 X−0.2 → 지름 0.2 작게', () => {
    const r = analyze(`${T03}G00 X40. Z2.\nG01 Z-20. F0.1\nG00 X60.\nM30`, (s) => {
      const o = s.toolOffsets[3];
      if (o) o.wearX = -0.2;
    });
    expect(radiusAt(r.profile, -10)).toBeCloseTo(19.9, 3);
  });
});

describe('선반 절삭: 인선 R 보정의 효과 (45° 테이퍼 Ø30 → Ø46, R0.4)', () => {
  // 소재 Ø50 안쪽의 테이퍼: Z0 에서 r15, Z−8 에서 r23 → Z−4 에서 r19
  const taper = (comp: boolean): string =>
    `${T03}G00 X26. Z2.\n${comp ? 'G42 ' : ''}G01 X30. Z0. F0.1\nX46. Z-8.\nZ-20.\n${comp ? 'G40 ' : ''}G00 X60.\nM30`;

  it('보정 없이: 테이퍼에 약 0.586R(≈0.23mm) 만큼 덜 깎인다', () => {
    const r = analyze(taper(false));
    expect(radiusAt(r.profile, -4) - 19).toBeGreaterThan(0.18);
    expect(radiusAt(r.profile, -4) - 19).toBeLessThan(0.25);
  });

  it('G42 보정: 테이퍼 치수가 맞는다', () => {
    const r = analyze(taper(true));
    expect(Math.abs(radiusAt(r.profile, -4) - 19)).toBeLessThan(0.03);
  });
});

describe('선반 충돌', () => {
  it(`${CollisionCode.ChuckContact}: 돌출 길이(60)를 넘어 척까지 이송`, () => {
    const r = analyze(`${T01}G00 X40. Z2.\nN50 G01 Z-62. F0.2\nG00 X60.\nM30`);
    const d = r.diagnostics.find((x) => x.code === CollisionCode.ChuckContact);
    expect(d).toMatchObject({ blockNumber: 50 });
    expect(d?.hint).toContain('-60.0');
  });

  it(`${CollisionCode.RapidIntoStock}: 소재 안으로 급속 (중심 쪽 → G01 힌트)`, () => {
    const r = analyze(`${T01}G00 X60. Z-10.\nN40 G00 X40.\nG00 X60.\nM30`);
    const d = r.diagnostics.find((x) => x.code === CollisionCode.RapidIntoStock);
    expect(d).toMatchObject({ blockNumber: 40 });
    expect(d?.hint).toContain('G01');
  });

  it('깎은 뒤 X 를 빼지 않고 Z 로 급속 이동 → "X축을 먼저" 힌트', () => {
    const r = analyze(`${T01}G00 X60. Z2.\nG00 X44.\nG01 Z-10. F0.2\nN50 G00 Z-30.\nG00 X60.\nM30`);
    const d = r.diagnostics.find((x) => x.code === CollisionCode.RapidIntoStock);
    expect(d).toMatchObject({ blockNumber: 50 });
    expect(d?.hint).toContain('X축을 먼저');
  });

  it('이송 한계 초과는 X 를 직경으로 보여 준다', () => {
    const r = analyze(`${T01}G00 X1000.\nM30`);
    const d = r.diagnostics.find((x) => x.code === CollisionCode.TravelLimit);
    expect(d?.message).toContain('X+');
    expect(d?.message).toContain('0.000mm');
  });
});
