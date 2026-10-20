/**
 * 선반 인터프리터 상태와 타임라인 출력 (인터프리터·사이클 처리 공용).
 */

import { copy, vec } from '../interp/geom';
import type { ArcMove, CompInfo, LinearMove, MotionContext, ProgramEvent, RapidMove, SourceRef, TimelineItem } from '../interp/types';
import type { WorkOffsetName } from '../interp/types';
import type { Units } from '../gcode/units';
import { interpMessage, InterpCode, type InterpCodeValue, type MessageParams } from '../messages';
import type { Diagnostic, Vec3 } from '../types';
import type { LatheSetup } from './types';

export interface LatheState {
  units: Units;
  motion: number;
  /** G99 회전당 / G98 분당 */
  feedPerRev: boolean;
  /** 지령한 F (회전당이면 mm/rev, 분당이면 mm/min) */
  feed: number;
  /** 나사 리드 [mm] (G32 의 F, 인치 지령은 환산) */
  lead: number;
  /** G96 주속 일정 제어 중인지, 그때의 주속 [m/min] */
  css: boolean;
  surfaceSpeed: number;
  /** G97 회전수 [rpm] */
  rpm: number;
  /** G50 S 최고 회전수 (없으면 기계 최고) */
  maxRpm: number;
  spindleDir: 'cw' | 'ccw' | 'off';
  coolant: boolean;
  workOffset: WorkOffsetName;
  /** G50 X Z 좌표계 설정 이동량 (x 반경) */
  shift: Vec3;
  tool: number;
  offsetNo: number;
  /** 적용 중인 공구 보정 벡터 (x 반경, 형상 + 마모) */
  toolOffset: Vec3;
  nose: { side: 'left' | 'right' | undefined; pending: 'start' | 'cancel' | undefined };
  /** G71 두 줄 형식 첫 블록 값: 절입량 Δd (반경), 후퇴량 e */
  rough: { depth: number | undefined; retract: number };
  /** G73 두 줄 형식 첫 블록 값: 도피량 Δi (반경)·Δk, 반복 횟수 d */
  pattern: { reliefR: number; reliefZ: number; count: number | undefined };
  /** G76 두 줄 형식 첫 블록 값: 정삭 횟수 m, 모따기 r (리드의 0.1 배 단위), 날 각도 a, 최소 절입량, 정삭 여유 */
  thread: { finish: number; chamferTenths: number; angleDeg: number; minCut: number; allowance: number };
  /** G75 두 줄 형식 첫 블록 값: 후퇴량 e */
  groove: { retract: number };
  /** 프로그램 좌표 (공구 끝, x 반경) */
  programmed: Vec3;
  /** 기계 좌표 (터렛 기준점, x 반경) */
  machine: Vec3;
}

const PI = Math.PI;
const MM_PER_M = 1000;
/** 회전수 계산에서 지름이 이보다 작으면 최고 회전수로 본다 [mm] */
const MIN_CSS_DIAMETER_MM = 0.01;
/** G71 한 줄 형식(또는 첫 블록이 없을 때)의 후퇴량 e [mm]. 실제 기계는 파라미터로 정한다 */
export const DEFAULT_ROUGH_RETRACT_MM = 0.5;
/**
 * G76 값을 첫 블록 없이(한 줄 형식) 쓸 때의 기본값 (실제 기계는 파라미터로 정한다):
 * 정삭 1회, 모따기 없음, 날 각도 60°, 최소 절입량 0.05mm, 정삭 여유 0
 */
export const DEFAULT_THREAD = { finish: 1, chamferTenths: 0, angleDeg: 60, minCut: 0.05, allowance: 0 } as const;
export function initialLatheState(setup: LatheSetup): LatheState {
  const s: LatheState = {
    units: 'mm',
    motion: 0,
    feedPerRev: true,
    feed: 0,
    lead: 0,
    css: false,
    surfaceSpeed: 0,
    rpm: 0,
    maxRpm: setup.maxSpindleRpm,
    spindleDir: 'off',
    coolant: false,
    workOffset: 'G54',
    shift: vec(0, 0, 0),
    tool: 0,
    offsetNo: 0,
    toolOffset: vec(0, 0, 0),
    nose: { side: undefined, pending: undefined },
    rough: { depth: undefined, retract: DEFAULT_ROUGH_RETRACT_MM },
    pattern: { reliefR: 0, reliefZ: 0, count: undefined },
    thread: { ...DEFAULT_THREAD },
    groove: { retract: DEFAULT_ROUGH_RETRACT_MM },
    programmed: vec(0, 0, 0),
    machine: copy(setup.startMachinePosition),
  };
  s.programmed = toProgramL(s, setup, s.machine);
  return s;
}

export function cloneLatheState(s: LatheState): LatheState {
  return {
    ...s,
    shift: copy(s.shift),
    toolOffset: copy(s.toolOffset),
    nose: { ...s.nose },
    rough: { ...s.rough },
    pattern: { ...s.pattern },
    thread: { ...s.thread },
    groove: { ...s.groove },
    programmed: copy(s.programmed),
    machine: copy(s.machine),
  };
}

/** 작업 좌표계(x 직경값 저장) + G50 이동량 + 공구 보정 */
function offsetOf(s: LatheState, setup: LatheSetup): Vec3 {
  const w = setup.workOffsets[s.workOffset];
  return vec(w.x / 2 + s.shift.x + s.toolOffset.x, 0, w.z + s.shift.z + s.toolOffset.z);
}

