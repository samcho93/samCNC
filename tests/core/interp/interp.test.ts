import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { defaultSetup, interpret } from '../../../src/core/interp';
import { InterpCode } from '../../../src/core/messages';
import squarePocket from '../../fixtures/mill/square-pocket.nc?raw';
import { codes, ends, motions, pt, run } from './helpers';

describe('직선 이동과 좌표', () => {
  it('급속/절삭 이동을 기계 좌표로 만든다', () => {
    const r = run('G90 G00 X10. Y20. Z5.\nG01 Z-1. F100\nM30');
    const ms = motions(r);
    expect(ms.map((m) => m.kind)).toEqual(['rapid', 'linear']);
    expect(ends(r)).toEqual([
      [10, 20, 5],
      [10, 20, -1],
    ]);
    expect(pt(ms[1]?.start ?? { x: 0, y: 0, z: 0 })).toEqual([10, 20, 5]);
    expect(ms[1]?.feed).toBe(100);
    expect(ms[1]?.source.line).toBe(2);
    expect(r.completed).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('작업 좌표계(G54)와 공구 길이 보정(G43 H)을 기계 좌표에 반영한다', () => {
    const setup = defaultSetup();
    setup.workOffsets.G54 = { x: -200, y: -100, z: -300 };
    const r = run('G54 G90 G00 X10. Y20.\nG43 Z50. H01\nM30', { workOffsets: setup.workOffsets, lengthOffsets: { 1: 100 } });
    expect(ends(r)).toEqual([
      [-190, -80, 0],
      [-190, -80, -150],
    ]);
    expect(pt(motions(r)[1]?.programEnd ?? { x: 0, y: 0, z: 0 })).toEqual([10, 20, 50]);
    expect(motions(r)[1]?.ctx.lengthOffsetNumber).toBe(1);
  });

  it('작업 좌표계를 바꾸면 같은 지령이 다른 위치로 간다', () => {
    const setup = defaultSetup();
    setup.workOffsets.G55 = { x: 100, y: 0, z: 0 };
    const r = run('G00 X10.\nG55 X10.\nM30', { workOffsets: setup.workOffsets });
    expect(ends(r).map((p) => p[0])).toEqual([10, 110]);
  });

  it('G91 증분 지령', () => {
    expect(ends(run('G91 G00 X10.\nX10. Y-5.\nM30'))).toEqual([
      [10, 0, 0],
      [20, -5, 0],
    ]);
  });

  it('소수점 없는 값은 0.001mm 단위 (X100 = 0.1mm)', () => {
    expect(ends(run('G00 X100\nM30'))).toEqual([[0.1, 0, 0]]);
  });

  it('G20 인치 입력을 mm 로 바꾼다 (이송속도 포함)', () => {
    const r = run('G20 G00 X1.\nG01 X2. F10.\nM30');
    expect(ends(r).map((p) => p[0])).toEqual([25.4, 50.8]);
    expect(motions(r)[1]?.feed).toBeCloseTo(254);
  });

  it('G92 로 현재 위치를 지정한다', () => {
    expect(ends(run('G00 X10.\nG92 X0.\nG00 X5.\nM30')).map((p) => p[0])).toEqual([10, 15]);
  });

  it('G28 은 중간점을 거쳐 지정 축만 기계 원점으로 돌아간다', () => {
    const setup = defaultSetup();
    setup.workOffsets.G54 = { x: 0, y: 0, z: -300 };
    const r = run('G00 X10. Y10. Z10.\nG91 G28 Z0.\nM30', { workOffsets: setup.workOffsets });
    const last = motions(r).at(-1);
    expect(pt(last?.end ?? { x: 0, y: 0, z: 0 })).toEqual([10, 10, 0]);
    expect(last?.programEnd.z).toBeCloseTo(300);
  });
});

describe('원호', () => {
  it('I, J 중심 지정 CW 반원', () => {
    const r = run('G00 X0. Y0.\nG02 X20. Y0. I10. J0. F100\nM30');
    const arc = motions(r)[1];
    expect(arc?.kind).toBe('arc');
    if (arc?.kind !== 'arc') return;
    expect(pt(arc.center)).toEqual([10, 0, 0]);
    expect(arc.clockwise).toBe(true);
    expect(arc.timeSec).toBeCloseTo(((Math.PI * 10) / 100) * 60);
  });

  it('R 지정: R>0 은 작은 원호, R<0 은 큰 원호', () => {
    const small = motions(run('G00 X0. Y0.\nG03 X10. Y10. R10. F100\nM30'))[1];
    const large = motions(run('G00 X0. Y0.\nG03 X10. Y10. R-10. F100\nM30'))[1];
    expect(small?.kind === 'arc' && pt(small.center)).toEqual([0, 10, 0]);
    expect(large?.kind === 'arc' && pt(large.center)).toEqual([10, 0, 0]);
    expect(large?.timeSec).toBeCloseTo(((1.5 * Math.PI * 10) / 100) * 60);
  });

  it('I 만 지정한 완전한 원', () => {
    const arc = motions(run('G00 X10. Y0.\nG02 I-10. F100\nM30'))[1];
    expect(arc?.kind === 'arc' && pt(arc.end)).toEqual([10, 0, 0]);
    expect(arc?.timeSec).toBeCloseTo(((2 * Math.PI * 10) / 100) * 60);
  });

  it('나선 보간 (원호 + Z)', () => {
    const arc = motions(run('G00 X10. Y0. Z0.\nG03 X-10. Y0. Z-5. I-10. F100\nM30'))[1];
    expect(arc?.kind === 'arc' && pt(arc.end)).toEqual([-10, 0, -5]);
    expect(arc?.timeSec).toBeCloseTo((Math.hypot(Math.PI * 10, 5) / 100) * 60);
  });

  it('G18 평면 원호', () => {
    const arc = motions(run('G18 G00 X0. Z0.\nG02 X20. Z0. I10. K0. F100\nM30'))[1];
    expect(arc?.kind === 'arc' && arc.plane).toBe('ZX');
    expect(arc?.kind === 'arc' && pt(arc.center)).toEqual([10, 0, 0]);
  });
});

describe('좌표 변환', () => {
  it('극좌표 G16: X=반경, Y=각도', () => {
    expect(ends(run('G17 G90 G16 G00 X10. Y90.\nG15\nM30'))).toEqual([[0, 10, 0]]);
  });

  it('좌표 회전 G68', () => {
    expect(ends(run('G68 X0. Y0. R90.\nG00 X10. Y0.\nG69\nM30'))).toEqual([[0, 10, 0]]);
  });

  it('스케일링 G51 P', () => {
    expect(ends(run('G51 X0. Y0. P2000\nG00 X10. Y5.\nG50\nM30'))).toEqual([[20, 10, 0]]);
  });

  it('음수 배율(미러)은 원호 방향을 바꾼다', () => {
    const r = run('G51 X0. Y0. I-1000 J1000\nG00 X0. Y0.\nG02 X20. Y0. I10. F100\nG50\nM30');
    const arc = motions(r)[1];
    expect(arc?.kind === 'arc' && [pt(arc.end), pt(arc.center), arc.clockwise]).toEqual([[-20, 0, 0], [-10, 0, 0], false]);
  });

  it(`${InterpCode.ArcWithUnequalScaling}: 축별 배율이 다르면 원호 불가`, () => {
    expect(codes(run('G51 X0. Y0. I2000 J1000\nG02 X20. Y0. I10. F100\nG50\nM30'))).toEqual([
      InterpCode.ArcWithUnequalScaling,
    ]);
  });

  it(`${InterpCode.PolarArcNeedsR}: 극좌표 원호는 R 만`, () => {
    expect(codes(run('G16 G02 X10. Y90. I-10. F100\nG15\nM30'))).toEqual([InterpCode.PolarArcNeedsR]);
  });

  it(`${InterpCode.PlaneNotSupported}: G18 에서 G68`, () => {
    expect(codes(run('G18 G68 X0. Y0. R90.\nM30'))).toEqual([InterpCode.PlaneNotSupported]);
  });

  it(`${InterpCode.SetPositionWithTransform}: 회전 중 G92`, () => {
    expect(codes(run('G68 R30.\nG92 X0.\nG69\nM30'))).toEqual([InterpCode.SetPositionWithTransform]);
  });
});

describe('이벤트와 시간', () => {
  it('M 코드 이벤트를 순서대로 만든다', () => {
    const r = run('T01 M06\nS1000 M03\nM08\nM01\nM00\nM05\nM09\nM30');
    expect(r.timeline.map((t) => t.kind)).toEqual([
      'toolChange',
      'spindle',
      'coolant',
      'stop',
      'stop',
      'spindle',
      'coolant',
      'end',
    ]);
    expect(r.timeline[0]).toMatchObject({ kind: 'toolChange', tool: 1 });
    expect(r.timeline[1]).toMatchObject({ kind: 'spindle', dir: 'cw', rpm: 1000 });
    expect(r.timeline[3]).toMatchObject({ kind: 'stop', optional: true });
  });

  it('이동에 현재 공구·주축·절삭유 상태를 붙인다', () => {
    const r = run('T02 M06\nS800 M03\nM08\nG01 X10. F100\nM30');
    expect(motions(r)[0]?.ctx).toEqual({ tool: 2, lengthOffsetNumber: 0, lengthOffset: 0, spindleRpm: 800, spindleDir: 'cw', coolant: true });
  });

  it('G04 정지 시간 (P 밀리초, X 초)', () => {
    const r = run('G04 P1500\nG04 X2.\nM30');
    expect(r.timeline.filter((t) => t.kind === 'dwell').map((t) => t.timeSec)).toEqual([1.5, 2]);
    expect(r.totalTimeSec).toBeCloseTo(3.5);
  });

  it('급속 이동 시간은 설정의 급속 속도로 계산한다', () => {
    const r = run('G00 X100.\nM30', { rapidRateMmPerMin: 6000 });
    expect(r.totalTimeSec).toBeCloseTo(1);
  });

  it(`${InterpCode.ToolChangeWithoutT}: T 없이 M06`, () => {
    expect(codes(run('M06\nM30'))).toEqual([InterpCode.ToolChangeWithoutT]);
  });

  it(`${InterpCode.OffsetNumberUndefined}: 등록되지 않은 H 번호`, () => {
    const r = run('G43 Z10. H05\nM30');
    expect(codes(r)).toEqual([InterpCode.OffsetNumberUndefined]);
    expect(r.diagnostics[0]?.message).toContain('H5');
  });

  it('옵셔널 블록 스킵 스위치', () => {
    const src = '/G00 X10.\nG00 Y5.\nM30';
    expect(motions(run(src, { blockDelete: true }))).toHaveLength(1);
    expect(motions(run(src, { blockDelete: false }))).toHaveLength(2);
  });
});

describe('프로그램 흐름', () => {
  const SUB = 'O0002\nG91 G00 X10.\nG90\nM99';

  it('M98 P L 로 서브프로그램을 반복 호출한다', () => {
    const r = run(`O0001\nG00 X0. Y0.\nM98 P0002 L2\nM30\n${SUB}`);
    expect(ends(r).map((p) => p[0])).toEqual([0, 10, 20]);
    expect(r.completed).toBe(true);
  });

  it('M98 P 의 앞자리는 반복 횟수 (P30002 = 3회)', () => {
    expect(motions(run(`O0001\nM98 P30002\nM30\n${SUB}`))).toHaveLength(3);
  });

  it(`${InterpCode.SubprogramNotFound}: 없는 서브프로그램`, () => {
    const r = run('M98 P0009\nM30');
    expect(codes(r)).toEqual([InterpCode.SubprogramNotFound]);
    expect(r.diagnostics[0]?.message).toContain('O0009');
    expect(r.completed).toBe(true);
  });

  it(`${InterpCode.SubprogramNestingTooDeep}: 자기 자신을 계속 호출`, () => {
    const r = run('O0001\nM98 P0002\nM30\nO0002\nM98 P0002\nM99');
    expect(codes(r)).toEqual([InterpCode.SubprogramNestingTooDeep]);
  });

  it(`${InterpCode.ReturnInMainProgram}: 메인 프로그램의 M99`, () => {
    const r = run('G00 X1.\nM99');
    expect(codes(r)).toEqual([InterpCode.ReturnInMainProgram]);
    expect(r.completed).toBe(false);
  });

  it('M99 P 로 호출한 프로그램의 지정 블록으로 돌아간다', () => {
    const r = run('O0001\nM98 P0002\nN10 G00 X1.\nN20 G00 X2.\nM30\nO0002\nM99 P20');
    expect(ends(r).map((p) => p[0])).toEqual([2]);
  });

  it(`${InterpCode.ReturnSequenceNotFound}: M99 P 의 블록이 없음`, () => {
    expect(codes(run('O0001\nM98 P0002\nM30\nO0002\nM99 P77'))).toEqual([InterpCode.ReturnSequenceNotFound]);
  });

  it(`${InterpCode.ProgramEndNotReached}: M30 없이 끝남`, () => {
    const r = run('G00 X1.');
    expect(codes(r)).toEqual([InterpCode.ProgramEndNotReached]);
    expect(r.completed).toBe(false);
  });

  it('메인 프로그램이 M30 없이 다음 O 프로그램에 닿으면 멈춘다', () => {
    const r = run('O0001\nG00 X1.\nO0002\nG00 X99.\nM99');
    expect(ends(r).map((p) => p[0])).toEqual([1]);
    expect(codes(r)).toEqual([InterpCode.ProgramEndNotReached]);
  });

  it(`${InterpCode.ExecutionLimit}: 실행 블록 수 제한`, () => {
    const r = run('O0001\nM98 P0002 L99999\nM30\nO0002\nG91 G00 X0.001\nM99');
    expect(codes(r)).toContain(InterpCode.ExecutionLimit);
  });
});

describe('회귀: 샘플 프로그램', () => {
  it('square-pocket.nc: 경로와 절삭 시간', () => {
    const r = run(squarePocket, { lengthOffsets: { 1: 0 } });
    expect(r.diagnostics).toEqual([]);
    expect(r.completed).toBe(true);
    const ms = motions(r);
    expect(ms).toHaveLength(12);
    const cuts = ms.filter((m) => m.kind === 'linear');
    expect(cuts.map((m) => pt(m.programEnd))).toEqual([
      [0, 0, -5],
      [5, -5, -5],
      [5, 5, -5],
      [-5, 5, -5],
      [-5, -5, -5],
      [5, -5, -5],
    ]);
    const cutTime = cuts.reduce((sum, m) => sum + m.timeSec, 0);
    expect(cutTime).toBeCloseTo(((7 + Math.hypot(5, 5) + 40) / 100) * 60);
    expect(cuts.every((m) => m.ctx.tool === 1 && m.ctx.spindleDir === 'cw' && m.ctx.coolant)).toBe(true);
  });
});

describe('이어서 실행 (MDI·연속 운전)', () => {
  it('이전 실행의 최종 상태(모달·위치)에서 이어 간다', () => {
    const first = run('G91 G00 X10.\nT03 M06\nM30');
    const parse = parseProgram('G00 X5.\nM30');
    const second = interpret(parse, defaultSetup(), first.finalState);
    // G91 이 이어져서 X10 → X15
    expect(motions(second)[0]?.end.x).toBe(15);
    expect(motions(second)[0]?.ctx.tool).toBe(3);
    // 넘긴 상태는 바뀌지 않는다
    expect(first.finalState.machine.x).toBe(10);
  });
});
