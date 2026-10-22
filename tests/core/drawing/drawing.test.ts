import { describe, expect, it } from 'vitest';
import { sampleById } from '../../../src/assets/samples';
import { demoMachineSetup, demoSimSetup } from '../../../src/core/demo';
import { isoLoops, signedArea } from '../../../src/core/drawing/contours';
import { sheetToDxf } from '../../../src/core/drawing/dxf';
import { latheViews } from '../../../src/core/drawing/latheViews';
import { millViews } from '../../../src/core/drawing/millViews';
import { autoPaper, autoScale, buildSheet } from '../../../src/core/drawing/sheet';
import type { DrawingSource, ThreeViews, TitleInfo } from '../../../src/core/drawing/types';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { LatheSimulator } from '../../../src/core/lathe/sim/simulator';
import { analyzeProgram } from '../../../src/core/pipeline';
import { findThreadPasses } from '../../../src/core/sim/features';
import { MillSimulator } from '../../../src/core/sim/mill/simulator';
import { findTapHoles } from '../../../src/core/sim/mill/taps';

const TITLE: TitleInfo = { name: '시험 부품', number: 'O0001', material: 'AL6061', author: '학생', date: '2026-10-23', machine: '머시닝센터' };

const notes = (v: ThreeViews): string[] => [...v.top.dims, ...v.front.dims].flatMap((d) => (d.kind === 'note' ? [d.text] : []));
const texts = (v: ThreeViews): string[] => v.front.dims.flatMap((d) => (d.kind === 'dia' || d.kind === 'note' ? [d.text ?? ''] : []));

/** 40 × 30 × 20 블록 (윗면 Z0): 20 × 10 포켓 깊이 5, Ø6 구멍 깊이 10 */
function block(): Extract<DrawingSource, { kind: 'mill' }> {
  const cell = 0.25;
  const nx = 160;
  const ny = 120;
  const heights = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * cell;
      const y = (j + 0.5) * cell;
      let z = 0;
      if (x > 10 && x < 30 && y > 10 && y < 20) z = -5;
      if (Math.hypot(x - 35, y - 25) < 3) z = -10;
      heights[j * nx + i] = z;
    }
  }
  return { kind: 'mill', grid: { originX: 100, originY: 200, cell, nx, ny, top: 0, bottom: -20 }, heights, taps: [] };
}

describe('등고선', () => {
  it('깎였나(0)/아니나(1) 0.5 등고선: 구멍 경계는 닫힌 고리 하나, 넓이 ≈ πr², 깎인 쪽이 왼쪽 (반시계)', () => {
    const n = 40;
    const loops = isoLoops(n, n, 0.5, (i, j) => (Math.hypot((i + 0.5) * 0.5 - 10, (j + 0.5) * 0.5 - 10) < 5 ? 0 : 1), 0.5, 1);
    expect(loops).toHaveLength(1);
    const a = signedArea(loops[0] ?? []);
    expect(a).toBeGreaterThan(0);
    expect(Math.abs(a - Math.PI * 25) / (Math.PI * 25)).toBeLessThan(0.03);
  });
});

describe('머시닝센터 3면도', () => {
  it('평면도: 바깥 40 × 30, 구멍 Ø6 (중심 35, 25) 과 호칭, 포켓 윤곽', () => {
    const v = millViews(block());
    expect(v.top.box.max).toEqual({ x: 40, y: 30 });
    const hole = v.top.circles.find((c) => c.kind === 'visible');
    expect(hole?.r).toBeCloseTo(3, 1);
    expect(hole?.c.x).toBeCloseTo(35, 1);
    expect(hole?.c.y).toBeCloseTo(25, 1);
    expect(notes(v)).toEqual(['Ø6 깊이 10']);
    const hs = v.top.dims.flatMap((d) => (d.kind === 'h' ? [d.x2 - d.x1] : []));
    const vs = v.top.dims.flatMap((d) => (d.kind === 'v' ? [d.y2 - d.y1] : []));
    expect(hs).toEqual(expect.arrayContaining([40, 35]));
    expect(vs).toEqual(expect.arrayContaining([30, 25]));
  });

  it('정면도: 높이 20, 포켓 바닥은 숨은선, 포켓 깊이 치수 (윗면부터 5)', () => {
    const v = millViews(block());
    expect(v.front.box.max).toEqual({ x: 40, y: 20 });
    const floor = v.front.segs.filter((s) => s.kind === 'hidden' && Math.abs(s.a.y - 15) < 0.05 && Math.abs(s.b.y - 15) < 0.05);
    expect(floor.length).toBeGreaterThan(0);
    expect(v.front.segs.some((s) => s.kind === 'visible' && Math.abs(s.a.y - 15) < 0.05 && Math.abs(s.b.y - 15) < 0.05)).toBe(false);
    const depth = v.front.dims.flatMap((d) => (d.kind === 'v' ? [[d.y1, d.y2]] : []));
    expect(depth).toEqual(expect.arrayContaining([[15, 20], [0, 20]]));
  });

  it('36-multi-tool: 탭·리머·드릴 구멍 호칭 (같은 구멍끼리 묶음)', { timeout: 30000 }, () => {
    const s = sampleById('36-multi-tool');
    const sim = demoSimSetup();
    const setup = demoMachineSetup();
    const r = analyzeProgram(s?.source ?? '', setup, sim);
    const m = new MillSimulator(r.motions, setup, sim);
    m.runToEnd();
    const v = millViews({ kind: 'mill', grid: m.map, heights: m.map.heights, taps: findTapHoles(r.motions, sim.tools) });
    const n = notes(v);
    expect(n).toEqual(expect.arrayContaining(['M10×1.5 깊이 13.5', '4-M6×1 깊이 11.5', 'Ø10 깊이 11']));
    expect(n.some((t) => t.startsWith('2-Ø6 '))).toBe(true);
    // 탭: 안지름 원(외형선) + 호칭 지름 3/4 원(가는 실선)
    expect(v.top.circles.filter((c) => c.kind === 'thin' && c.a1 === 270)).toHaveLength(5);
  });
});

