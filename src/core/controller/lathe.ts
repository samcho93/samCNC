/**
 * CNC 선반 가상 컨트롤러: 공통 엔진(CncController) + 선반 커널 + 보정 화면 동작.
 *
 * - 축은 X·Z. 표시·입력의 X 는 직경값이고, 내부 기계 좌표 x 는 반경이다 (핸들 X 1눈금 = 직경 0.01 → 반경 0.005).
 * - 원점 복귀는 X 먼저 (공구가 소재·척에서 먼저 멀어지게), 그다음 Z.
 * - 공구 보정 측정 (Fanuc 계열 방식): 공구 끝을 소재에 대고, 잰 지름 "X45.2" 또는 끝면 위치 "Z0." 을 입력하면
 *   지금 위치에서 그 값이 되도록 형상 보정 X(직경)·Z 를 정한다. 마모 보정은 그대로 두고 그만큼 뺀다.
 */

import { checkLatheProgram } from '../lathe/check';
import { interpretLathe } from '../lathe/interp';
import { cloneLatheState, initialLatheState, spindleRpmAt, toolOffsetVector, toProgramL, type LatheState } from '../lathe/state';
import type { LatheOffset, LatheSetup } from '../lathe/types';
import type { LinearMove, Motion, RapidMove, WorkOffsetName } from '../interp/types';
import { dist } from '../interp/geom';
import type { Vec3 } from '../types';
import { CncController } from './cnc';
import type { ControllerKernel } from './kernel';
import { MANUAL_SOURCE } from './manual';
import { ControllerCode, type ControllerCodeValue, type MessageParams } from '../messages';
import { MANUAL_SPINDLE_RPM, type MotionSink } from './types';

const SECONDS_PER_MINUTE = 60;
/** 가상 인선 번호 범위 */
const MAX_TIP = 9;

export type LatheOffsetField = keyof LatheOffset;

export interface LatheControllerOptions {
  /** 공유 선반 설정 (작업 좌표계·공구 보정). 컨트롤러가 직접 고친다. */
  setup: LatheSetup;
  powerOnPosition: Vec3;
  /** 전원 투입 때 터렛이 가리키는 공구 번호 (보정 번호는 0) */
  powerOnTool?: number;
  /** 터렛에 달린 공구 번호 (수동 터렛 회전 순서) */
  stations?: readonly number[];
  sink: MotionSink;
}

function emptyOffset(): LatheOffset {
  return { x: 0, z: 0, r: 0, tip: 0, wearX: 0, wearZ: 0 };
}

export function latheKernel(setup: LatheSetup): ControllerKernel<LatheState> {
  const sync = (s: LatheState): void => {
    s.programmed = toProgramL(s, setup, s.machine);
  };
  return {
    axes: ['x', 'z'],
    handleScale: { x: 0.5 },
    travel: setup.travel,
    rapidRate: setup.rapidRateMmPerMin,
    check: checkLatheProgram,
    interpret: (parse, state, blockDelete) => interpretLathe(parse, { ...setup, blockDelete }, state),
    initialState: (powerOn) => initialLatheState({ ...setup, startMachinePosition: powerOn }),
    clone: cloneLatheState,
    sync,
    abortModal: (s) => {
      s.nose = { side: undefined, pending: undefined };
    },
    offsetsChanged: (s) => {
      // 적용 중인 보정 번호의 새 값으로
      s.toolOffset = toolOffsetVector(setup, s.offsetNo) ?? s.toolOffset;
      sync(s);
    },
    manualMotion: (s, kind, start, end, feed) => latheMove(s, setup, kind, start, end, feed),
    referenceMotions: (s, axes) => {
      const out: Motion[] = [];
      let p = { ...s.machine };
      for (const a of ['x', 'z'] as const) {
        if (!axes[a] || Math.abs(p[a]) === 0) continue;
        const next = { ...p, [a]: 0 };
        out.push(latheMove(s, setup, 'rapid', p, next, setup.rapidRateMmPerMin));
        p = next;
      }
      return out;
    },
    setManualSpindle: (s, dir) => {
      s.spindleDir = dir;
      // 수동 회전은 회전수 고정 (G96 이면 지름 0 근처에서 최고 회전수가 되므로)
      if (dir !== 'off' && (s.css || s.rpm <= 0)) {
        s.css = false;
        if (s.rpm <= 0) s.rpm = MANUAL_SPINDLE_RPM;
      }
    },
    live: (s) => {
      const rpm = spindleRpmAt(s, 2 * s.programmed.x);
      return { feed: s.feedPerRev ? s.feed * rpm : s.feed, spindleRpm: rpm, spindleDir: s.spindleDir, tool: s.tool };
    },
  };
}

