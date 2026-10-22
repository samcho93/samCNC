/**
 * 샘플 프로그램 회귀 검사: 모든 샘플을 시연용 기계 설정으로 끝까지 분석해 기대 결과와 비교한다.
 * (문법 검사 → 인터프리터 → 절삭 시뮬레이션 → 충돌 확인)
 */

import { describe, expect, it } from 'vitest';
import { SAMPLES, sampleById } from '../src/assets/samples';
import { demoMachineSetup, demoSimSetup } from '../src/core/demo';
import { analyzeProgram } from '../src/core/pipeline';
import { demoLatheSetup, demoLatheSimSetup } from '../src/core/lathe/demo';
import { analyzeLatheProgram } from '../src/core/lathe/pipeline';
import { INNER_ROW, OUTER_ROW } from '../src/core/lathe/sim/profile';
import { findThreadPasses } from '../src/core/sim/features';
import { findTapHoles } from '../src/core/sim/mill/taps';

/** 테스트 속도를 위해 격자를 조금 키운다 */
const TEST_CELL_MM = 0.5;

function analyze(id: string) {
  const sample = sampleById(id);
  if (!sample) throw new Error(`sample ${id} not found`);
  const sim = demoSimSetup();
  sim.cellSize = TEST_CELL_MM;
  return analyzeProgram(sample.source, demoMachineSetup(), sim);
}

const codes = (r: ReturnType<typeof analyze>): string[] => r.diagnostics.map((d) => d.code);

describe('샘플 목록', () => {
  it('id 가 겹치지 않고 모든 분류에 샘플이 있다', () => {
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(SAMPLES.length);
    for (const cat of ['normal', 'error', 'crash'] as const) {
      expect(SAMPLES.some((s) => s.category === cat)).toBe(true);
    }
  });

  it('모든 샘플에 설명이 있다', () => {
    expect(SAMPLES.every((s) => s.title.length > 0 && s.description.length > 0 && s.source.length > 0)).toBe(true);
  });
});

