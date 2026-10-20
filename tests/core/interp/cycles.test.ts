import { describe, expect, it } from 'vitest';
import { InterpCode } from '../../../src/core/messages';
import { codes, ends, motions, run } from './helpers';

const START = 'G00 X0. Y0. Z10.\n';

describe('고정 사이클', () => {
  it('G81 + G99: R점으로 복귀하며 두 구멍', () => {
    const r = run(`${START}G99 G81 X10. Y0. Z-5. R2. F100\nX20.\nG80\nM30`);
    const ms = motions(r).slice(1);
    expect(ms.map((m) => m.kind)).toEqual(['rapid', 'rapid', 'linear', 'rapid', 'rapid', 'linear', 'rapid']);
    expect(ends(r).slice(1)).toEqual([
      [10, 0, 10],
      [10, 0, 2],
      [10, 0, -5],
      [10, 0, 2],
      [20, 0, 2],
      [20, 0, -5],
      [20, 0, 2],
    ]);
    expect(ms.every((m) => m.cycle === 81)).toBe(true);
  });

  it('G81 + G98: 초기점으로 복귀', () => {
    const r = run(`${START}G98 G81 X10. Y0. Z-5. R2. F100\nX20.\nG80\nM30`);
    expect(ends(r).slice(1)).toEqual([
      [10, 0, 10],
      [10, 0, 2],
      [10, 0, -5],
      [10, 0, 10],
      [20, 0, 10],
      [20, 0, 2],
      [20, 0, -5],
      [20, 0, 10],
    ]);
  });

  it('G83 심공 펙: 매번 R점까지 빠지고 직전 깊이 + d 까지 급속', () => {
    const r = run(`${START}G98 G83 X0. Y0. Z-10. R0. Q4. F100\nG80\nM30`);
    expect(ends(r).slice(1).map((p) => p[2])).toEqual([0, -4, 0, -3.5, -8, 0, -7.5, -10, 10]);
  });

  it('G73 고속 펙: d 만큼만 후퇴', () => {
    const r = run(`${START}G99 G73 Z-6. R0. Q2. F100\nG80\nM30`);
    expect(ends(r).slice(1).map((p) => p[2])).toEqual([0, -2, -1.5, -4, -3.5, -6, 0]);
  });

  it('G84 탭: 바닥에서 주축 역회전 후 이송으로 빠진다', () => {
    const r = run(`S500 M03\n${START}G99 G84 Z-10. R5. F500\nG80\nM30`);
    // [주축 M03, G00 위치결정] 다음부터가 사이클
    const cycleItems = r.timeline.slice(2);
    expect(cycleItems.map((t) => t.kind)).toEqual(['rapid', 'linear', 'spindle', 'linear', 'spindle', 'end']);
    expect(cycleItems[2]).toMatchObject({ dir: 'ccw' });
    expect(cycleItems[4]).toMatchObject({ dir: 'cw' });
  });

  it('G82 바닥 정지', () => {
    const r = run(`${START}G99 G82 Z-5. R2. P500 F100\nG80\nM30`);
    expect(r.timeline.filter((t) => t.kind === 'dwell').map((t) => t.timeSec)).toEqual([0.5]);
  });

  it('G85 보링: 이송으로 들어가고 이송으로 빠진다', () => {
    const r = run(`${START}G99 G85 Z-5. R2. F100\nG80\nM30`);
    expect(motions(r).slice(1).map((m) => m.kind)).toEqual(['rapid', 'linear', 'linear']);
  });

  it('G91 + L 반복: R 은 초기점 기준, Z 는 R점 기준', () => {
    const r = run(`${START}G91 G99 G81 X10. Z-15. R-8. L3 F100\nG90 G80\nM30`);
    const bottoms = motions(r).filter((m) => m.kind === 'linear').map((m) => [m.end.x, m.end.z]);
    expect(bottoms).toEqual([
      [10, -13],
      [20, -13],
      [30, -13],
    ]);
  });

  it('L0 은 데이터만 기억하고 가공하지 않는다', () => {
    expect(motions(run(`${START}G81 X10. Z-5. R2. L0 F100\nG80\nM30`))).toHaveLength(1);
  });

  it('G00 은 사이클을 취소한다', () => {
    const r = run(`${START}G99 G81 X10. Z-5. R2. F100\nG00 X50.\nM30`);
    const last = motions(r).at(-1);
    expect(last?.kind).toBe('rapid');
    expect(last?.cycle).toBeUndefined();
  });

  it(`${InterpCode.PlaneNotSupported}: G18 에서 고정 사이클`, () => {
    expect(codes(run(`${START}G18 G81 X10. Z-5. R2. F100\nG80\nM30`))).toEqual([InterpCode.PlaneNotSupported]);
  });
});
