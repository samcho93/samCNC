/**
 * 가상 CNC 컨트롤러 엔진 (DOM 없음, 기계 종류 공통). 화면은 매 프레임 tick(dt) 를 부르고 상태를 읽어 그린다.
 * 문법 검사·인터프리터·상태·수동 이동처럼 기계마다 다른 일은 ControllerKernel 이 한다
 * (머시닝센터: controller.ts 의 Controller, 선반: lathe.ts 의 LatheController).
 *
 * 실행한 모든 이동(자동·MDI·조그·핸들·원점 복귀)은 순서대로 MotionSink(절삭 시뮬레이션)에 덧붙인다.
 * 이동은 시작하는 순간에 덧붙이므로, 리셋으로 중단하면 남은 부분은 깎지 않는다.
 */

import type { CheckResult } from '../check';
import type { Motion, TimelineItem } from '../interp/types';
import { ControllerCode, controllerMessage, type ControllerCodeValue, type MessageParams } from '../messages';
import { checkTravel } from '../sim/collision/travel';
import {
  blockAt,
  buildPlayback,
  itemAt,
  machinePositionAt,
  motionCursorAt,
  motionTime,
  nextPause,
  type Playback,
  type PauseReason,
} from '../sim/playback';
import type { Diagnostic, Vec3 } from '../types';
import { absoluteOf, distanceToGoOf } from './display';
import type { ControllerKernel, KernelState } from './kernel';
import {
  DRY_RUN_FEED_MM_PER_MIN,
  JOG_FEED_MM_PER_MIN,
  RAPID_F0_PERCENT,
  type AxisKey,
  type ControllerAlarm,
  type ControllerMode,
  type HandleIncrement,
  type MotionSink,
  type Overrides,
  type RunState,
  type Switches,
} from './types';

/** 정지 지점을 지나도록 아주 조금 앞으로 (같은 곳에서 다시 멈추지 않게) [s] */
const PAUSE_EPSILON_S = 1e-9;
/** lockstep 일 때 시뮬레이션보다 앞서 갈 수 있는 시간 (실제 시간 기준) [s] */
const LOCKSTEP_AHEAD_S = 0.1;
const PERCENT = 100;
const SECONDS_PER_MINUTE = 60;

export interface CncControllerOptions<S extends KernelState> {
  kernel: ControllerKernel<S>;
  /** 전원 투입 시 기계 위치 (원점 복귀 전) */
  powerOnPosition: Vec3;
  sink: MotionSink;
}

type JobKind = 'auto' | 'mdi' | 'ref';

interface Job<S> {
  kind: JobKind;
  pb: Playback;
  t: number;
  startState: S;
  finalState: S;
  /** 이 작업의 첫 이동이 MotionSink 에서 갖는 번호 */
  base: number;
  /** 지금까지 덧붙인 이동 수 */
  appended: number;
  alarms: { time: number; alarm: ControllerAlarm }[];
  homes?: { x: boolean; y: boolean; z: boolean };
}

export class CncController<S extends KernelState> {
  mode: ControllerMode = 'jog';
  run: RunState = 'idle';
  overrides: Overrides = { feed: 100, rapid: 100, spindle: 100 };
  switches: Switches = { singleBlock: false, dryRun: false, optionalStop: false, blockDelete: false };
  /** 원점 복귀한 축 (조작반에 없는 축은 처음부터 true) */
  homed: Record<AxisKey, boolean>;
  estop = false;
  /** 앞문 (열려 있으면 사이클 스타트·주축 회전을 막는다: 도어 인터록) */
  doorOpen = false;
  /** 작업등 (표시만) */
  workLight = true;
  /** 운전을 막는 알람 (리셋으로 해제) */
  alarm: ControllerAlarm | undefined;
  /** 운전을 막지 않는 안내 (M00 정지 이유, 잘못된 조작 등) */
  notice: ControllerAlarm | undefined;
  relativeOrigin: Vec3 = { x: 0, y: 0, z: 0 };
  state: S;
  program: CheckResult | undefined;
  mdiText = '';
  rapidJog = false;
  handleAxis: AxisKey = 'x';
  handleIncrement: HandleIncrement = 0.01;
  /** 상태가 바뀔 때마다 늘어난다 (화면 갱신 판단용) */
  version = 0;
  /**
   * 시뮬레이션 시간 배율 (실제 기계에는 없는 기능). 수업 시간 절약용으로 모든 동작을 빠르게 돌린다.
   * 오버라이드와 별개이며, 1 이면 실제 시간.
   */
  timeScale = 1;
  /**
   * 켜면 절삭 시뮬레이션이 확인한 위치보다 크게 앞서 가지 않는다 (acknowledge 로 알려 줌).
   * 충돌 알람이 늦게 와서 공구가 충돌 지점을 한참 지나가는 일을 막는다.
   */
  lockstep = false;
  private ack: { index: number; fraction: number } = { index: 0, fraction: 0 };

