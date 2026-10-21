import { describe, expect, it } from 'vitest';
import type { Entity } from '../../../src/core/cam/geometry';
import { recommendLathe } from '../../../src/core/cam/lathe/feeds';
import { latheProfileFromMesh, longestAxis, revolveMesh } from '../../../src/core/cam/lathe/fromMesh';
import { generateLatheProgram } from '../../../src/core/cam/lathe/generate';
import { emptyLatheJob, newLatheOp, type LatheCamJob, type LatheOp, type LatheOpKind } from '../../../src/core/cam/lathe/job';
import { checkCuttingConditions, latheToolInfo } from '../../../src/core/conditions';
import { demoLatheSetup, demoLatheSimSetup } from '../../../src/core/lathe/demo';
import { analyzeLatheProgram } from '../../../src/core/lathe/pipeline';
import { MATERIALS } from '../../../src/core/materials';
import { CamCode } from '../../../src/core/messages';

const material = MATERIALS.S45C;
const sim = demoLatheSimSetup();
const ctx = { tools: sim.tools, material, stock: sim.stock };
const rec = recommendLathe(material, 2000, { groove: 30, thread: 30, drill: 5 });
const L = (id: string, z0: number, r0: number, z1: number, r1: number): Entity => ({ id, kind: 'line', a: { x: z0, y: r0 }, b: { x: z1, y: r1 } });
/** 반단면: 끝면 Ø26 → C1.5 → Ø29.8 (Z−25 까지) → Ø40 (Z−40 까지) — 일부러 척 쪽에서 그린다 */
const profile: Entity[] = [L('e4', -25, 20, -40, 20), L('e3', -25, 14.9, -25, 20), L('e2', -1.5, 14.9, -25, 14.9), L('e1', 0, 13, -1.5, 14.9)];
const pids = profile.map((e) => e.id);

function op(kind: LatheOpKind, tool: number, patch: Partial<LatheOp> = {}, ids: string[] = []): LatheOp {
  return { ...newLatheOp(kind, kind, kind.toUpperCase(), ids, tool, rec, { finishTool: 3 }), ...patch } as LatheOp;
}

function job(ops: LatheOp[]): LatheCamJob {
  return { ...emptyLatheJob(), entities: profile, ops };
}

function radiusAt(a: ReturnType<typeof analyzeLatheProgram>, z: number): number {
  const p = a.profile;
  const i = Math.floor((z - p.originX) / p.cell);
  return p.heights[i] ?? NaN;
}