describe('정상 예제: 진단·충돌 없이 끝까지 실행된다', () => {
  const normal = SAMPLES.filter((s) => s.category === 'normal' && s.machine === 'mill');
  it.each(normal.map((s) => [s.id]))('%s', (id) => {
    const r = analyze(id);
    expect(r.diagnostics).toEqual([]);
    expect(r.interp.completed).toBe(true);
    expect(r.sim.collisions).toEqual([]);
    expect(r.travel).toEqual([]);
    expect(r.sim.removedVolume).toBeGreaterThan(0);
  });

  it('36-multi-tool: 공구 14개를 바꿔 가며 쓰고, 탭은 G84 이송 = 피치 × 회전수', () => {
    const s = sampleById('36-multi-tool');
    expect(s?.source.match(/M06/g)).toHaveLength(14);
    const tools = demoSimSetup().tools;
    // 공구 교환마다 나눠서, 탭 공구 구간의 S 와 G84 의 F 를 본다
    const taps = (s?.source.split(/\n(?=N\d+ T\d+ M06)/) ?? []).filter((c) => /N\d+ [^(\n]*G84/.test(c));
    expect(taps).toHaveLength(2);
    for (const c of taps) {
      const t = Number(/T(\d+) M06/.exec(c)?.[1]);
      const rpm = Number(/S(\d+) M03/.exec(c)?.[1]);
      const f = Number(/G84[^\n]*F(\d+)/.exec(c)?.[1]);
      expect(f).toBeCloseTo((tools[t]?.pitch ?? 0) * rpm, 6);
    }
  });

  it('36-multi-tool: 탭 구멍 5개 (M6 네 귀퉁이 Z−12, M10 가운데 Z−14) 를 찾아 나사산을 그린다', () => {
    const r = analyze('36-multi-tool');
    const holes = findTapHoles(r.motions, demoSimSetup().tools);
    const w = demoMachineSetup().workOffsets.G54;
    expect(holes.map((h) => [h.x - w.x, h.y - w.y, h.diameter, h.pitch])).toEqual([
      [8, 8, 6, 1],
      [72, 8, 6, 1],
      [72, 52, 6, 1],
      [8, 52, 6, 1],
      [40, 54, 10, 1.5],
    ]);
    expect(holes.map((h) => Math.round((h.bottom - w.z) * 1000) / 1000)).toEqual([-12, -12, -12, -12, -14]);
  });

  it('32-circle-boss: 보스 둘레 고리 부피 (반경 25~35, 깊이 5)', () => {
    const r = analyze('32-circle-boss');
    const expected = Math.PI * (35 * 35 - 25 * 25) * 5;
    expect(Math.abs(r.sim.removedVolume - expected) / expected).toBeLessThan(0.05);
  });

  it('34-bolt-circle: 지름 6 구멍 6개 (깊이 10, 선단 118°)', () => {
    const r = analyze('34-bolt-circle');
    const cone = 3 / Math.tan((59 * Math.PI) / 180);
    const one = Math.PI * 9 * (10 - cone) + (Math.PI * 9 * cone) / 3;
    expect(Math.abs(r.sim.removedVolume - 6 * one) / (6 * one)).toBeLessThan(0.1);
  });

  it('03-rect-pocket: 포켓 부피 (30×20×5, 모서리 R5 제외)', () => {
    const r = analyze('03-rect-pocket');
    const expected = (30 * 20 - 4 * (25 - (Math.PI * 25) / 4)) * 5;
    expect(Math.abs(r.sim.removedVolume - expected) / expected).toBeLessThan(0.04);
  });

  it('06-circle-pocket: 원형 포켓 부피 (지름 30 깊이 4)', () => {
    const r = analyze('06-circle-pocket');
    const expected = Math.PI * 15 * 15 * 4;
    expect(Math.abs(r.sim.removedVolume - expected) / expected).toBeLessThan(0.04);
  });

  it('01-face-milling: 윗면 전체 1mm', () => {
    const r = analyze('01-face-milling');
    const expected = 90 * 70 * 1;
    expect(Math.abs(r.sim.removedVolume - expected) / expected).toBeLessThan(0.02);
  });
});

describe('오류 찾기 연습: 숨겨 둔 오류를 모두 찾는다', () => {
  const cases: [string, string[]][] = [
    ['11-syntax-errors', ['E-SYN-001', 'W-CHK-201', 'E-SYN-006', 'E-CHK-101']],
    ['12-arc-errors', ['E-CHK-305', 'E-CHK-304', 'E-CHK-301']],
    ['13-cycle-errors', ['E-CHK-401', 'E-CHK-501', 'W-CHK-507', 'E-CHK-403']],
  ];
  it.each(cases)('%s', (id, expected) => {
    expect(codes(analyze(id))).toEqual(expect.arrayContaining(expected));
  });

  it('오류 연습 샘플의 진단은 모두 한국어 설명과 힌트가 있다', () => {
    for (const [id] of cases) {
      for (const d of analyze(id).diagnostics) {
        expect(d.message.length).toBeGreaterThan(0);
        expect(d.hint ?? '').not.toBe('');
      }
    }
  });
});

describe('충돌·알람 연습: 문법은 맞고, 처음 충돌하는 블록을 정확히 짚는다', () => {
  const cases: [string, string, number][] = [
    ['21-rapid-crash', 'E-COL-001', 50],
    ['22-rapid-sideways', 'E-COL-001', 70],
    ['23-missing-g43', 'E-COL-001', 40],
    ['24-travel-limit', 'E-COL-005', 50],
  ];
  it.each(cases)('%s → %s @ N%d', (id, code, blockNumber) => {
    const r = analyze(id);
    const staticErrors = r.diagnostics.filter((d) => d.severity === 'error' && !d.code.startsWith('E-COL'));
    expect(staticErrors).toEqual([]);
    const first = r.diagnostics.find((d) => d.code.startsWith('E-COL'));
    expect(first).toMatchObject({ code, blockNumber });
  });

  it('21-rapid-crash: 내려가는 급속 → G01 로 들어가라는 힌트', () => {
    expect(analyze('21-rapid-crash').diagnostics[0]?.hint).toContain('G01');
  });

  it('22-rapid-sideways: 옆으로 가는 급속 → Z축을 먼저 올리라는 힌트', () => {
    expect(analyze('22-rapid-sideways').diagnostics[0]?.hint).toContain('Z축을 먼저');
  });

  it('23-missing-g43: 공구 길이만큼 깊이 들어가 생크도 닿는다', () => {
    expect(codes(analyze('23-missing-g43'))).toContain('E-COL-002');
  });
});

// ───────────── 선반 ─────────────

function analyzeLathe(id: string) {
  const sample = sampleById(id);
  if (!sample) throw new Error(`sample ${id} not found`);
  return analyzeLatheProgram(sample.source, demoLatheSetup(), demoLatheSimSetup());
}

const radiusAt = (r: ReturnType<typeof analyzeLathe>, z: number): number => {
  const p = r.profile;
  return p.heights[OUTER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
};

describe('선반 정상 예제: 진단·충돌 없이 끝까지 실행된다', () => {
  const normal = SAMPLES.filter((s) => s.category === 'normal' && s.machine === 'lathe');
  it.each(normal.map((s) => [s.id]))('%s', (id) => {
    const r = analyzeLathe(id);
    expect(r.diagnostics).toEqual([]);
    expect(r.interp.completed).toBe(true);
    expect(r.sim.collisions).toEqual([]);
    expect(r.sim.removedVolume).toBeGreaterThan(0);
  });

  it('L01-step-shaft: 정삭 치수 Ø30 · Ø40 (인선 R 보정 포함)', () => {
    const r = analyzeLathe('L01-step-shaft');
    expect(radiusAt(r, -10)).toBeCloseTo(15, 1);
    expect(radiusAt(r, -30)).toBeCloseTo(20, 1);
    expect(radiusAt(r, -50)).toBeCloseTo(25, 3);
  });

  it('L28-multi-tool: 내경 Ø24 (보링), 외경 Ø46, 도피 홈 Ø36, 나사 골 ≈ Ø38, Z−40 에서 절단', () => {
    const r = analyzeLathe('L28-multi-tool');
    const p = r.profile;
    const inner = (z: number): number => p.heights[INNER_ROW * p.nx + Math.floor((z - p.originX) / p.cell)] ?? Number.NaN;
    expect(inner(-10)).toBeCloseTo(12, 1);
    expect(radiusAt(r, -30)).toBeCloseTo(23, 1);
    expect(radiusAt(r, -18.5)).toBeCloseTo(18, 1);
    expect(radiusAt(r, -8)).toBeGreaterThan(18.9);
    expect(radiusAt(r, -8)).toBeLessThan(19.9);
    expect(radiusAt(r, -41.5)).toBeCloseTo(0, 3);
  });

  it('L28-multi-tool: G76 나사 절삭 패스를 찾는다 (리드 1.5, 끝면 앞 ~ Z−18.5)', () => {
    const r = analyzeLathe('L28-multi-tool');
    const passes = findThreadPasses(r.motions, demoLatheSimSetup());
    expect(passes.length).toBeGreaterThan(3);
    for (const p of passes) {
      expect(p.lead).toBeCloseTo(1.5, 6);
      expect(p.z0).toBeGreaterThan(-18.6);
      expect(p.z0).toBeLessThan(-17.5);
      expect(p.z1).toBeGreaterThan(0);
    }
  });

  it('L02-taper-arc: 테이퍼 중간 Ø25 (Z−5)', () => {
    const r = analyzeLathe('L02-taper-arc');
    expect(Math.abs(radiusAt(r, -5) - 12.5)).toBeLessThan(0.03);
  });
});

describe('선반 오류·충돌 연습', () => {
  it('L11-lathe-errors: 보정 번호 없는 T, G50 S 없는 G96, I 를 직경으로 쓴 원호', () => {
    const codes = analyzeLathe('L11-lathe-errors').diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['W-CHK-606', 'W-CHK-604', 'E-CHK-305']));
  });

  const crashes: [string, string, number][] = [
    ['L21-chuck-crash', 'E-COL-007', 60],
    ['L22-rapid-crash', 'E-COL-001', 60],
  ];
  it.each(crashes)('%s → %s @ N%d', (id, code, blockNumber) => {
    const r = analyzeLathe(id);
    expect(r.diagnostics.filter((d) => d.severity === 'error' && !d.code.startsWith('E-COL'))).toEqual([]);
    expect(r.diagnostics.find((d) => d.code.startsWith('E-COL'))).toMatchObject({ code, blockNumber });
  });
});

