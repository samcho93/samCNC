import { describe, expect, it } from 'vitest';
import { recommend } from '../../../src/core/cam/feeds';
import { generateProgram } from '../../../src/core/cam/generate';
import type { Entity } from '../../../src/core/cam/geometry';
import { emptyJob, newChamferOp, newContourOp, newDrillOp, newFaceOp, newPocketOp, type CamJob, type CamOp } from '../../../src/core/cam/job';
import { stockWorkXY } from '../../../src/core/cam/stock';
import { checkCuttingConditions, millToolInfo } from '../../../src/core/conditions';
import { demoMachineSetup, demoSimSetup } from '../../../src/core/demo';
import { isMotion } from '../../../src/core/interp';
import { MATERIALS } from '../../../src/core/materials';
import { CamCode } from '../../../src/core/messages';
import { analyzeProgram } from '../../../src/core/pipeline';

const tools = demoSimSetup().tools;
const material = MATERIALS.AL6061;
const stock = stockWorkXY(demoMachineSetup(), demoSimSetup());
const rec = (t: number) => {
  const tool = tools[t];
  if (!tool) throw new Error(`T${t} missing`);
  return recommend(tool, material);
};
const line = (id: string, ax: number, ay: number, bx: number, by: number): Entity => ({ id, kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } });
const rect = (p: string, x0: number, y0: number, w: number, h: number): Entity[] => [
  line(`${p}1`, x0, y0, x0 + w, y0),
  line(`${p}2`, x0 + w, y0, x0 + w, y0 + h),
  line(`${p}3`, x0 + w, y0 + h, x0, y0 + h),
  line(`${p}4`, x0, y0 + h, x0, y0),
];

function run(entities: Entity[], ops: CamOp[], cell = 0.25) {
  const j: CamJob = { ...emptyJob(), entities, ops };
  const g = generateProgram(j, { tools, material, stock });
  const sim = demoSimSetup();
  sim.cellSize = cell;
  const a = analyzeProgram(g.source, demoMachineSetup(), sim);
  return { g, a };
}

describe('포켓', () => {
  const ents = [...rect('r', 20, 15, 40, 30), { id: 'c', kind: 'circle', c: { x: 40, y: 30 }, r: 5 } as Entity];
  const op = { ...newPocketOp('p', 'POCKET', ['r1', 'r2', 'r3', 'r4', 'c'], 3, rec(3)), depth: 6, stepDown: 1.5 };

  it('섬이 있는 사각 포켓: 오류·충돌 없이, 깎인 부피 ≈ (사각 − 섬 − 모서리 R) × 깊이', () => {
    const { g, a } = run(ents, [op]);
    expect(g.diagnostics).toEqual([]);
    expect(a.diagnostics).toEqual([]);
    expect(a.sim.collisions).toEqual([]);
    expect(g.source).not.toMatch(/G4[12]/);
    const corner = 4 * 9 * (1 - Math.PI / 4);
    const expected = (40 * 30 - Math.PI * 25 - corner) * 6;
    expect(Math.abs(a.sim.removedVolume - expected) / expected).toBeLessThan(0.04);
    expect(checkCuttingConditions(a.interp.timeline.filter(isMotion), material, millToolInfo(tools))).toEqual([]);
  });

  it('경사 진입: 첫 층은 Z 가 조금씩 내려간다 (수직으로 바로 내려가지 않음)', () => {
    const { g } = run(ents, [op]);
    const zMoves = g.source.split('\n').filter((l) => /G01 X.* Y.* Z-/.test(l));
    expect(zMoves.length).toBeGreaterThan(1);
  });

  it('열린 형상·공구가 큰 경우는 오류', () => {
    const open = run([line('a', 0, 0, 10, 0), line('b', 10, 0, 10, 10)], [{ ...op, entityIds: ['a', 'b'] }]);
    expect(open.g.diagnostics.map((d) => d.code)).toEqual([CamCode.NeedClosed]);
    const small = run([{ id: 'c', kind: 'circle', c: { x: 10, y: 10 }, r: 2.5 }], [{ ...op, entityIds: ['c'] }]);
    expect(small.g.diagnostics.map((d) => d.code)).toEqual([CamCode.ToolTooBig]);
  });
});

