import { describe, expect, it } from 'vitest';
import { Controller } from '../../../src/core/controller/controller';
import type { MotionSink } from '../../../src/core/controller/types';
import { defaultSetup, type Motion } from '../../../src/core/interp';
import { ControllerCode } from '../../../src/core/messages';

/** 이동을 기록만 하는 가짜 시뮬레이션 */
class FakeSink implements MotionSink {
  motions: Motion[] = [];
  cuts: [number, number][] = [];
  skips: number[] = [];
  append(m: Motion[]): void {
    this.motions.push(...m);
  }
  cutTo(index: number, fraction: number): void {
    this.cuts.push([index, fraction]);
  }
  skipTo(index: number): void {
    this.skips.push(index);
  }
}

const POWER_ON = { x: -100, y: -80, z: -50 };

function make() {
  const setup = defaultSetup();
  setup.workOffsets.G54 = { x: -300, y: -200, z: -400 };
  setup.lengthOffsets = { 1: 100 };
  setup.rapidRateMmPerMin = 6000; // 100 mm/s
  const sink = new FakeSink();
  const c = new Controller({ setup, tools: {}, powerOnPosition: POWER_ON, sink });
  return { c, sink, setup };
}

/** 운전이 끝날 때까지 시간을 흘린다 */
function runUntilIdle(c: Controller, maxSteps = 100000, dt = 0.05): void {
  for (let i = 0; i < maxSteps && c.run === 'running'; i++) c.tick(dt);
}

function home(c: Controller): void {
  c.setMode('ref');
  c.referenceReturn();
  runUntilIdle(c);
}

describe('Controller: 전원 투입과 원점 복귀', () => {
  it('전원 투입 직후에는 원점 복귀 전이라 자동 운전을 막는다', () => {
    const { c } = make();
    c.setProgram('G00 X0.\nM30');
    c.setMode('auto');
    c.cycleStart();
    expect(c.run).toBe('idle');
    expect(c.notice?.code).toBe(ControllerCode.NotHomed);
    expect(c.notice?.message).toContain('X, Y, Z');
  });

  it('REF 모드 원점 복귀: Z 먼저, 그다음 X·Y 를 기계 원점으로', () => {
    const { c, sink } = make();
    home(c);
    expect(c.allHomed).toBe(true);
    expect(c.state.machine).toEqual({ x: 0, y: 0, z: 0 });
    expect(sink.motions.map((m) => m.end)).toEqual([
      { x: -100, y: -80, z: 0 },
      { x: 0, y: 0, z: 0 },
    ]);
  });

  it('REF 모드에서 + 조그 버튼은 그 축만 원점 복귀', () => {
    const { c } = make();
    c.setMode('ref');
    c.jogStart('z', 1);
    runUntilIdle(c);
    expect(c.homed).toEqual({ x: false, y: false, z: true });
    expect(c.state.machine.z).toBe(0);
  });
});

