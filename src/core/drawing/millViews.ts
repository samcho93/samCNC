/**
 * 머시닝센터 3면도: 높이맵에서 단(평평한 높이)마다 경계선을 뽑아
 * 평면도(위에서 본 경계), 정면도(앞에서), 우측면도(오른쪽에서) 를 만든다.
 * 앞·옆에서 보이는지는 높이맵으로 직접 따진다 (앞쪽 칸이 더 높으면 숨은선).
 *
 * 부품 좌표: X·Y = 소재 모서리(최소 X·Y)부터, Z = 소재 바닥부터 (모두 mm).
 */

import { crossingsAtX, crossingsAtY, fitCircle, isoLoops, signedArea, simplify, simplifyLoop } from './contours';
import type { DrawingSource, LineKind, P2, ThreeViews, ViewGeom } from './types';

/** 이 칸 수 이상 같은 높이이면 "단" 으로 본다 */
const FLAT_MIN_CELLS = 6;
/** 높이를 같은 단으로 묶는 간격 [mm] */
const LEVEL_QUANTUM_MM = 0.01;
/** 단 바로 아래 등고선 (단 높이 − 이 값) [mm] */
const ISO_BELOW_MM = 0.02;
/** 도면에 넣는 가장 작은 형상 크기 [mm] */
const MIN_FEATURE_MM = 1;
/** 고리 바깥 칸이 단 높이와 같다고 보는 차이 [mm] */
const LEVEL_MATCH_MM = 0.06;
/** 보이는지 비교 여유 [mm] */
const VIS_EPS_MM = 0.02;
/** 중심선이 형상 밖으로 나오는 길이 [mm] */
const CENTER_OVERHANG_MM = 2;
/** 위치 치수는 값이 이보다 많으면 넣지 않는다 (복잡해짐) */
const MAX_POSITION_DIMS = 8;
/** 미터 나사 안지름 = 호칭 − 1.0825 × 피치 */
const MINOR_PER_PITCH = 1.0825;

interface Loop {
  pts: P2[];
  circle?: { c: P2; r: number };
  /** 경계 위·아래 높이 (부품 Z) */
  zu: number;
  zl: number;
  min: P2;
  max: P2;
  /** 구멍이면 중간 깊이 반경 */
  holeR?: number;
}