describe('면삭', () => {
  it('형상을 고르지 않으면 소재 윗면 전체를 0.5 깎는다', () => {
    const { g, a } = run([], [newFaceOp('f', 'FACE', [], 1, rec(1))], 0.5);
    expect(g.diagnostics).toEqual([]);
    expect(a.diagnostics).toEqual([]);
    expect(a.sim.collisions).toEqual([]);
    const expected = (stock.max.x - stock.min.x) * (stock.max.y - stock.min.y) * 0.5;
    expect(Math.abs(a.sim.removedVolume - expected) / expected).toBeLessThan(0.02);
  });
});

describe('모따기', () => {
  const ents = rect('r', 0, 0, 80, 60);
  const ids = ['r1', 'r2', 'r3', 'r4'];
  const contour = { ...newContourOp('o', 'OUTER', ids, 1, rec(1)), depth: 5, stepDown: 2.5 };

  it('바깥 윤곽 뒤 C1 모따기: 더 깎인 부피 ≈ 둘레 × C²/2', () => {
    const base = run(ents, [contour]);
    const both = run(ents, [contour, newChamferOp('c', 'C1', ids, 6, rec(6))]);
    expect(both.g.diagnostics).toEqual([]);
    expect(both.a.diagnostics).toEqual([]);
    expect(both.a.sim.collisions).toEqual([]);
    const extra = both.a.sim.removedVolume - base.a.sim.removedVolume;
    const expected = 280 * 0.5;
    expect(Math.abs(extra - expected) / expected).toBeLessThan(0.2);
  });

  it('모따기 공구가 아니거나 폭이 너무 크면 오류', () => {
    const wrong = run(ents, [newChamferOp('c', 'C1', ids, 1, rec(1))]);
    expect(wrong.g.diagnostics.map((d) => d.code)).toContain(CamCode.NotChamferTool);
    const wide = run(ents, [{ ...newChamferOp('c', 'C9', ids, 6, rec(6)), width: 9 }]);
    expect(wide.g.diagnostics.map((d) => d.code)).toContain(CamCode.ChamferTooWide);
  });
});

describe('여러 작업 한 프로그램', () => {
  it('면삭 → 바깥 윤곽 → 섬 포켓 → 모따기 → 드릴: 오류·충돌 없음', () => {
    const outer = rect('o', 0, 0, 80, 60);
    const pocket = rect('p', 15, 15, 40, 30);
    const ents: Entity[] = [
      ...outer,
      ...pocket,
      { id: 'is', kind: 'circle', c: { x: 35, y: 30 }, r: 6 },
      { id: 'h1', kind: 'point', p: { x: 68, y: 12 } },
      { id: 'h2', kind: 'point', p: { x: 68, y: 48 } },
    ];
    const oIds = outer.map((e) => e.id);
    const ops: CamOp[] = [
      newFaceOp('f', 'FACE', [], 1, rec(1)),
      newContourOp('c', 'OUTER', oIds, 1, rec(1)),
      newPocketOp('p', 'POCKET', [...pocket.map((e) => e.id), 'is'], 3, rec(3)),
      newChamferOp('ch', 'C1', oIds, 6, rec(6)),
      { ...newDrillOp('d', 'HOLES', ['h1', 'h2'], 2, rec(2)) },
    ];
    const { g, a } = run(ents, ops, 0.5);
    expect(g.diagnostics).toEqual([]);
    expect(a.diagnostics).toEqual([]);
    expect(a.sim.collisions).toEqual([]);
    expect(a.interp.completed).toBe(true);
  });
});
