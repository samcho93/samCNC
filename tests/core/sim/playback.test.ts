import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { defaultSetup, interpret } from '../../../src/core/interp';
import {
  blockAt,
  buildPlayback,
  machinePositionAt,
  motionCursorAt,
  motionTime,
  nextPause,
} from '../../../src/core/sim/playback';

/** 이송 6000mm/min = 100mm/s 로 시간 계산이 쉽게 */
const pbOf = (src: string) =>
  buildPlayback(interpret(parseProgram(src), { ...defaultSetup(), rapidRateMmPerMin: 6000 }).timeline);

const OPTS = { singleBlock: false, optionalStop: false };

describe('playback', () => {
  // 블록 0: 100mm 급속(1s), 블록 1: 50mm 절삭(0.5s), 블록 2: 정지 1s, 블록 3: M01, 블록 4: 100mm(1s), 블록 5: M30
  const SRC = 'G00 X100.\nG01 Y50. F6000\nG04 P1000\nM01\nG00 X0.\nM30';

  it('총 시간과 시간별 이동 위치', () => {
    const pb = pbOf(SRC);
    expect(pb.total).toBeCloseTo(3.5);
    expect(motionCursorAt(pb, 0.5)).toEqual({ index: 0, fraction: 0.5 });
    expect(motionCursorAt(pb, 1.25)).toEqual({ index: 1, fraction: 0.5 });
    expect(motionCursorAt(pb, 2)).toEqual({ index: 2, fraction: 0 });
    expect(motionCursorAt(pb, 10)).toEqual({ index: 3, fraction: 0 });
  });

  it('기계 위치를 보간한다', () => {
    const pb = pbOf(SRC);
    expect(machinePositionAt(pb, 0.5)).toEqual({ x: 50, y: 0, z: 0 });
    expect(machinePositionAt(pb, 1.25)).toEqual({ x: 100, y: 25, z: 0 });
    expect(machinePositionAt(pb, 99)).toEqual({ x: 0, y: 50, z: 0 });
  });

  it('실행 중인 블록', () => {
    const pb = pbOf(SRC);
    expect(blockAt(pb, 0.2)).toBe(0);
    expect(blockAt(pb, 1.2)).toBe(1);
    expect(blockAt(pb, 2)).toBe(2);
  });

  it('M00 은 항상, M01 은 옵셔널 스톱일 때만 멈춘다', () => {
    const src = 'G00 X100.\nM00\nG00 X0.\nM01\nG00 X50.\nM30';
    const pb = pbOf(src);
    expect(nextPause(pb, 0, 10, OPTS)).toMatchObject({ reason: 'programStop', time: 1 });
    expect(nextPause(pb, 1, 10, OPTS)).toMatchObject({ reason: 'end' });
    expect(nextPause(pb, 1, 10, { ...OPTS, optionalStop: true })).toMatchObject({ reason: 'optionalStop', time: 2 });
  });

  it('싱글 블록은 블록이 끝날 때마다 멈춘다 (고정 사이클 블록은 한 번)', () => {
    const pb = pbOf('G00 X0. Y0. Z10.\nG81 X10. Z-5. R2. F600\nG80\nG00 X50.\nM30');
    const single = { ...OPTS, singleBlock: true };
    const first = nextPause(pb, 0, 100, single);
    expect(first?.reason).toBe('singleBlock');
    const second = nextPause(pb, first?.time ?? 0, 100, single);
    expect(second?.reason).toBe('singleBlock');
    // 두 번째 정지는 고정 사이클(블록 1)의 마지막 이동이 끝난 때
    expect(pb.items[second?.itemIndex ?? -1]?.source.blockIndex).toBe(1);
    expect(blockAt(pb, (second?.time ?? 0) - 1e-6)).toBe(1);
  });

  it('범위 안에 정지할 곳이 없으면 undefined', () => {
    expect(nextPause(pbOf(SRC), 0, 0.5, OPTS)).toBeUndefined();
  });

  it('충돌 알람 시각에 멈춘다 (다른 정지보다 먼저면)', () => {
    const pb = pbOf(SRC);
    const t = motionTime(pb, 1, 0.5);
    expect(t).toBeCloseTo(1.25);
    expect(nextPause(pb, 0, 10, { ...OPTS, alarms: [t] })).toMatchObject({ reason: 'alarm', alarmIndex: 0, time: t });
    // 알람을 지나간 뒤에는 다시 멈추지 않는다
    expect(nextPause(pb, t + 1e-9, 2, { ...OPTS, alarms: [t] })).toBeUndefined();
  });
});
