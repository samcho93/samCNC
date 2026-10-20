import { describe, expect, it } from 'vitest';
import { grooveCycle, threadCycle, threadDepths, type ThreadMove } from '../../../src/core/lathe/threadCycles';

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const pts = (ms: ThreadMove[]) => ms.map((m) => [m.kind, r3(m.to.r), r3(m.to.z)]);

describe('G76 절입 깊이', () => {
  it('Δd·√n, 최소 절입 Δdmin, 마지막 황삭 = k − d, 정삭 m 번', () => {
    // k 1.19, Δd 0.35, Δdmin 0.05, d 0.05, m 2
    const d = threadDepths(1.19, 0.35, 0.05, 0.05, 2).map(r3);
    expect(d).toEqual([0.35, 0.495, 0.606, 0.7, 0.783, 0.857, 0.926, 0.99, 1.05, 1.107, 1.14, 1.19, 1.19]);
  });

  it('√ 증가분이 Δdmin 보다 작아지면 Δdmin 씩', () => {
    const d = threadDepths(1, 0.3, 0.15, 0, 1).map(r3);
    // 0.3, 0.424(+0.124<0.15 → 0.45), 0.6, 0.75, 0.9, 1.0(마지막 황삭 = k), 정삭 1.0
    expect(d).toEqual([0.3, 0.45, 0.6, 0.75, 0.9, 1, 1]);
  });

  it('첫 절입이 이미 황삭 끝보다 깊으면 바로 끝 깊이', () => {
    expect(threadDepths(0.5, 0.8, 0.05, 0.1, 1).map(r3)).toEqual([0.4, 0.5]);
  });
});

describe('G76 나사 경로', () => {
  const base = { rootR: 14, endZ: -20, taper: 0, height: 1, lead: 1.5, chamfer: 0 };

  it('직각 절입(a=0): 패스마다 X 진입 → 리드로 나사 절삭 → X 로 빠짐 → 시작점', () => {
    const { moves, error } = threadCycle({ r: 16, z: 5 }, { ...base, depths: [0.5, 1], angleDeg: 0 });
    expect(error).toBeUndefined();
    expect(pts(moves)).toEqual([
      ['rapid', 14.5, 5],
      ['thread', 14.5, -20],
      ['rapid', 16, -20],
      ['rapid', 16, 5],
      ['rapid', 14, 5],
      ['thread', 14, -20],
      ['rapid', 16, -20],
      ['rapid', 16, 5],
    ]);
    expect(moves.every((m) => m.kind !== 'thread' || m.lead === 1.5)).toBe(true);
  });

  it('한쪽 날 절입(a=60): 깊이 × tan30° 만큼 시작·끝 Z 를 옮긴다', () => {
    const { moves } = threadCycle({ r: 16, z: 5 }, { ...base, depths: [0.5], angleDeg: 60 });
    const shift = 0.5 * Math.tan(Math.PI / 6);
    expect(moves[0]?.to.z).toBeCloseTo(5 + shift, 6);
    expect(moves[1]?.to.z).toBeCloseTo(-20 + shift, 6);
  });

  it('테이퍼 나사: 시작 쪽 반경 = 끝 쪽 + i', () => {
    const { moves } = threadCycle({ r: 16, z: 5 }, { ...base, taper: -1, depths: [1], angleDeg: 0 });
    expect(pts(moves).slice(0, 2)).toEqual([
      ['rapid', 13, 5],
      ['thread', 14, -20],
    ]);
  });

  it('끝 모따기: 끝에서 c 만큼 45° 로 빠진다', () => {
    const { moves } = threadCycle({ r: 16, z: 5 }, { ...base, chamfer: 1.5, depths: [1], angleDeg: 0 });
    expect(pts(moves).slice(1, 3)).toEqual([
      ['thread', 14, -18.5],
      ['thread', 15.5, -20],
    ]);
  });

  it('오류: 시작점이 나사산보다 안쪽, 리드 0', () => {
    expect(threadCycle({ r: 14, z: 5 }, { ...base, depths: [1], angleDeg: 0 }).error).toBe('inner');
    expect(threadCycle({ r: 16, z: 5 }, { ...base, lead: 0, depths: [1], angleDeg: 0 }).error).toBe('lead');
  });
});

describe('G75 홈 경로', () => {
  it('Δi 씩 쪼아 들어가고 e 만큼 후퇴, Δk 씩 Z 이동, 시작점으로', () => {
    const { moves } = grooveCycle({ r: 16, z: -23 }, { bottomR: 13, endZ: -25, peck: 1, step: 2, retract: 0.5 });
    expect(pts(moves)).toEqual([
      ['linear', 15, -23],
      ['rapid', 15.5, -23],
      ['linear', 14, -23],
      ['rapid', 14.5, -23],
      ['linear', 13, -23],
      ['rapid', 16, -23],
      ['rapid', 16, -25],
      ['linear', 15, -25],
      ['rapid', 15.5, -25],
      ['linear', 14, -25],
      ['rapid', 14.5, -25],
      ['linear', 13, -25],
      ['rapid', 16, -25],
      ['rapid', 16, -23],
    ]);
  });

  it('Z 가 같으면 한 자리, Δi 0 이면 한 번에', () => {
    const { moves } = grooveCycle({ r: 16, z: -23 }, { bottomR: 13, endZ: -23, peck: 0, step: 0, retract: 0.5 });
    expect(pts(moves)).toEqual([
      ['linear', 13, -23],
      ['rapid', 16, -23],
    ]);
  });

  it('바닥이 시작점보다 바깥이면 내경(지원 안 함)', () => {
    expect(grooveCycle({ r: 10, z: 0 }, { bottomR: 13, endZ: 0, peck: 1, step: 0, retract: 0.5 }).error).toBe('inner');
  });
});
