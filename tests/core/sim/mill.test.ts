import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { defaultSetup, interpret, isMotion, type MachineSetup } from '../../../src/core/interp';
import { applyRect, createHeightMap, extractRect, MAX_CELLS, type HeightMap } from '../../../src/core/sim/mill/heightmap';
import { MillSimulator, type SimSetup } from '../../../src/core/sim/mill/simulator';
import type { ToolDef } from '../../../src/core/sim/mill/tool';

/** 작업 원점: 기계 Z -200 (소재 윗면 = 작업 Z0) */
const WORK_Z = -200;
const FLAT10: ToolDef = { kind: 'flat', diameter: 10, length: 50, fluteLength: 30 };
const BALL10: ToolDef = { kind: 'ball', diameter: 10, length: 50, fluteLength: 30 };
const FLAT2: ToolDef = { kind: 'flat', diameter: 2, length: 50, fluteLength: 10 };
const DRILL6: ToolDef = { kind: 'drill', diameter: 6, length: 50, fluteLength: 40 };

const PREFIX = 'T01 M06\nG54 G90 G00 X20. Y20. S1000 M03\nG43 Z5. H01\n';

function machine(h1 = 50): MachineSetup {
  const s = defaultSetup();
  s.workOffsets.G54 = { x: 0, y: 0, z: WORK_Z };
  s.lengthOffsets = { 1: h1 };
  return s;
}

function simulate(body: string, tool: ToolDef, opts: { h1?: number; prefix?: string; cell?: number } = {}) {
  const m = machine(opts.h1);
  const motions = interpret(parseProgram(`${opts.prefix ?? PREFIX}${body}\nM30`), m).timeline.filter(isMotion);
  const setup: SimSetup = {
    stock: { min: { x: 0, y: 0, z: -20 }, max: { x: 40, y: 40, z: 0 } },
    stockWorkOffset: 'G54',
    tools: { 1: tool },
    cellSize: opts.cell ?? 0.25,
  };
  const sim = new MillSimulator(motions, m, setup);
  return { sim, motions };
}

/** 작업 좌표 (x, y) 의 소재 높이 (작업 Z) */
function heightAt(map: HeightMap, x: number, y: number): number {
  const i = Math.floor((x - map.originX) / map.cell);
  const j = Math.floor((y - map.originY) / map.cell);
  return (map.heights[j * map.nx + i] ?? Number.NaN) - WORK_Z;
}

/** (x, y) 가 속한 격자 중심과 점 (cx, cy) 사이 거리 — 격자 중심에서 공구 형상을 비교하기 위함 */
function cellRadius(map: HeightMap, x: number, y: number, cx: number, cy: number): number {
  const i = Math.floor((x - map.originX) / map.cell);
  const j = Math.floor((y - map.originY) / map.cell);
  return Math.hypot(map.originX + (i + 0.5) * map.cell - cx, map.originY + (j + 0.5) * map.cell - cy);
}

const within = (actual: number, expected: number, ratio: number): void => {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(ratio);
};

