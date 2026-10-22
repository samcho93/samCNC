import { describe, expect, it } from 'vitest';
import { recommend } from '../../../src/core/cam/feeds';
import { generateProgram } from '../../../src/core/cam/generate';
import { emptyJob, newSurfaceFinishOp, newSurfaceRoughOp, type CamJob } from '../../../src/core/cam/job';
import { stockWorkXY } from '../../../src/core/cam/stock';
import { dropper, heightAt, heightGrid } from '../../../src/core/cam/surface/dropCutter';
import { meshBounds, meshFromBase64, meshToBase64, parseStl, placeMesh, sampleMoldMesh, type ModelPlacement } from '../../../src/core/cam/surface/mesh';
import { simplify } from '../../../src/core/cam/surface/surface';
import { demoMachineSetup, demoSimSetup } from '../../../src/core/demo';
import { isMotion } from '../../../src/core/interp';
import { MATERIALS } from '../../../src/core/materials';
import { CamCode } from '../../../src/core/messages';
import { checkProgram } from '../../../src/core/check';
import { interpret } from '../../../src/core/interp';
import { MillSimulator } from '../../../src/core/sim/mill/simulator';
import { collisionDiagnostics } from '../../../src/core/sim/collision/report';

const tools = demoSimSetup().tools;
const material = MATERIALS.AL6061;
const stock = stockWorkXY(demoMachineSetup(), demoSimSetup());
const rec = (t: number) => {
  const tool = tools[t];
  if (!tool) throw new Error(`T${t}`);
  return recommend(tool, material);
};
const placement: ModelPlacement = { name: 'MOLD', triangles: 0, scale: 1, cx: 40, cy: 30, topZ: 0 };

describe('STL·메시', () => {
  it('ASCII·바이너리 STL 을 읽고, 저장 문자열로 되돌린다', () => {
    const ascii = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 1.5\nendloop\nendfacet\nendsolid t\n';
    const a = parseStl(new TextEncoder().encode(ascii).buffer);
    expect(Array.from(a.mesh?.positions ?? [])).toEqual([0, 0, 0, 10, 0, 0, 0, 10, 1.5]);
    const buf = new ArrayBuffer(84 + 50);
    const v = new DataView(buf);
    v.setUint32(80, 1, true);
    [0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9].forEach((x, i) => v.setFloat32(84 + i * 4, x, true));
    expect(Array.from(parseStl(buf).mesh?.positions ?? [])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(parseStl(new TextEncoder().encode('hello').buffer).error).toBe('format');
    const m = sampleMoldMesh();
    expect(meshFromBase64(meshToBase64(m))?.positions).toEqual(m.positions);
  });

  it('놓기: 윗면 Z0, XY 가운데', () => {
    const b = meshBounds(placeMesh(sampleMoldMesh(), placement).positions);
    expect(b?.max.z).toBeCloseTo(0, 5);
    expect(b?.min.z).toBeCloseTo(-18, 1);
    expect(((b?.min.x ?? 0) + (b?.max.x ?? 0)) / 2).toBeCloseTo(40, 5);
  });

  it('공구 내리기: 평면 위 볼 엔드밀은 평면 높이, 돔 꼭대기에서는 꼭대기 높이', () => {
    const placed = placeMesh(sampleMoldMesh(), placement);
    const g = heightGrid(placed, 0.2, 6);
    if (!g) throw new Error('grid');
    expect(heightAt(g, 5, 5)).toBeCloseTo(-8, 1);
    const ball = dropper(g, { kind: 'ball', diameter: 8, length: 90, fluteLength: 20 });
    expect(ball(5, 5)).toBeCloseTo(-8, 1);
    expect(ball(33.6, 30)).toBeCloseTo(0, 1);
    // 모델 밖은 바닥
    expect(ball(-20, 30)).toBeCloseTo(-18, 1);
  });

  it('같은 직선 위 점은 줄인다', () => {
    const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0, z: 0 }));
    expect(simplify(line)).toHaveLength(2);
    expect(simplify([...line.slice(0, 6), { x: 6, y: 0, z: 1 }])).toHaveLength(3);
  });
});

describe('3D 황삭·정삭', () => {
  it('모델이 없으면 오류', () => {
    const j: CamJob = { ...emptyJob(), ops: [newSurfaceRoughOp('r', 'ROUGH', 1, rec(1))] };
    expect(generateProgram(j, { tools, material, stock }).diagnostics.map((d) => d.code)).toEqual([CamCode.NoModel]);
  });

  it('황삭(T01) + 정삭(T05): 충돌 없이, 깎인 면이 모델 높이를 따른다', () => {
    const mesh = sampleMoldMesh();
    const j: CamJob = {
      ...emptyJob(),
      model: { ...placement, triangles: mesh.positions.length / 9 },
      ops: [{ ...newSurfaceRoughOp('r', 'ROUGH', 1, rec(1)), stepDown: 3 }, { ...newSurfaceFinishOp('f', 'FINISH', 5, rec(5)), stepover: 1 }],
    };
    const g = generateProgram(j, { tools, material, stock, mesh });
    expect(g.diagnostics).toEqual([]);
    const setup = demoMachineSetup();
    const sim = demoSimSetup();
    sim.cellSize = 0.5;
    const check = checkProgram(g.source);
    const run = interpret(check.parse, setup);
    expect([...check.diagnostics, ...run.diagnostics].slice(0, 3).map((d) => `${d.code} ${d.line} ${d.message}`)).toEqual([]);
    const motions = run.timeline.filter(isMotion);
    const s = new MillSimulator(motions, setup, sim);
    s.runToEnd();
    expect(collisionDiagnostics(s.summary(), [], motions, tools)).toEqual([]);
    const o = setup.workOffsets.G54;
    const map = s.map;
    const at = (x: number, y: number): number => {
      const i = Math.floor((x + o.x - map.originX) / map.cell);
      const k = Math.floor((y + o.y - map.originY) / map.cell);
      return (map.heights[k * map.nx + i] ?? NaN) - o.z;
    };
    // 평평한 곳, 돔 꼭대기, 모델 밖 (바닥)
    expect(at(8, 8)).toBeCloseTo(-8, 0);
    expect(Math.abs(at(33.6, 30))).toBeLessThan(0.3);
    expect(at(-3, 30)).toBeCloseTo(-18, 0);
  }, 30000);
});
