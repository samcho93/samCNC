/**
 * 선반 CAM 작업 파일. 형상은 XZ 반단면: 스케치 x = Z [mm], 스케치 y = 반경 [mm] (프로그램 X 직경 = 2y).
 * 작업 좌표계: 소재 끝면 Z0, 주축 중심선 X0 (선반 시뮬레이터와 같다).
 */

import type { Entity } from '../geometry';

interface LatheOpBase {
  id: string;
  name: string;
  enabled: boolean;
  entityIds: string[];
  /** 공구 번호 (보정 번호도 같은 번호: T0101) */
  tool: number;
  coolant: boolean;
}

/** 끝면 가공: 끝면 여유를 stepDown 씩 Z 방향으로 나눠 중심까지 */
export interface LatheFaceOp extends LatheOpBase {
  kind: 'face';
  /** 원주 속도 G96 [m/min] */
  vc: number;
  /** 회전당 이송 [mm/rev] */
  feed: number;
  stepDown: number;
  /** 끝면 마무리 Z */
  finishZ: number;
}

export type LatheProfileMode = 'rough-finish' | 'rough' | 'finish';

/** 외경 형상: G71 황삭 (+ 정삭 공구로 G70), 또는 형상 그대로 정삭 (G42) */
export interface LatheProfileOp extends LatheOpBase {
  kind: 'profile';
  mode: LatheProfileMode;
  vc: number;
  feed: number;
  /** 정삭 공구 (rough-finish) */
  finishTool: number;
  finishVc: number;
  finishFeed: number;
  /** 1회 절입 (반경) [mm] */
  depth: number;
  /** 빼는 양 R [mm] */
  retract: number;
  /** 정삭 여유 U (직경) · W [mm] */
  allowX: number;
  allowZ: number;
}

/** 홈: 기준점이 왼쪽(척 쪽) 모서리인 홈 바이트로 G75 */
export interface LatheGrooveOp extends LatheOpBase {
  kind: 'groove';
  /** 홈 왼쪽 끝 Z, 폭 [mm] */
  zLeft: number;
  width: number;
  /** 홈 바닥 지름, 시작(위) 지름 [mm] */
  bottomDia: number;
  topDia: number;
  /** 한 번에 파고드는 깊이 (반경) [mm] */
  peck: number;
  rpm: number;
  feed: number;
}

/** 나사: G76 두 줄 형식 (미터 보통 나사 60°) */
export interface LatheThreadOp extends LatheOpBase {
  kind: 'thread';
  majorDia: number;
  pitch: number;
  /** 나사 시작(오른쪽) Z, 끝(왼쪽) Z */
  zStart: number;
  zEnd: number;
  /** 첫 절입 · 최소 절입 [mm] */
  firstCut: number;
  minCut: number;
  /** 정삭 여유 [mm], 정삭 반복 횟수 */
  finishAllow: number;
  finishPasses: number;
  rpm: number;
}

/** 중심 드릴: X0 에서 Z 방향으로 (펙) */
export interface LatheDrillOp extends LatheOpBase {
  kind: 'drill';
  depth: number;
  peck: number;
  rpm: number;
  /** 회전당 이송 [mm/rev] */
  feed: number;
}

export type LatheOp = LatheFaceOp | LatheProfileOp | LatheGrooveOp | LatheThreadOp | LatheDrillOp;
export type LatheOpKind = LatheOp['kind'];

export interface LatheCamJob {
  version: 1;
  machine: 'lathe';
  programNumber: number;
  programName: string;
  entities: Entity[];
  ops: LatheOp[];
  /** G50 최고 회전수 [rpm] */
  maxRpm: number;
  /** 공구 교환 위치 X (직경) · Z */
  toolChangeX: number;
  toolChangeZ: number;
  /** 사이클 시작점: 소재 끝면에서 떨어진 Z, 소재 지름보다 큰 쪽 여유 (직경) */
  approachZ: number;
  approachX: number;
}

export function emptyLatheJob(): LatheCamJob {
  return { version: 1, machine: 'lathe', programNumber: 3200, programName: 'CAM TURN', entities: [], ops: [], maxRpm: 2000, toolChangeX: 100, toolChangeZ: 100, approachZ: 2, approachX: 2 };
}

export function isLatheCamJob(v: unknown): v is LatheCamJob {
  const o = v as Partial<LatheCamJob> | null;
  return !!o && o.version === 1 && o.machine === 'lathe' && Array.isArray(o.entities) && Array.isArray(o.ops);
}

/** 권장 조건 (작업을 만들 때) */
export interface LatheRec {
  vc: number;
  feed: number;
  finishVc: number;
  finishFeed: number;
  grooveRpm: number;
  grooveFeed: number;
  threadRpm: number;
  drillRpm: number;
  drillFeed: number;
}

export function newLatheOp(kind: LatheOpKind, id: string, name: string, entityIds: string[], tool: number, rec: LatheRec, extra: { finishTool: number }): LatheOp {
  const base = { id, name, enabled: true, entityIds, tool, coolant: true };
  switch (kind) {
    case 'face':
      return { ...base, kind, vc: rec.vc, feed: rec.feed, stepDown: 0.5, finishZ: 0 };
    case 'profile':
      return { ...base, kind, mode: 'rough-finish', vc: rec.vc, feed: rec.feed, finishTool: extra.finishTool, finishVc: rec.finishVc, finishFeed: rec.finishFeed, depth: 1.5, retract: 0.5, allowX: 0.4, allowZ: 0.1 };
    case 'groove':
      return { ...base, kind, zLeft: -20, width: 4, bottomDia: 30, topDia: 40, peck: 1, rpm: rec.grooveRpm, feed: rec.grooveFeed };
    case 'thread':
      return { ...base, kind, majorDia: 20, pitch: 1.5, zStart: 5, zEnd: -20, firstCut: 0.35, minCut: 0.05, finishAllow: 0.05, finishPasses: 2, rpm: rec.threadRpm };
    case 'drill':
      return { ...base, kind, depth: 6, peck: 0, rpm: rec.drillRpm, feed: rec.drillFeed };
  }
}

/** 미터 보통 나사 바깥 나사산 높이 ≈ 0.6134 × 피치 */
export const THREAD_HEIGHT_RATIO = 0.6134;