describe('선반 G71 / G70 예제', () => {
  it.each([['L04-g71-two-block'], ['L05-g71-one-block']])('%s: 정삭 치수 Ø20 · 테이퍼 · Ø30', (id) => {
    const r = analyzeLathe(id);
    expect(r.diagnostics).toEqual([]);
    expect(radiusAt(r, -10)).toBeCloseTo(10, 1);
    expect(radiusAt(r, -20)).toBeCloseTo(12.5, 1);
    expect(radiusAt(r, -30)).toBeCloseTo(15, 1);
    expect(radiusAt(r, -45)).toBeCloseTo(25, 3);
  });

  it('두 줄 형식과 한 줄 형식은 같은 형상을 만든다', () => {
    const a = analyzeLathe('L04-g71-two-block').profile.heights;
    const b = analyzeLathe('L05-g71-one-block').profile.heights;
    expect(Array.from(b)).toEqual(Array.from(a));
  });

  it('L12-g71-errors: 절입량 없음, G70 Q 의 블록 없음', () => {
    const codes = analyzeLathe('L12-g71-errors').diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['E-CHK-609', 'E-CHK-610']));
  });

  it('L13-g71-concave: 단조가 아닌 형상 → G71 실행 안 함', () => {
    const codes = analyzeLathe('L13-g71-concave').diagnostics.map((d) => d.code);
    expect(codes).toContain('E-INT-019');
    expect(codes.filter((c) => c.startsWith('E-CHK') || c.startsWith('E-SYN'))).toEqual([]);
  });
});