  readonly kernel: ControllerKernel<S>;
  private readonly sink: MotionSink;
  private job: Job<S> | undefined;
  private sinkCount = 0;
  private jogging: { axis: AxisKey; dir: 1 | -1 } | undefined;

  constructor(opts: CncControllerOptions<S>) {
    this.kernel = opts.kernel;
    this.sink = opts.sink;
    const has = (a: AxisKey): boolean => opts.kernel.axes.includes(a);
    this.homed = { x: !has('x'), y: !has('y'), z: !has('z') };
    this.state = opts.kernel.initialState({ ...opts.powerOnPosition });
  }

  // ───────────── 프로그램·모드 ─────────────

  setProgram(source: string): void {
    this.program = this.kernel.check(source);
    this.changed();
  }

  setMode(mode: ControllerMode): void {
    if (mode === this.mode) return;
    // 운전 중 모드를 바꾸면 피드 홀드 (실제 기계와 같음)
    if (this.run === 'running') this.run = 'hold';
    this.jogging = undefined;
    this.mode = mode;
    this.notice = undefined;
    this.changed();
  }

  get isRunning(): boolean {
    return this.run === 'running';
  }

  get allHomed(): boolean {
    return this.kernel.axes.every((a) => this.homed[a]);
  }

  /** 실행 중인 작업 종류와 블록 (자동 운전이면 NC 프로그램의 블록) */
  get currentBlock(): { kind: JobKind; blockIndex: number } | undefined {
    if (!this.job) return undefined;
    const b = blockAt(this.job.pb, this.job.t);
    return b === undefined || b < 0 ? undefined : { kind: this.job.kind, blockIndex: b };
  }

  // ───────────── 운전 버튼 ─────────────

  cycleStart(): void {
    if (this.estop) return this.say(ControllerCode.EmergencyStop);
    if (this.alarm) return this.say(ControllerCode.AlarmActive);
    const blocked = this.interlock('사이클 스타트');
    if (blocked) return this.say(blocked.code, blocked.params);
    if (this.job && this.run === 'hold') {
      this.run = 'running';
      this.notice = undefined;
      return this.changed();
    }
    if (this.job) return;
    if (this.mode !== 'auto' && this.mode !== 'mdi') {
      return this.say(ControllerCode.WrongMode, { action: '사이클 스타트', modes: 'AUTO·MDI' });
    }
    if (!this.allHomed) {
      const axes = this.kernel.axes.filter((a) => !this.homed[a]).map((a) => a.toUpperCase()).join(', ');
      return this.say(ControllerCode.NotHomed, { axes });
    }
    const check = this.mode === 'auto' ? this.program : this.kernel.check(this.mdiText);
    if (!check || check.parse.blocks.every((b) => b.words.length === 0)) {
      return this.say(this.mode === 'auto' ? ControllerCode.NoProgram : ControllerCode.MdiEmpty);
    }
    const firstError = check.diagnostics.find((d) => d.severity === 'error');
    if (firstError) return this.sayError(firstError);

    const result = this.kernel.interpret(check.parse, this.state, this.switches.blockDelete);
    const interpError = result.diagnostics.find((d) => d.severity === 'error');
    if (interpError) return this.sayError(interpError);
    this.startJob(this.mode, result.timeline, result.finalState);
  }

