import { describe, expect, it } from 'vitest';
import { LatheController } from '../../../src/core/controller/lathe';
import type { MotionSink } from '../../../src/core/controller/types';
import type { Motion } from '../../../src/core/interp';
import { demoLatheSetup, LATHE_POWER_ON_POSITION } from '../../../src/core/lathe/demo';
import { ControllerCode } from '../../../src/core/messages';

class FakeSink implements MotionSink {
  motions: Motion[] = [];
  append(m: Motion[]): void {
    this.motions.push(...m);
  }
  cutTo(): void {}
  skipTo(): void {}
}

function make() {
  const setup = demoLatheSetup();
  const sink = new FakeSink();
  const c = new LatheController({ setup, powerOnPosition: LATHE_POWER_ON_POSITION, powerOnTool: 1, stations: [1, 3, 5, 7, 9, 11], sink });
  return { c, sink, setup };
}

function runUntilIdle(c: LatheController, maxSteps = 100000, dt = 0.05): void {
  for (let i = 0; i < maxSteps && c.run === 'running'; i++) c.tick(dt);
}

function home(c: LatheController): void {
  c.setMode('ref');
  c.referenceReturn();
  runUntilIdle(c);
}

function mdi(c: LatheController, text: string): void {
  c.setMode('mdi');
  c.mdiText = text;
  c.cycleStart();
  runUntilIdle(c);
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

describe('LatheController: 원점 복귀', () => {
  it('원점 복귀 전 자동 운전 금지 (X, Z 만 확인)', () => {
    const { c } = make();
    c.setProgram('G00 X50. Z5.\nM30');
    c.setMode('auto');
    c.cycleStart();
    expect(c.notice?.code).toBe(ControllerCode.NotHomed);
    expect(c.notice?.message).toContain('X, Z');
  });

  it('X 먼저, 그다음 Z 를 기계 원점으로', () => {
    const { c, sink } = make();
    home(c);
    expect(c.allHomed).toBe(true);
    const p = LATHE_POWER_ON_POSITION;
    expect(sink.motions.map((m) => m.end)).toEqual([
      { x: 0, y: 0, z: p.z },
      { x: 0, y: 0, z: 0 },
    ]);
  });
});

describe('LatheController: 운전과 수동 조작', () => {
  it('MDI T0101 G00 X50. Z0.: 공구 보정이 맞으면 프로그램 좌표 = 지령값 (X 반경 25)', () => {
    const { c } = make();
    home(c);
    mdi(c, 'T0101\nG00 X50. Z0.');
    expect(c.state.tool).toBe(1);
    expect(c.absolutePosition()).toEqual({ x: 25, y: 0, z: 0 });
  });

  it('핸들 X 1눈금 ×10 (0.01) = 직경 0.01 → 반경 0.005 이동', () => {
    const { c } = make();
    home(c);
    const x0 = c.state.machine.x;
    c.setMode('handle');
    c.handleAxis = 'x';
    c.handleIncrement = 0.01;
    c.handleStep(-1);
    expect(round(c.state.machine.x - x0)).toBe(-0.005);
  });

  it('원점에서 X+ 조그는 이송 한계 알람', () => {
    const { c } = make();
    home(c);
    c.setMode('handle');
    c.handleAxis = 'x';
    c.handleStep(1);
    expect(c.alarm?.code).toBe(ControllerCode.SoftLimit);
  });

  it('수동 주축 회전은 회전수 고정 (G96 해제)', () => {
    const { c } = make();
    home(c);
    mdi(c, 'G50 S2000\nG96 S200');
    c.setMode('jog');
    c.spindle('cw');
    expect(c.state.css).toBe(false);
    expect(c.liveContext().spindleRpm).toBe(1000);
  });

  it('AUTO 운전으로 프로그램 끝까지', () => {
    const { c, sink } = make();
    home(c);
    c.setProgram('G21 G99\nT0101\nG97 S1000 M03\nG00 X54. Z2.\nG01 Z-10. F0.2\nG00 X100. Z100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    runUntilIdle(c);
    expect(c.run).toBe('idle');
    expect(c.absolutePosition()).toEqual({ x: 50, y: 0, z: 100 });
    expect(sink.motions.length).toBeGreaterThan(3);
  });

  it('AUTO 운전 중에도 장착 공구가 T 지령을 따라 바뀐다 (터렛 회전 표시)', () => {
    const { c } = make();
    home(c);
    c.setProgram('G21 G99\nT0101\nG00 X60. Z10.\nT0303\nG00 X60. Z5.\nG00 X100. Z100.\nT0505\nG00 X0. Z5.\nG00 X100. Z100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    const seen: number[] = [];
    for (let i = 0; i < 100000 && c.run === 'running'; i++) {
      c.tick(0.05);
      if (seen.at(-1) !== c.state.tool) seen.push(c.state.tool);
    }
    expect(seen).toEqual([1, 3, 5]);
  });
});

describe('LatheController: 공구 보정 측정', () => {
  it('보정을 지운 뒤 지름 X50. · 끝면 Z0. 측정 → 원래 형상 보정으로 돌아온다', () => {
    const { c, setup } = make();
    const correct = { ...setup.toolOffsets[1] };
    home(c);
    mdi(c, 'T0101\nG00 X50. Z0.');
    c.setToolOffset(1, 'x', 0);
    c.setToolOffset(1, 'z', 0);
    // 보정이 0 이면 프로그램 좌표가 터렛 기준점이 되어 크게 달라진다
    expect(c.absolutePosition().z).not.toBeCloseTo(0);
    c.measureToolOffset(1, 'x', 50);
    c.measureToolOffset(1, 'z', 0);
    expect(setup.toolOffsets[1]?.x).toBeCloseTo(correct.x ?? 0, 6);
    expect(setup.toolOffsets[1]?.z).toBeCloseTo(correct.z ?? 0, 6);
    const p = c.absolutePosition();
    expect(round(p.x)).toBe(25);
    expect(round(p.z)).toBe(0);
  });

  it('마모 보정이 있으면 형상 보정은 그만큼 빼서 정한다 (측정한 값이 그대로 보이게)', () => {
    const { c, setup } = make();
    const correctX = setup.toolOffsets[1]?.x ?? 0;
    home(c);
    mdi(c, 'T0101\nG00 X50. Z0.');
    c.setToolOffset(1, 'wearX', 0.1);
    c.measureToolOffset(1, 'x', 50);
    expect(setup.toolOffsets[1]?.x).toBeCloseTo(correctX - 0.1, 6);
    expect(round(c.absolutePosition().x)).toBe(25);
  });

  it('작업 좌표계 Z 측정: 지금 공구 끝이 Z5. 가 되도록 G54 Z = −5', () => {
    const { c, setup } = make();
    home(c);
    mdi(c, 'T0101\nG00 X50. Z0.');
    c.measureWorkOffset('G54', 'z', 5);
    expect(setup.workOffsets.G54.z).toBeCloseTo(-5, 6);
    expect(round(c.absolutePosition().z)).toBe(5);
  });

  it('가상 인선 번호는 0~9 정수, 없는 보정 번호는 새로 만든다', () => {
    const { c, setup } = make();
    c.setToolOffset(20, 'tip', 3.6);
    expect(setup.toolOffsets[20]).toEqual({ x: 0, z: 0, r: 0, tip: 4, wearX: 0, wearZ: 0 });
    c.setToolOffset(20, 'tip', 12);
    expect(setup.toolOffsets[20]?.tip).toBe(9);
  });
});

describe('LatheController: 인터록·수동 조작', () => {
  it('문이 열려 있으면 사이클 스타트·주축 회전을 막는다', () => {
    const { c } = make();
    home(c);
    c.setDoor(true);
    c.setMode('mdi');
    c.mdiText = 'G00 X60. Z10.';
    c.cycleStart();
    expect(c.run).toBe('idle');
    expect(c.notice?.code).toBe(ControllerCode.DoorOpen);
    c.setMode('jog');
    c.spindle('cw');
    expect(c.state.spindleDir).toBe('off');
  });

  it('운전 중에 문을 열면 일시 정지, 닫고 사이클 스타트로 계속', () => {
    const { c } = make();
    home(c);
    c.setMode('mdi');
    c.mdiText = 'T0101\nG00 X60. Z10.';
    c.cycleStart();
    c.tick(0.05);
    c.setDoor(true);
    expect(c.run).toBe('hold');
    expect(c.notice?.code).toBe(ControllerCode.DoorOpenedHold);
    c.setDoor(false);
    c.cycleStart();
    runUntilIdle(c);
    expect(c.absolutePosition()).toEqual({ x: 30, y: 0, z: 10 });
  });

  it('척이 풀려 있으면 운전 금지, 주축이 돌면 척을 풀 수 없다', () => {
    const { c } = make();
    home(c);
    c.setMode('jog');
    c.spindle('cw');
    c.toggleChuck();
    expect(c.chuckClamped).toBe(true);
    expect(c.notice?.code).toBe(ControllerCode.ChuckWhileSpinning);
    c.spindle('off');
    c.toggleChuck();
    expect(c.chuckClamped).toBe(false);
    c.setMode('mdi');
    c.mdiText = 'G00 X60.';
    c.cycleStart();
    expect(c.notice?.code).toBe(ControllerCode.ChuckUnclamped);
  });

  it('수동 터렛 회전: 다음 스테이션, 보정은 적용하지 않는다', () => {
    const { c } = make();
    c.setMode('jog');
    c.indexTurret();
    expect(c.state.tool).toBe(3);
    expect(c.state.offsetNo).toBe(0);
    for (let i = 0; i < 5; i++) c.indexTurret();
    expect(c.state.tool).toBe(1);
  });

  it('수동 절삭유', () => {
    const { c } = make();
    c.toggleCoolant();
    expect(c.state.coolant).toBe(true);
  });
});
