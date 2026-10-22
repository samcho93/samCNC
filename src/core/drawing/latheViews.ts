/**
 * 선반 3면도: 회전 프로파일(바깥·안쪽 반경)에서
 * 정면도(축을 가로로, 끝면이 오른쪽), 평면도(회전체라 정면도와 같음), 우측면도(끝면 쪽에서 본 동심원) 를 만든다.
 * 안쪽(드릴·보링 구멍)은 숨은선, 나사는 산을 외형선·골을 가는 실선으로 (도면 관례).
 *
 * 부품 좌표: 정면도 가로 = 왼쪽 끝부터의 길이, 세로 = 반경 (중심선 0).
 */

import { simplify } from './contours';
import { fmt, uniq } from './millViews';
import type { DrawingSource, P2, ThreeViews, ViewGeom } from './types';

const SOLID_EPS_MM = 1e-3;
/** 이 각도보다 꺾인 꼭짓점에는 모서리(원) 가 보인다 [deg] */
const EDGE_TURN_DEG = 12;
/** 단(어깨) 으로 보는 꺾임 [deg] (길이 치수를 넣는다) */
/** 어깨: 반경 차이 최소, 세로에 가까운 정도 (가로 이동 / 세로 이동) */
const MIN_SHOULDER_MM = 0.3;
const STEEP_RATIO = 0.25;
/** 이보다 좁은 구간의 지름은 지시선으로 [mm] */
const NARROW_MM = 6;
/** 양 끝에서 이만큼 안쪽의 어깨만 길이 치수를 넣는다 (끝 R·모따기의 짧은 세로 구간 빼기) [mm] */
const END_MARGIN_MM = 0.5;
/** 우측면도에 그리는 가장 작은 원 반경 [mm] */
const MIN_CIRCLE_MM = 0.5;
/** 평평하다고 보는 반경 차이 [mm] */
const FLAT_TOL_MM = 0.05;
/** 지름 치수를 넣는 평평한 구간 최소 길이 [mm] */
const MIN_DIA_LENGTH_MM = 1.5;
const CENTER_OVERHANG_MM = 2;
const MAX_LENGTH_DIMS = 8;