describe('Controller: 자동 운전', () => {
  it('프로그램을 시간에 맞춰 실행하고 이동을 시작할 때 시뮬레이션에 넘긴다', () => {
    const { c, sink } = make();
    home(c);
    const homeMoves = sink.motions.length;
    c.setProgram('G54 G90 G00 X0. Y0.\nG43 Z50. H01\nM30');
    c.setMode('auto');
    c.cycleStart();
    expect(c.run).toBe('running');
    c.tick(0.01);
    // 첫 이동만 시작했다
    expect(sink.motions.length).toBe(homeMoves + 1);
    runUntilIdle(c);
    expect(c.run).toBe('idle');
    expect(sink.motions.length).toBe(homeMoves + 2);
    expect(c.state.machine).toEqual({ x: -300, y: -200, z: -250 });
    expect(c.absolutePosition()).toEqual({ x: 0, y: 0, z: 50 });
    // 마지막 절삭 요청은 끝까지
    expect(sink.cuts.at(-1)).toEqual([homeMoves + 2, 0]);
  });

  it('급속 오버라이드 50% 면 시간이 두 배', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X-100.\nM30'); // 100mm, 100mm/s → 1초
    c.setMode('auto');
    c.overrides.rapid = 50;
    c.cycleStart();
    c.tick(1);
    expect(c.state.machine.x).toBeCloseTo(-50);
    c.tick(1.01);
    expect(c.run).toBe('idle');
  });

  it('이송 오버라이드 0% 이면 절삭 이동이 멈춰 있다', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G01 X-10. F600\nM30');
    c.setMode('auto');
    c.overrides.feed = 0;
    c.cycleStart();
    c.tick(5);
    expect(c.state.machine.x).toBe(0);
    c.overrides.feed = 100;
    c.tick(0.5); // 600mm/min = 10mm/s → 0.5초에 5mm
    expect(c.state.machine.x).toBeCloseTo(-5);
  });

  it('드라이 런은 F 를 무시하고 드라이 런 속도로 움직인다', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G01 X-50. F10\nM30'); // F10 이면 5분 걸릴 거리
    c.setMode('auto');
    c.switches.dryRun = true;
    c.cycleStart();
    c.tick(1); // 3000mm/min = 50mm/s
    expect(c.run).toBe('idle');
  });

  it('피드 홀드와 사이클 스타트로 다시 진행', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    c.tick(0.3);
    c.feedHold();
    const x = c.state.machine.x;
    c.tick(1);
    expect(c.state.machine.x).toBe(x);
    expect(c.run).toBe('hold');
    c.cycleStart();
    c.tick(1);
    expect(c.run).toBe('idle');
  });

  it('싱글 블록: 블록마다 멈추고 사이클 스타트로 다음 블록', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X-10.\nY-10.\nM30');
    c.setMode('auto');
    c.switches.singleBlock = true;
    c.cycleStart();
    runUntilIdle(c);
    expect(c.run).toBe('hold');
    expect(c.state.machine).toMatchObject({ x: -10, y: 0 });
    expect(c.notice?.code).toBe(ControllerCode.ProgramStop);
    c.cycleStart();
    runUntilIdle(c);
    expect(c.state.machine).toMatchObject({ x: -10, y: -10 });
  });

  it('M00 에서 멈춘다', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X-10.\nM00\nY-10.\nM30');
    c.setMode('auto');
    c.cycleStart();
    runUntilIdle(c);
    expect(c.run).toBe('hold');
    expect(c.notice?.message).toContain('M00');
  });

  it('리셋: 멈추고, 진행 중이던 이동의 나머지는 깎지 않도록 건너뛴다', () => {
    const { c, sink } = make();
    home(c);
    c.setProgram('G91 G00 X-100.\nY-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    c.tick(0.5);
    c.reset();
    expect(c.run).toBe('idle');
    expect(c.state.machine.x).toBeCloseTo(-50);
    expect(sink.skips.at(-1)).toBe(sink.motions.length);
    // 리셋 뒤 다시 실행하면 지금 위치에서 시작한다
    c.cycleStart();
    runUntilIdle(c);
    expect(c.state.machine.x).toBeCloseTo(-150);
  });

  it('프로그램 오류가 있으면 실행하지 않는다', () => {
    const { c } = make();
    home(c);
    c.setProgram('G02 X10. Y10. F100\nM30');
    c.setMode('auto');
    c.cycleStart();
    expect(c.run).toBe('idle');
    expect(c.notice?.code).toBe(ControllerCode.ProgramHasErrors);
    expect(c.notice?.line).toBe(1);
  });

  it('이송 한계를 넘는 지점에서 알람으로 멈춘다', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X50.\nM30');
    c.setMode('auto');
    c.cycleStart();
    runUntilIdle(c);
    expect(c.run).toBe('alarm');
    expect(c.alarm?.code).toBe(ControllerCode.SoftLimit);
    expect(c.state.machine.x).toBeCloseTo(0);
    c.cycleStart();
    expect(c.notice?.code).toBe(ControllerCode.AlarmActive);
    c.reset();
    expect(c.alarm).toBeUndefined();
  });

  it('시뮬레이션이 알린 충돌 순간으로 되돌려 알람', () => {
    const { c, sink } = make();
    home(c);
    c.setProgram('G91 G00 X-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    c.tick(0.8);
    c.reportCollision(sink.motions.length - 1, 0.5, { code: 'E-COL-001', message: '충돌' });
    expect(c.run).toBe('alarm');
    expect(c.state.machine.x).toBeCloseTo(-50);
    c.tick(1);
    expect(c.state.machine.x).toBeCloseTo(-50);
  });
});

