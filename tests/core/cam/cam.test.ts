import { describe, expect, it } from 'vitest';
import { buildChain, orient, signedArea } from '../../../src/core/cam/chain';
import { parseDxf, writeDxf } from '../../../src/core/cam/dxf';
import { recommend } from '../../../src/core/cam/feeds';
import { depthLevels, generateProgram, nearestOrder } from '../../../src/core/cam/generate';
import { arcThrough, type Entity } from '../../../src/core/cam/geometry';
import { emptyJob, newContourOp, newDrillOp, type CamJob } from '../../../src/core/cam/job';
import { fmt } from '../../../src/core/cam/post';
import { checkCuttingConditions, millToolInfo } from '../../../src/core/conditions';
import { demoMachineSetup, demoSimSetup } from '../../../src/core/demo';
import { isMotion } from '../../../src/core/interp';
import { MATERIALS } from '../../../src/core/materials';
import { CamCode } from '../../../src/core/messages';
import { analyzeProgram } from '../../../src/core/pipeline';

const line = (id: string, ax: number, ay: number, bx: number, by: number): Entity => ({ id, kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } });
/** 사각형 (0,0)-(w,h), 일부러 순서·방향을 섞는다 */
const rect = (w: number, h: number): Entity[] => [
  line('r1', 0, 0, w, 0),
  line('r3', w, h, 0, h),
  line('r2', w, 0, w, h),
  line('r4', 0, 0, 0, h),
];

describe('형상·체인', () => {
  it('세 점 원호: 중심·반경, 늘 CCW 로 저장', () => {
    const a = arcThrough({ x: 10, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0 });
    expect(a?.c.x).toBeCloseTo(0, 9);
    expect(a?.r).toBeCloseTo(10, 9);
    expect(arcThrough({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })).toBeUndefined();
  });

  it('순서·방향이 섞인 사각형 → 닫힌 체인, 원하는 방향으로 돌릴 수 있다', () => {
    const r = buildChain(rect(80, 60));
    expect(r.chain?.closed).toBe(true);
    expect(r.chain?.segs).toHaveLength(4);
    const c = r.chain;
    if (!c) return;
    expect(Math.abs(signedArea(c))).toBeCloseTo(4800, 6);
    expect(signedArea(orient(c, false))).toBeLessThan(0);
  });

  it('끊긴 곳·갈래는 오류, 원 하나는 닫힌 체인', () => {
    expect(buildChain([line('a', 0, 0, 10, 0), line('b', 11, 0, 20, 0)]).error).toBe('gap');
    expect(buildChain([line('a', 0, 0, 10, 0), line('b', 10, 0, 20, 0), line('c', 10, 0, 10, 10)]).error).toBe('branch');
    expect(buildChain([{ id: 'c', kind: 'circle', c: { x: 0, y: 0 }, r: 5 }]).chain?.closed).toBe(true);
  });
});

describe('DXF', () => {
  const sample = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '10', '21', '0',
    '0', 'CIRCLE', '8', '0', '10', '5', '20', '5', '40', '2.5',
    '0', 'ARC', '8', '0', '10', '0', '20', '0', '40', '10', '50', '0', '51', '90',
    // 반원(bulge 1) 이 들어간 닫힌 폴리라인: (0,0)→(20,0) 직선, (20,0)→(20,10) 반원, (20,10)→(0,10), 닫힘
    '0', 'LWPOLYLINE', '8', '0', '90', '3', '70', '1', '10', '0', '20', '0', '10', '20', '20', '0', '42', '1', '10', '20', '20', '10',
    '0', 'TEXT', '8', '0', '1', 'HELLO',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  it('선·원·원호·폴리라인(bulge) 을 읽고, 문자는 건너뛴다', () => {
    const r = parseDxf(sample);
    expect(r.error).toBeUndefined();
    expect(r.entities.map((e) => e.kind)).toEqual(['line', 'circle', 'arc', 'line', 'arc', 'line']);
    expect(r.skipped).toEqual({ TEXT: 1 });
    const bulgeArc = r.entities[4];
    expect(bulgeArc?.kind === 'arc' && bulgeArc.r).toBeCloseTo(5, 6);
    // 폴리라인 세 조각은 닫힌 체인
    expect(buildChain(r.entities.slice(3)).chain?.closed).toBe(true);
  });

  it('인치 도면은 mm 로, 저장 → 다시 읽기', () => {
    const inch = sample.replace("'70', '4'", '').replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n1');
    const r = parseDxf(inch);
    const l = r.entities[0];
    expect(l?.kind === 'line' && l.b.x).toBeCloseTo(254, 6);
    const back = parseDxf(writeDxf(parseDxf(sample).entities));
    expect(back.entities.map((e) => e.kind)).toEqual(['line', 'circle', 'arc', 'line', 'arc', 'line']);
  });

  it('DXF 가 아니면 형식 오류', () => {
    expect(parseDxf('hello world').error).toBe('format');
  });
});