export function millViews(src: Extract<DrawingSource, { kind: 'mill' }>): ThreeViews {
  const { nx, ny, cell } = src.grid;
  const hs = src.heights;
  const zBot = src.grid.bottom;
  let zTop = -Infinity;
  for (const v of hs) zTop = Math.max(zTop, v);
  const W = nx * cell;
  const D = ny * cell;
  const H = zTop - zBot;
  const h = (i: number, j: number): number => (hs[j * nx + i] ?? zTop) - zBot;

  // ── 단 (평평한 높이) 찾기
  const count = new Map<number, number>();
  for (const v of hs) {
    const q = Math.round((v - zBot) / LEVEL_QUANTUM_MM);
    count.set(q, (count.get(q) ?? 0) + 1);
  }
  const levels = [...count.entries()]
    .filter(([, n]) => n >= FLAT_MIN_CELLS)
    .map(([q]) => q * LEVEL_QUANTUM_MM)
    .sort((a, b) => b - a);
  if (levels[0] === undefined || levels[0] < H - LEVEL_QUANTUM_MM) levels.unshift(H);

  // ── 단마다 그 바로 아래 등고선 → 경계 고리 (위·아래 높이)
  const loops: Loop[] = [];
  const tol = 0.75 * cell;
  for (const L of levels) {
    const iso = L - ISO_BELOW_MM;
    if (iso <= 0) continue;
    // 깎였나(0)·아니나(1) 로 나눠 0.5 등고선: 경계가 칸 중심 사이 가운데를 지나 치우치지 않는다
    for (const raw of isoLoops(nx, ny, cell, (i, j) => (h(i, j) < iso ? 0 : 1), 0.5, 1)) {
      const pts0 = raw.map((p) => ({ x: clamp(p.x, 0, W), y: clamp(p.y, 0, D) }));
      if (Math.abs(signedArea(pts0)) < cell * cell * 2) continue;
      // 이 단의 면이 실제로 끝나는 경계만 (더 위에서 내려오는 벽이 이 높이를 지나는 곳은 빼기)
      if (!onLevel(raw, L, h, nx, ny, cell)) continue;
      const zl = floorNear(pts0, h, nx, ny, cell, iso);
      const box = bounds(pts0);
      const same = loops.find((o) => near(o.min, box.min, 1.5 * cell) && near(o.max, box.max, 1.5 * cell));
      if (same) {
        same.zl = Math.min(same.zl, zl);
        same.zu = Math.max(same.zu, L);
        continue;
      }
      const circle = fitCircle(pts0, tol);
      // 1 mm 보다 작은 조각 (드릴 끝 원뿔 꼭대기 등) 은 도면에 넣지 않는다
      if (Math.max(box.max.x - box.min.x, box.max.y - box.min.y) < MIN_FEATURE_MM) continue;
      const loop: Loop = { pts: simplifyLoop(pts0, 0.8 * cell), zu: L, zl, ...box };
      if (circle) loop.circle = { c: circle.c, r: snapRadius(circle.r, cell) };
      loops.push(loop);
    }
  }

  // 탭 구멍 (부품 좌표)
  const taps = src.taps.map((t) => ({
    c: { x: t.x - src.grid.originX, y: t.y - src.grid.originY },
    r: t.diameter / 2,
    d: t.diameter,
    pitch: t.pitch,
    bottom: t.bottom - zBot,
  }));
  const tapOf = (l: Loop): (typeof taps)[number] | undefined =>
    l.circle ? taps.find((t) => Math.hypot(t.c.x - (l.circle?.c.x ?? 0), t.c.y - (l.circle?.c.y ?? 0)) < t.r) : undefined;

  // ── 보이는지: 정면 = 앞쪽(작은 Y) 칸들, 우측면 = 오른쪽(큰 X) 칸들의 최고 높이
  const front = new Float32Array(nx * (ny + 1));
  for (let i = 0; i < nx; i++) {
    let m = -Infinity;
    for (let j = 0; j <= ny; j++) {
      front[i * (ny + 1) + j] = m;
      if (j < ny) m = Math.max(m, h(i, j));
    }
  }
  const right = new Float32Array(ny * (nx + 1));
  for (let j = 0; j < ny; j++) {
    let m = -Infinity;
    for (let i = nx; i >= 0; i--) {
      right[j * (nx + 1) + i] = m;
      if (i > 0) m = Math.max(m, h(i - 1, j));
    }
  }
  const visFront = (x: number, y: number, z: number): boolean => {
    const i = clamp(Math.floor(x / cell), 0, nx - 1);
    const j = clamp(Math.floor(y / cell), 0, ny);
    return (front[i * (ny + 1) + j] ?? -Infinity) <= z + VIS_EPS_MM;
  };
  const visRight = (x: number, y: number, z: number): boolean => {
    const j = clamp(Math.floor(y / cell), 0, ny - 1);
    const i = clamp(Math.floor(x / cell) + 1, 0, nx);
    return (right[j * (nx + 1) + i] ?? -Infinity) <= z + VIS_EPS_MM;
  };

  const top = emptyView(0, 0, W, D);
  const fv = emptyView(0, 0, W, H);
  const rv = emptyView(0, 0, D, H);
  rect(top, 0, 0, W, D);
  // 정면도·우측면도 윤곽 (열·행마다 가장 높은 곳)
  silhouette(fv, nx, cell, (i) => colMax(i, ny, h), W);
  silhouette(rv, ny, cell, (j) => rowMax(j, nx, h), D);

  // 구멍 안쪽 동심원 중 구멍 벽 아래 바닥보다 깊은 것 (드릴 끝·탭 끝을 들여다본 모양) 은 도면에 넣지 않는다.
  // 카운터보어처럼 바닥 높이에서 시작하는 안쪽 원은 남긴다
  const holesFirst = loops.filter((l) => l.circle).sort((a, b) => (b.circle?.r ?? 0) - (a.circle?.r ?? 0));
  const hidden = new Set<Loop>();
  for (const inner of holesFirst) {
    const ic = inner.circle;
    if (!ic) continue;
    const outerHole = holesFirst.find((o) => o !== inner && o.circle && o.circle.r > ic.r + cell && Math.hypot(o.circle.c.x - ic.c.x, o.circle.c.y - ic.c.y) < cell * 1.5 && !hidden.has(o));
    // 바닥보다 깊은 곳, 또는 바닥의 얕은 턱 (앞 공구의 드릴 끝 원뿔 등)
    if (outerHole && (inner.zu < outerHole.zl - 0.1 || inner.zu - inner.zl < 1)) hidden.add(inner);
  }
  for (let k = loops.length - 1; k >= 0; k--) if (hidden.has(loops[k] as Loop)) loops.splice(k, 1);
  // 구멍 지름 = 중간 깊이에서 잰 지름 (입구 모따기에 휘둘리지 않게)
  for (const l of loops) if (l.circle) l.holeR = midRadius(l.circle.c, l.circle.r, (l.zu + l.zl) / 2, h, nx, ny, cell);

  const step = Math.max(cell / 2, 0.1);
  for (const l of loops) {
    if (l.circle) {
      const { c, r } = l.circle;
      const tap = tapOf(l);
      if (tap) {
        const minor = (tap.d - MINOR_PER_PITCH * tap.pitch) / 2;
        top.circles.push({ c, r: minor, kind: 'visible' }, { c, r: tap.r, kind: 'thin', a0: 0, a1: 270 });
      } else {
        top.circles.push({ c, r, kind: 'visible' });
        // 입구 모따기: 안쪽 모서리도
        if (l.holeR !== undefined && l.holeR < r - 0.1) top.circles.push({ c, r: l.holeR, kind: 'visible' });
      }
      centerMark(top, c, r);
      // 정면도·우측면도: 구멍 축 단면 (반경 방향 깊이)
      const prof = radialProfile(c, r, l.zu, h, nx, ny, cell);
      holeSection(fv, c.x, prof, (u, z, s) => visFront(c.x + u, c.y - Math.sqrt(Math.max(0, r * r - u * u)) * s, z), step);
      holeSection(rv, c.y, prof, (u, z, s) => visRight(c.x + Math.sqrt(Math.max(0, r * r - u * u)) * s, c.y + u, z), step);
      continue;
    }
    for (let k = 0; k < l.pts.length; k++) {
      const a = l.pts[k] as P2;
      const b = l.pts[(k + 1) % l.pts.length] as P2;
      top.segs.push({ a, b, kind: 'visible' });
    }
    // 정면도: 위·아래 가장자리 (가로선), 좌우 끝 (세로선)
    projectLoop(fv, l, 'x', (u, v, z) => visFront(u, v, z), step);
    projectLoop(rv, l, 'y', (u, v, z) => visRight(v, u, z), step);
  }

  // ── 치수
  const holes = loops.filter((l) => l.circle);
  const xs = uniq(holes.map((l) => l.circle?.c.x ?? 0)).filter((x) => x > 0.05 && x < W - 0.05);
  const ys = uniq(holes.map((l) => l.circle?.c.y ?? 0)).filter((y) => y > 0.05 && y < D - 0.05);
  let tierX = 0;
  if (xs.length <= MAX_POSITION_DIMS) for (const x of xs) top.dims.push({ kind: 'h', x1: 0, x2: x, y: D, side: 'above', tier: tierX++ });
  top.dims.push({ kind: 'h', x1: 0, x2: W, y: D, side: 'above', tier: tierX });
  let tierY = 0;
  if (ys.length <= MAX_POSITION_DIMS) for (const y of ys) top.dims.push({ kind: 'v', y1: 0, y2: y, x: 0, side: 'left', tier: tierY++ });
  top.dims.push({ kind: 'v', y1: 0, y2: D, x: 0, side: 'left', tier: tierY });
  // 구멍 호칭 (같은 구멍끼리 묶어 "4-M6×1 깊이 12")
  const groups = new Map<string, { at: P2; r: number; n: number; text: string }>();
  for (const l of holes) {
    const c = l.circle;
    if (!c) continue;
    const tap = tapOf(l);
    const depth = tap ? H - tap.bottom : l.zu - l.zl;
    const through = l.zl <= VIS_EPS_MM * 5;
    const name = tap ? `M${fmt(tap.d)}×${fmt(tap.pitch)}` : `Ø${fmt(2 * (l.holeR ?? c.r))}`;
    const text = `${name} ${through ? '관통' : `깊이 ${fmt(Math.round(depth * 10) / 10)}`}`;
    const g = groups.get(text);
    if (g) g.n++;
    else groups.set(text, { at: c.c, r: c.r, n: 1, text });
  }
  for (const g of groups.values()) {
    const d = Math.SQRT1_2;
    top.dims.push({ kind: 'note', at: { x: g.at.x + g.r * d, y: g.at.y + g.r * d }, dir: { x: d, y: d }, text: g.n > 1 ? `${g.n}-${g.text}` : g.text, column: true });
  }
  // 정면도: 단 깊이 (윗면부터), 전체 높이
  const depths = uniq(loops.filter((l) => !l.circle && l.zl > VIS_EPS_MM && l.zl < H - VIS_EPS_MM).map((l) => l.zl)).sort((a, b) => b - a);
  let tierZ = 0;
  if (depths.length <= MAX_POSITION_DIMS) for (const z of depths) fv.dims.push({ kind: 'v', y1: z, y2: H, x: W, side: 'right', tier: tierZ++ });
  fv.dims.push({ kind: 'v', y1: 0, y2: H, x: W, side: 'right', tier: tierZ });
  return { front: fv, top, right: rv };
}