export function latheViews(src: Extract<DrawingSource, { kind: 'lathe' }>): ThreeViews {
  const { nx, cell, originX } = src.grid;
  const outer = (i: number): number => src.heights[i] ?? 0;
  const inner = (i: number): number => src.heights[nx + i] ?? 0;
  const solid = (i: number): boolean => outer(i) > inner(i) + SOLID_EPS_MM;

  // 끝면 쪽(가장 오른쪽) 덩어리 = 완성 부품 (절단했으면 척 쪽 남은 부분은 뺀다)
  let i1 = nx - 1;
  while (i1 >= 0 && !solid(i1)) i1--;
  let i0 = i1;
  while (i0 > 0 && solid(i0 - 1)) i0--;
  if (i1 < 0) return { front: empty(), top: empty(), right: empty() };
  const zs = originX + i0 * cell;
  const L = (i1 + 1 - i0) * cell;
  const xOf = (z: number): number => z - zs;
  const threadAt = (z: number): (typeof src.threads)[number] | undefined => src.threads.find((t) => z >= t.z0 && z <= t.z1 && t.crest - t.root > 0.01);

  // ── 바깥 윤곽 (나사 구간은 산 반경)
  const outerPts: P2[] = [];
  const innerRuns: P2[][] = [];
  let run: P2[] | undefined;
  for (let i = i0; i <= i1; i++) {
    const za = originX + i * cell;
    // 나사 구간은 산 반경으로 (끝의 모따기처럼 골보다 낮은 곳은 그대로)
    const t = threadAt(za + cell / 2);
    const r = t && outer(i) >= t.root - 0.02 ? t.crest : outer(i);
    outerPts.push({ x: xOf(za), y: r }, { x: xOf(za + cell), y: r });
    const ri = inner(i);
    if (ri > SOLID_EPS_MM) {
      run ??= [];
      run.push({ x: xOf(za), y: ri }, { x: xOf(za + cell), y: ri });
    } else if (run) {
      innerRuns.push(run);
      run = undefined;
    }
  }
  if (run) innerRuns.push(run);
  // 격자 계단(한 칸)은 펴지게: 45° 모따기의 계단 높이 ≈ 0.7 칸
  const tol = Math.max(cell * 1.2, 0.03);
  const prof = simplify(outerPts, tol);
  const R = Math.max(...prof.map((p) => p.y));

  const fv = empty();
  fv.box = { min: { x: 0, y: -R }, max: { x: L, y: R } };
  // 윗선·아랫선 (대칭), 양 끝면
  for (let k = 0; k + 1 < prof.length; k++) {
    const a = prof[k] as P2;
    const b = prof[k + 1] as P2;
    fv.segs.push({ a, b, kind: 'visible' }, { a: { x: a.x, y: -a.y }, b: { x: b.x, y: -b.y }, kind: 'visible' });
  }
  const first = prof[0] as P2;
  const last = prof.at(-1) as P2;
  fv.segs.push({ a: { x: first.x, y: -first.y }, b: first, kind: 'visible' }, { a: { x: last.x, y: -last.y }, b: last, kind: 'visible' });
  // 꺾인 곳의 모서리 (원이 옆에서 보이는 세로선)
  const edges = cornerEdges(prof, cell);
  for (const e of edges) fv.segs.push({ a: { x: e.x, y: -e.r }, b: { x: e.x, y: e.r }, kind: 'visible' });

  // ── 안쪽 (숨은선)
  const bores: { prof: P2[]; edges: { x: number; r: number; turn: number }[] }[] = [];
  for (const r of innerRuns) {
    const p = simplify(r, tol);
    for (let k = 0; k + 1 < p.length; k++) {
      const a = p[k] as P2;
      const b = p[k + 1] as P2;
      fv.segs.push({ a, b, kind: 'hidden' }, { a: { x: a.x, y: -a.y }, b: { x: b.x, y: -b.y }, kind: 'hidden' });
    }
    const e = cornerEdges(p, cell);
    // 구멍 양 끝 (평평한 바닥이면 세로선)
    const pa = p[0] as P2;
    const pb = p.at(-1) as P2;
    if (pa.x > SOLID_EPS_MM) e.push({ x: pa.x, r: pa.y, turn: 90 });
    if (pb.x < L - SOLID_EPS_MM) e.push({ x: pb.x, r: pb.y, turn: 90 });
    for (const x of e) fv.segs.push({ a: { x: x.x, y: -x.r }, b: { x: x.x, y: x.r }, kind: 'hidden' });
    bores.push({ prof: p, edges: e });
  }
  // 나사 골 (가는 실선)
  for (const t of src.threads) {
    if (t.crest - t.root <= 0.01) continue;
    const a = Math.max(0, xOf(t.z0));
    const b = Math.min(L, xOf(t.z1));
    if (b <= a) continue;
    for (const s of [1, -1]) fv.segs.push({ a: { x: a, y: s * t.root }, b: { x: b, y: s * t.root }, kind: 'thin' });
  }
  fv.segs.push({ a: { x: -CENTER_OVERHANG_MM, y: 0 }, b: { x: L + CENTER_OVERHANG_MM, y: 0 }, kind: 'center' });

  // ── 치수: 지름 (평평한 구간), 끝면부터 단 위치, 전체 길이
  const dias = new Map<string, { x: number; r: number; len: number; text: string }>();
  for (let k = 0; k + 1 < prof.length; k++) {
    const a = prof[k] as P2;
    const b = prof[k + 1] as P2;
    if (Math.abs(a.y - b.y) > FLAT_TOL_MM || b.x - a.x < MIN_DIA_LENGTH_MM) continue;
    const t = threadAt(zs + (a.x + b.x) / 2);
    const text = t ? `M${fmt(nominal(2 * t.crest))}×${fmt(t.lead)}` : `Ø${fmt(snapDia(2 * a.y))}`;
    const len = b.x - a.x;
    const prev = dias.get(text);
    if (!prev || len > prev.len) dias.set(text, { x: (a.x + b.x) / 2, r: a.y, len, text });
  }
  for (const d of dias.values()) {
    // 좁은 홈은 지름 글자가 안에 안 들어가므로 지시선으로
    if (d.len < NARROW_MM) fv.dims.push({ kind: 'note', at: { x: d.x, y: d.r }, dir: { x: 0, y: 1 }, text: d.text, column: true });
    else fv.dims.push({ kind: 'dia', x: d.x, r: d.r, text: d.text });
  }
  // 단(어깨) = 거의 세로인 구간 (모서리 R 로 꺾임이 나뉘어도 잡히게)
  const shoulders: { x: number; r: number }[] = [];
  for (let k = 0; k + 1 < prof.length; k++) {
    const a = prof[k] as P2;
    const b = prof[k + 1] as P2;
    if (Math.abs(b.y - a.y) >= MIN_SHOULDER_MM && Math.abs(b.x - a.x) <= Math.abs(b.y - a.y) * STEEP_RATIO) shoulders.push({ x: (a.x + b.x) / 2, r: Math.min(a.y, b.y) });
  }
  const steps = uniq(shoulders.map((e) => e.x).filter((x) => x > END_MARGIN_MM && x < L - END_MARGIN_MM)).sort((a, b) => b - a);
  let tier = 0;
  if (steps.length <= MAX_LENGTH_DIMS) {
    for (const x of steps) {
      const r = shoulders.find((e) => Math.abs(e.x - x) < 0.02)?.r ?? R;
      fv.dims.push({ kind: 'h', x1: x, x2: L, y: -R, o1: -r, o2: -last.y, side: 'below', tier: tier++ });
    }
  }
  fv.dims.push({ kind: 'h', x1: 0, x2: L, y: -R, o1: -first.y, o2: -last.y, side: 'below', tier });
  // 구멍 호칭: 평평한 구간마다 지름과 끝면부터의 깊이 (오른쪽 열에 모아 쓴다)
  for (const b of bores) {
    const openAtFace = (b.prof.at(-1)?.x ?? 0) >= L - cell * 2;
    const through = (b.prof[0]?.x ?? 1) <= cell * 2 && openAtFace;
    const seen = new Set<string>();
    for (const flat of flats(b.prof, MIN_DIA_LENGTH_MM)) {
      // 깊이는 구멍 바닥의 벽(모서리 R 포함) 까지
      let x0 = flat.x0;
      for (let k = b.prof.findIndex((p) => p.x >= flat.x0) - 1; k >= 0; k--) {
        const p = b.prof[k] as P2;
        if (p.y < flat.r - 0.5) break;
        x0 = p.x;
      }
      const depth = openAtFace ? L - x0 : flat.x1 - x0;
      const text = `Ø${fmt(snapDia(2 * flat.r))} ${through && flat.x0 <= cell * 2 ? '관통' : `깊이 ${fmt(Math.round(depth * 10) / 10)}`}`;
      if (seen.has(text)) continue;
      seen.add(text);
      fv.dims.push({ kind: 'note', at: { x: (flat.x0 + flat.x1) / 2, y: flat.r }, dir: { x: 0, y: 1 }, text, column: true });
    }
  }

  // ── 평면도 = 정면도 (회전체), 치수 없이
  const top: ViewGeom = { segs: [...fv.segs], circles: [], box: fv.box, dims: [] };

  // ── 우측면도: 끝면 쪽에서 본 동심원. 앞(끝면 쪽)에 더 큰 지름이 있으면 숨은선
  const rv = empty();
  rv.box = { min: { x: -R, y: -R }, max: { x: R, y: R } };
  const outerAfter = (x: number): number => {
    let m = 0;
    for (const p of prof) if (p.x > x + 0.01) m = Math.max(m, p.y);
    return m;
  };
  const radii = uniq([last.y, ...edges.map((e) => e.r)]).filter((r) => r > MIN_CIRCLE_MM);
  for (const r of radii) {
    const at = edges.find((e) => Math.abs(e.r - r) < 0.02)?.x ?? L;
    rv.circles.push({ c: { x: 0, y: 0 }, r, kind: outerAfter(at) > r + 0.01 ? 'hidden' : 'visible' });
  }
  for (const t of src.threads) {
    if (t.crest - t.root > 0.01 && outerAfter(xOf(t.z1)) <= t.crest + 0.01) rv.circles.push({ c: { x: 0, y: 0 }, r: t.root, kind: 'thin', a0: 0, a1: 270 });
  }
  for (const b of bores) {
    const openAtFace = (b.prof.at(-1)?.x ?? 0) >= L - cell * 2;
    for (const r of uniq(flats(b.prof, cell * 4).map((f) => f.r).filter((r) => r > 0.05))) {
      // 끝면에서 구멍 안을 들여다볼 때 더 좁은 곳이 앞에 없으면 보인다
      const at = Math.min(...b.prof.filter((p) => Math.abs(p.y - r) < 0.02).map((p) => p.x));
      const narrower = b.prof.some((p) => p.x > at + 0.01 && p.y < r - 0.01);
      rv.circles.push({ c: { x: 0, y: 0 }, r, kind: openAtFace && !narrower ? 'visible' : 'hidden' });
    }
  }
  const e = R + CENTER_OVERHANG_MM;
  rv.segs.push({ a: { x: -e, y: 0 }, b: { x: e, y: 0 }, kind: 'center' }, { a: { x: 0, y: -e }, b: { x: 0, y: e }, kind: 'center' });
  return { front: fv, top, right: rv };
}