describe('Controller: MDI', () => {
  it('MDI 블록을 현재 모달에 이어서 실행한다', () => {
    const { c } = make();
    home(c);
    c.setMode('mdi');
    c.mdiText = 'G91 G00 Z-20.';
    c.cycleStart();
    runUntilIdle(c);
    expect(c.state.machine.z).toBeCloseTo(-20);
    // G91 이 이어진다
    c.mdiText = 'Z-5.';
    c.cycleStart();
    runUntilIdle(c);
    expect(c.state.machine.z).toBeCloseTo(-25);
  });

  it('빈 MDI 는 안내만 한다', () => {
    const { c } = make();
    home(c);
    c.setMode('mdi');
    c.cycleStart();
    expect(c.notice?.code).toBe(ControllerCode.MdiEmpty);
  });
});

describe('Controller: 수동 조작', () => {
  it('조그: 누르는 동안 이송 오버라이드 속도로 움직이고 이동을 넘긴다', () => {
    const { c, sink } = make();
    c.setMode('jog');
    c.jogStart('x', 1);
    c.tick(0.6); // 1000mm/min = 16.67mm/s
    c.jogStop();
    c.tick(0.6);
    expect(c.state.machine.x).toBeCloseTo(-100 + 10);
    expect(sink.motions).toHaveLength(1);
    expect(sink.cuts.at(-1)).toEqual([0, 1]);
  });

  it('JOG 모드가 아니면 조그 이송을 하지 않는다', () => {
    const { c } = make();
    c.setMode('auto');
    c.jogStart('x', 1);
    c.tick(1);
    expect(c.state.machine.x).toBe(-100);
    expect(c.notice?.code).toBe(ControllerCode.WrongMode);
  });

  it('원점 복귀 뒤에는 이송 한계에서 멈추고 알람', () => {
    const { c } = make();
    home(c);
    c.setMode('jog');
    c.jogStart('z', 1);
    c.tick(1);
    expect(c.state.machine.z).toBe(0);
    expect(c.alarm?.code).toBe(ControllerCode.SoftLimit);
    expect(c.alarm?.message).toContain('Z+');
  });

  it('핸들: 눈금마다 선택한 축을 이동량만큼', () => {
    const { c } = make();
    c.setMode('handle');
    c.handleAxis = 'y';
    c.handleIncrement = 0.1;
    c.handleStep(1, 5);
    c.handleStep(-1);
    expect(c.state.machine.y).toBeCloseTo(-80 + 0.4);
  });

  it('수동 주축 회전은 이후 수동 이동의 상태에 반영된다', () => {
    const { c, sink } = make();
    c.setMode('jog');
    c.spindle('cw');
    c.jogStart('x', -1);
    c.tick(0.1);
    expect(sink.motions[0]?.ctx).toMatchObject({ spindleDir: 'cw', spindleRpm: 1000 });
  });

  it('비상 정지: 모든 동작을 막고, 해제 후 리셋으로 풀린다', () => {
    const { c } = make();
    c.setMode('jog');
    c.setEmergencyStop(true);
    c.jogStart('x', 1);
    c.tick(1);
    expect(c.state.machine.x).toBe(-100);
    expect(c.alarm?.code).toBe(ControllerCode.EmergencyStop);
    c.reset();
    expect(c.alarm).toBeDefined();
    c.setEmergencyStop(false);
    c.reset();
    expect(c.alarm).toBeUndefined();
  });
});