function emptyView(x0: number, y0: number, x1: number, y1: number): ViewGeom {
  return { segs: [], circles: [], box: { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } }, dims: [] };
}

function rect(v: ViewGeom, x0: number, y0: number, x1: number, y1: number): void {
  const p = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  for (let k = 0; k < 4; k++) v.segs.push({ a: p[k] as P2, b: p[(k + 1) % 4] as P2, kind: 'visible' });
}

function colMax(i: number, ny: number, h: (i: number, j: number) => number): number {
  let m = 0;
  for (let j = 0; j < ny; j++) m = Math.max(m, h(i, j));
  return m;
}

function rowMax(j: number, nx: number, h: (i: number, j: number) => number): number {
  let m = 0;
  for (let i = 0; i < nx; i++) m = Math.max(m, h(i, j));
  return m;
}

/** 앞·옆에서 본 바깥 윤곽: 바닥선, 양 끝 세로선, 칸마다 가장 높은 곳을 잇는 윗선 */
function silhouette(v: ViewGeom, n: number, cell: number, top: (k: number) => number, len: number): void {
  const pts: P2[] = [];
  for (let k = 0; k < n; k++) {
    const z = top(k);
    pts.push({ x: k * cell, y: z }, { x: (k + 1) * cell, y: z });
  }
  const line = simplify(pts, cell * 0.25);
  for (let k = 0; k + 1 < line.length; k++) v.segs.push({ a: line[k] as P2, b: line[k + 1] as P2, kind: 'visible' });
  const first = line[0];
  const last = line.at(-1);
  if (first) v.segs.push({ a: { x: 0, y: 0 }, b: first, kind: 'visible' });
  if (last) v.segs.push({ a: { x: len, y: 0 }, b: last, kind: 'visible' });
  v.segs.push({ a: { x: 0, y: 0 }, b: { x: len, y: 0 }, kind: 'visible' });
}