describe('MillSimulator: 알려진 형상 회귀', () => {
  it('플랫 엔드밀 D10 수직 절입 5mm: 원기둥 부피', () => {
    const { sim } = simulate('G01 Z-5. F100\nG00 Z5.', FLAT10);
    sim.runToEnd();
    within(sim.summary().removedVolume, Math.PI * 25 * 5, 0.03);
    expect(heightAt(sim.map, 20.1, 20.1)).toBeCloseTo(-5, 4);
    expect(heightAt(sim.map, 26.1, 20.1)).toBeCloseTo(0, 4);
  });

  it('볼 엔드밀 D10 절입 5mm: 반구 부피와 바닥 형상', () => {
    const { sim } = simulate('G01 Z-5. F100\nG00 Z5.', BALL10);
    sim.runToEnd();
    within(sim.summary().removedVolume, (2 / 3) * Math.PI * 125, 0.03);
    const ball = (r: number): number => -5 + (5 - Math.sqrt(25 - r * r));
    expect(heightAt(sim.map, 20.1, 20.1)).toBeCloseTo(ball(cellRadius(sim.map, 20.1, 20.1, 20, 20)), 4);
    // 중심에서 약 3mm: 약 -4
    expect(heightAt(sim.map, 23.1, 20.1)).toBeCloseTo(ball(cellRadius(sim.map, 23.1, 20.1, 20, 20)), 4);
    expect(heightAt(sim.map, 23.1, 20.1)).toBeCloseTo(-4, 0);
  });

  it('직선 홈 (D10, 길이 20, 깊이 2): 부피와 평평한 바닥 (샘플 간격 ≤ 격자/2)', () => {
    const { sim } = simulate('G00 X10. Y20.\nG01 Z-2. F100\nX30.\nG00 Z5.', FLAT10);
    sim.runToEnd();
    within(sim.summary().removedVolume, (20 * 10 + Math.PI * 25) * 2, 0.03);
    for (let x = 10.1; x < 30; x += 0.25) {
      for (let y = 16.1; y < 24; y += 0.25) expect(heightAt(sim.map, x, y)).toBeCloseTo(-2, 4);
    }
  });

  it('사각 포켓 깊이 5mm: 부피와 깊이', () => {
    // 공구 중심 경로 15~25 사각형 → 가공 영역 = 10x10 사각형 + 반경 5 확장
    const body = 'G00 X15. Y15.\nG01 Z-5. F100\nX25.\nY25.\nX15.\nY15.\nG00 Z5.';
    const { sim } = simulate(body, FLAT10);
    sim.runToEnd();
    within(sim.summary().removedVolume, (100 + 40 * 5 + Math.PI * 25) * 5, 0.03);
    for (const [x, y] of [
      [20, 20],
      [12, 12],
      [28, 28],
      [10.2, 20],
    ] as const) {
      expect(heightAt(sim.map, x, y)).toBeCloseTo(-5, 4);
    }
    expect(heightAt(sim.map, 9.5, 20)).toBeCloseTo(0, 4);
    expect(heightAt(sim.map, 2, 2)).toBeCloseTo(0, 4);
  });

  it('원호 홈 (D2, 반경 10 원, 깊이 1): 고리 부피', () => {
    const body = 'G00 X30. Y20.\nG01 Z-1. F100\nG02 I-10. J0.\nG00 Z5.';
    const { sim } = simulate(body, FLAT2);
    sim.runToEnd();
    within(sim.summary().removedVolume, Math.PI * (11 * 11 - 9 * 9) * 1, 0.04);
    expect(heightAt(sim.map, 20.1, 30.1)).toBeCloseTo(-1, 4);
    expect(heightAt(sim.map, 20.1, 20.1)).toBeCloseTo(0, 4);
  });

  it('드릴 선단(118°) 원뿔 형상', () => {
    const { sim } = simulate('G99 G81 Z-10. R2. F100\nG80', DRILL6);
    sim.runToEnd();
    const cone = (r: number): number => -10 + r / Math.tan((59 * Math.PI) / 180);
    expect(heightAt(sim.map, 20.01, 20.01)).toBeCloseTo(cone(cellRadius(sim.map, 20.01, 20.01, 20, 20)), 4);
    expect(heightAt(sim.map, 22.6, 20.1)).toBeCloseTo(cone(cellRadius(sim.map, 22.6, 20.1, 20, 20)), 4);
  });

  it('소재 바닥 아래로는 깎지 않는다 (관통)', () => {
    const { sim } = simulate('G01 Z-30. F100\nG00 Z5.', FLAT10);
    sim.runToEnd();
    within(sim.summary().removedVolume, Math.PI * 25 * 20, 0.03);
    expect(heightAt(sim.map, 20.1, 20.1)).toBeCloseTo(-20, 4);
  });
});

describe('MillSimulator: 공구 길이와 보정', () => {
  it('실제 공구가 보정값(H)보다 10mm 길면 10mm 더 깊게 깎인다', () => {
    const { sim } = simulate('G01 Z-5. F100\nG00 Z5.', { ...FLAT10, length: 60 }, { h1: 50 });
    sim.runToEnd();
    expect(heightAt(sim.map, 20.1, 20.1)).toBeCloseTo(-15, 4);
  });

  it('G43 을 빠뜨리면 급속 이동 중 소재와 부딪힌다 (접촉 기록)', () => {
    const prefix = 'T01 M06\nG54 G90 G00 X20. Y20. S1000 M03\nZ5.\n';
    const { sim } = simulate('G00 Z50.', FLAT10, { prefix });
    sim.runToEnd();
    const contact = sim.summary().contacts[0];
    expect(contact).toMatchObject({ rapid: true, line: 3 });
  });

  it('주축 정지 상태 절삭을 기록한다', () => {
    const { sim } = simulate('M05\nG01 Z-1. F100\nG00 Z5.', FLAT10);
    sim.runToEnd();
    expect(sim.summary().contacts).toMatchObject([{ rapid: false, spindleOff: true }]);
  });

  it('공구 목록에 없는 공구는 깎지 않고 보고한다', () => {
    const prefix = 'T05 M06\nG54 G90 G00 X20. Y20. S1000 M03\nG43 Z5. H01\n';
    const { sim } = simulate('G01 Z-5. F100', FLAT10, { prefix });
    sim.runToEnd();
    expect(sim.summary()).toMatchObject({ removedVolume: 0, missingTools: [5] });
  });
});

