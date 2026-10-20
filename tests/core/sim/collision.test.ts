import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { defaultSetup, interpret, isMotion, type MachineSetup } from '../../../src/core/interp';
import { CollisionCode } from '../../../src/core/messages';
import { collisionDiagnostics } from '../../../src/core/sim/collision/report';
import { checkTravel } from '../../../src/core/sim/collision/travel';
import { MillSimulator, type SimSetup } from '../../../src/core/sim/mill/simulator';
import type { ToolDef } from '../../../src/core/sim/mill/tool';
import crashPractice from '../../fixtures/mill/crash-practice.nc?raw';

/** 작업 원점: 기계 Z -200 (소재 윗면 = 작업 Z0), 소재 X0~40 Y0~40 Z-20~0 */
const WORK_Z = -200;
const FLAT10: ToolDef = { kind: 'flat', diameter: 10, length: 50, fluteLength: 30 };
const PREFIX = 'T01 M06\nG54 G90 G00 X20. Y20. S1000 M03\nG43 Z5. H01\n';

function machine(): MachineSetup {
  const s = defaultSetup();
  s.workOffsets.G54 = { x: 0, y: 0, z: WORK_Z };
  s.lengthOffsets = { 1: 50 };
  // 이 테스트의 이동이 모두 들어가는 넉넉한 범위
  s.travel = { min: { x: -100, y: -100, z: -400 }, max: { x: 100, y: 100, z: 0 } };
  return s;
}

function run(body: string, tool: ToolDef = FLAT10, prefix = PREFIX) {
  const m = machine();
  const motions = interpret(parseProgram(`${prefix}${body}\nM30`), m).timeline.filter(isMotion);
  const setup: SimSetup = {
    stock: { min: { x: 0, y: 0, z: -20 }, max: { x: 40, y: 40, z: 0 } },
    stockWorkOffset: 'G54',
    tools: { 1: tool },
    cellSize: 0.25,
  };
  const sim = new MillSimulator(motions, m, setup);
  sim.runToEnd();
  const summary = sim.summary();
  const travel = checkTravel(motions, m.travel);
  return { summary, travel, motions, diags: collisionDiagnostics(summary, travel, motions, setup.tools) };
}

describe('소재 충돌', () => {
  it(`${CollisionCode.RapidIntoStock}: 급속으로 소재 안까지 내려감 (G01 로 들어가라는 힌트)`, () => {
    const { summary, diags } = run('N100 G00 Z-5.\nG00 Z5.');
    expect(summary.collisions).toMatchObject([{ kind: 'rapid', descending: true, line: 4, blockNumber: 100 }]);
    // Z5 → Z-5 이동에서 소재 윗면(Z0)에 닿는 지점은 중간
    expect(summary.collisions[0]?.fraction).toBeCloseTo(0.5, 1);
    expect(summary.collisions[0]?.point.z).toBeCloseTo(WORK_Z, 0);
    expect(diags[0]).toMatchObject({ code: CollisionCode.RapidIntoStock, line: 4, blockNumber: 100, severity: 'error' });
    expect(diags[0]?.hint).toContain('G01');
  });

  it('깎은 뒤 Z 를 올리지 않고 XY 급속 이동 → "Z축을 먼저 올리세요"', () => {
    const { summary, diags } = run('G01 Z-3. F100\nG00 X35.\nG00 Z5.');
    expect(summary.collisions).toMatchObject([{ kind: 'rapid', descending: false }]);
    expect(diags[0]?.hint).toContain('Z축을 먼저');
  });

  it('소재 위에서의 급속 이동은 충돌이 아니다', () => {
    expect(run('G00 X35. Y35. Z1.\nG00 X5.').summary.collisions).toEqual([]);
  });

  it(`${CollisionCode.ShankContact}: 날 길이보다 깊이 절입`, () => {
    const short: ToolDef = { ...FLAT10, fluteLength: 10 };
    const { summary, diags } = run('G01 Z-15. F100\nG00 Z5.', short);
    expect(summary.collisions.map((c) => c.kind)).toEqual(['shank']);
    expect(diags[0]?.message).toContain('10mm');
  });

  it('옆으로 깎는 벽이 날 길이보다 높아도 생크가 닿는다', () => {
    const short: ToolDef = { ...FLAT10, fluteLength: 4 };
    const { summary } = run('G00 X-10. Y20.\nG01 Z-6. F100\nX20.\nG00 Z5.', short);
    expect(summary.collisions.map((c) => c.kind)).toContain('shank');
  });

  it(`${CollisionCode.HolderContact}: 공구 길이보다 깊이 내려감`, () => {
    const stubby: ToolDef = { ...FLAT10, length: 15, fluteLength: 10 };
    const prefix = 'T01 M06\nG54 G90 G00 X20. Y20. S1000 M03\nG43 Z5. H01\n';
    const m = machine();
    m.lengthOffsets = { 1: 15 };
    const motions = interpret(parseProgram(`${prefix}G01 Z-17. F100\nG00 Z5.\nM30`), m).timeline.filter(isMotion);
    const sim = new MillSimulator(motions, m, {
      stock: { min: { x: 0, y: 0, z: -20 }, max: { x: 40, y: 40, z: 0 } },
      stockWorkOffset: 'G54',
      tools: { 1: stubby },
      cellSize: 0.25,
    });
    sim.runToEnd();
    expect(sim.summary().collisions.map((c) => c.kind)).toEqual(['shank', 'holder']);
  });

  it(`${CollisionCode.SpindleOffCut}: 주축 정지 상태 절삭`, () => {
    const { summary, diags } = run('M05\nG01 Z-1. F100\nG00 Z5.');
    expect(summary.collisions.map((c) => c.kind)).toEqual(['spindleOff']);
    expect(diags[0]?.code).toBe(CollisionCode.SpindleOffCut);
  });

  it(`${CollisionCode.ToolNotInTable}: 공구 목록에 없는 공구`, () => {
    const prefix = 'T07 M06\nG54 G90 G00 X20. Y20. S1000 M03\nG43 Z5. H01\n';
    const { diags } = run('G01 Z-1. F100', FLAT10, prefix);
    expect(diags).toMatchObject([{ code: CollisionCode.ToolNotInTable, line: 2 }]);
    expect(diags[0]?.message).toContain('T07');
  });

  it('부분 진행으로 나누어 깎아도 충돌 위치 비율은 같다', () => {
    const m = machine();
    const motions = interpret(parseProgram(`${PREFIX}G00 Z-5.\nM30`), m).timeline.filter(isMotion);
    const setup: SimSetup = {
      stock: { min: { x: 0, y: 0, z: -20 }, max: { x: 40, y: 40, z: 0 } },
      stockWorkOffset: 'G54',
      tools: { 1: FLAT10 },
      cellSize: 0.25,
    };
    const sim = new MillSimulator(motions, m, setup);
    const i = motions.length - 1;
    sim.cutTo(i, 0.3);
    expect(sim.summary().collisions).toEqual([]);
    sim.cutTo(i, 0.8);
    expect(sim.summary().collisions[0]?.fraction).toBeCloseTo(0.5, 1);
  });
});

