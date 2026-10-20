/**
 * 가상 CNC 컨트롤러 엔진 (DOM 없음, 기계 종류 공통). 화면은 매 프레임 tick(dt) 를 부르고 상태를 읽어 그린다.
 * 문법 검사·인터프리터·상태·수동 이동처럼 기계마다 다른 일은 ControllerKernel 이 한다
 * (머시닝센터: controller.ts 의 Controller, 선반: lathe.ts 의 LatheController).
 *
 * 이 클래스는 조작(모드·운전 버튼·수동 이동·인터록·보정 반영)을 맡고,
 * 작업 재생·시간 진행·충돌 맞춤·좌표 표시는 JobRunner(runner.ts)가 맡는다.
 */

import type { CheckResult } from '../check';
import { ControllerCode, type ControllerCodeValue, type MessageParams } from '../messages';
import type { Vec3 } from '../types';
import type { ControllerKernel, KernelState } from './kernel';
import { JobRunner } from './runner';
import { JOG_FEED_MM_PER_MIN, type AxisKey, type ControllerAlarm, type ControllerMode, type HandleIncrement, type MotionSink } from './types';

const SECONDS_PER_MINUTE = 60;

export interface CncControllerOptions<S extends KernelState> {
  kernel: ControllerKernel<S>;
  /** 전원 투입 시 기계 위치 (원점 복귀 전) */
  powerOnPosition: Vec3;
  sink: MotionSink;
}

export class CncController<S extends KernelState> extends JobRunner<S> {
  mode: ControllerMode = 'jog';
  estop = false;
  /** 앞문 (열려 있으면 사이클 스타트·주축 회전을 막는다: 도어 인터록) */
  doorOpen = false;
  /** 작업등 (표시만) */
  workLight = true;
  relativeOrigin: Vec3 = { x: 0, y: 0, z: 0 };
  program: CheckResult | undefined;
  mdiText = '';
  rapidJog = false;
  handleAxis: AxisKey = 'x';
  handleIncrement: HandleIncrement = 0.01;
  private jogging: { axis: AxisKey; dir: 1 | -1 } | undefined;

  constructor(opts: CncControllerOptions<S>) {
    super(opts.kernel, opts.sink, opts.powerOnPosition);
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
    this.abortJob();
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
    this.tickJob(dt);
  }

  // ───────────── 좌표 표시·보정 ─────────────

  relativePosition(): Vec3 {
    const m = this.state.machine;
    const o = this.relativeOrigin;
    return { x: m.x - o.x, y: m.y - o.y, z: m.z - o.z };
  }

  setRelativeZero(axis: AxisKey): void {
    this.relativeOrigin[axis] = this.state.machine[axis];
    this.changed();
  }

  /** 보정 표가 바뀐 뒤 (기본값 복원 등): 적용 중인 보정값과 절대 좌표를 다시 계산. 기계별 보정 화면은 하위 클래스 */
  offsetsChanged(): void {
    if (!this.job) this.kernel.offsetsChanged(this.state);
    this.changed();
  }

  // ───────────── 내부 ─────────────

  protected override raise(alarm: ControllerAlarm): void {
    this.jogging = undefined;
    super.raise(alarm);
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
}
