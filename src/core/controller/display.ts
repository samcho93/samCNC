/** 컨트롤러 좌표 표시 계산 (순수 함수) */

import { motionCursorAt, type Playback } from '../sim/playback';
import type { Vec3 } from '../types';

/** 표시 계산에 필요한 상태 (머시닝센터·선반 공통) */
interface PositionState {
  programmed: Vec3;
}

/** 실행 중인 작업을 표시 계산에 필요한 만큼만 본 것 */
export interface JobView {
  pb: Playback;
  t: number;
  startState: PositionState;
}

const lerp = (a: Vec3, b: Vec3, f: number): Vec3 => ({
  x: a.x + (b.x - a.x) * f,
  y: a.y + (b.y - a.y) * f,
  z: a.z + (b.z - a.z) * f,
});

/**
 * 절대 좌표 (프로그램 좌표). 실행 중에는 이동 끝점의 프로그램 좌표를 비율로 보간한다
 * (원호 중간은 직선 보간이라 근사값).
 */
export function absoluteOf(job: JobView | undefined, state: PositionState): Vec3 {
  if (!job) return { ...state.programmed };
  const { index, fraction } = motionCursorAt(job.pb, job.t);
  const motions = job.pb.motions;
  const cur = motions[index];
  if (!cur) return { ...(motions.at(-1)?.programEnd ?? state.programmed) };
  const prev = index > 0 ? (motions[index - 1]?.programEnd ?? cur.programEnd) : job.startState.programmed;
  return lerp(prev, cur.programEnd, fraction);
}

/** 남은 이동량 (프로그램 좌표) */
export function distanceToGoOf(job: JobView | undefined, state: PositionState): Vec3 {
  if (!job) return { x: 0, y: 0, z: 0 };
  const cur = job.pb.motions[motionCursorAt(job.pb, job.t).index];
  if (!cur) return { x: 0, y: 0, z: 0 };
  const p = absoluteOf(job, state);
  return { x: cur.programEnd.x - p.x, y: cur.programEnd.y - p.y, z: cur.programEnd.z - p.z };
}

/** 측정 입력으로 정할 작업 원점 값: 공구 끝이 value 에 오도록 (Z 는 공구 길이 toolLength 를 뺀다) */
export function measuredWorkOffset(machine: number, value: number, toolLength: number): number {
  return machine - value - toolLength;
}

/** 측정 입력으로 정할 공구 길이: 공구 끝이 작업 Z = value 면에 닿아 있을 때 */
export function measuredToolLength(machineZ: number, workOffsetZ: number, value: number): number {
  return machineZ - workOffsetZ - value;
}