describe('Controller: 좌표와 보정', () => {
  it('상대 좌표 원점 지정', () => {
    const { c } = make();
    c.setRelativeZero('x');
    c.setMode('handle');
    c.handleAxis = 'x';
    c.handleIncrement = 0.1;
    c.handleStep(1, 10);
    expect(c.relativePosition().x).toBeCloseTo(1);
  });

  it('작업 좌표계 측정 입력: 공구 끝이 Z0 이 되도록 (H 보정값 고려)', () => {
    const { c, setup } = make();
    home(c);
    c.setMode('mdi');
    c.mdiText = 'T01 M06\nG91 G00 Z-250.';
    c.cycleStart();
    runUntilIdle(c);
    // 게이지 라인 Z -250, 공구 길이 H1 = 100 → 공구 끝 기계 Z -350
    c.measureWorkOffset('G55', 'z', 0);
    expect(setup.workOffsets.G55.z).toBeCloseTo(-350);
    c.measureWorkOffset('G55', 'x', 10);
    expect(setup.workOffsets.G55.x).toBeCloseTo(-10);
  });

  it('공구 길이 측정 입력: 작업 좌표 Z0 면에 닿은 공구의 길이', () => {
    const { c, setup } = make();
    home(c);
    c.setMode('handle');
    c.handleAxis = 'z';
    c.handleIncrement = 0.1;
    c.handleStep(-1, 2800); // 게이지 Z -280
    // G54 Z -400 면에 닿음 → 길이 120
    c.measureLengthOffset(2, 0);
    expect(setup.lengthOffsets[2]).toBeCloseTo(120);
  });

  it('작업 좌표계 값을 바꾸면 절대 좌표 표시가 바뀐다', () => {
    const { c } = make();
    const before = c.absolutePosition().x;
    c.setWorkOffset('G54', 'x', -310);
    expect(c.absolutePosition().x).toBeCloseTo(before + 10);
  });

  it('실행 중 남은 이동량', () => {
    const { c } = make();
    home(c);
    c.setProgram('G91 G00 X-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    c.tick(0.25);
    expect(c.distanceToGo().x).toBeCloseTo(-75);
  });
});

describe('Controller: 시뮬레이션과 맞추기', () => {
  it('먼저 일어난 충돌 알람을 뒤의 충돌이 덮어쓰지 않는다', () => {
    const { c } = make();
    c.reportCollision(0, 0, { code: 'E-COL-001', message: '첫 충돌' });
    c.reportCollision(1, 0, { code: 'E-COL-002', message: '뒤 충돌' });
    expect(c.alarm?.message).toBe('첫 충돌');
  });

  it('lockstep: 시뮬레이션이 확인한 위치보다 크게 앞서 가지 않는다', () => {
    const { c, sink } = make();
    home(c);
    c.lockstep = true;
    c.acknowledge(sink.motions.length, 0);
    c.setProgram('G91 G00 X-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    for (let i = 0; i < 20; i++) c.tick(0.1);
    // 확인이 없으면 0.1초(10mm) 이상 가지 않는다
    expect(c.state.machine.x).toBeCloseTo(-10);
    // 절반까지 확인되면 그 위치 + 0.1초(10mm)까지 갈 수 있다
    c.acknowledge(sink.motions.length - 1, 0.5);
    for (let i = 0; i < 20; i++) c.tick(0.1);
    expect(c.state.machine.x).toBeCloseTo(-60);
  });

  it('시뮬레이션 속도 배율', () => {
    const { c } = make();
    home(c);
    c.timeScale = 10;
    c.setProgram('G91 G00 X-100.\nM30');
    c.setMode('auto');
    c.cycleStart();
    c.tick(0.1);
    expect(c.run).toBe('idle');
  });
});