  feedHold(): void {
    if (this.run !== 'running') return;
    this.run = 'hold';
    this.changed();
  }

  /** 리셋: 운전을 멈추고 알람을 지운다. 진행 중이던 이동의 나머지는 깎지 않는다. */
  reset(): void {
    if (this.job) {
      const job = this.job;
      this.sinkCount = job.base + job.appended;
      this.sink.skipTo(this.sinkCount);
      const machine = { ...this.state.machine };
      // 단순화: 모달은 작업 시작 전 상태로, 보정·고정 사이클은 취소
      const s = this.kernel.clone(job.startState);
      s.machine = machine;
      this.kernel.abortModal(s);
      this.state = s;
      this.kernel.sync(this.state);
      this.job = undefined;
    }
    this.jogging = undefined;
    this.run = 'idle';
    this.notice = undefined;
    if (!this.estop) this.alarm = undefined;
    this.changed();
  }

  setEmergencyStop(on: boolean): void {
    this.estop = on;
    if (on) {
      this.reset();
      this.estop = true;
      this.raise(this.alarmOf(ControllerCode.EmergencyStop));
    }
    this.changed();
  }

  /** 소재 교체: 절삭 시뮬레이션을 새로 시작했으므로 이동 번호를 0 부터 다시 센다 */
  restartSimulation(): void {
    if (this.job) this.reset();
    this.sinkCount = 0;
    this.changed();
  }

  // ───────────── 수동 조작 ─────────────

  /** 조그 버튼 누름. REF 모드에서는 그 축의 원점 복귀 */
  jogStart(axis: AxisKey, dir: 1 | -1): void {
    if (!this.canMoveManually()) return;
    if (this.mode === 'ref') {
      if (dir > 0) this.referenceReturn({ x: axis === 'x', y: axis === 'y', z: axis === 'z' });
      return;
    }
    if (this.mode !== 'jog') {
      return this.say(ControllerCode.WrongMode, { action: '조그 이송', modes: 'JOG' });
    }
    this.jogging = { axis, dir };
  }

  jogStop(): void {
    this.jogging = undefined;
  }

  /** 핸들(MPG) 눈금 이동 */
  handleStep(dir: 1 | -1, steps = 1): void {
    if (!this.canMoveManually()) return;
    if (this.mode !== 'handle') return this.say(ControllerCode.WrongMode, { action: '핸들 이송', modes: 'HANDLE' });
    const scale = this.kernel.handleScale[this.handleAxis] ?? 1;
    this.moveManual(this.handleAxis, dir * this.handleIncrement * scale * steps, 'linear', JOG_FEED_MM_PER_MIN);
  }

  /** 원점 복귀 (순서는 기계마다: 머시닝센터는 Z 먼저). 축을 고르지 않으면 모든 축 */
  referenceReturn(axes = { x: true, y: true, z: true }): void {
    if (!this.canMoveManually()) return;
    if (this.mode !== 'ref') return this.say(ControllerCode.WrongMode, { action: '원점 복귀', modes: 'REF' });
    const motions = this.kernel.referenceMotions(this.state, axes);
    const final = this.kernel.clone(this.state);
    final.machine = motions.at(-1)?.end ?? { ...this.state.machine };
    this.kernel.sync(final);
    this.startJob('ref', motions, final, axes);
  }

  /** 수동 주축 회전 (JOG·HANDLE 모드) */
  spindle(dir: 'cw' | 'ccw' | 'off'): void {
    if (this.mode !== 'jog' && this.mode !== 'handle') {
      return this.say(ControllerCode.WrongMode, { action: '수동 주축 회전', modes: 'JOG·HANDLE' });
    }
    const blocked = dir === 'off' ? undefined : this.interlock('주축 회전');
    if (blocked) return this.say(blocked.code, blocked.params);
    this.kernel.setManualSpindle(this.state, dir);
    this.changed();
  }

  /** 앞문 열기·닫기. 운전 중에 열면 일시 정지 (주축은 표시상 그대로) */
  setDoor(open: boolean): void {
    this.doorOpen = open;
    if (open && this.run === 'running') {
      this.run = 'hold';
      this.notice = this.alarmOf(ControllerCode.DoorOpenedHold);
    }
    this.changed();
  }

