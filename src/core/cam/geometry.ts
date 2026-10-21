/**
 * CAM 2D 형상 (작업 좌표계 XY 평면, mm). 스케치 편집기와 DXF 가져오기가 만들고, 작업(윤곽·드릴)이 쓴다.
 * 원호는 중심·반경·시작각·끝각(라디안)이며 시작각에서 끝각으로 반시계(CCW) 방향이다.
 */

export interface P {
  x: number;
  y: number;
}

export type Entity =
  | { id: string; kind: 'line'; a: P; b: P }
  | { id: string; kind: 'arc'; c: P; r: number; start: number; end: number }
  | { id: string; kind: 'circle'; c: P; r: number }
  | { id: string; kind: 'point'; p: P };

/** 방향이 정해진 구간 (체인의 한 조각): 원호는 ccw 방향으로 a → b */
export type Seg = { kind: 'line'; a: P; b: P } | { kind: 'arc'; a: P; b: P; c: P; r: number; ccw: boolean };

export const TAU = Math.PI * 2;
/** 같은 점으로 보는 거리 [mm] */
export const POINT_TOL = 0.01;

export const dist = (p: P, q: P): number => Math.hypot(p.x - q.x, p.y - q.y);
export const same = (p: P, q: P, tol = POINT_TOL): boolean => dist(p, q) <= tol;
export const polar = (c: P, r: number, a: number): P => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });

/** 0 ~ 2π 로 */
export function normAngle(a: number): number {
  const t = a % TAU;
  return t < 0 ? t + TAU : t;
}

/** 원호의 CCW 각도 폭 (0 < sweep ≤ 2π) */
export function arcSweep(start: number, end: number): number {
  const s = normAngle(end - start);
  return s < 1e-9 ? TAU : s;
}

/** 형상 → 방향 있는 구간 (원은 0° 에서 시작하는 한 바퀴 CCW, 점은 없음) */
export function entitySeg(e: Entity): Seg | undefined {
  switch (e.kind) {
    case 'line':
      return { kind: 'line', a: e.a, b: e.b };
    case 'arc':
      return { kind: 'arc', a: polar(e.c, e.r, e.start), b: polar(e.c, e.r, e.end), c: e.c, r: e.r, ccw: true };
    case 'circle': {
      const p = polar(e.c, e.r, 0);
      return { kind: 'arc', a: p, b: p, c: e.c, r: e.r, ccw: true };
    }
    case 'point':
      return undefined;
  }
}

export function reverseSeg(s: Seg): Seg {
  return s.kind === 'line' ? { kind: 'line', a: s.b, b: s.a } : { ...s, a: s.b, b: s.a, ccw: !s.ccw };
}

/** 구간 길이 */
export function segLength(s: Seg): number {
  if (s.kind === 'line') return dist(s.a, s.b);
  return s.r * segSweep(s);
}

/** 원호 구간의 진행 방향 각도 폭 */
export function segSweep(s: Extract<Seg, { kind: 'arc' }>): number {
  const a0 = Math.atan2(s.a.y - s.c.y, s.a.x - s.c.x);
  const a1 = Math.atan2(s.b.y - s.c.y, s.b.x - s.c.x);
  return s.ccw ? arcSweep(a0, a1) : arcSweep(a1, a0);
}

/** 시작점에서의 진행 방향 단위 벡터 */
export function startTangent(s: Seg): P {
  if (s.kind === 'line') {
    const l = dist(s.a, s.b) || 1;
    return { x: (s.b.x - s.a.x) / l, y: (s.b.y - s.a.y) / l };
  }
  const rx = (s.a.x - s.c.x) / s.r;
  const ry = (s.a.y - s.c.y) / s.r;
  return s.ccw ? { x: -ry, y: rx } : { x: ry, y: -rx };
}

/** 끝점에서의 진행 방향 단위 벡터 */
export function endTangent(s: Seg): P {
  const t = startTangent(reverseSeg(s));
  return { x: -t.x, y: -t.y };
}

/** 꺾은선 근사 (원호는 잘게) */
export function segPoints(s: Seg, stepRad = Math.PI / 36): P[] {
  if (s.kind === 'line') return [s.a, s.b];
  const a0 = Math.atan2(s.a.y - s.c.y, s.a.x - s.c.x);
  const sweep = segSweep(s);
  const n = Math.max(2, Math.ceil(sweep / stepRad));
  const out: P[] = [];
  for (let i = 0; i <= n; i++) out.push(polar(s.c, s.r, a0 + (s.ccw ? 1 : -1) * (sweep * i) / n));
  return out;
}

/** 세 점을 지나는 원호 (p1 → p2 → p3 순서). 일직선이면 undefined */
export function arcThrough(p1: P, p2: P, p3: P): { c: P; r: number; start: number; end: number } | undefined {
  const d = 2 * (p1.x * (p2.y - p3.y) + p2.x * (p3.y - p1.y) + p3.x * (p1.y - p2.y));
  if (Math.abs(d) < 1e-9) return undefined;
  const s1 = p1.x * p1.x + p1.y * p1.y;
  const s2 = p2.x * p2.x + p2.y * p2.y;
  const s3 = p3.x * p3.x + p3.y * p3.y;
  const c = {
    x: (s1 * (p2.y - p3.y) + s2 * (p3.y - p1.y) + s3 * (p1.y - p2.y)) / d,
    y: (s1 * (p3.x - p2.x) + s2 * (p1.x - p3.x) + s3 * (p2.x - p1.x)) / d,
  };
  const r = dist(c, p1);
  const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
  const a3 = Math.atan2(p3.y - c.y, p3.x - c.x);
  // d > 0 이면 p1→p2→p3 가 반시계: 시작 p1, 끝 p3. 아니면 반대로 저장 (원호는 늘 CCW 로 저장한다)
  return d > 0 ? { c, r, start: a1, end: a3 } : { c, r, start: a3, end: a1 };
}

/** 형상의 경계 상자 */
export function bounds(entities: readonly Entity[]): { min: P; max: P } | undefined {
  let min: P | undefined;
  let max: P | undefined;
  const add = (p: P): void => {
    min = min ? { x: Math.min(min.x, p.x), y: Math.min(min.y, p.y) } : { ...p };
    max = max ? { x: Math.max(max.x, p.x), y: Math.max(max.y, p.y) } : { ...p };
  };
  for (const e of entities) {
    if (e.kind === 'point') add(e.p);
    else if (e.kind === 'circle') {
      add({ x: e.c.x - e.r, y: e.c.y - e.r });
      add({ x: e.c.x + e.r, y: e.c.y + e.r });
    } else {
      const s = entitySeg(e);
      if (s) for (const p of segPoints(s)) add(p);
    }
  }
  return min && max ? { min, max } : undefined;
}

let idCounter = 0;
/** 형상 id (세션 안에서 겹치지 않게) */
export function newId(prefix = 'e'): string {
  idCounter++;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}`;
}
