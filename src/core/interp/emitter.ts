/** 타임라인 항목과 진단을 모으는 출력기. 위치 상태(machine/programmed)도 함께 갱신한다. */

import type { MessageParams } from '../messages';
import { interpMessage, type InterpCodeValue } from '../messages';
import type { Diagnostic, Plane, Vec3 } from '../types';
import { copy } from './geom';
import { toMachine, toProgram, type InterpState } from './state';
import type {
  ArcMove,
  CompInfo,
  LinearMove,
  MachineSetup,
  MotionContext,
  ProgramEvent,
  RapidMove,
  SourceRef,
  TimelineItem,
} from './types';

/** ProgramEvent 에서 공통 필드를 뺀 부분 */
type EventBody = ProgramEvent extends infer E ? (E extends ProgramEvent ? Omit<E, 'source' | 'timeSec'> : never) : never;

export interface MoveExtra {
  cycle?: number;
}

export class Emitter {
  readonly timeline: TimelineItem[] = [];
  readonly diagnostics: Diagnostic[] = [];
  source: SourceRef = { blockIndex: -1, line: 0 };

  constructor(
    private readonly setup: MachineSetup,
    private readonly state: InterpState,
  ) {}

  report(code: InterpCodeValue, params: MessageParams = {}): void {
    const d: Diagnostic = { code, line: this.source.line, ...interpMessage(code, params) };
    if (this.source.blockNumber !== undefined) d.blockNumber = this.source.blockNumber;
    this.diagnostics.push(d);
  }

  private context(): MotionContext {
    const s = this.state;
    return {
      tool: s.tool,
      lengthOffsetNumber: s.lengthOffsetNumber,
      lengthOffset: s.lengthOffset,
      spindleRpm: s.spindleRpm,
      spindleDir: s.spindleDir,
      coolant: s.coolant,
    };
  }

  /** 직선 이동 (급속 또는 절삭). 목표는 프로그램 좌표. */
  line(kind: 'rapid' | 'linear', target: Vec3, extra: MoveExtra = {}, comp?: CompInfo): void {
    const s = this.state;
    const end = toMachine(s, this.setup, target);
    const item: RapidMove | LinearMove = {
      kind,
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed: kind === 'rapid' ? this.setup.rapidRateMmPerMin : s.feed,
      ctx: this.context(),
      timeSec: 0,
    };
    if (extra.cycle !== undefined) item.cycle = extra.cycle;
    if (comp) item.comp = comp;
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  /** 기계 좌표로 지정한 급속 이동 (G28 원점 복귀) */
  rapidToMachine(machineTarget: Vec3): void {
    this.line('rapid', toProgram(this.state, this.setup, machineTarget));
  }

  /** 원호 이동. center 는 프로그램 좌표 (변환 전) */
  arc(target: Vec3, centerProgrammed: Vec3, plane: Plane, clockwise: boolean, comp?: CompInfo): void {
    const s = this.state;
    const end = toMachine(s, this.setup, target);
    const item: ArcMove = {
      kind: 'arc',
      source: this.source,
      start: copy(s.machine),
      end,
      programEnd: copy(target),
      feed: s.feed,
      ctx: this.context(),
      timeSec: 0,
      plane,
      center: toMachine(s, this.setup, centerProgrammed),
      clockwise,
    };
    if (comp) item.comp = comp;
    this.timeline.push(item);
    s.machine = end;
    s.programmed = copy(target);
  }

  event(body: EventBody): void {
    const timeSec = body.kind === 'dwell' ? body.seconds : 0;
    this.timeline.push({ ...body, source: this.source, timeSec } as ProgramEvent);
  }
}
