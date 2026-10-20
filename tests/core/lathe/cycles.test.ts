import { describe, expect, it } from 'vitest';
import { roughTurnTypeI, sampleContour, type ContourSeg, type CycleMove, type RZ } from '../../../src/core/lathe/cycles';

const line = (from: RZ, to: RZ): ContourSeg => ({ kind: 'line', from, to });
const P = { depth: 2, retract: 0.5, allowR: 0.2, allowZ: 0.1 };

/** 단차 형상 (반경): A′(10, 2) → (10, −20) → (20, −20) → (20, −40) → (26, −40) */
const STEP: ContourSeg[] = [
  line({ r: 10, z: 2 }, { r: 10, z: -20 }),
  line({ r: 10, z: -20 }, { r: 20, z: -20 }),
  line({ r: 20, z: -20 }, { r: 20, z: -40 }),
  line({ r: 20, z: -40 }, { r: 26, z: -40 }),
];
const START: RZ = { r: 26, z: 2 };

/** 절삭 끝점: 직선 절삭 바로 뒤에 45° 후퇴가 오는 점 */
function cutEnds(moves: CycleMove[], e: number): [number, number][] {
  const out: [number, number][] = [];
  moves.forEach((m, i) => {
    const next = moves[i + 1];
    if (m.kind === 'linear' && next?.kind === 'linear' && Math.abs(next.to.r - m.to.r - e) < 1e-9) {
      out.push([Math.round(m.to.r * 1000) / 1000, Math.round(m.to.z * 1000) / 1000]);
    }
  });
  return out;
}

describe('G71 Type I 외경 황삭 기하', () => {
  it('Δd 씩 들어가며 정삭 여유를 남긴 윤곽까지 Z 방향으로 깎는다', () => {
    const { moves, error } = roughTurnTypeI(START, STEP, P);
    expect(error).toBeUndefined();
    // 단: 24, 22 는 Z−39.9 까지 (r 20.2 위), 20 ~ 12 는 Z−19.9 까지. 10 은 여유선(10.2) 아래라 멈춤
    expect(cutEnds(moves, P.retract)).toEqual([
      [24, -39.9],
      [22, -39.9],
      [20, -19.9],
      [18, -19.9],
      [16, -19.9],
      [14, -19.9],
      [12, -19.9],
    ]);
  });

  it('각 단: 급속으로 X 진입 → 절삭 → 45° 후퇴(e) → 급속으로 시작 Z', () => {
    const { moves } = roughTurnTypeI(START, STEP, P);
    expect(moves.slice(0, 4)).toEqual([
      { kind: 'rapid', to: { r: 24, z: 2 } },
      { kind: 'linear', to: { r: 24, z: -39.9 } },
      { kind: 'linear', to: { r: 24.5, z: -39.4 } },
      { kind: 'rapid', to: { r: 24.5, z: 2 } },
    ]);
  });

  it('마지막에 정삭 여유만큼 옮긴 윤곽을 따라 깎고 시작점으로 돌아간다', () => {
    const { moves } = roughTurnTypeI(START, STEP, P);
    const tail = moves.slice(-7);
    expect(tail).toEqual([
      { kind: 'linear', to: { r: 10.2, z: 2.1 } },
      { kind: 'linear', to: { r: 10.2, z: -19.9 } },
      { kind: 'linear', to: { r: 20.2, z: -19.9 } },
      { kind: 'linear', to: { r: 20.2, z: -39.9 } },
      { kind: 'linear', to: { r: 26.2, z: -39.9 } },
      { kind: 'rapid', to: { r: 26.2, z: -39.9 } },
      { kind: 'rapid', to: START },
    ]);
  });

  it('원호가 있는 형상 (볼록 R5) 도 단조이면 된다', () => {
    const contour: ContourSeg[] = [
      line({ r: 15, z: 2 }, { r: 15, z: -20 }),
      { kind: 'arc', from: { r: 15, z: -20 }, to: { r: 20, z: -25 }, center: { r: 15, z: -25 }, clockwise: false },
      line({ r: 20, z: -25 }, { r: 26, z: -25 }),
    ];
    const { error, moves } = roughTurnTypeI(START, contour, { ...P, allowR: 0, allowZ: 0 });
    expect(error).toBeUndefined();
    // 단 r=18 은 원호 위에서 끊긴다: (r−15)² + (z+25)² = 25 → z = −25 + √(25 − 9) = −21
    const at18 = cutEnds(moves, P.retract).find(([r]) => r === 18);
    expect(at18?.[1]).toBeCloseTo(-21, 1);
  });

  it('원호 샘플링: 끝점이 정확하다', () => {
    const pts = sampleContour([
      { kind: 'arc', from: { r: 15, z: -20 }, to: { r: 20, z: -25 }, center: { r: 15, z: -25 }, clockwise: false },
    ]);
    expect(pts[0]).toEqual({ r: 15, z: -20 });
    expect(pts.at(-1)).toEqual({ r: 20, z: -25 });
    for (const p of pts) expect(Math.hypot(p.r - 15, p.z + 25)).toBeCloseTo(5, 6);
  });
});

describe('G71 Type I 오류', () => {
  it('오목(단조가 아닌) 형상', () => {
    const bump: ContourSeg[] = [
      line({ r: 10, z: 2 }, { r: 10, z: -10 }),
      { kind: 'arc', from: { r: 10, z: -10 }, to: { r: 10, z: -20 }, center: { r: 10, z: -15 }, clockwise: false },
    ];
    expect(roughTurnTypeI(START, bump, P).error).toBe('notMonotone');
  });

  it('형상이 시작점보다 바깥이면 내경(지원 안 함)', () => {
    expect(roughTurnTypeI({ r: 5, z: 2 }, STEP, P).error).toBe('inner');
  });

  it('절입량 0', () => {
    expect(roughTurnTypeI(START, STEP, { ...P, depth: 0 }).error).toBe('depth');
  });

  it('형상 없음', () => {
    expect(roughTurnTypeI(START, [], P).error).toBe('empty');
  });
});
