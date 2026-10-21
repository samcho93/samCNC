/**
 * 영역·오프셋 계산 (Clipper 6.4.2, Boost Software License 1.0).
 * 좌표는 µm 정수로 바꿔 계산한다. 영역 = 바깥 다각형(CCW) + 섬(CW), 짝-홀 규칙으로 안팎을 정한다.
 */

import * as ClipperNs from 'clipper-lib';
import type { Chain } from './chain';
import { segPoints, type P } from './geometry';

// CommonJS 모듈: 번들러·Node 에 따라 default 로 들어오기도 한다
const CL = ((ClipperNs as unknown as { default?: typeof ClipperNs }).default ?? ClipperNs) as typeof ClipperNs;

const SCALE = 1000;
/** 원호를 꺾은선으로 바꿀 때 각도 간격 */
const ARC_STEP_RAD = Math.PI / 90;
/** 오프셋 둥근 모서리 허용 오차 [mm] */
const ARC_TOLERANCE_MM = 0.005;
/** 꺾은선 정리 거리 [mm] */
const CLEAN_MM = 0.002;

export type Polygon = P[];

/** 닫힌 체인 → 다각형 (끝점 중복 없음) */
export function chainPolygon(chain: Chain): Polygon {
  const pts: P[] = [];
  for (const s of chain.segs) {
    const ps = segPoints(s, ARC_STEP_RAD);
    pts.push(...ps.slice(0, -1));
  }
  return pts;
}

/** 여러 닫힌 다각형 → 영역 (짝-홀: 안에 든 다각형은 섬). 결과 방향: 바깥 CCW, 섬 CW */
export function region(polys: readonly Polygon[]): Polygon[] {
  const c = new CL.Clipper();
  c.AddPaths(polys.map(toPath), CL.PolyType.ptSubject, true);
  const out: ClipperNs.Paths = [];
  c.Execute(CL.ClipType.ctUnion, out, CL.PolyFillType.pftEvenOdd, CL.PolyFillType.pftEvenOdd);
  return out.map(fromPath);
}

/** 영역 오프셋: delta > 0 바깥으로, < 0 안쪽으로 (둥근 모서리). 결과 방향은 region 과 같다 */
export function offsetRegion(paths: readonly Polygon[], delta: number): Polygon[] {
  const o = new CL.ClipperOffset(2, ARC_TOLERANCE_MM * SCALE);
  o.AddPaths(paths.map(toPath), CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
  const out: ClipperNs.Paths = [];
  o.Execute(out, delta * SCALE);
  return CL.Clipper.CleanPolygons(out, CLEAN_MM * SCALE).filter((p) => p.length >= 3).map(fromPath);
}

/** 부호 있는 넓이 (CCW +) */
export function polygonArea(p: Polygon): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i];
    const v = p[(i + 1) % p.length];
    if (u && v) a += u.x * v.y - v.x * u.y;
  }
  return a / 2;
}

/** 점이 영역 안에 있는가 (짝-홀, 경계 위도 안) */
export function insideRegion(pt: P, paths: readonly Polygon[]): boolean {
  const ip = { X: Math.round(pt.x * SCALE), Y: Math.round(pt.y * SCALE) };
  let n = 0;
  for (const p of paths) {
    const r = CL.Clipper.PointInPolygon(ip, toPath(p));
    if (r === -1) return true;
    if (r === 1) n++;
  }
  return n % 2 === 1;
}

export function perimeter(p: Polygon): number {
  let L = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i];
    const v = p[(i + 1) % p.length];
    if (u && v) L += Math.hypot(v.x - u.x, v.y - u.y);
  }
  return L;
}

/** 다각형을 점 q 에서 가장 가까운 꼭짓점부터 시작하게 돌린다 */
export function rotateToNearest(p: Polygon, q: P): Polygon {
  let k = 0;
  let best = Infinity;
  p.forEach((v, i) => {
    const d = (v.x - q.x) ** 2 + (v.y - q.y) ** 2;
    if (d < best) {
      best = d;
      k = i;
    }
  });
  return [...p.slice(k), ...p.slice(0, k)];
}

function toPath(p: Polygon): ClipperNs.Path {
  return p.map((v) => ({ X: Math.round(v.x * SCALE), Y: Math.round(v.y * SCALE) }));
}

function fromPath(p: ClipperNs.Path): Polygon {
  return p.map((v) => ({ x: v.X / SCALE, y: v.Y / SCALE }));
}
