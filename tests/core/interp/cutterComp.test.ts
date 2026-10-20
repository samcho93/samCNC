import { describe, expect, it } from 'vitest';
import { InterpCode } from '../../../src/core/messages';
import { codes, expectContinuous, motions, run, xyOf } from './helpers';

const TOOL = { radiusOffsets: { 1: 5 } };
const SQUARE = 'Y20.\nX20.\nY0.\nX0.\nG40 G01 X-10. Y-10.\nM30';

describe('공구 반경 보정 G41/G42', () => {
  it('G41 바깥쪽 사각 윤곽: 모서리는 보정 경로 교점', () => {
    const r = run(`G00 X-10. Y-10.\nG41 G01 X0. Y0. D01 F100\n${SQUARE}`, TOOL);
    expect(motions(r).map((m) => xyOf(m.end))).toEqual([
      [-10, -10],
      [-5, 0],
      [-5, 25],
      [25, 25],
      [25, -5],
      [0, -5],
      [-10, -10],
    ]);
    expect(expectContinuous(r)).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('G42 안쪽 사각 윤곽', () => {
    const r = run(`G00 X-10. Y-10.\nG42 G01 X0. Y0. D01 F100\n${SQUARE}`, TOOL);
    expect(motions(r).map((m) => xyOf(m.end))).toEqual([
      [-10, -10],
      [5, 0],
      [5, 15],
      [15, 15],
      [15, 5],
      [0, 5],
      [-10, -10],
    ]);
    expect(expectContinuous(r)).toBe(true);
  });

  it('보정 이동에 보정 정보(방향, 반경, 단계)를 붙인다', () => {
    const r = run(`G00 X-10. Y-10.\nG41 G01 X0. Y0. D01 F100\n${SQUARE}`, TOOL);
    expect(motions(r).map((m) => m.comp?.phase)).toEqual([
      undefined,
      'start',
      'active',
      'active',
      'active',
      'active',
      'cancel',
    ]);
    expect(motions(r)[2]?.comp).toMatchObject({ side: 'left', radius: 5 });
  });

  it('보정 중 Z 만 움직이는 이동은 보정된 XY 에서 움직인다', () => {
    const r = run(`G00 X-10. Y-10. Z5.\nG41 G01 X0. Y0. D01 F100\nZ-5.\n${SQUARE}`, TOOL);
    const zMove = motions(r)[2];
    expect(zMove && [xyOf(zMove.start), xyOf(zMove.end), zMove.end.z]).toEqual([[-5, 0], [-5, 0], -5]);
    expect(expectContinuous(r)).toBe(true);
  });

  it('바깥쪽 원호는 반경이 커진다 (G42 + CCW)', () => {
    const r = run('G00 X10. Y-10.\nG42 G01 X10. Y0. D01 F100\nG03 X-10. Y0. R10.\nG40 G01 X-10. Y-10.\nM30', TOOL);
    const arc = motions(r)[2];
    expect(arc?.kind).toBe('arc');
    if (arc?.kind !== 'arc') return;
    expect([xyOf(arc.start), xyOf(arc.end), xyOf(arc.center)]).toEqual([
      [15, 0],
      [-15, 0],
      [0, 0],
    ]);
    expect(arc.timeSec).toBeCloseTo(((Math.PI * 15) / 100) * 60);
    expect(expectContinuous(r)).toBe(true);
  });

  it('예각 바깥 모서리는 모서리를 돌아가는 직선을 넣는다', () => {
    const r = run('G00 X-10. Y0.\nG41 G01 X0. Y0. D01 F100\nX20.\nX0. Y-5.\nG40 X-10. Y-10.\nM30', TOOL);
    const pts = motions(r).map((m) => xyOf(m.end));
    expect(pts).toContainEqual([25, 5]);
    expect(motions(r).length).toBeGreaterThan(5);
    expect(expectContinuous(r)).toBe(true);
  });

  it(`${InterpCode.CompInterference}: 공구 반경이 안쪽 원호 반경보다 큼`, () => {
    const r = run('G00 X0. Y-10.\nG41 G01 X0. Y0. D01 F100\nG03 X8. Y0. R4.\nG40 G01 X8. Y-10.\nM30', TOOL);
    expect(codes(r)).toContain(InterpCode.CompInterference);
  });

  it(`${InterpCode.CompOnArcBlock}: 원호 블록에서 보정 시작`, () => {
    expect(codes(run('G00 X0. Y0.\nG41 G02 X20. Y0. R10. D01 F100\nG40 G01 X30.\nM30', TOOL))).toContain(
      InterpCode.CompOnArcBlock,
    );
  });

  it(`${InterpCode.CycleInCompMode}: 보정 중 고정 사이클`, () => {
    const r = run('G00 X0. Y0. Z10.\nG41 G01 X10. D01 F100\nG81 X20. Z-5. R2.\nG80\nG40 G01 X0.\nM30', TOOL);
    expect(codes(r)).toContain(InterpCode.CycleInCompMode);
  });

  it(`${InterpCode.ReferenceReturnInComp}: 보정 중 G28`, () => {
    const r = run('G00 X0. Y0.\nG41 G01 X10. D01 F100\nG91 G28 Z0.\nG90 G40 G01 X0.\nM30', TOOL);
    expect(codes(r)).toContain(InterpCode.ReferenceReturnInComp);
  });

  it('보정 번호 D 가 등록되지 않으면 경고하고 반경 0', () => {
    const r = run('G00 X0. Y0.\nG41 G01 X10. D02 F100\nG40 X0.\nM30', TOOL);
    expect(codes(r)).toEqual([InterpCode.OffsetNumberUndefined]);
    expect(motions(r).map((m) => xyOf(m.end))).toEqual([
      [0, 0],
      [10, 0],
      [0, 0],
    ]);
  });
});