  /** 수동 절삭유 켜기·끄기 (프로그램의 M08/M09 와 같은 상태) */
  toggleCoolant(): void {
    this.state.coolant = !this.state.coolant;
    this.changed();
  }

  toggleWorkLight(): void {
    this.workLight = !this.workLight;
    this.changed();
  }

  /** 운전·주축 회전을 막는 조건 (도어 인터록 등). 기계별로 더한다 */
  protected interlock(action: string): { code: ControllerCodeValue; params: MessageParams } | undefined {
    if (this.doorOpen) return { code: ControllerCode.DoorOpen, params: { action } };
    return undefined;
  }

  // ───────────── 시간 진행 ─────────────

  /** 실제 시간 dt [s] 만큼 진행 */
  tick(realDt: number): void {
    const dt = realDt * this.timeScale;
    if (dt <= 0 || this.estop || this.alarm) return;
    if (this.jogging && this.run === 'idle' && !this.job) {
      const { axis, dir } = this.jogging;
      const speed = this.rapidJog ? this.kernel.rapidRate * this.rapidFactor() : JOG_FEED_MM_PER_MIN * this.feedFactor();
      const d = (speed * dt) / SECONDS_PER_MINUTE;
      if (d > 0) this.moveManual(axis, dir * d, this.rapidJog ? 'rapid' : 'linear', speed);
      return;
    }
    const job = this.job;
    if (!job || this.run !== 'running') return;

    let target = Math.min(job.pb.total, job.t + dt * this.rateAt(job));
    if (this.lockstep) target = Math.min(target, this.ackTime(job) + LOCKSTEP_AHEAD_S * this.timeScale);
    if (target <= job.t) return;
    const stop = nextPause(job.pb, job.t, target, {
      singleBlock: this.switches.singleBlock,
      optionalStop: this.switches.optionalStop,
      alarms: job.alarms.map((a) => a.time),
    });
    if (!stop) {
      this.advanceTo(job, target);
      if (target >= job.pb.total) this.finishJob(job);
      return this.changed();
    }
    this.advanceTo(job, stop.time);
    if (stop.reason === 'end') this.finishJob(job);
    else if (stop.reason === 'alarm') {
      const a = job.alarms[stop.alarmIndex ?? -1];
      if (a) this.raise(a.alarm);
    } else {
      job.t = stop.time + PAUSE_EPSILON_S;
      this.run = 'hold';
      this.notice = this.alarmOf(ControllerCode.ProgramStop, { reason: PAUSE_TEXT[stop.reason] });
    }
    this.changed();
  }

  /**
   * 절삭 시뮬레이션이 소재 충돌을 알려 왔다. sinkIndex 는 MotionSink 의 이동 번호.
   * 운전 중이면 충돌한 순간으로 되돌려 알람으로 멈춘다.
   */
  reportCollision(sinkIndex: number, fraction: number, alarm: ControllerAlarm): void {
    // 먼저 일어난 충돌이 원인이다: 이미 알람이면 뒤에 온 충돌로 덮어쓰지 않는다
    if (this.alarm) return;
    const job = this.job;
    if (job && sinkIndex >= job.base && sinkIndex < job.base + job.appended) {
      const t = motionTime(job.pb, sinkIndex - job.base, fraction);
      if (t < job.t) {
        job.t = t;
        this.state.machine = machinePositionAt(job.pb, t) ?? this.state.machine;
      }
    }
    this.raise(alarm);
  }

  /** 절삭 시뮬레이션이 여기까지 깎았다 (MotionSink 번호 기준) */
  acknowledge(sinkIndex: number, fraction: number): void {
    this.ack = { index: sinkIndex, fraction };
  }

  // ───────────── 좌표 표시 ─────────────

  /** 절대 좌표 (프로그램 좌표, 현재 작업 좌표계) */
  absolutePosition(): Vec3 {
    return absoluteOf(this.job, this.state);
  }