describe('이송 한계', () => {
  const travel = { min: { x: -100, y: -100, z: -100 }, max: { x: 0, y: 0, z: 0 } };
  const motionsOf = (src: string) => interpret(parseProgram(src), defaultSetup()).timeline.filter(isMotion);

  it(`${CollisionCode.TravelLimit}: +X 한계 초과 지점을 계산한다`, () => {
    const [c] = checkTravel(motionsOf('G00 X-50.\nN20 G00 X50.\nM30'), travel);
    expect(c).toMatchObject({ kind: 'travel', axis: 'X+', limit: 0, value: 50, line: 2, blockNumber: 20 });
    expect(c?.point.x).toBeCloseTo(0);
    expect(c?.fraction).toBeCloseTo(0.5);
  });

  it('-Z 한계 초과', () => {
    expect(checkTravel(motionsOf('G01 Z-150. F1000\nM30'), travel)[0]).toMatchObject({ axis: 'Z-', limit: -100 });
  });

  it('원호가 범위를 벗어나는 경우도 찾는다 (끝점은 범위 안)', () => {
    // 중심 (−50,−50) 반경 40 CW 반원: 아래로 지나가므로 범위 안
    expect(checkTravel(motionsOf('G00 X-10. Y-50.\nG02 X-90. Y-50. R40. F1000\nM30'), travel)).toEqual([]);
    // 중심 (−50,−15) 반경 20 CCW(G03) 반원: 위로 지나가며 가장 높은 점 Y +5 → +Y 초과
    const over = checkTravel(motionsOf('G00 X-30. Y-15.\nG03 X-70. Y-15. I-20. J0. F1000\nM30'), travel);
    expect(over).toMatchObject([{ axis: 'Y+', limit: 0 }]);
    expect(over[0]?.fraction).toBeGreaterThan(0.2);
    expect(over[0]?.fraction).toBeLessThan(0.5);
  });

  it('한계를 넘은 채로 이어지는 이동은 다시 보고하지 않는다', () => {
    expect(checkTravel(motionsOf('G00 X50.\nG00 Y-10.\nG00 X60.\nM30'), travel)).toHaveLength(1);
  });

  it('기본 설정(기계 원점 = 각 축 + 끝)에서 원점은 범위 안', () => {
    expect(checkTravel(motionsOf('G00 X-10. Y-10. Z-10.\nG28 X0. Y0. Z0.\nM30'), defaultSetup().travel)).toEqual([]);
  });
});

describe('연습용 충돌 프로그램 (crash-practice.nc)', () => {
  it('급속 충돌 2건(내려감/옆으로)과 X- 이송 한계 초과를 줄 순서로 보고한다', () => {
    const m = defaultSetup();
    m.workOffsets.G54 = { x: -250, y: -150, z: -400 };
    m.lengthOffsets = { 1: 100 };
    const motions = interpret(parseProgram(crashPractice), m).timeline.filter(isMotion);
    const setup: SimSetup = {
      stock: { min: { x: -5, y: -5, z: -20 }, max: { x: 85, y: 65, z: 0 } },
      stockWorkOffset: 'G54',
      tools: { 1: { kind: 'flat', diameter: 10, length: 100, fluteLength: 25 } },
      cellSize: 0.5,
    };
    const sim = new MillSimulator(motions, m, setup);
    sim.runToEnd();
    const diags = collisionDiagnostics(sim.summary(), checkTravel(motions, m.travel), motions, setup.tools);
    expect(diags.map((d) => [d.blockNumber, d.code])).toEqual([
      [50, CollisionCode.RapidIntoStock],
      [70, CollisionCode.RapidIntoStock],
      [90, CollisionCode.TravelLimit],
    ]);
    expect(diags[0]?.hint).toContain('G01');
    expect(diags[1]?.hint).toContain('Z축을 먼저');
  });
});