describe('포스트·보조 계산', () => {
  it('좌표는 소수점을 꼭 붙인다', () => {
    expect([fmt(10), fmt(10.5), fmt(-0.25), fmt(0), fmt(1 / 3)]).toEqual(['10.', '10.5', '-0.25', '0.', '0.333']);
  });

  it('층 깊이, 가까운 차례', () => {
    expect(depthLevels(3, 1.5)).toEqual([1.5, 3]);
    expect(depthLevels(4, 1.5)).toEqual([1.5, 3, 4]);
    expect(nearestOrder([{ x: 50, y: 0 }, { x: 5, y: 0 }, { x: 20, y: 0 }]).map((p) => p.x)).toEqual([5, 20, 50]);
  });

  it('추천 조건은 소재의 권장 범위 안', () => {
    const tools = demoSimSetup().tools;
    for (const m of Object.values(MATERIALS)) {
      for (const t of Object.values(tools)) {
        const r = recommend(t, m);
        const vc = (Math.PI * t.diameter * r.rpm) / 1000;
        const range = t.kind === 'drill' ? m.drill : m.endmill;
        expect(vc).toBeLessThanOrEqual(range.vc[1]);
      }
    }
  });
});

describe('CAM 작업 → NC 프로그램 → 검사·모의 가공', () => {
  const tools = demoSimSetup().tools;
  const material = MATERIALS.AL6061;
  const must = <T>(v: T | undefined): T => {
    if (v === undefined) throw new Error('demo tool missing');
    return v;
  };
  const t1 = must(tools[1]);
  const t2 = must(tools[2]);
  const t3 = must(tools[3]);

  function job(): CamJob {
    const j = emptyJob();
    j.entities = [
      ...rect(80, 60),
      { id: 'c1', kind: 'circle', c: { x: 40, y: 30 }, r: 10 },
      { id: 'h1', kind: 'circle', c: { x: 10, y: 10 }, r: 3 },
      { id: 'h2', kind: 'circle', c: { x: 70, y: 50 }, r: 3 },
      { id: 'p1', kind: 'point', p: { x: 70, y: 10 } },
    ];
    j.ops = [
      newContourOp('o1', 'OUTER', ['r1', 'r2', 'r3', 'r4'], 1, recommend(t1, material)),
      { ...newContourOp('o2', 'BORE D20', ['c1'], 3, recommend(t3, material)), side: 'inside', depth: 4, stepDown: 2, lead: 5 },
      newDrillOp('o3', 'HOLES', ['h1', 'h2', 'p1'], 2, recommend(t2, material)),
    ];
    return j;
  }

  it('만든 프로그램은 오류·충돌 없이 끝까지, 절삭 조건도 소재 범위 안', () => {
    const r = generateProgram(job(), { tools, material });
    expect(r.diagnostics).toEqual([]);
    const sim = demoSimSetup();
    sim.cellSize = 0.5;
    const a = analyzeProgram(r.source, demoMachineSetup(), sim);
    expect(a.diagnostics).toEqual([]);
    expect(a.interp.completed).toBe(true);
    expect(a.sim.collisions).toEqual([]);
    expect(a.sim.removedVolume).toBeGreaterThan(0);
    const motions = a.interp.timeline.filter(isMotion);
    expect(checkCuttingConditions(motions, material, millToolInfo(tools))).toEqual([]);
  });

  it('바깥 윤곽 = 시계 방향 + G41, 공구 3개, 드릴은 G83', () => {
    const src = generateProgram(job(), { tools, material }).source;
    expect(src).toContain('G41 G01');
    expect(src).toContain('D01');
    expect(src).toContain('D03');
    expect(src.match(/M06/g)).toHaveLength(3);
    expect(src).toMatch(/G99 G83 X10\. Y10\. Z-10\. R2\. Q3\./);
    expect(src.trim().endsWith('%')).toBe(true);
  });

  it('안쪽 원 윤곽: 지름 20 구멍이 깎인다 (부피 ≈ π·10²·4)', () => {
    const j = job();
    j.ops = j.ops.filter((o) => o.id === 'o2');
    const r = generateProgram(j, { tools, material });
    const sim = demoSimSetup();
    sim.cellSize = 0.25;
    const a = analyzeProgram(r.source, demoMachineSetup(), sim);
    expect(a.diagnostics).toEqual([]);
    // 보정한 공구는 원 안쪽 고리(반경 4~10)만 깎는다 (가운데는 2단계 포켓에서)
    const ring = Math.PI * (10 * 10 - 4 * 4) * 4;
    expect(Math.abs(a.sim.removedVolume - ring) / ring).toBeLessThan(0.08);
  });

  it('작업 오류: 형상 없음, 끊긴 형상, 공구 없음, 날 길이 초과', () => {
    const j = job();
    j.ops = [
      { ...newContourOp('a', 'EMPTY', [], 1, recommend(t1, material)) },
      { ...newContourOp('b', 'GAP', ['r1', 'r3'], 1, recommend(t1, material)) },
      { ...newContourOp('c', 'NOTOOL', ['c1'], 99, recommend(t1, material)) },
      { ...newContourOp('d', 'DEEP', ['c1'], 3, recommend(t3, material)), side: 'inside', depth: 25 },
    ];
    const codes = generateProgram(j, { tools, material }).diagnostics.map((d) => d.code);
    expect(codes).toEqual([CamCode.NoGeometry, CamCode.ChainGap, CamCode.ToolMissing, CamCode.DepthOverFlute]);
  });
});