  relativePosition(): Vec3 {
    const m = this.state.machine;
    const o = this.relativeOrigin;
    return { x: m.x - o.x, y: m.y - o.y, z: m.z - o.z };
  }

  /** 남은 이동량 (프로그램 좌표) */
  distanceToGo(): Vec3 {
    return distanceToGoOf(this.job, this.state);
  }

  /** 실행 중인 이동의 이송·주축·공구 (없으면 현재 상태) */
  liveContext(): { feed: number; spindleRpm: number; spindleDir: string; tool: number; rapid: boolean } {
    const job = this.job;
    const m = job ? job.pb.motions[Math.min(motionCursorAt(job.pb, job.t).index, job.pb.motions.length - 1)] : undefined;
    if (job && m && this.run === 'running') {
      const feed = m.kind === 'rapid' ? m.feed * this.rapidFactor() : this.cuttingFeed(m);
      return { feed, spindleRpm: m.ctx.spindleRpm, spindleDir: m.ctx.spindleDir, tool: m.ctx.tool, rapid: m.kind === 'rapid' };
    }
    return { ...this.kernel.live(this.state), rapid: false };
  }

  setRelativeZero(axis: AxisKey): void {
    this.relativeOrigin[axis] = this.state.machine[axis];
    this.changed();
  }

  // ───────────── 보정 (기계별 보정 화면은 하위 클래스) ─────────────

  /** 보정 표가 바뀐 뒤 (기본값 복원 등): 적용 중인 보정값과 절대 좌표를 다시 계산 */
  offsetsChanged(): void {
    if (!this.job) this.kernel.offsetsChanged(this.state);
    this.changed();
  }

  // ───────────── 내부 ─────────────


  private startJob(kind: JobKind, timeline: readonly TimelineItem[], finalState: S, homes?: Job<S>['homes']): void {
    const pb = buildPlayback(timeline);
    const job: Job<S> = {
      kind,
      pb,
      t: 0,
      startState: this.kernel.clone(this.state),
      finalState,
      base: this.sinkCount,
      appended: 0,
      alarms: [],
    };
    if (homes) job.homes = homes;
    // 이송 한계: 원점 복귀가 된 뒤에만 의미가 있다 (실제 기계의 소프트 리밋과 같음)
    if (this.allHomed) {
      for (const c of checkTravel(pb.motions, this.kernel.travel)) {
        const a: ControllerAlarm = {
          ...this.alarmOf(ControllerCode.SoftLimit, { axis: c.axis ?? '' }),
          line: c.line,
        };
        if (c.blockNumber !== undefined) a.blockNumber = c.blockNumber;
        job.alarms.push({ time: motionTime(pb, c.motionIndex, c.fraction), alarm: a });
      }
      job.alarms.sort((a, b) => a.time - b.time);
    }
    this.job = job;
    this.run = 'running';
    this.notice = undefined;
    this.changed();
  }

  private finishJob(job: Job<S>): void {
    this.advanceTo(job, job.pb.total);
    const last = job.pb.motions.at(-1)?.end;
    this.state = this.kernel.clone(job.finalState);
    if (last) this.state.machine = { ...last };
    this.kernel.sync(this.state);
    if (job.homes) {
      for (const a of this.kernel.axes) if (job.homes[a]) this.homed[a] = true;
    }
    this.sinkCount = job.base + job.pb.motions.length;
    this.job = undefined;
    this.run = 'idle';
  }

  /** 작업 시간을 t 로: 시작한 이동을 덧붙이고, 그만큼 깎고, 위치를 갱신한다 */
  private advanceTo(job: Job<S>, t: number): void {
    job.t = t;
    const motions = job.pb.motions;
    const started: Motion[] = [];
    while (job.appended < motions.length && motionTime(job.pb, job.appended, 0) <= t) {
      const m = motions[job.appended];
      if (m) started.push(m);
      job.appended++;
    }
    if (started.length > 0) this.sink.append(started);
    const c = motionCursorAt(job.pb, t);
    this.sink.cutTo(job.base + c.index, c.fraction);
    this.state.machine = machinePositionAt(job.pb, t) ?? this.state.machine;
  }