/**
 * 경계 고리를 정면(axis 'x': 가로 = X, 앞 = 작은 Y)·우측면(axis 'y': 가로 = Y, 앞 = 큰 X) 에 투상.
 * 위·아래 가장자리는 가로선, 가로 방향 양 끝은 세로선. 조각마다 보이면 외형선, 가려지면 숨은선.
 * visible(u, v, z): u = 가로 좌표, v = 깊이 방향 좌표 (앞쪽 점)
 */
function projectLoop(view: ViewGeom, l: Loop, axis: 'x' | 'y', visible: (u: number, v: number, z: number) => boolean, step: number): void {
  const u0 = axis === 'x' ? l.min.x : l.min.y;
  const u1 = axis === 'x' ? l.max.x : l.max.y;
  // 앞쪽 교점: 정면은 가장 작은 Y, 우측면은 가장 큰 X
  const frontAt = (u: number): number | undefined => {
    const cs = axis === 'x' ? crossingsAtX(l.pts, u) : crossingsAtY(l.pts, u);
    if (cs.length === 0) return undefined;
    return axis === 'x' ? Math.min(...cs) : Math.max(...cs);
  };
  for (const z of [l.zu, l.zl]) {
    pushClassified(view, { x: u0, y: z }, { x: u1, y: z }, step, (p) => {
      const v = frontAt(p.x);
      return v === undefined ? true : visible(p.x, v, z);
    });
  }
  for (const u of [u0, u1]) {
    const inset = u === u0 ? step / 2 : -step / 2;
    const v = frontAt(u + inset);
    if (v === undefined) continue;
    pushClassified(view, { x: u, y: l.zl }, { x: u, y: l.zu }, step, (p) => visible(u + inset, v, p.y));
  }
}