function empty(): ViewGeom {
  return { segs: [], circles: [], box: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } }, dims: [] };
}

/** 꺾인 꼭짓점 (반경, 꺾인 각도). 양옆이 모두 아주 짧은 꼭짓점(곡면을 따라가는 점) 은 뺀다 */
function cornerEdges(p: P2[], cell: number): { x: number; r: number; turn: number }[] {
  const out: { x: number; r: number; turn: number }[] = [];
  const minSeg = cell * 3;
  for (let k = 1; k + 1 < p.length; k++) {
    const a = p[k - 1] as P2;
    const b = p[k] as P2;
    const c = p[k + 1] as P2;
    if (Math.hypot(b.x - a.x, b.y - a.y) < minSeg && Math.hypot(c.x - b.x, c.y - b.y) < minSeg) continue;
    const t1 = Math.atan2(b.y - a.y, b.x - a.x);
    const t2 = Math.atan2(c.y - b.y, c.x - b.x);
    let turn = Math.abs(t2 - t1) * (180 / Math.PI);
    if (turn > 180) turn = 360 - turn;
    if (turn < EDGE_TURN_DEG) continue;
    // 같은 X 의 세로 단이면 큰 반경 하나
    const prev = out.at(-1);
    if (prev && Math.abs(prev.x - b.x) < 0.02) {
      prev.r = Math.max(prev.r, b.y);
      prev.turn = Math.max(prev.turn, turn);
    } else out.push({ x: b.x, r: b.y, turn });
  }
  return out;
}

/** 평평한 구간들 (길이 min 이상, 칸마다 조금씩 다른 반경은 평균해 0.01 mm 로) */
function flats(p: P2[], min: number): { x0: number; x1: number; r: number }[] {
  const out: { x0: number; x1: number; r: number }[] = [];
  for (let k = 0; k + 1 < p.length; k++) {
    const a = p[k] as P2;
    const b = p[k + 1] as P2;
    if (Math.abs(a.y - b.y) <= FLAT_TOL_MM && b.x - a.x >= min) out.push({ x0: a.x, x1: b.x, r: Math.round(((a.y + b.y) / 2) * 100) / 100 });
  }
  return out;
}

/** 지름: 격자 오차(0.06 mm) 안이면 0.1 mm 단위로 */
function snapDia(d: number): number {
  const s = Math.round(d * 10) / 10;
  return Math.abs(d - s) <= 0.06 ? s : Math.round(d * 100) / 100;
}

/** 나사 호칭 지름: 바깥지름(보통 호칭보다 조금 작게 깎는다) 을 가까운 정수로 */
function nominal(d: number): number {
  const n = Math.round(d);
  return Math.abs(d - n) <= 0.5 ? n : Math.round(d * 10) / 10;
}
