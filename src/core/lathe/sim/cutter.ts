/**
 * 선반 절삭: 공구를 이동 경로를 따라 격자 1/2 이하 간격으로 샘플링해 프로파일을 깎는다.
 * - 외경 바이트(turning): 인선 원(중심 C, 반경 R) 아래쪽 경계보다 바깥의 소재를 없앤다 (공구는 +X 쪽에서 온다).
 * - 드릴(drill): 중심선 위에서 공구 끝부터 +Z 쪽으로 드릴 반경만큼 구멍(안쪽 반경)을 넓힌다.
 */

import type { Vec3 } from '../../types';
import type { DirtyRect, HeightMap } from '../../sim/mill/heightmap';
import { INNER_ROW, OUTER_ROW, zOfCell } from './profile';

export const LATHE_SAMPLE_STEP_RATIO = 0.5;
/**
 * 인서트 몸통 길이 [mm]: 인선 원의 아래쪽 접선(바닥 날)이 몸통 쪽으로 이만큼 이어진다고 본다.
 * (가상 인선 3 이면 +Z 쪽, 4 이면 −Z 쪽) 끝면 가공에서 인선 원 뒤쪽 소재도 깎이게 하기 위함.
 */
export const INSERT_BODY_LENGTH_MM = 8;
const CUT_EPSILON_MM = 1e-5;
const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_DRILL_POINT_ANGLE_DEG = 118;

export type LatheCutTool =
  | {
      kind: 'turning';
      noseRadius: number;
      /** 인선 중심 − 가상 인선점 (r, z) */
      tipToCenter: { r: number; z: number };
      /** 인서트 몸통 방향 (Z): +1 (가상 인선 3 등), −1 (4 등), 0 (몸통 날 없음) */
      bodyZ: -1 | 0 | 1;
      /** 몸통 바닥 날 길이 (인선 중심부터). 없으면 INSERT_BODY_LENGTH_MM. 홈 바이트는 폭 − R */
      bodyLength?: number;
      /** 몸통 쪽 날이 Z 축에서 올라가는 각도 [rad] (부절삭날 여유각). 없으면 0 = 평평 */
      endClearanceRad?: number;
    }
  | { kind: 'drill'; radius: number; pointAngleDeg?: number }
  /** 내경 보링 바: 인선 원 위쪽 경계 안쪽 소재를 없앤다 (공구는 구멍 안, −X 쪽에서 온다). 몸통 날은 +Z 쪽 */
  | { kind: 'boring'; noseRadius: number; tipToCenter: { r: number; z: number }; bodyLength: number }
  /** 나사 바이트: 날 끝(가상 인선점)에서 양쪽으로 날 각도의 절반만큼 벌어진 V 형 */
  | { kind: 'thread'; halfAngleRad: number; halfWidth: number };

export interface LatheCutResult {
  removed: number;
  dirty: DirtyRect | undefined;
  /** 처음 소재를 깎은 지점 (비율, 소재 좌표 공구 끝) */
  firstRemoval?: { fraction: number; point: Vec3 };
  /** 처음 척에 닿은 지점 */
  chuckHit?: { fraction: number; point: Vec3 };
}

/** 척 (소재 좌표): 척 면 Z = face, 바깥 반경 radius. 척은 face 왼쪽(−Z)에 있다 */
export interface ChuckZone {
  face: number;
  radius: number;
}

const CHUCK_EPSILON_MM = 1e-3;

/**
 * 꺾은선 (소재 좌표의 공구 끝: x = 반경, z) 을 따라 깎는다.
 * lead 를 주면 나사 절삭: 시작 Z 에서 리드 간격의 Z 위치에서만 공구를 찍는다.
 * (회전체 프로파일로는 나선을 나타낼 수 없어, 한 단면에서 본 나사산 모양 = 톱니 프로파일로 근사한다)
 */
