/**
 * 프로그램 흐름 (머시닝센터·선반 공용): 블록을 차례로 실행하며 서브프로그램 호출/복귀(M98/M99),
 * 옵셔널 블록 스킵, 프로그램 끝, 무한 반복 방지를 처리한다. 블록 실행 자체는 host 가 한다.
 */

import { MAX_EXECUTED_BLOCKS, MAX_SUBPROGRAM_NESTING } from '../constants';
import type { Block } from '../gcode/ast';
import { InterpCode, type InterpCodeValue, type MessageParams } from '../messages';
import { arcLength, dist } from './geom';
import { isMotion, type SourceRef, type TimelineItem } from './types';

const SECONDS_PER_MINUTE = 60;

/** 블록 실행 후 프로그램 흐름 */
export type Flow =
  | { kind: 'next' }
  | { kind: 'end' }
  | { kind: 'call'; program: number; repeats: number }
  | { kind: 'return'; sequence?: number }
  /** 지정 블록(인덱스)으로 건너뛴다 (선반 G71: 형상 블록 다음으로) */
  | { kind: 'goto'; index: number };

export interface FlowHost {
  setSource(source: SourceRef): void;
  report(code: InterpCodeValue, params?: MessageParams): void;
  execute(block: Block): Flow;
}

interface Frame {
  /** 호출한 블록 다음 인덱스 */
  returnIndex: number;
  /** 호출한 프로그램의 시작 인덱스 (M99 P 검색용) */
  callerStart: number;
  /** 서브프로그램 O 블록 인덱스 */
  programStart: number;
  remaining: number;
}

/** @returns M30/M02 로 정상 종료했는지 */
export function runProgramFlow(blocks: readonly Block[], blockDelete: boolean, host: FlowHost): boolean {
  const programs = indexPrograms(blocks);

  const stack: Frame[] = [];
  let pc = 0;
  let currentStart = mainProgramStart(blocks);
  let executed = 0;
  let completed = false;
  let stopped = false;

  while (pc < blocks.length && !stopped) {
    const block = blocks[pc];
    if (!block) break;

    // 다음 프로그램(O)이나 테이프 끝(%)에 닿으면 끝
    const atOtherProgram = block.programNumber !== undefined && pc !== currentStart;
    const atTapeEnd = block.isTapeMarker && blocks.slice(0, pc).some((b) => b.words.length > 0);
    if (atOtherProgram || atTapeEnd) break;

    if (++executed > MAX_EXECUTED_BLOCKS) {
      host.report(InterpCode.ExecutionLimit, { max: MAX_EXECUTED_BLOCKS });
      stopped = true;
      break;
    }
    if (block.words.length === 0 || (block.blockDelete && blockDelete)) {
      pc++;
      continue;
    }

    host.setSource({ blockIndex: pc, line: block.line, ...(block.blockNumber !== undefined && { blockNumber: block.blockNumber }) });
    const flow = host.execute(block);

    switch (flow.kind) {
      case 'next':
        pc++;
        break;
      case 'goto':
        pc = flow.index;
        break;
      case 'end':
        completed = true;
        stopped = true;
        break;
      case 'call': {
        const start = programs.get(flow.program);
        if (start === undefined) {
          host.report(InterpCode.SubprogramNotFound, { program: String(flow.program).padStart(4, '0') });
          pc++;
          break;
        }
        if (stack.length >= MAX_SUBPROGRAM_NESTING) {
          host.report(InterpCode.SubprogramNestingTooDeep, { max: MAX_SUBPROGRAM_NESTING });
          stopped = true;
          break;
        }
        if (flow.repeats <= 0) {
          pc++;
          break;
        }
        stack.push({ returnIndex: pc + 1, callerStart: currentStart, programStart: start, remaining: flow.repeats - 1 });
        currentStart = start;
        pc = start + 1;
        break;
      }
      case 'return': {
        const frame = stack.at(-1);
        if (!frame) {
          host.report(InterpCode.ReturnInMainProgram);
          stopped = true;
          break;
        }
        if (frame.remaining > 0) {
          frame.remaining--;
          pc = frame.programStart + 1;
          break;
        }
        stack.pop();
        currentStart = frame.callerStart;
        pc = frame.returnIndex;
        if (flow.sequence !== undefined) {
          const found = findSequence(blocks, frame.callerStart, flow.sequence);
          if (found === undefined) host.report(InterpCode.ReturnSequenceNotFound, { sequence: flow.sequence });
          else pc = found;
        }
        break;
      }
    }
  }

  if (!completed && !stopped) {
    host.setSource(lastSource(blocks, pc));
    host.report(InterpCode.ProgramEndNotReached);
  }

  return completed;
}

/** 프로그램 번호 → O 블록 인덱스 */
function indexPrograms(blocks: readonly Block[]): Map<number, number> {
  const map = new Map<number, number>();
  blocks.forEach((b, i) => {
    if (b.programNumber !== undefined && !map.has(b.programNumber)) map.set(b.programNumber, i);
  });
  return map;
}

/** 메인 프로그램의 O 블록 인덱스. 앞에 '%'·주석만 있으면 그 뒤의 첫 O 블록, O 가 없으면 0 */
function mainProgramStart(blocks: readonly Block[]): number {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b) break;
    if (b.programNumber !== undefined) return i;
    if (b.words.length > 0) return 0;
  }
  return 0;
}

/** 호출한 프로그램 안에서 블록 번호 N 찾기 */
function findSequence(blocks: readonly Block[], programStart: number, n: number): number | undefined {
  for (let i = programStart; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b) break;
    if (i !== programStart && b.programNumber !== undefined) break;
    if (b.blockNumber === n) return i;
  }
  return undefined;
}

function lastSource(blocks: readonly Block[], pc: number): { blockIndex: number; line: number } {
  for (let i = Math.min(pc, blocks.length) - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b && !b.isTapeMarker) return { blockIndex: i, line: b.line };
  }
  return { blockIndex: 0, line: 1 };
}

/** 이동 거리 / 이송속도로 시간 추정 (가감속 무시). 총 시간을 돌려준다. */
export function estimateTimes(timeline: TimelineItem[]): number {
  let total = 0;
  for (const item of timeline) {
    if (isMotion(item)) {
      const length =
        item.kind === 'arc'
          ? arcLength(item.start, item.end, item.center, item.plane, item.clockwise)
          : dist(item.start, item.end);
      item.timeSec = item.feed > 0 ? (length / item.feed) * SECONDS_PER_MINUTE : 0;
    }
    total += item.timeSec;
  }
  return total;
}
