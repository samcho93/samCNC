/**
 * 컨트롤러 엔진의 작업 실행부 (DOM 없음, 기계 종류 공통): 작업(자동·MDI·원점 복귀) 재생, 오버라이드에 맞춘 시간 진행,
 * 정지 지점(싱글 블록·M00·M01·알람), 절삭 시뮬레이션과의 맞춤(lockstep·충돌 되감기), 좌표 표시, 알람·안내.
 * 조작(모드·버튼·수동 이동·인터록)은 이 클래스를 이어받은 CncController 가 한다.
 *
 * 실행한 모든 이동은 순서대로 MotionSink(절삭 시뮬레이션)에 덧붙인다.
 * 이동은 시작하는 순간에 덧붙이므로, 리셋으로 중단하면 남은 부분은 깎지 않는다.
 */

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
  type PauseReason,
  type Playback,
} from '../sim/playback';
import type { Diagnostic, Vec3 } from '../types';
import { absoluteOf, distanceToGoOf } from './display';
import type { ControllerKernel, KernelState } from './kernel';
import {
  DRY_RUN_FEED_MM_PER_MIN,
  RAPID_F0_PERCENT,
  type AxisKey,
  type ControllerAlarm,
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

export type JobKind = 'auto' | 'mdi' | 'ref';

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

export class JobRunner<S extends KernelState> {
  run: RunState = 'idle';
  overrides: Overrides = { feed: 100, rapid: 100, spindle: 100 };
  switches: Switches = { singleBlock: false, dryRun: false, optionalStop: false, blockDelete: false };
  /** 원점 복귀한 축 (조작반에 없는 축은 처음부터 true) */
  homed: Record<AxisKey, boolean>;
  /** 운전을 막는 알람 (리셋으로 해제) */
  alarm: ControllerAlarm | undefined;
  /** 운전을 막지 않는 안내 (M00 정지 이유, 잘못된 조작 등) */
  notice: ControllerAlarm | undefined;
  state: S;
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

  readonly kernel: ControllerKernel<S>;
  protected readonly sink: MotionSink;
  protected job: Job<S> | undefined;
  /** 다음에 덧붙일 이동의 MotionSink 번호 */
  protected sinkCount = 0;
  private ack: { index: number; fraction: number } = { index: 0, fraction: 0 };

  constructor(kernel: ControllerKernel<S>, sink: MotionSink, powerOnPosition: Vec3) {
    this.kernel = kernel;
    this.sink = sink;
    const has = (a: AxisKey): boolean => kernel.axes.includes(a);
    this.homed = { x: !has('x'), y: !has('y'), z: !has('z') };
    this.state = kernel.initialState({ ...powerOnPosition });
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

  /** 남은 이동량 (프로그램 좌표) */
  distanceToGo(): Vec3 {
    return distanceToGoOf(this.job, this.state);
  }

  /** 실행 중인 이동의 이송·주축·공구 (없으면 현재 상태) */
  liveContext(): { feed: number; spindleRpm: number; spindleDir: string; tool: number; rapid: boolean; coolant: boolean } {
    const job = this.job;
    const m = job ? job.pb.motions[Math.min(motionCursorAt(job.pb, job.t).index, job.pb.motions.length - 1)] : undefined;
    if (job && m && this.run === 'running') {
      const feed = m.kind === 'rapid' ? m.feed * this.rapidFactor() : this.cuttingFeed(m);
      return { feed, spindleRpm: m.ctx.spindleRpm, spindleDir: m.ctx.spindleDir, tool: m.ctx.tool, rapid: m.kind === 'rapid', coolant: m.ctx.coolant };
    }
    return { ...this.kernel.live(this.state), rapid: false, coolant: this.state.coolant };
  }

  // ───────────── 작업 실행 ─────────────

  protected startJob(kind: JobKind, timeline: readonly TimelineItem[], finalState: S, homes?: Job<S>['homes']): void {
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

  /** 운전 중인 작업을 dt [s] (배율 적용 뒤) 만큼 진행: 정지 지점에서 멈추고, 끝나면 마무리 */
  protected tickJob(dt: number): void {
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

  /** 리셋으로 작업 중단: 덧붙인 이동까지만 깎고, 모달은 작업 시작 전 상태로 (보정·고정 사이클 취소) */
  protected abortJob(): void {
    const job = this.job;
    if (!job) return;
    this.sinkCount = job.base + job.appended;
    this.sink.skipTo(this.sinkCount);
    const machine = { ...this.state.machine };
    const s = this.kernel.clone(job.startState);
    s.machine = machine;
    this.kernel.abortModal(s);
    this.state = s;
    this.kernel.sync(this.state);
    this.job = undefined;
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
    // 장착 공구도 지금 이동을 따라간다 (선반 터렛 회전, 주축 공구 표시)
    const now = motions[Math.min(c.index, motions.length - 1)];
    if (now && now.ctx.tool > 0) this.state.tool = now.ctx.tool;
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

  protected feedFactor(): number {
    return this.overrides.feed / PERCENT;
  }

  protected rapidFactor(): number {
    return (this.overrides.rapid === 0 ? RAPID_F0_PERCENT : this.overrides.rapid) / PERCENT;
  }

  // ───────────── 알람·안내 ─────────────

  protected raise(alarm: ControllerAlarm): void {
    this.alarm = alarm;
    this.run = 'alarm';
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

  protected sayError(d: Diagnostic): void {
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