export function cutLathePolyline(
  p: HeightMap,
  pts: readonly Vec3[],
  tool: LatheCutTool,
  chuck?: ChuckZone,
  lead?: number,
): LatheCutResult {
  const result: LatheCutResult = { removed: 0, dirty: undefined };
  const first = pts[0];
  if (!first) return result;
  const lengths: number[] = [];
  let total = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const l = a && b ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
    lengths.push(l);
    total += l;
  }
  const step = p.cell * LATHE_SAMPLE_STEP_RATIO;
  const visit = (r: number, z: number, travelled: number): void => {
    if (chuck && !result.chuckHit && touchesChuck(r, z, tool, chuck, p.cell)) {
      result.chuckHit = { fraction: total > 0 ? travelled / total : 0, point: { x: r, y: 0, z } };
    }
    const c =
      tool.kind === 'turning'
        ? stampTurning(p, r, z, tool)
        : tool.kind === 'drill'
          ? stampDrill(p, r, z, tool)
          : tool.kind === 'boring'
            ? stampBoring(p, r, z, tool)
            : stampThread(p, r, z, tool);
    if (c.removed <= 0) return;
    result.removed += c.removed;
    result.dirty = union(result.dirty, c.i0, c.i1);
    result.firstRemoval ??= { fraction: total > 0 ? travelled / total : 0, point: { x: r, y: 0, z } };
  };
  if (lead !== undefined && lead > CUT_EPSILON_MM) {
    visitAtLead(pts, lengths, lead, visit);
    return result;
  }
  visit(first.x, first.z, 0);
  let travelled = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (!a || !b) continue;
    const len = lengths[k] ?? 0;
    const n = Math.max(1, Math.ceil(len / step));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      visit(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, travelled + len * t);
    }
    travelled += len;
  }
  return result;
}

/** 시작 Z 에서 리드 간격인 Z 위치들에서만 visit (구간 경계 중복 없이) */
function visitAtLead(
  pts: readonly Vec3[],
  lengths: readonly number[],
  lead: number,
  visit: (r: number, z: number, travelled: number) => void,
): void {
  const first = pts[0];
  const last = pts.at(-1);
  if (!first || !last) return;
  const dir = last.z < first.z ? -1 : 1;
  let travelled = 0;
  let k = 0;
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const len = lengths[s] ?? 0;
    if (!a || !b) continue;
    const span = (b.z - a.z) * dir;
    // 이 구간 안의 z_k = first.z + dir·k·lead (구간 끝점은 다음 구간에서)
    for (; k < 100000; k++) {
      const z = first.z + dir * k * lead;
      const along = (z - a.z) * dir;
      if (along > span + (s + 2 === pts.length ? CUT_EPSILON_MM : -CUT_EPSILON_MM)) break;
      if (along < -CUT_EPSILON_MM) continue;
      const t = Math.abs(span) > CUT_EPSILON_MM ? along / span : 0;
      visit(a.x + (b.x - a.x) * t, z, travelled + len * t);
    }
    travelled += len;
  }
  // 끝점(나사 끝 불완전부): 실제로는 나선 홈 안에 있으므로, 빠져나올 때 새로 깎이지 않게 그 자리도 깎아 둔다
  visit(last.x, last.z, travelled);
}

/** 공구의 가장 왼쪽(−Z)·가장 아래(−r) 부분이 척 영역에 들어갔는지 */
function touchesChuck(r: number, z: number, tool: LatheCutTool, chuck: ChuckZone, cell: number): boolean {
  let zLow: number;
  let rLow: number;
  if (tool.kind === 'turning' || tool.kind === 'boring') {
    const R = Math.max(tool.noseRadius, cell * LATHE_SAMPLE_STEP_RATIO);
    zLow = z + tool.tipToCenter.z - R;
    rLow = r + tool.tipToCenter.r - R;
  } else if (tool.kind === 'thread') {
    zLow = z - tool.halfWidth;
    rLow = r;
  } else {
    zLow = z;
    rLow = Math.max(0, Math.abs(r) - tool.radius);
  }
  return zLow < chuck.face - CHUCK_EPSILON_MM && rLow < chuck.radius;
}

