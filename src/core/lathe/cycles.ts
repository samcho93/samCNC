/**
 * 선반 복합 반복 사이클의 기하 계산 (순수 함수, 테스트 가능).
 *
 * G71 Type I (외경 황삭): 형상(A′ → B)을 정삭 여유(Δu/2, Δw)만큼 옮긴 윤곽까지,
 * 시작점 A 의 X 에서 Δd 씩 들어가며 Z 방향으로 깎고 45° 로 e 만큼 빠진 뒤 시작 Z 로 돌아간다.
 * 마지막으로 옮긴 윤곽을 따라 한 번 깎고 A 로 돌아간다.
 * 좌표: r = 반경, z. (x 직경이 아니다)
 */

import { LENGTH_EPSILON } from '../constants';

export interface RZ {
  r: number;
  z: number;
}

export type ContourSeg =
  | { kind: 'line'; from: RZ; to: RZ }
  | { kind: 'arc'; from: RZ; to: RZ; center: RZ; clockwise: boolean };

export type CycleMove =
  | { kind: 'rapid' | 'linear'; to: RZ }
  | { kind: 'arc'; to: RZ; center: RZ; clockwise: boolean };

export interface RoughParams {
  /** 1회 절입량 Δd (반경) */
  depth: number;
  /** 후퇴량 e */
  retract: number;
  /** 정삭 여유: X 는 반경값 (Δu/2), Z */
  allowR: number;
  allowZ: number;
}

export type RoughError = 'empty' | 'notMonotone' | 'inner' | 'depth';

export interface RoughResult {
  moves: CycleMove[];
  error?: RoughError;
}

/** 원호 한 조각 각도 (교점·단조 검사용 샘플링) */
const ARC_SAMPLE_RAD = Math.PI / 90;
/** 절삭 단 수 상한 (무한 반복 방지) */
const MAX_LEVELS = 10000;

/** 윤곽을 꺾은선 점들로 (원호는 잘게) */
export function sampleContour(contour: readonly ContourSeg[]): RZ[] {
  const pts: RZ[] = [];
  for (const seg of contour) {
    if (pts.length === 0) pts.push(seg.from);
    if (seg.kind === 'line') {
      pts.push(seg.to);
      continue;
    }
    // (a = z, b = r) 평면에서의 원호
    const c = seg.center;
    const a0 = Math.atan2(seg.from.r - c.r, seg.from.z - c.z);
    const a1 = Math.atan2(seg.to.r - c.r, seg.to.z - c.z);
    let sweep = seg.clockwise ? a0 - a1 : a1 - a0;
    while (sweep <= LENGTH_EPSILON) sweep += 2 * Math.PI;
    const rad = Math.hypot(seg.from.r - c.r, seg.from.z - c.z);
    const n = Math.max(1, Math.ceil(sweep / ARC_SAMPLE_RAD));
    const dir = seg.clockwise ? -1 : 1;
    for (let i = 1; i <= n; i++) {
      const a = a0 + dir * sweep * (i / n);
      pts.push({ r: c.r + rad * Math.sin(a), z: c.z + rad * Math.cos(a) });
    }
    pts[pts.length - 1] = seg.to;
  }
  return pts;
}

/** Type I 외경: 윤곽을 따라 갈수록 r 은 줄지 않고 z 는 늘지 않아야 한다 */
export function isMonotoneOuter(pts: readonly RZ[]): boolean {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    if (b.r < a.r - LENGTH_EPSILON || b.z > a.z + LENGTH_EPSILON) return false;
  }
  return true;
}

function shift(p: RZ, dr: number, dz: number): RZ {
  return { r: p.r + dr, z: p.z + dz };
}

export function shiftContour(contour: readonly ContourSeg[], dr: number, dz: number): ContourSeg[] {
  return contour.map((s) =>
    s.kind === 'line'
      ? { kind: 'line', from: shift(s.from, dr, dz), to: shift(s.to, dr, dz) }
      : { kind: 'arc', from: shift(s.from, dr, dz), to: shift(s.to, dr, dz), center: shift(s.center, dr, dz), clockwise: s.clockwise },
  );
}

/** 단조 증가 꺾은선이 r = level 을 처음 만나는 z. 끝까지 level 아래면 마지막 z */
function zAtLevel(pts: readonly RZ[], level: number): number {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (!a || !b) continue;
    if (b.r >= level - LENGTH_EPSILON) {
      if (Math.abs(b.r - a.r) < LENGTH_EPSILON) return a.z;
      const t = Math.min(1, Math.max(0, (level - a.r) / (b.r - a.r)));
      return a.z + (b.z - a.z) * t;
    }
  }
  return pts.at(-1)?.z ?? 0;
}