describe('선반 나사 축 예제 (G71·G70 → G75 → G76)', () => {
  it.each([['L06-thread-two-block'], ['L07-thread-one-block']])('%s: 진단·충돌 없음, 홈 바닥 Ø26, 나사 골 Ø27.96, Ø40 어깨', (id) => {
    const r = analyzeLathe(id);
    expect(r.diagnostics).toEqual([]);
    expect(r.sim.collisions).toEqual([]);
    // 홈 (Z−25 ~ Z−20) 바닥 Ø26
    expect(radiusAt(r, -22.5)).toBeCloseTo(13, 2);
    // 나사부: 한 피치 안에서 골 Ø27.96 ~ 산 Ø29.8
    let min = Infinity;
    let max = -Infinity;
    const p = r.profile;
    for (let z = -12; z < -10.5; z += p.cell) {
      min = Math.min(min, radiusAt(r, z));
      max = Math.max(max, radiusAt(r, z));
    }
    expect(min).toBeCloseTo(13.98, 1);
    expect(max).toBeCloseTo(14.9, 1);
    expect(radiusAt(r, -32)).toBeCloseTo(20, 1);
  });

  it('L08-g72-facing: 진단·충돌 없음, Ø44 (Z−12~−8), Ø24 (Z−4~−1), 그 뒤는 소재 Ø50', () => {
    const r = analyzeLathe('L08-g72-facing');
    expect(r.diagnostics).toEqual([]);
    expect(r.sim.collisions).toEqual([]);
    expect(radiusAt(r, -10)).toBeCloseTo(22, 2);
    expect(radiusAt(r, -2.5)).toBeCloseTo(12, 2);
    expect(radiusAt(r, -20)).toBeCloseTo(25, 3);
  });

  it('L09-g32-thread: 진단·충돌 없음, 나사 골 Ø27.96 ~ 산 Ø29.8, Z−20 뒤는 Ø29.8', () => {
    const r = analyzeLathe('L09-g32-thread');
    expect(r.diagnostics).toEqual([]);
    expect(r.sim.collisions).toEqual([]);
    let min = Infinity;
    let max = -Infinity;
    for (let z = -12; z < -10.5; z += r.profile.cell) {
      min = Math.min(min, radiusAt(r, z));
      max = Math.max(max, radiusAt(r, z));
    }
    expect(min).toBeCloseTo(13.98, 1);
    expect(max).toBeCloseTo(14.9, 2);
    expect(radiusAt(r, -25)).toBeCloseTo(14.9, 2);
  });

  it('L15-g72-g32-errors: G72 첫 블록 절입량은 W, G96 상태의 G32', () => {
    const codes = analyzeLathe('L15-g72-g32-errors').diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['E-CHK-609', 'W-CHK-613']));
  });

  it('L10-g73-pattern: 진단·충돌 없음, 오목 R13 바닥 반경 약 7.25, Ø20, Ø40', () => {
    const r = analyzeLathe('L10-g73-pattern');
    expect(r.diagnostics).toEqual([]);
    expect(r.sim.collisions).toEqual([]);
    expect(radiusAt(r, -18)).toBeCloseTo(7.247, 1);
    expect(radiusAt(r, -6)).toBeCloseTo(10, 2);
    expect(radiusAt(r, -38)).toBeCloseTo(20, 2);
  });

  it('L16-g73-errors: 반복 횟수 R 없음', () => {
    const codes = analyzeLathe('L16-g73-errors').diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['E-CHK-615', 'E-INT-025']));
  });

  it('L24-ball-end: 반구 R10 (Z−5 에서 반경 √75), Ø20, 테이퍼 뒤 Ø30', () => {
    const r = analyzeLathe('L24-ball-end');
    expect(radiusAt(r, -5)).toBeCloseTo(Math.sqrt(75), 1);
    expect(radiusAt(r, -18)).toBeCloseTo(10, 1);
    expect(radiusAt(r, -40)).toBeCloseTo(15, 1);
  });

  it('L25-multi-groove: Ø40 축에 Ø34 홈 3개 (폭 3)', () => {
    const r = analyzeLathe('L25-multi-groove');
    for (const z of [-11.5, -21.5, -31.5]) expect(radiusAt(r, z)).toBeCloseTo(17, 2);
    for (const z of [-6, -16, -26, -40]) expect(radiusAt(r, z)).toBeCloseTo(20, 1);
  });

  it('L26-knob: 오목 목 바닥 반경 15 − 3.06, 머리 Ø44', () => {
    const r = analyzeLathe('L26-knob');
    expect(radiusAt(r, -20)).toBeCloseTo(15 - (12 - Math.sqrt(144 - 64)), 1);
    expect(radiusAt(r, -40)).toBeCloseTo(22, 1);
  });

  it('L27-taper-pin: Z−21 에서 반경 12.5 (테이퍼 중간)', () => {
    const r = analyzeLathe('L27-taper-pin');
    expect(radiusAt(r, -21)).toBeCloseTo(12.5, 1);
    expect(radiusAt(r, -46)).toBeCloseTo(20, 1);
  });

  it('L14-thread-errors: G96 상태 나사, 나사산 높이 이상, 첫 절입량 Q 없음', () => {
    const codes = analyzeLathe('L14-thread-errors').diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['W-CHK-613', 'W-CHK-614', 'E-CHK-612']));
  });
});