interface Stamp {
  removed: number;
  i0: number;
  i1: number;
}

const NONE: Stamp = { removed: 0, i0: -1, i1: -1 };

function stampTurning(p: HeightMap, tipR: number, tipZ: number, tool: Extract<LatheCutTool, { kind: 'turning' }>): Stamp {
  // 날카로운 공구(R0)도 격자 사이로 빠지지 않게 최소 반경을 둔다
  const R = Math.max(tool.noseRadius, p.cell * LATHE_SAMPLE_STEP_RATIO);
  const cr = tipR + tool.tipToCenter.r;
  const cz = tipZ + tool.tipToCenter.z;
  if (cr - R >= p.top) return NONE; // 소재 위
  const body = tool.bodyLength ?? INSERT_BODY_LENGTH_MM;
  // 몸통 쪽 날: 인선 원에 접하며 Z 축에서 θ 만큼 올라가는 직선. 접점은 중심에서 몸통 쪽으로 R·sinθ
  const theta = tool.endClearanceRad ?? 0;
  const tanT = Math.tan(theta);
  const touchDz = R * Math.sin(theta);
  const touchR = cr - R * Math.cos(theta);
  const zLo = cz - R - (tool.bodyZ < 0 ? body : 0);
  const zHi = cz + R + (tool.bodyZ > 0 ? body : 0);
  const i0 = Math.max(0, Math.floor((zLo - p.originX) / p.cell));
  const i1 = Math.min(p.nx - 1, Math.floor((zHi - p.originX) / p.cell));
  if (i0 > i1) return NONE;
  const h = p.heights;
  let removed = 0;
  let d0 = -1;
  let d1 = -1;
  for (let i = i0; i <= i1; i++) {
    const dz = zOfCell(p, i) - cz;
    let lower: number;
    if (dz * tool.bodyZ > touchDz) {
      // 몸통 쪽: 접점에서 θ 로 올라가는 날 (θ = 0 이면 인선 원 바닥 높이의 평평한 날)
      if (Math.abs(dz) > body) continue;
      lower = touchR + (Math.abs(dz) - touchDz) * tanT;
    } else {
      if (Math.abs(dz) > R) continue;
      lower = cr - Math.sqrt(R * R - dz * dz);
    }
    const outer = h[OUTER_ROW * p.nx + i] ?? 0;
    const inner = h[INNER_ROW * p.nx + i] ?? 0;
    const next = Math.max(lower, inner);
    if (next < outer - CUT_EPSILON_MM) {
      h[OUTER_ROW * p.nx + i] = next;
      removed += Math.PI * (outer * outer - next * next) * p.cell;
      if (d0 < 0) d0 = i;
      d1 = i;
    }
  }
  return { removed, i0: d0, i1: d1 };
}

/** 나사 바이트: 날 끝에서 |dz|·cot(반각) 만큼 올라가는 V 형 바닥 */
function stampThread(p: HeightMap, tipR: number, tipZ: number, tool: Extract<LatheCutTool, { kind: 'thread' }>): Stamp {
  if (tipR >= p.top) return NONE;
  const slope = 1 / Math.tan(tool.halfAngleRad);
  const i0 = Math.max(0, Math.floor((tipZ - tool.halfWidth - p.originX) / p.cell));
  const i1 = Math.min(p.nx - 1, Math.floor((tipZ + tool.halfWidth - p.originX) / p.cell));
  const h = p.heights;
  let removed = 0;
  let d0 = -1;
  let d1 = -1;
  for (let i = i0; i <= i1; i++) {
    const dz = Math.abs(zOfCell(p, i) - tipZ);
    if (dz > tool.halfWidth) continue;
    const lower = tipR + dz * slope;
    const outer = h[OUTER_ROW * p.nx + i] ?? 0;
    const inner = h[INNER_ROW * p.nx + i] ?? 0;
    const next = Math.max(lower, inner);
    if (next < outer - CUT_EPSILON_MM) {
      h[OUTER_ROW * p.nx + i] = next;
      removed += Math.PI * (outer * outer - next * next) * p.cell;
      if (d0 < 0) d0 = i;
      d1 = i;
    }
  }
  return { removed, i0: d0, i1: d1 };
}