describe('MillSimulator: 진행 제어', () => {
  it('이동 중간까지만 깎고 이어서 깎을 수 있다', () => {
    const { sim, motions } = simulate('G00 X10. Y20.\nG01 Z-2. F100\nX30.\nG00 Z5.', FLAT10);
    const slot = motions.findIndex((m) => m.kind === 'linear' && m.end.x === 30);
    sim.cutTo(slot, 0.5);
    const half = sim.summary().removedVolume;
    within(half, (10 * 10 + Math.PI * 25) * 2, 0.04);
    expect(heightAt(sim.map, 25, 20)).toBeCloseTo(0, 4);
    sim.runToEnd();
    within(sim.summary().removedVolume, (20 * 10 + Math.PI * 25) * 2, 0.03);
  });

  it('변경 영역(dirty)은 깎인 격자를 모두 포함한다', () => {
    const { sim } = simulate('G01 Z-5. F100\nG00 Z5.', FLAT10);
    const dirty = sim.runToEnd();
    const m = sim.map;
    expect(dirty).toBeDefined();
    if (!dirty) return;
    for (let j = 0; j < m.ny; j++) {
      for (let i = 0; i < m.nx; i++) {
        if ((m.heights[j * m.nx + i] ?? 0) < m.top) {
          expect(i >= dirty.i0 && i <= dirty.i1 && j >= dirty.j0 && j <= dirty.j1).toBe(true);
        }
      }
    }
  });
});

describe('heightmap', () => {
  it('격자 수가 너무 많으면 격자 크기를 키운다', () => {
    const map = createHeightMap({ min: { x: 0, y: 0, z: -1 }, max: { x: 1000, y: 1000, z: 0 } }, 0.25);
    expect(map.nx * map.ny).toBeLessThanOrEqual(MAX_CELLS);
    expect(map.cell).toBeGreaterThan(0.25);
  });

  it('영역 잘라내기/붙이기', () => {
    const map = createHeightMap({ min: { x: 0, y: 0, z: -1 }, max: { x: 4, y: 4, z: 0 } }, 1);
    map.heights.forEach((_, k) => (map.heights[k] = k));
    const rect = { i0: 1, j0: 1, i1: 2, j1: 3 };
    const data = extractRect(map, rect);
    expect([...data]).toEqual([5, 6, 9, 10, 13, 14]);
    const other = createHeightMap({ min: { x: 0, y: 0, z: -1 }, max: { x: 4, y: 4, z: 0 } }, 1);
    applyRect(other, rect, data);
    expect(other.heights[6]).toBe(6);
    expect(other.heights[0]).toBe(0);
  });
});

describe('MillSimulator: 실시간 덧붙이기 (가상 컨트롤러)', () => {
  it('이동을 덧붙여 이어서 깎고, 건너뛴 이동의 나머지는 깎지 않는다', () => {
    const { sim, motions } = simulate('G00 X10. Y20.\nG01 Z-2. F100\nX30.\nG00 Z5.', FLAT10);
    const slot = motions.findIndex((m) => m.kind === 'linear' && m.end.x === 30);
    const head = motions.slice(0, slot + 1);
    const live = new MillSimulator([], machine(), {
      stock: { min: { x: 0, y: 0, z: -20 }, max: { x: 40, y: 40, z: 0 } },
      stockWorkOffset: 'G54',
      tools: { 1: FLAT10 },
      cellSize: 0.25,
    });
    live.append(head);
    live.cutTo(slot, 0.5);
    // 리셋: 홈 이동의 나머지 절반은 버린다 (이후 이동은 실제로 멈춘 위치에서 새로 시작한다)
    live.skipTo(slot + 1);
    live.runToEnd();
    expect(heightAt(live.map, 27, 20)).toBeCloseTo(0, 4);
    expect(heightAt(live.map, 15, 20)).toBeCloseTo(-2, 4);
    expect(live.motionCount).toBe(head.length);
    expect(sim.motionCount).toBe(motions.length);
  });
});