describe('선반 3면도', () => {
  /** Ø40 (Z−30 ~ −15) + Ø30 (Z−15 ~ 0), 끝면 너머 1 mm 빈칸 */
  function shaft(): Extract<DrawingSource, { kind: 'lathe' }> {
    const cell = 0.05;
    const nx = 620;
    const heights = new Float32Array(nx * 2);
    for (let i = 0; i < nx; i++) {
      const z = -30 + (i + 0.5) * cell;
      heights[i] = z > 0 ? 0 : z > -15 ? 15 : 20;
    }
    return { kind: 'lathe', grid: { originX: -30, originY: 0, cell, nx, ny: 2, top: 25, bottom: 0 }, heights, threads: [] };
  }

  it('정면도 지름 Ø40·Ø30, 끝면부터 단 15, 전체 30, 우측면도 동심원', () => {
    const v = latheViews(shaft());
    expect(texts(v).sort()).toEqual(['Ø30', 'Ø40']);
    const hs = v.front.dims.flatMap((d) => (d.kind === 'h' ? [Math.round((d.x2 - d.x1) * 100) / 100] : []));
    expect(hs).toEqual([15, 30]);
    expect(v.right.circles.map((c) => [c.r, c.kind]).sort()).toEqual([
      [15, 'visible'],
      [20, 'visible'],
    ]);
  });

  it('L28-multi-tool: 나사 M40×1.5, 보링 Ø24 깊이 22, 도피 홈 Ø36', { timeout: 30000 }, () => {
    const s = sampleById('L28-multi-tool');
    const sim = demoLatheSimSetup();
    const r = analyzeLatheProgram(s?.source ?? '', demoLatheSetup(), sim);
    const m = new LatheSimulator(r.motions, sim);
    m.runToEnd();
    const p = m.map;
    const threads = findThreadPasses(r.motions, sim).map((t) => {
      let root = Infinity;
      let crest = 0;
      for (let i = 0; i < p.nx; i++) {
        const z = p.originX + (i + 0.5) * p.cell;
        const o = p.heights[i] ?? 0;
        if (z < t.z0 || z > t.z1 || o <= (p.heights[p.nx + i] ?? 0)) continue;
        root = Math.min(root, o);
        crest = Math.max(crest, o);
      }
      return { z0: t.z0, z1: t.z1, lead: t.lead, root, crest };
    });
    const v = latheViews({ kind: 'lathe', grid: p, heights: p.heights, threads });
    expect(texts(v)).toEqual(expect.arrayContaining(['M40×1.5', 'Ø46', 'Ø36', 'Ø24 깊이 22']));
  });
});

describe('도면 한 장', () => {
  it('작은 부품은 A4 1:1, 큰 부품은 줄인다', () => {
    const v = millViews(block());
    expect(autoPaper(v)).toBe('A4');
    expect(autoScale(v, 'A4')).toBeGreaterThanOrEqual(1);
    const big: ThreeViews = {
      front: { ...v.front, box: { min: { x: 0, y: 0 }, max: { x: 400, y: 50 } } },
      top: { ...v.top, box: { min: { x: 0, y: 0 }, max: { x: 400, y: 300 } } },
      right: { ...v.right, box: { min: { x: 0, y: 0 }, max: { x: 300, y: 50 } } },
    };
    expect(autoScale(big, 'A4')).toBeLessThan(1);
  });

  it('DXF (R12): 레이어·선 종류, 지름 %%c, 한글 \\U+ 로', () => {
    const v = millViews(block());
    const sheet = buildSheet(v, TITLE, 'A4', 1);
    const dxf = sheetToDxf(sheet);
    expect(dxf).toContain('AC1009');
    for (const name of ['OUTLINE', 'HIDDEN', 'CENTER', 'DIM', 'BORDER']) expect(dxf).toContain(`\r\n${name}\r\n`);
    expect(dxf).toContain('%%c6 \\U+AE4A\\U+C774 10');
    // 표제란: 도 명 · 3각법
    expect(dxf).toContain('\\U+B3C4 \\U+BA85');
    expect(dxf).toContain('3\\U+AC01\\U+BC95');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
    expect(sheet.entities.filter((e) => e.type === 'line' && e.layer === 'hidden').length).toBeGreaterThan(0);
  });
});