/** 보링: 인선 원의 위쪽 경계(+Z 쪽 몸통 날은 원 꼭대기 높이)까지 안쪽 반경을 넓힌다 */
function stampBoring(p: HeightMap, tipR: number, tipZ: number, tool: Extract<LatheCutTool, { kind: 'boring' }>): Stamp {
  const R = Math.max(tool.noseRadius, p.cell * LATHE_SAMPLE_STEP_RATIO);
  const cr = tipR + tool.tipToCenter.r;
  const cz = tipZ + tool.tipToCenter.z;
  if (cr + R <= 0) return NONE;
  const i0 = Math.max(0, Math.floor((cz - R - p.originX) / p.cell));
  const i1 = Math.min(p.nx - 1, Math.floor((cz + R + tool.bodyLength - p.originX) / p.cell));
  const h = p.heights;
  let removed = 0;
  let d0 = -1;
  let d1 = -1;
  for (let i = i0; i <= i1; i++) {
    const dz = zOfCell(p, i) - cz;
    let upper: number;
    if (dz > 0) {
      if (dz > tool.bodyLength) continue;
      upper = cr + R;
    } else {
      if (dz < -R) continue;
      upper = cr + Math.sqrt(R * R - dz * dz);
    }
    const outer = h[OUTER_ROW * p.nx + i] ?? 0;
    const inner = h[INNER_ROW * p.nx + i] ?? 0;
    const next = Math.min(upper, outer);
    if (next > inner + CUT_EPSILON_MM) {
      h[INNER_ROW * p.nx + i] = next;
      removed += Math.PI * (next * next - inner * inner) * p.cell;
      if (d0 < 0) d0 = i;
      d1 = i;
    }
  }
  return { removed, i0: d0, i1: d1 };
}

function stampDrill(p: HeightMap, tipR: number, tipZ: number, tool: Extract<LatheCutTool, { kind: 'drill' }>): Stamp {
  const Rd = tool.radius;
  // 중심선에서 벗어난 드릴은 다루지 않는다 (편심 구멍은 3축이 필요)
  if (Math.abs(tipR) > Rd) return NONE;
  const half = ((tool.pointAngleDeg ?? DEFAULT_DRILL_POINT_ANGLE_DEG) / 2) * DEG_TO_RAD;
  const coneLen = Rd / Math.tan(half);
  const i0 = Math.max(0, Math.floor((tipZ - p.originX) / p.cell));
  if (i0 >= p.nx) return NONE;
  const h = p.heights;
  let removed = 0;
  let d0 = -1;
  let d1 = -1;
  for (let i = i0; i < p.nx; i++) {
    const dz = zOfCell(p, i) - tipZ;
    if (dz < 0) continue;
    const r = dz >= coneLen ? Rd : dz * Math.tan(half);
    const outer = h[OUTER_ROW * p.nx + i] ?? 0;
    const inner = h[INNER_ROW * p.nx + i] ?? 0;
    const next = Math.min(r, outer);
    if (next > inner + CUT_EPSILON_MM) {
      h[INNER_ROW * p.nx + i] = next;
      removed += Math.PI * (next * next - inner * inner) * p.cell;
      if (d0 < 0) d0 = i;
      d1 = i;
    }
  }
  return { removed, i0: d0, i1: d1 };
}

function union(a: DirtyRect | undefined, i0: number, i1: number): DirtyRect {
  const r: DirtyRect = { i0, i1, j0: 0, j1: 1 };
  if (!a) return r;
  return { i0: Math.min(a.i0, i0), i1: Math.max(a.i1, i1), j0: 0, j1: 1 };
}
