/**
 * CAM 작업 파일 (직렬화 가능, 브라우저에 저장): 형상 + 작업 목록 + 프로그램 정보.
 * Z 기준: 작업 좌표계 원점 = 소재 윗면 (Z0), 깊이는 양수로 적고 아래(−Z)로 깎는다.
 */

import type { Entity } from './geometry';

/** 윤곽 쪽: 닫힌 형상은 바깥·안쪽·선 위, 열린 형상은 진행 방향 왼쪽·오른쪽·선 위 */
export type ContourSide = 'outside' | 'inside' | 'on' | 'left' | 'right';

interface OpBase {
  id: string;
  name: string;
  enabled: boolean;
  /** 이 작업이 쓰는 형상 id */
  entityIds: string[];
  /** 공구 번호 (기계 공구표) */
  tool: number;
  rpm: number;
  /** 절삭 이송 [mm/min] */
  feed: number;
  coolant: boolean;
}

export interface ContourOp extends OpBase {
  kind: 'contour';
  side: ContourSide;
  /** 최종 깊이 [mm, 양수] */
  depth: number;
  /** 한 번에 내려가는 깊이 [mm] */
  stepDown: number;
  /** 진입·이탈 거리 [mm] (공구 반경 + 여유) */
  lead: number;
  /** Z 내려가는 이송 [mm/min] */
  plungeFeed: number;
}

export interface DrillOp extends OpBase {
  kind: 'drill';
  /** 공구 끝 깊이 [mm, 양수] */
  depth: number;
  /** 한 번에 뚫는 깊이 (0 이면 G81 한 번에, 아니면 G83 펙) */
  peck: number;
  /** R 점 높이 [mm, 소재 윗면 위] */
  retract: number;
}

export type CamOp = ContourOp | DrillOp;

export interface CamJob {
  version: 1;
  programNumber: number;
  programName: string;
  entities: Entity[];
  ops: CamOp[];
  /** 공구 교환·이동 높이 [mm] */
  safeZ: number;
  /** 급속으로 내려오는 높이 (그 아래는 절삭 이송) [mm] */
  clearance: number;
}

export function emptyJob(): CamJob {
  return { version: 1, programNumber: 1200, programName: 'CAM PART', entities: [], ops: [], safeZ: 30, clearance: 2 };
}

/** 저장된 값을 읽을 때 최소한의 형태 확인 */
export function isCamJob(v: unknown): v is CamJob {
  const o = v as Partial<CamJob> | null;
  return !!o && o.version === 1 && Array.isArray(o.entities) && Array.isArray(o.ops) && typeof o.programNumber === 'number';
}

/** 새 윤곽 작업 (기본: 바깥, 깊이 3, 1.5 씩) */
export function newContourOp(id: string, name: string, entityIds: string[], tool: number, rec: { rpm: number; feed: number; plungeFeed: number }): ContourOp {
  return { id, name, kind: 'contour', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, plungeFeed: rec.plungeFeed, coolant: true, side: 'outside', depth: 3, stepDown: 1.5, lead: 8 };
}

/** 새 드릴 작업 (기본: 깊이 10, 펙 3, R 2) */
export function newDrillOp(id: string, name: string, entityIds: string[], tool: number, rec: { rpm: number; feed: number }): DrillOp {
  return { id, name, kind: 'drill', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, coolant: true, depth: 10, peck: 3, retract: 2 };
}