/** 수동 조작 이동 (조그·핸들·원점 복귀) */
function latheMove(s: LatheState, setup: LatheSetup, kind: 'rapid' | 'linear', start: Vec3, end: Vec3, feed: number): Motion {
  const m: RapidMove | LinearMove = {
    kind,
    source: MANUAL_SOURCE,
    start: { ...start },
    end: { ...end },
    programEnd: toProgramL(s, setup, end),
    feed,
    ctx: {
      tool: s.tool,
      lengthOffsetNumber: s.offsetNo,
      lengthOffset: 0,
      tipOffset: { ...s.toolOffset },
      spindleRpm: spindleRpmAt(s, 2 * s.programmed.x),
      spindleDir: s.spindleDir,
      coolant: s.coolant,
    },
    timeSec: feed > 0 ? (dist(start, end) / feed) * SECONDS_PER_MINUTE : 0,
  };
  return m;
}

export class LatheController extends CncController<LatheState> {
  readonly setup: LatheSetup;
  /** 척이 소재를 물고 있는지 (풀려 있으면 운전·주축 회전 금지) */
  chuckClamped = true;
  private readonly stations: readonly number[];

  constructor(opts: LatheControllerOptions) {
    super({ kernel: latheKernel(opts.setup), powerOnPosition: opts.powerOnPosition, sink: opts.sink });
    this.setup = opts.setup;
    this.stations = [...(opts.stations ?? [])].sort((a, b) => a - b);
    if (opts.powerOnTool !== undefined) this.state.tool = opts.powerOnTool;
  }

  /** 척 클램프·언클램프 (주축이 돌면 풀 수 없다) */
  toggleChuck(): void {
    if (this.chuckClamped && (this.state.spindleDir !== 'off' || this.isRunning)) return this.say(ControllerCode.ChuckWhileSpinning);
    this.chuckClamped = !this.chuckClamped;
    this.changed();
  }

  /**
   * 수동 터렛 회전 (JOG·HANDLE): 다음 스테이션 공구로. 공구 보정은 적용하지 않는다 (T0300 처럼 보정 번호 0).
   */
  indexTurret(): void {
    if (this.mode !== 'jog' && this.mode !== 'handle') {
      return this.say(ControllerCode.WrongMode, { action: '수동 터렛 회전', modes: 'JOG·HANDLE' });
    }
    if (this.isRunning || this.stations.length === 0) return;
    const s = this.state;
    const next = this.stations.find((n) => n > s.tool) ?? this.stations[0] ?? s.tool;
    s.tool = next;
    s.offsetNo = 0;
    s.toolOffset = { x: 0, y: 0, z: 0 };
    this.kernel.sync(s);
    this.changed();
  }

  protected override interlock(action: string): { code: ControllerCodeValue; params: MessageParams } | undefined {
    if (!this.chuckClamped) return { code: ControllerCode.ChuckUnclamped, params: { action } };
    return super.interlock(action);
  }

  /** 공구 보정 표 값 입력 (X·마모 X 는 직경값, 가상 인선 번호는 0~9 정수) */
  setToolOffset(n: number, field: LatheOffsetField, value: number): void {
    const o = (this.setup.toolOffsets[n] ??= emptyOffset());
    o[field] = field === 'tip' ? Math.min(MAX_TIP, Math.max(0, Math.round(value))) : value;
    this.offsetsChanged();
  }

  /**
   * 측정 입력: 지금 공구 끝이 지름 value(X) 또는 작업 좌표 Z = value 에 있을 때의 형상 보정을 n 번에 넣는다.
   * 기계 좌표 = 프로그램 + 작업 좌표계 + G50 이동량 + (형상 + 마모) 에서 거꾸로 푼다.
   */
  measureToolOffset(n: number, axis: 'x' | 'z', value: number): void {
    const s = this.state;
    const w = this.setup.workOffsets[s.workOffset];
    const o = this.setup.toolOffsets[n] ?? emptyOffset();
    if (axis === 'x') this.setToolOffset(n, 'x', 2 * (s.machine.x - s.shift.x) - w.x - value - o.wearX);
    else this.setToolOffset(n, 'z', s.machine.z - s.shift.z - w.z - value - o.wearZ);
  }

  /** 작업 좌표계 값 입력 (X 는 직경값) */
  setWorkOffset(name: WorkOffsetName, axis: 'x' | 'z', value: number): void {
    this.setup.workOffsets[name][axis] = value;
    this.offsetsChanged();
  }

  /** 측정 입력: 지금 공구 끝(적용 중인 공구 보정 포함)이 작업 좌표 value 가 되도록 작업 좌표계를 정한다 */
  measureWorkOffset(name: WorkOffsetName, axis: 'x' | 'z', value: number): void {
    const s = this.state;
    if (axis === 'x') this.setWorkOffset(name, 'x', 2 * (s.machine.x - s.shift.x - s.toolOffset.x) - value);
    else this.setWorkOffset(name, 'z', s.machine.z - s.shift.z - s.toolOffset.z - value);
  }
}