describe('선반 CAM', () => {
  const all = [
    op('face', 1),
    op('profile', 1, {}, pids),
    op('groove', 7, { zLeft: -25, width: 5, bottomDia: 26, topDia: 29.8 } as Partial<LatheOp>),
    op('thread', 9, { majorDia: 29.8, pitch: 1.5, zStart: 5, zEnd: -21.5 } as Partial<LatheOp>),
    op('drill', 5, { depth: 6 } as Partial<LatheOp>),
  ];

  it('끝면 → G71/G70 → 홈 → 나사 → 센터 드릴: 오류·충돌 없이, 형상대로 깎인다', () => {
    const g = generateLatheProgram(job(all), ctx);
    expect(g.diagnostics).toEqual([]);
    const a = analyzeLatheProgram(g.source, demoLatheSetup(), demoLatheSimSetup());
    expect(a.diagnostics).toEqual([]);
    expect(a.interp.completed).toBe(true);
    expect(a.sim.collisions).toEqual([]);
    expect(radiusAt(a, -32)).toBeCloseTo(20, 1);
    expect(radiusAt(a, -23.5)).toBeCloseTo(13, 1);
    // 나사 부분은 골 지름까지 (29.8 − 2 × 0.92) / 2
    expect(radiusAt(a, -10)).toBeLessThan(14.9);
    expect(radiusAt(a, -10)).toBeGreaterThan(13.9);
    // 끝면은 Z0 까지
    expect(radiusAt(a, 0.5)).toBeCloseTo(0, 3);
    expect(checkCuttingConditions(a.motions, material, latheToolInfo(sim.tools))).toEqual([]);
  });

  it('형상 블록은 끝면 쪽에서 시작하고 G71 P·Q 가 그 블록을 가리킨다', () => {
    const src = generateLatheProgram(job([op('profile', 1, {}, pids)]), ctx).source;
    const m = /G71 P(\d+) Q(\d+)/.exec(src);
    expect(m).not.toBeNull();
    const lines = src.split('\n');
    const pLine = lines.find((l) => l.startsWith(`N${m?.[1]} `));
    expect(pLine).toBe(`N${m?.[1]} G00 X26.`);
    expect(lines.find((l) => l.startsWith(`N${m?.[2]} `))).toContain('X52.');
    expect(src).toMatch(/G70 P\d+ Q\d+/);
    expect(src).toContain('G42 G00');
  });

  it('정삭만: G42 로 형상을 그대로 따라가고 원호는 R 지령', () => {
    const arc: Entity[] = [L('a', 0, 10, -10, 10), { id: 'b', kind: 'arc', c: { x: -10, y: 15 }, r: 5, start: Math.PI, end: -Math.PI / 2 }, L('c', -15, 15, -30, 15)];
    const j = { ...emptyLatheJob(), entities: arc, ops: [op('profile', 3, { mode: 'finish' } as Partial<LatheOp>, ['a', 'b', 'c'])] };
    const g = generateLatheProgram(j, ctx);
    expect(g.diagnostics).toEqual([]);
    expect(g.source).not.toContain('G71');
    expect(g.source).toMatch(/G02 X30\. Z-15\. R5\./);
    const a = analyzeLatheProgram(g.source, demoLatheSetup(), demoLatheSimSetup());
    expect(a.diagnostics).toEqual([]);
  });

  it('작업 오류: 닫힌 형상, 중심선 아래, 좁은 홈, 나사 Z 순서, 맞지 않는 공구', () => {
    const closed: Entity[] = [{ id: 'c', kind: 'circle', c: { x: -10, y: 10 }, r: 3 }, L('n', 0, -2, -5, 5)];
    const j = {
      ...emptyLatheJob(),
      entities: closed,
      ops: [
        op('profile', 1, {}, ['c']),
        op('profile', 1, {}, ['n']),
        op('groove', 7, { width: 2 } as Partial<LatheOp>),
        op('thread', 9, { zStart: -30, zEnd: -10 } as Partial<LatheOp>),
        op('drill', 1),
      ],
    };
    const codes = generateLatheProgram(j, ctx).diagnostics.map((d) => d.code);
    expect(codes).toEqual([CamCode.LatheProfileClosed, CamCode.BelowAxis, CamCode.GrooveNarrow, CamCode.ThreadZOrder, CamCode.WrongLatheTool]);
  });
});

describe('STL 회전체 → 선반 형상', () => {
  // 척 쪽 Ø40 (길이 20) → Ø29.8 → 끝 C1.9 (끝면 Ø26). Z 축이 길이 방향
  const r = (a: number): number => (a < 20 ? 20 : a < 48 ? 14.9 : 14.9 - (a - 48) * 0.95);
  const mesh = revolveMesh(r, 50, 64, 0.25);

  it('가장 긴 축 = 길이 방향, 끝면 Z0 에서 척 쪽으로 반경이 맞는 선 형상', () => {
    expect(longestAxis(mesh)).toBe('z');
    const p = latheProfileFromMesh(mesh, 'z');
    expect(p?.length).toBeCloseTo(50, 3);
    expect(p?.maxDiameter).toBeCloseTo(40, 1);
    const first = p?.entities[0];
    expect(first?.kind === 'line' && first.a.x).toBeCloseTo(0, 3);
    expect(first?.kind === 'line' && first.a.y).toBeCloseTo(13, 1);
    expect(p && p.entities.length).toBeLessThan(20);
  });

  it('그 형상으로 G71/G70 → 깎인 반경이 모델과 같다', () => {
    const p = latheProfileFromMesh(mesh, 'z');
    if (!p) throw new Error('profile');
    const j = { ...emptyLatheJob(), entities: p.entities, ops: [op('profile', 1, {}, p.entities.map((e) => e.id))] };
    const g = generateLatheProgram(j, ctx);
    expect(g.diagnostics).toEqual([]);
    const a = analyzeLatheProgram(g.source, demoLatheSetup(), demoLatheSimSetup());
    expect(a.diagnostics.map((d) => `${d.code} ${d.message} ${g.source.split('\n')[d.line - 1]}`)).toEqual([]);
    expect(radiusAt(a, -10)).toBeCloseTo(14.9, 1);
    expect(radiusAt(a, -40)).toBeCloseTo(20, 1);
  });
});
