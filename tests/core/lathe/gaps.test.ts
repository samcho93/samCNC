import { describe, expect, it } from 'vitest';
import { createProfile } from '../../../src/core/lathe/sim/profile';
import { latheGaps } from '../../../src/core/lathe/sim/gaps';

/** Ø50 × (Z−60 ~ Z+1), 격자 0.5 */
const p = createProfile({ diameter: 50, faceAllowance: 1, stickOut: 60, chuckDiameter: 110, chuckLength: 40 }, 0.5);

describe('latheGaps', () => {
  it('끝면 앞(+Z)에 있으면 축 방향 거리만: 끝면 Z+1 까지', () => {
    const g = latheGaps(p, p.heights, 10, 3);
    expect(g.radial).toBeUndefined();
    expect(g.axial).toBeCloseTo(2, 6);
  });

  it('외경 위에 있으면 반경 차 (+ 는 소재 밖), 공구 끝 r 이 소재보다 크면 끝면 없음', () => {
    const g = latheGaps(p, p.heights, 25.3, -10);
    expect(g.radial).toBeCloseTo(0.3, 6);
    expect(g.axial).toBeUndefined();
  });

  it('깎인 단차: Z−20 부터 Ø40 이면, Ø44 위치의 공구 끝은 단차 면까지 축 방향 거리', () => {
    const h = Float32Array.from(p.heights);
    for (let i = 0; i < p.nx; i++) if (p.originX + (i + 0.5) * p.cell > -20) h[i] = 20;
    const g = latheGaps(p, h, 22, -15);
    expect(g.radial).toBeCloseTo(2, 6);
    expect(g.axial).toBeCloseTo(5, 6);
  });
});