/** 보정 번호의 형상 + 마모 벡터 (x 직경값 → 반경). 0 번은 보정 없음, 없는 번호는 undefined */
export function toolOffsetVector(setup: LatheSetup, n: number): Vec3 | undefined {
  if (n === 0) return vec(0, 0, 0);
  const o = setup.toolOffsets[n];
  return o ? vec((o.x + o.wearX) / 2, 0, o.z + o.wearZ) : undefined;
}

export function toMachineL(s: LatheState, setup: LatheSetup, p: Vec3): Vec3 {
  const o = offsetOf(s, setup);
  return vec(p.x + o.x, 0, p.z + o.z);
}

export function toProgramL(s: LatheState, setup: LatheSetup, m: Vec3): Vec3 {
  const o = offsetOf(s, setup);
  return vec(m.x - o.x, 0, m.z - o.z);
}

/** 이 이동 중의 회전수 [rpm] (G96 이면 지름 d 에서) */
export function spindleRpmAt(s: LatheState, diameter: number): number {
  if (s.spindleDir === 'off') return 0;
  if (!s.css) return Math.min(s.rpm, s.maxRpm);
  const d = Math.max(Math.abs(diameter), MIN_CSS_DIAMETER_MM);
  return Math.min((MM_PER_M * s.surfaceSpeed) / (PI * d), s.maxRpm);
}

export class LatheEmitter {
  readonly timeline: TimelineItem[] = [];
  readonly diagnostics: Diagnostic[] = [];
  source: SourceRef = { blockIndex: -1, line: 0 };

  constructor(
    private readonly setup: LatheSetup,
    private readonly s: LatheState,
  ) {}

  report(code: InterpCodeValue, params: MessageParams = {}): void {
    const d: Diagnostic = { code, line: this.source.line, ...interpMessage(code, params) };
    if (this.source.blockNumber !== undefined) d.blockNumber = this.source.blockNumber;
    this.diagnostics.push(d);
  }

  private ctx(rpm: number): MotionContext {
    const s = this.s;
    return {
      tool: s.tool,
      lengthOffsetNumber: s.offsetNo,
      lengthOffset: 0,
      tipOffset: copy(s.toolOffset),
      spindleRpm: rpm,
      spindleDir: s.spindleDir,
      coolant: s.coolant,
    };
  }

  /** 분당 이송 [mm/min] (회전당이면 중간 지름의 회전수로) */
  private feedFor(target: Vec3): { feed: number; rpm: number } {
    const s = this.s;
    const midDia = s.programmed.x + target.x; // 반경 합 = 중간 지름
    const rpm = spindleRpmAt(s, midDia);
    if (!s.feedPerRev) return { feed: s.feed, rpm };
    return { feed: s.feed * rpm, rpm };
  }

  /**
   * 직선 이동. lead 를 주면 주축과 동기된 나사 절삭: 이송 = 리드 × 회전수 (G98/G99 와 무관).
   */
  line(kind: 'rapid' | 'linear', target: Vec3, comp?: CompInfo, lead?: number): void {
    const s = this.s;
    const end = toMachineL(s, this.setup, target);
    const f = this.feedFor(target);
    const feed = kind === 'rapid' ? this.setup.rapidRateMmPerMin : lead !== undefined ? lead * f.rpm : f.feed;
    const item: RapidMove | LinearMove = {
      kind,
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed,
      ctx: this.ctx(f.rpm),
      timeSec: 0,
    };
    if (comp) item.comp = comp;
    if (lead !== undefined) item.thread = { lead };
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  arc(target: Vec3, center: Vec3, clockwise: boolean, comp?: CompInfo): void {
    const s = this.s;
    const end = toMachineL(s, this.setup, target);
    const f = this.feedFor(target);
    const item: ArcMove = {
      kind: 'arc',
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed: f.feed,
      ctx: this.ctx(f.rpm),
      timeSec: 0,
      plane: 'ZX',
      center: toMachineL(s, this.setup, center),
      clockwise,
    };
    if (comp) item.comp = comp;
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  event(body: ProgramEvent extends infer E ? (E extends ProgramEvent ? Omit<E, 'source' | 'timeSec'> : never) : never): void {
    const timeSec = body.kind === 'dwell' ? body.seconds : 0;
    this.timeline.push({ ...body, source: this.source, timeSec } as ProgramEvent);
  }
}

/**
 * 인선 R 보정 정보 (머시닝센터 반경 보정과 같은 시작/취소 규칙).
 * 반경·가상 인선 번호는 후처리(applyNoseComp)에서 보정 번호로 찾아 넣는다.
 */
export function compFor(s: LatheState, em: LatheEmitter, target: Vec3, isArc: boolean): CompInfo | undefined {
  const n = s.nose;
  if (n.side === undefined) return undefined;
  const info = (phase: CompInfo['phase']): CompInfo => ({ side: n.side ?? 'left', radius: 0, phase });
  if (n.pending === undefined) return info('active');
  const inPlane = Math.hypot(target.x - s.programmed.x, target.z - s.programmed.z) > 1e-9;
  if (!inPlane) return n.pending === 'start' ? undefined : info('active');
  if (isArc) {
    em.report(InterpCode.CompOnArcBlock, { code: n.pending === 'start' ? 'G41/G42' : 'G40' });
    return n.pending === 'start' ? undefined : info('active');
  }
  const phase = n.pending;
  n.pending = undefined;
  if (phase === 'cancel') n.side = undefined;
  return info(phase);
}
