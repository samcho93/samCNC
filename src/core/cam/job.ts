/**
 * CAM 작업 파일 (직렬화 가능, 브라우저에 저장): 형상 + 작업 목록 + 프로그램 정보.
 * Z 기준: 작업 좌표계 원점 = 소재 윗면 (Z0), 깊이는 양수로 적고 아래(−Z)로 깎는다.
 */

import type { Entity } from './geometry';
import type { ModelPlacement } from './surface/mesh';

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

/** 포켓: 닫힌 형상 안쪽 전체 (안에 든 닫힌 형상은 섬), 등간격 오프셋으로 가운데에서 바깥으로 */
export interface PocketOp extends OpBase {
  kind: 'pocket';
  depth: number;
  stepDown: number;
  /** 옆 이송 간격 [공구 지름의 %] */
  stepoverPct: number;
  /** 벽에 남길 여유 [mm] */
  wallStock: number;
  /** 경사 진입 각도 [deg] (0 이면 수직 진입) */
  rampDeg: number;
  plungeFeed: number;
}

/** 면삭: 고른 닫힌 형상(없으면 소재 윗면 전체)의 테두리 사각형을 지그재그로 */
export interface FaceOp extends OpBase {
  kind: 'face';
  /** 깎을 두께 = 최종 Z 깊이 [mm, 양수] */
  depth: number;
  stepDown: number;
  stepoverPct: number;
}

/** 모따기: 닫힌 형상 모서리를 모따기 공구로 (CAM 이 경로를 계산, 보정 없음) */
export interface ChamferOp extends OpBase {
  kind: 'chamfer';
  side: 'outside' | 'inside';
  /** 모따기 폭 C [mm] */
  width: number;
  /** 공구 끝이 모따기 아래로 더 내려가는 깊이 [mm] */
  tipClearance: number;
  lead: number;
  plungeFeed: number;
}

/** 3D 황삭: 모델 위를 Z 층마다 지그재그 (평엔드밀) */
export interface SurfaceRoughOp extends OpBase {
  kind: 'surface-rough';
  stepDown: number;
  stepoverPct: number;
  /** 모델 위에 남길 여유 [mm] */
  allowance: number;
  plungeFeed: number;
}

/** 3D 정삭: 모델 곡면을 따라 지그재그 (볼엔드밀) */
export interface SurfaceFinishOp extends OpBase {
  kind: 'surface-finish';
  /** 줄 간격 [mm] */
  stepover: number;
  direction: 'x' | 'y';
  allowance: number;
  plungeFeed: number;
}

export type CamOp = ContourOp | DrillOp | PocketOp | FaceOp | ChamferOp | SurfaceRoughOp | SurfaceFinishOp;
export type CamOpKind = CamOp['kind'];

type Rec = { rpm: number; feed: number; plungeFeed: number };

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
  /** 3D 모델 놓기 (메시는 따로 저장) */
  model?: ModelPlacement;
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

export function newPocketOp(id: string, name: string, entityIds: string[], tool: number, rec: Rec): PocketOp {
  return { id, name, kind: 'pocket', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, plungeFeed: rec.plungeFeed, coolant: true, depth: 5, stepDown: 1.5, stepoverPct: 50, wallStock: 0, rampDeg: 3 };
}

export function newFaceOp(id: string, name: string, entityIds: string[], tool: number, rec: Rec): FaceOp {
  return { id, name, kind: 'face', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, coolant: true, depth: 0.5, stepDown: 0.5, stepoverPct: 70 };
}

export function newChamferOp(id: string, name: string, entityIds: string[], tool: number, rec: Rec): ChamferOp {
  return { id, name, kind: 'chamfer', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, plungeFeed: rec.plungeFeed, coolant: true, side: 'outside', width: 1, tipClearance: 0.5, lead: 3 };
}

export function newSurfaceRoughOp(id: string, name: string, tool: number, rec: Rec): SurfaceRoughOp {
  return { id, name, kind: 'surface-rough', enabled: true, entityIds: [], tool, rpm: rec.rpm, feed: rec.feed, plungeFeed: rec.plungeFeed, coolant: true, stepDown: 2, stepoverPct: 45, allowance: 0.3 };
}

export function newSurfaceFinishOp(id: string, name: string, tool: number, rec: Rec): SurfaceFinishOp {
  return { id, name, kind: 'surface-finish', enabled: true, entityIds: [], tool, rpm: rec.rpm, feed: rec.feed, plungeFeed: rec.plungeFeed, coolant: true, stepover: 0.6, direction: 'x', allowance: 0 };
}

/** 새 드릴 작업 (기본: 깊이 10, 펙 3, R 2) */
export function newDrillOp(id: string, name: string, entityIds: string[], tool: number, rec: { rpm: number; feed: number }): DrillOp {
  return { id, name, kind: 'drill', enabled: true, entityIds, tool, rpm: rec.rpm, feed: rec.feed, coolant: true, depth: 10, peck: 3, retract: 2 };
}