  /** 시뮬레이션이 확인한 위치의 작업 시각 */
  private ackTime(job: Job<S>): number {
    const local = this.ack.index - job.base;
    if (local < 0) return 0;
    if (local >= job.pb.motions.length) return job.pb.total;
    return motionTime(job.pb, local, this.ack.fraction);
  }

  /** 지금 진행 중인 항목에 맞는 시간 배율 (오버라이드·드라이 런) */
  private rateAt(job: Job<S>): number {
    const item = job.pb.items[Math.max(0, itemAt(job.pb, job.t))];
    if (!item) return 1;
    if (item.kind === 'rapid') return this.rapidFactor();
    if (item.kind === 'linear' || item.kind === 'arc') {
      return item.feed > 0 ? this.cuttingFeed(item) / item.feed : 1;
    }
    return 1; // 정지(G04) 등은 오버라이드 영향 없음
  }

  private cuttingFeed(m: Motion): number {
    return this.switches.dryRun ? DRY_RUN_FEED_MM_PER_MIN * this.feedFactor() : m.feed * this.feedFactor();
  }

  private feedFactor(): number {
    return this.overrides.feed / PERCENT;
  }

  private rapidFactor(): number {
    return (this.overrides.rapid === 0 ? RAPID_F0_PERCENT : this.overrides.rapid) / PERCENT;
  }

  private canMoveManually(): boolean {
    if (this.estop) {
      this.say(ControllerCode.EmergencyStop);
      return false;
    }
    if (this.alarm) {
      this.say(ControllerCode.AlarmActive);
      return false;
    }
    return !this.job;
  }

  /** 한 축을 delta 만큼 수동 이동 (이송 한계에서 멈추고 알람) */
  private moveManual(axis: AxisKey, delta: number, kind: 'rapid' | 'linear', feed: number): void {
    const start = { ...this.state.machine };
    const end = { ...start };
    end[axis] += delta;
    let hitLimit: string | undefined;
    if (this.homed[axis]) {
      const { min, max } = this.kernel.travel;
      if (end[axis] > max[axis]) {
        end[axis] = max[axis];
        hitLimit = `${axis.toUpperCase()}+`;
      } else if (end[axis] < min[axis]) {
        end[axis] = min[axis];
        hitLimit = `${axis.toUpperCase()}-`;
      }
    }
    if (end[axis] !== start[axis]) {
      const m = this.kernel.manualMotion(this.state, kind, start, end, feed);
      this.sink.append([m]);
      this.sink.cutTo(this.sinkCount, 1);
      this.sinkCount++;
      this.state.machine = end;
      this.kernel.sync(this.state);
    }
    if (hitLimit) this.raise(this.alarmOf(ControllerCode.SoftLimit, { axis: hitLimit }));
    this.changed();
  }

  private raise(alarm: ControllerAlarm): void {
    this.alarm = alarm;
    this.run = 'alarm';
    this.jogging = undefined;
    this.changed();
  }

  protected alarmOf(code: ControllerCodeValue, params: MessageParams = {}): ControllerAlarm {
    const def = controllerMessage(code, params);
    const a: ControllerAlarm = { code, message: def.message };
    if (def.hint !== undefined) a.hint = def.hint;
    return a;
  }

  protected say(code: ControllerCodeValue, params: MessageParams = {}): void {
    this.notice = this.alarmOf(code, params);
    this.changed();
  }

  private sayError(d: Diagnostic): void {
    // 프로그램 끝 누락 같은 경고는 실행을 막지 않는다 (여기에는 오류만 온다)
    const a = this.alarmOf(ControllerCode.ProgramHasErrors, { line: d.line, code: d.code, message: d.message });
    a.line = d.line;
    if (d.blockNumber !== undefined) a.blockNumber = d.blockNumber;
    this.notice = a;
    this.changed();
  }

  protected changed(): void {
    this.version++;
  }
}

const PAUSE_TEXT: Record<Exclude<PauseReason, 'end' | 'alarm'>, string> = {
  singleBlock: '싱글 블록: 블록 하나를 실행했습니다.',
  programStop: 'M00 프로그램 정지',
  optionalStop: 'M01 옵셔널 스톱',
};