/** 구멍 반경 방향 깊이: ρ = 0 (중심) … r 안쪽, 칸 크기 간격 (부품 Z) */
function radialProfile(c: P2, r: number, zu: number, h: (i: number, j: number) => number, nx: number, ny: number, cell: number): { rho: number; z: number }[] {
  const out: { rho: number; z: number }[] = [];
  const sample = (x: number, y: number): number => h(clamp(Math.floor(x / cell), 0, nx - 1), clamp(Math.floor(y / cell), 0, ny - 1));
  for (let rho = 0; rho <= r - cell * 0.6; rho += cell) {
    // 네 방향 평균 (격자 계단 오차 줄이기)
    const z = (sample(c.x + rho, c.y) + sample(c.x - rho, c.y) + sample(c.x, c.y + rho) + sample(c.x, c.y - rho)) / 4;
    out.push({ rho, z: Math.min(z, zu) });
  }
  const last = out.at(-1);
  if (last) out.push({ rho: r, z: last.z });
  out.push({ rho: r, z: zu });
  return out;
}

/**
 * 구멍 단면 (축을 지나는 단면 윤곽) 을 정면도·우측면도에 그린다: 가로 중심 u0.
 * visible(u, z, side): u = 중심에서 가로 거리, side = ±1 (앞쪽 벽 방향)
 */
function holeSection(view: ViewGeom, u0: number, prof: { rho: number; z: number }[], visible: (u: number, z: number, side: number) => boolean, step: number): void {
  const half = simplify(
    prof.map((p) => ({ x: p.rho, y: p.z })),
    step * 0.8,
  );
  for (const s of [-1, 1]) {
    for (let k = 0; k + 1 < half.length; k++) {
      const a = half[k] as P2;
      const b = half[k + 1] as P2;
      pushClassified(view, { x: u0 + s * a.x, y: a.y }, { x: u0 + s * b.x, y: b.y }, step, (p) => visible(p.x - u0, p.y, 1));
    }
  }
  // 바닥 (중심 깊이) 까지 중심선
  const deepest = Math.min(...prof.map((p) => p.z));
  const zu = prof.at(-1)?.z ?? deepest;
  view.segs.push({ a: { x: u0, y: deepest - CENTER_OVERHANG_MM }, b: { x: u0, y: zu + CENTER_OVERHANG_MM }, kind: 'center' });
}

/** 선분을 작게 나눠 조각마다 보이는지 따져, 같은 종류끼리 이어 붙여 넣는다 */
function pushClassified(view: ViewGeom, a: P2, b: P2, step: number, visible: (p: P2) => boolean): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return;
  const n = Math.max(1, Math.ceil(len / step));
  let runStart = 0;
  let runKind: LineKind | undefined;
  const at = (t: number): P2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  for (let k = 0; k <= n; k++) {
    const kind: LineKind | undefined = k < n ? (visible(at((k + 0.5) / n)) ? 'visible' : 'hidden') : undefined;
    if (kind !== runKind) {
      if (runKind) view.segs.push({ a: at(runStart / n), b: at(k / n), kind: runKind });
      runStart = k;
      runKind = kind;
    }
  }
}

function centerMark(v: ViewGeom, c: P2, r: number): void {
  const e = r + CENTER_OVERHANG_MM;
  v.segs.push({ a: { x: c.x - e, y: c.y }, b: { x: c.x + e, y: c.y }, kind: 'center' }, { a: { x: c.x, y: c.y - e }, b: { x: c.x, y: c.y + e }, kind: 'center' });
}