/**
 * G71 Type I 외경 황삭 이동. start = 사이클 시작점 A, contour = A′ 에서 B 까지 (A → A′ 이동은 빼고).
 */
export function roughTurnTypeI(start: RZ, contour: readonly ContourSeg[], p: RoughParams): RoughResult {
  if (contour.length === 0) return { moves: [], error: 'empty' };
  if (!(p.depth > LENGTH_EPSILON)) return { moves: [], error: 'depth' };
  const raw = sampleContour(contour);
  if (!isMonotoneOuter(raw)) return { moves: [], error: 'notMonotone' };
  const first = raw[0];
  if (!first || first.r >= start.r - LENGTH_EPSILON) return { moves: [], error: 'inner' };

  const offset = shiftContour(contour, p.allowR, p.allowZ);
  const pts = sampleContour(offset);
  const p0 = pts[0] ?? first;
  const pn = pts.at(-1) ?? p0;
  const moves: CycleMove[] = [];
  const e = Math.max(0, p.retract);

  let level = start.r - p.depth;
  for (let k = 0; k < MAX_LEVELS && level > p0.r + LENGTH_EPSILON; k++) {
    const zCut = zAtLevel(pts, level);
    moves.push({ kind: 'rapid', to: { r: level, z: start.z } });
    if (zCut < start.z - LENGTH_EPSILON) {
      moves.push({ kind: 'linear', to: { r: level, z: zCut } });
      moves.push({ kind: 'linear', to: { r: level + e, z: zCut + e } });
      moves.push({ kind: 'rapid', to: { r: level + e, z: start.z } });
    }
    level -= p.depth;
  }

  // 정삭 여유를 남긴 윤곽 따라 한 번
  moves.push({ kind: 'rapid', to: { r: p0.r, z: start.z } });
  if (Math.abs(p0.z - start.z) > LENGTH_EPSILON) moves.push({ kind: 'linear', to: p0 });
  for (const s of offset) {
    moves.push(s.kind === 'line' ? { kind: 'linear', to: s.to } : { kind: 'arc', to: s.to, center: s.center, clockwise: s.clockwise });
  }
  // 바깥으로 빠져 시작점으로
  moves.push({ kind: 'rapid', to: { r: Math.max(start.r, pn.r), z: pn.z } });
  moves.push({ kind: 'rapid', to: start });
  return { moves };
}

export interface PatternParams {
  /** 첫 회의 X 도피량 Δi (반경), Z 도피량 Δk */
  reliefR: number;
  reliefZ: number;
  /** 반복 횟수 d (1 이상) */
  count: number;
  /** 정삭 여유: X 는 반경값 (Δu/2), Z */
  allowR: number;
  allowZ: number;
}

export type PatternError = 'empty' | 'count';

/**
 * G73 형상 반복: 형상(A′ → B)을 (Δi + Δu/2, Δk + Δw) 만큼 옮긴 곳부터 d 번에 나누어 (Δu/2, Δw) 까지 다가가며
 * 형상 그대로 깎는다. 매번 A 에서 옮긴 A′ 로 급속 이동하고, 끝나면 바깥으로 빠져 A 로 돌아간다.
 * 형상의 단조 조건이 없어 오목한 형상도 깎을 수 있다.
 */
export function patternRepeat(start: RZ, contour: readonly ContourSeg[], p: PatternParams): { moves: CycleMove[]; error?: PatternError } {
  if (contour.length === 0) return { moves: [], error: 'empty' };
  const d = Math.round(p.count);
  if (!(d >= 1)) return { moves: [], error: 'count' };
  const moves: CycleMove[] = [];
  for (let k = 1; k <= d; k++) {
    // 남은 도피량: 첫 회 Δi, 마지막 회 0
    const t = d === 1 ? 0 : (d - k) / (d - 1);
    const dr = p.allowR + p.reliefR * t;
    const dz = p.allowZ + p.reliefZ * t;
    const path = shiftContour(contour, dr, dz);
    const first = path[0];
    if (!first) break;
    moves.push({ kind: 'rapid', to: first.from });
    for (const s of path) {
      moves.push(s.kind === 'line' ? { kind: 'linear', to: s.to } : { kind: 'arc', to: s.to, center: s.center, clockwise: s.clockwise });
    }
    const end = path.at(-1)?.to ?? first.from;
    if (end.r < start.r - LENGTH_EPSILON) moves.push({ kind: 'rapid', to: { r: start.r, z: end.z } });
    moves.push({ kind: 'rapid', to: start });
  }
  return { moves };
}
