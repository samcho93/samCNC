import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../src/core/gcode/parser';
import { defaultSetup, interpret, isMotion } from '../../src/core/interp';
import { ARC_CHORD_TOLERANCE_MM, buildPathData, motionPolyline, motionsOfBlock } from '../../src/render/pathData';

const motionsOf = (src: string, lengthOffsets: Record<number, number> = {}) =>
  interpret(parseProgram(src), { ...defaultSetup(), lengthOffsets }).timeline.filter(isMotion);

/** 이동 i 번째 (없으면 테스트 실패) */
const nth = (src: string, i: number, lengthOffsets: Record<number, number> = {}) => {
  const m = motionsOf(src, lengthOffsets)[i];
  if (!m) throw new Error(`motion ${i} not found`);
  return m;
};

describe('buildPathData', () => {
  it('급속과 절삭을 따로 모으고 선분마다 이동 인덱스를 기록한다', () => {
    const ms = motionsOf('G00 X10.\nG01 Y10. F100\nG00 Z5.\nM30');
    const d = buildPathData(ms);
    expect(d.rapid.length).toBe(12);
    expect(d.cut.length).toBe(6);
    expect([...d.rapidOwner]).toEqual([0, 2]);
    expect([...d.cutOwner]).toEqual([1]);
    expect([...d.motionBlock]).toEqual([0, 1, 2]);
    expect(d.bounds).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 5 } });
  });

  it('공구 길이 보정값만큼 내려 공구 끝 경로로 그린다', () => {
    const m = nth('G43 Z50. H01\nM30', 0, { 1: 100 });
    expect(m.end.z).toBe(150);
    expect(motionPolyline(m).at(-1)?.z).toBe(50);
  });

  it('블록 인덱스로 이동을 찾는다 (고정 사이클은 한 블록에 여러 이동)', () => {
    const ms = motionsOf('G00 X0. Y0. Z10.\nG81 X10. Z-5. R2. F100\nG80\nM30');
    expect(motionsOfBlock(buildPathData(ms), 1)).toEqual([1, 2, 3, 4]);
  });
});

describe('motionPolyline: 원호 분할', () => {
  it('끝점이 정확하고 모든 점이 원 위에 있다', () => {
    const pts = motionPolyline(nth('G00 X10. Y0.\nG03 X-10. Y0. I-10. F100\nM30', 1));
    expect(pts[0]).toEqual({ x: 10, y: 0, z: 0 });
    expect(pts.at(-1)).toEqual({ x: -10, y: 0, z: 0 });
    for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeCloseTo(10, 6);
    // CCW 위쪽 반원
    expect(pts.every((p) => p.y >= -1e-9)).toBe(true);
  });

  it('현 오차가 허용값 이하가 되도록 나눈다', () => {
    const pts = motionPolyline(nth('G00 X100. Y0.\nG02 I-100. F100\nM30', 1));
    const step = (2 * Math.PI) / (pts.length - 1);
    expect(100 * (1 - Math.cos(step / 2))).toBeLessThanOrEqual(ARC_CHORD_TOLERANCE_MM + 1e-9);
  });

  it('나선 보간은 법선 축을 선형으로 보간한다', () => {
    const pts = motionPolyline(nth('G00 X10. Y0. Z0.\nG03 X-10. Y0. Z-6. I-10. F100\nM30', 1));
    const mid = pts[Math.floor(pts.length / 2)];
    expect(mid?.z).toBeCloseTo(-3, 1);
  });

  it('G18 원호는 ZX 평면에 그린다', () => {
    const pts = motionPolyline(nth('G18 G00 X0. Z0.\nG02 X20. Z0. I10. F100\nM30', 1));
    expect(pts.every((p) => p.y === 0)).toBe(true);
    expect(pts.some((p) => Math.abs(p.z) > 9)).toBe(true);
  });
});