/**
 * 고리 바로 바깥(소재 쪽, 진행 방향 오른쪽) 높이가 대부분 단 높이 L 이면 이 단의 경계.
 * 깎인 쪽이 왼쪽이 되도록 돌므로 오른쪽 법선 = (dy, −dx).
 */
function onLevel(loop: P2[], L: number, h: (i: number, j: number) => number, nx: number, ny: number, cell: number): boolean {
  let hit = 0;
  let n = 0;
  for (let k = 0; k < loop.length; k++) {
    const a = loop[k] as P2;
    const b = loop[(k + 1) % loop.length] as P2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    const x = (a.x + b.x) / 2 + ((b.y - a.y) / len) * cell * 0.75;
    const y = (a.y + b.y) / 2 - ((b.x - a.x) / len) * cell * 0.75;
    const i = Math.floor(x / cell);
    const j = Math.floor(y / cell);
    n++;
    // 소재 밖 = 바깥 둘레 (윗면과 같게 본다)
    if (i < 0 || j < 0 || i >= nx || j >= ny || Math.abs(h(i, j) - L) <= LEVEL_MATCH_MM) hit++;
  }
  return n > 0 && hit >= n * 0.5;
}

/** 중심 c, 반경 r + 1 칸 안에서 z 보다 깊은 칸 넓이로 잰 반경 */
function midRadius(c: P2, r: number, z: number, h: (i: number, j: number) => number, nx: number, ny: number, cell: number): number {
  const R = r + cell;
  let n = 0;
  for (let j = Math.max(0, Math.floor((c.y - R) / cell)); j <= Math.min(ny - 1, Math.floor((c.y + R) / cell)); j++) {
    for (let i = Math.max(0, Math.floor((c.x - R) / cell)); i <= Math.min(nx - 1, Math.floor((c.x + R) / cell)); i++) {
      if (Math.hypot((i + 0.5) * cell - c.x, (j + 0.5) * cell - c.y) <= R && h(i, j) < z) n++;
    }
  }
  return snapRadius(Math.sqrt((n * cell * cell) / Math.PI), cell);
}

/**
 * 경계 둘레 칸(±1 칸) 중 경계보다 낮은 칸들에서 가장 흔한 높이 = 벽 아래 바닥.
 * (가장 낮은 값을 쓰면 벽 옆을 지나는 더 깊은 구멍·경사 진입에 끌려간다)
 */
function floorNear(pts: P2[], h: (i: number, j: number) => number, nx: number, ny: number, cell: number, below: number): number {
  const count = new Map<number, number>();
  let m = Infinity;
  for (const p of pts) {
    const i0 = Math.floor(p.x / cell);
    const j0 = Math.floor(p.y / cell);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = i0 + di;
        const j = j0 + dj;
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        const z = h(i, j);
        if (z >= below) continue;
        m = Math.min(m, z);
        const q = Math.round(z / LEVEL_QUANTUM_MM);
        count.set(q, (count.get(q) ?? 0) + 1);
      }
    }
  }
  let best: number | undefined;
  let n = 0;
  for (const [q, c] of count) {
    if (c > n) {
      n = c;
      best = q * LEVEL_QUANTUM_MM;
    }
  }
  return best ?? (Number.isFinite(m) ? m : 0);
}

/** 지름을 0.1 mm 단위에 맞춘다 (격자 오차 안이면) */
function snapRadius(r: number, cell: number): number {
  const d = 2 * r;
  const d1 = Math.round(d * 10) / 10;
  return Math.abs(d - d1) <= cell * 0.6 ? d1 / 2 : Math.round(d * 100) / 200;
}

function bounds(pts: P2[]): { min: P2; max: P2 } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } };
}

function near(a: P2, b: P2, d: number): boolean {
  return Math.abs(a.x - b.x) <= d && Math.abs(a.y - b.y) <= d;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 0.01 mm 로 반올림해 같은 값 하나씩 */
export function uniq(vs: number[]): number[] {
  const out: number[] = [];
  for (const v of vs.map((x) => Math.round(x * 100) / 100).sort((a, b) => a - b)) if (out.at(-1) === undefined || Math.abs((out.at(-1) ?? 0) - v) > 0.011) out.push(v);
  return out;
}

/** 치수 숫자: 소수 둘째 자리까지, 끝의 0 없이 */
export function fmt(v: number): string {
  return String(Math.round(v * 100) / 100);
}

