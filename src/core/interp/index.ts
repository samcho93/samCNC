/**
 * 인터프리터: 파서 결과 → 타임라인(이동 세그먼트 + 이벤트).
 * 프로그램 흐름(서브프로그램 호출/복귀, 끝), 반경 보정 후처리, 시간 추정을 담당한다.
 * 문법 오류·미지원 코드는 문법 검사(check)가 보고하므로 여기서는 실행 중에 알 수 있는 문제만 보고한다.
 */

import { MAX_EXECUTED_BLOCKS, MAX_SUBPROGRAM_NESTING } from '../constants';
import type { Block, ParseResult } from '../gcode/ast';
import { viewBlock } from '../gcode/view';
import { InterpCode } from '../messages';
import { executeBlock } from './block';
import { applyCutterComp } from './cutterComp';
import { Emitter } from './emitter';
import { arcLength, dist } from './geom';
import { cloneInterpState, initialInterpState, type InterpState } from './state';
import { defaultSetup, isMotion, type InterpResult, type MachineSetup, type TimelineItem } from './types';

export * from './types';
export { cloneInterpState, initialInterpState, syncProgrammedFromMachine, toMachine, toProgram } from './state';
export type { InterpState } from './state';

const SECONDS_PER_MINUTE = 60;

interface Frame {
  /** 호출한 블록 다음 인덱스 */
  returnIndex: number;
  /** 호출한 프로그램의 시작 인덱스 (M99 P 검색용) */
  callerStart: number;
  /** 서브프로그램 O 블록 인덱스 */
  programStart: number;
  remaining: number;
}

/**
 * @param initial 이어서 실행할 상태 (MDI, 연속 운전). 없으면 전원 투입 직후 상태에서 시작한다.
 *                넘긴 객체는 바꾸지 않는다.
 */
export function interpret(
  parse: ParseResult,
  setup: MachineSetup = defaultSetup(),
  initial?: InterpState,
): InterpResult {
  const blocks = parse.blocks;
  const state = initial ? cloneInterpState(initial) : initialInterpState(setup);
  const em = new Emitter(setup, state);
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
      em.report(InterpCode.ExecutionLimit, { max: MAX_EXECUTED_BLOCKS });
      stopped = true;
      break;
    }
    if (block.words.length === 0 || (block.blockDelete && setup.blockDelete)) {
      pc++;
      continue;
    }

    em.source = { blockIndex: pc, line: block.line, ...(block.blockNumber !== undefined && { blockNumber: block.blockNumber }) };
    const flow = executeBlock(state, setup, em, viewBlock(block));

    switch (flow.kind) {
      case 'next':
        pc++;
        break;
      case 'end':
        completed = true;
        stopped = true;
        break;
      case 'call': {
        const start = programs.get(flow.program);
        if (start === undefined) {
          em.report(InterpCode.SubprogramNotFound, { program: String(flow.program).padStart(4, '0') });
          pc++;
          break;
        }
        if (stack.length >= MAX_SUBPROGRAM_NESTING) {
          em.report(InterpCode.SubprogramNestingTooDeep, { max: MAX_SUBPROGRAM_NESTING });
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
          em.report(InterpCode.ReturnInMainProgram);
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
          if (found === undefined) em.report(InterpCode.ReturnSequenceNotFound, { sequence: flow.sequence });
          else pc = found;
        }
        break;
      }
    }
  }

  if (!completed && !stopped) {
    em.source = lastSource(blocks, pc);
    em.report(InterpCode.ProgramEndNotReached);
  }

  const timeline = applyCutterComp(em.timeline, em);
  const totalTimeSec = estimateTimes(timeline);
  return { timeline, diagnostics: em.diagnostics, totalTimeSec, completed, finalState: state };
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
function estimateTimes(timeline: TimelineItem[]): number {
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
