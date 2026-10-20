import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion, type Motion } from '../../../src/core/interp';
import { demoLatheSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { InterpCode } from '../../../src/core/messages';
import type { Vec3 } from '../../../src/core/types';

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());
const motions = (src: string): Motion[] => run(src).timeline.filter(isMotion);
/** 이동 끝의 공구 끝 (프로그램 좌표, x 반경) = 기계 좌표 − 공구 보정 (작업 좌표계는 0) */
const tip = (m: Motion | undefined, which: 'start' | 'end' = 'end'): Vec3 => {
  if (!m) throw new Error('no motion');
  const p = m[which];
  const o = m.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
  return { x: p.x - o.x, y: 0, z: p.z - o.z };
};
const PRE = 'G21 G18 G40 G99\nG50 S2000\nT0101\nG97 S1000 M03\n';

describe('선반 인터프리터: 좌표', () => {
  it('X 는 직경: X50 → 반경 25, 공구 끝 = 기계 좌표 − 공구 보정', () => {
    const ms = motions(`${PRE}G00 X50. Z2.\nG01 Z-20. F0.2\nM30`);
    expect(tip(ms[0])).toEqual({ x: 25, y: 0, z: 2 });
    expect(tip(ms[1])).toEqual({ x: 25, y: 0, z: -20 });
    expect(ms[1]?.programEnd).toEqual({ x: 25, y: 0, z: -20 });
    expect(ms[1]?.plane).toBeUndefined();
  });

  it('U·W 증분 (U 는 직경 증분)', () => {
    const ms = motions(`${PRE}G00 X50. Z2.\nG01 U-10. W-5. F0.2\nM30`);
    expect(tip(ms[1])).toEqual({ x: 20, y: 0, z: -3 });
  });

  it('공구 보정: 보정 번호 00 이면 공구 끝 = 기계 좌표', () => {
    const withOffset = motions(`${PRE}G00 X50. Z2.\nM30`)[0];
    const without = motions('G21 G99\nT0100\nG00 X50. Z2.\nM30')[0];
    expect(without?.end).toEqual({ x: 25, y: 0, z: 2 });
    expect(withOffset?.end).not.toEqual(without?.end);
  });

  it(`${InterpCode.OffsetNumberUndefined}: 등록되지 않은 보정 번호`, () => {
    expect(run('G21 G99\nT0909\nG00 X50.\nM30').diagnostics.map((d) => d.code)).toEqual([InterpCode.OffsetNumberUndefined]);
  });

  it('G50 X Z: 지금 위치를 지정 좌표로', () => {
    const ms = motions('G21 G99\nT0100\nG00 X100. Z50.\nG50 X200. Z100.\nG00 X150.\nM30');
    // 지름 200 → 150 이면 반경 25mm 안쪽으로
    expect((ms[1]?.end.x ?? 0) - (ms[0]?.end.x ?? 0)).toBeCloseTo(-25);
  });

  it('G28 U0. W0.: 기계 원점 (기계 좌표 0)', () => {
    const ms = motions(`${PRE}G00 X50. Z2.\nG28 U0. W0.\nM30`);
    expect(ms.at(-1)?.end).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('선반 인터프리터: 주축·이송', () => {
  it('G99 회전당 이송: F0.2 × 1000rpm = 200mm/min', () => {
    const ms = motions(`${PRE}G00 X50. Z2.\nG01 Z-20. F0.2\nM30`);
    expect(ms[1]?.feed).toBeCloseTo(200);
    expect(ms[1]?.timeSec).toBeCloseTo((22 / 200) * 60);
  });

  it('G98 분당 이송', () => {
    const ms = motions(`${PRE}G98 G00 X50. Z2.\nG01 Z-20. F300\nM30`);
    expect(ms[1]?.feed).toBeCloseTo(300);
  });

  it('G96 주속 일정: 회전수 = 1000V/(πD), G50 S 로 제한', () => {
    // Ø50 에서 V200 → 1273rpm
    const a = motions('G21 G99\nG50 S2000\nT0101\nG96 S200 M03\nG00 X50. Z2.\nG01 Z-10. F0.1\nM30')[1];
    expect(a?.ctx.spindleRpm).toBeCloseTo((1000 * 200) / (Math.PI * 50), 0);
    // 끝면 가공 X50 → X0: 중간 지름 25 → 2546rpm 이지만 G50 S2000 으로 제한
    const b = motions('G21 G99\nG50 S2000\nT0101\nG96 S200 M03\nG00 X50. Z0.\nG01 X0. F0.1\nM30')[1];
    expect(b?.ctx.spindleRpm).toBe(2000);
    expect(b?.feed).toBeCloseTo(200);
  });

  it('주축 정지면 회전당 이송은 0 (진행하지 않음)', () => {
    const ms = motions('G21 G99\nT0101\nG00 X50. Z2.\nG01 Z-10. F0.2\nM30');
    expect(ms[1]?.feed).toBe(0);
  });

  it('T 지령은 공구 교환 이벤트를 만든다 (M06 없음)', () => {
    const r = run(`${PRE}T0303\nM30`);
    expect(r.timeline.filter((t) => t.kind === 'toolChange').map((t) => (t.kind === 'toolChange' ? t.tool : 0))).toEqual([1, 3]);
  });
});

describe('선반 인터프리터: 원호', () => {
  it('G03 I0. K-10.: I 는 반경 증분, ZX 평면', () => {
    const ms = motions(`${PRE}G00 X40. Z-30.\nG03 X60. Z-40. I0. K-10. F0.1\nM30`);
    const arc = ms[1];
    expect(arc?.kind).toBe('arc');
    if (arc?.kind !== 'arc') return;
    expect(arc.plane).toBe('ZX');
    expect(arc.clockwise).toBe(false);
    const o = arc.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
    expect([arc.center.x - o.x, arc.center.z - o.z]).toEqual([20, -40]);
  });

  it('G02 R 지정', () => {
    const arc = motions(`${PRE}G00 X40. Z-30.\nG02 X60. Z-40. R10. F0.1\nM30`)[1];
    expect(arc?.kind === 'arc' && arc.clockwise).toBe(true);
  });
});

describe('선반 인터프리터: 인선 R 보정 (G42, 가상 인선 3, R0.8)', () => {
  const SRC = `${PRE}G00 X36. Z2.\nG42 G01 X40. Z0. F0.1\nX60. Z-10.\nZ-20.\nG40 G00 X70.\nM30`;

  it('원통에서는 가상 인선점의 X 가 프로그램 경로 그대로', () => {
    const cyl = motions(SRC)[3];
    expect(tip(cyl, 'start').x).toBeCloseTo(30, 6);
    expect(tip(cyl).x).toBeCloseTo(30, 6);
    // 끝: 취소 직전 블록은 그 블록에 수직인 보정 벡터로 끝난다 → 인선 중심 Z−20, 가상 인선점 Z−20.8
    expect(tip(cyl).z).toBeCloseTo(-20.8, 6);
  });

  it('45° 테이퍼에서는 가상 인선점이 안쪽으로 비켜 가야 R 만큼의 오차가 없다', () => {
    const taper = motions(SRC)[2];
    // 시작: (r 20, z 0) + (0.8·cos45 − 0.8) = −0.234 씩
    expect(tip(taper, 'start').x).toBeCloseTo(20 - 0.234, 2);
    expect(tip(taper, 'start').z).toBeCloseTo(-0.234, 2);
    // 끝: 원통 보정선(r 30.8)과의 교점 − (0.8, 0.8) → (r 30, z −10.469)
    expect(tip(taper).x).toBeCloseTo(30, 2);
    expect(tip(taper).z).toBeCloseTo(-10.469, 2);
  });

  it('보정을 안 하면 테이퍼에서 가상 인선점이 프로그램 경로 그대로 (실제 인선은 미삭)', () => {
    const taper = motions(SRC.replace('G42 ', '').replace('G40 ', ''))[2];
    expect(tip(taper, 'start').x).toBeCloseTo(20, 6);
    expect(tip(taper).z).toBeCloseTo(-10, 6);
  });
});

describe('선반 인터프리터: 프로그램 흐름', () => {
  it('서브프로그램 호출 (머시닝센터와 같은 흐름)', () => {
    const r = run(`O0001\n${PRE}G00 X50. Z2.\nM98 P0002 L2\nM30\nO0002\nG01 U-2. F0.1\nM99`);
    expect(r.completed).toBe(true);
    const ms = r.timeline.filter(isMotion);
    expect(tip(ms.at(-1)).x).toBeCloseTo(23);
  });
});
