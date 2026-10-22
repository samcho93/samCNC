/**
 * 등고선 (marching squares) · 꺾은선 단순화 · 원 맞춤. 높이맵에서 단(段)의 경계선을 뽑는 데 쓴다.
 * 격자 점 = 칸 중심 ((i + 0.5) × cell, (j + 0.5) × cell). 바깥 한 줄은 pad 값으로 채워 닫힌 고리가 되게 한다.
 */

import type { P2 } from './types';

/** 값 v < iso 인 영역(깎인 쪽)의 경계 고리들. 영역이 왼쪽에 오도록 돈다 (바깥 경계는 반시계) */
export function isoLoops(nx: number, ny: number, cell: number, value: (i: number, j: number) => number, iso: number, pad: number): P2[][] {
  const v = (i: number, j: number): number => (i < 0 || j < 0 || i >= nx || j >= ny ? pad : value(i, j));
  const W = nx + 2;
  // 가장자리 번호: 가로 변 (i,j)-(i+1,j) = 2·k, 세로 변 (i,j)-(i,j+1) = 2·k + 1, k = (j+1)·W + (i+1)
  const hEdge = (i: number, j: number): number => ((j + 1) * W + (i + 1)) * 2;
  const vEdge = (i: number, j: number): number => ((j + 1) * W + (i + 1)) * 2 + 1;
  const next = new Map<number, number>();
  const point = new Map<number, P2>();
  const at = (i: number, j: number): P2 => ({ x: (i + 0.5) * cell, y: (j + 0.5) * cell });
  const lerp = (p: P2, q: P2, vp: number, vq: number): P2 => {
    const t = vq === vp ? 0.5 : Math.min(1, Math.max(0, (iso - vp) / (vq - vp)));
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
  };
  for (let j = -1; j < ny; j++) {
    for (let i = -1; i < nx; i++) {
      const vbl = v(i, j);
      const vbr = v(i + 1, j);
      const vtr = v(i + 1, j + 1);
      const vtl = v(i, j + 1);
      const code = (vbl < iso ? 1 : 0) | (vbr < iso ? 2 : 0) | (vtr < iso ? 4 : 0) | (vtl < iso ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const bl = at(i, j);
      const br = at(i + 1, j);
      const tr = at(i + 1, j + 1);
      const tl = at(i, j + 1);
      // 변 B·R·T·L: 번호, 교점, 양 끝 모서리
      const E = {
        B: { id: hEdge(i, j), p: () => lerp(bl, br, vbl, vbr), corners: ['bl', 'br'] },
        R: { id: vEdge(i + 1, j), p: () => lerp(br, tr, vbr, vtr), corners: ['br', 'tr'] },
        T: { id: hEdge(i, j + 1), p: () => lerp(tl, tr, vtl, vtr), corners: ['tl', 'tr'] },
        L: { id: vEdge(i, j), p: () => lerp(bl, tl, vbl, vtl), corners: ['bl', 'tl'] },
      } as const;
      type K = keyof typeof E;
      const corner: Record<string, { p: P2; inside: boolean }> = {
        bl: { p: bl, inside: vbl < iso },
        br: { p: br, inside: vbr < iso },
        tr: { p: tr, inside: vtr < iso },
        tl: { p: tl, inside: vtl < iso },
      };
      const centerInside = (vbl + vbr + vtr + vtl) / 4 < iso;
      const pairs: [K, K][] =
        code === 5
          ? centerInside
            ? [['B', 'R'], ['T', 'L']]
            : [['B', 'L'], ['T', 'R']]
          : code === 10
            ? centerInside
              ? [['B', 'L'], ['R', 'T']]
              : [['B', 'R'], ['L', 'T']]
            : [SINGLE[code] as [K, K]];
      for (const [ka, kb] of pairs) {
        const ea = E[ka];
        const eb = E[kb];
        const pa = ea.p();
        const pb = eb.p();
        // 두 변이 만나는 모서리(이웃 변) 또는 한 변의 첫 모서리로 안쪽 방향을 정한다
        const shared = ea.corners.find((c) => (eb.corners as readonly string[]).includes(c)) ?? ea.corners[0];
        const c = corner[shared];
        if (!c) continue;
        const cross = (pb.x - pa.x) * (c.p.y - pa.y) - (pb.y - pa.y) * (c.p.x - pa.x);
        const forward = c.inside ? cross > 0 : cross < 0;
        const [from, to, pf, pt] = forward ? [ea.id, eb.id, pa, pb] : [eb.id, ea.id, pb, pa];
        next.set(from, to);
        point.set(from, pf);
        point.set(to, pt);
      }
    }
  }
  const loops: P2[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: P2[] = [];
    let e: number | undefined = start;
    while (e !== undefined && !seen.has(e)) {
      seen.add(e);
      const p = point.get(e);
      if (p) loop.push(p);
      e = next.get(e);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** 변이 두 개인 경우 (안장점 5·10 제외): 코드 → 변 쌍 */
const SINGLE: Record<number, [string, string]> = {
  1: ['B', 'L'],
  2: ['B', 'R'],
  3: ['L', 'R'],
  4: ['T', 'R'],
  6: ['T', 'B'],
  7: ['T', 'L'],
  8: ['L', 'T'],
  9: ['T', 'B'],
  11: ['R', 'T'],
  12: ['L', 'R'],
  13: ['B', 'R'],
  14: ['L', 'B'],
};

/** Douglas–Peucker (열린 꺾은선) */
export function simplify(pts: readonly P2[], tol: number): P2[] {
  if (pts.length <= 2) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() ?? [0, 0];
    const pa = pts[a];
    const pb = pts[b];
    if (!pa || !pb) continue;
    let worst = -1;
    let dmax = tol;
    for (let k = a + 1; k < b; k++) {
      const p = pts[k];
      if (!p) continue;
      const d = segDist(p, pa, pb);
      if (d > dmax) {
        dmax = d;
        worst = k;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, k) => keep[k] === 1);
}

/** 닫힌 고리 단순화 (가장 먼 두 점에서 나눠 각각 단순화) */
export function simplifyLoop(loop: readonly P2[], tol: number): P2[] {
  if (loop.length < 4) return [...loop];
  const p0 = loop[0] as P2;
  let far = 0;
  let dmax = -1;
  for (let k = 1; k < loop.length; k++) {
    const p = loop[k] as P2;
    const d = Math.hypot(p.x - p0.x, p.y - p0.y);
    if (d > dmax) {
      dmax = d;
      far = k;
    }
  }
  const a = simplify(loop.slice(0, far + 1), tol);
  const b = simplify([...loop.slice(far), p0], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

export function segDist(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** 부호 있는 넓이 (반시계 +) */
export function signedArea(loop: readonly P2[]): number {
  let s = 0;
  for (let k = 0; k < loop.length; k++) {
    const a = loop[k] as P2;
    const b = loop[(k + 1) % loop.length] as P2;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function centroid(loop: readonly P2[]): P2 {
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let k = 0; k < loop.length; k++) {
    const p = loop[k] as P2;
    const q = loop[(k + 1) % loop.length] as P2;
    const w = p.x * q.y - q.x * p.y;
    a += w;
    cx += (p.x + q.x) * w;
    cy += (p.y + q.y) * w;
  }
  if (Math.abs(a) < 1e-12) return loop[0] ?? { x: 0, y: 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** 고리가 원이면 (중심, 반경). 반경은 넓이로 잰다 (등고선 보간 오차가 평균되어 정확하다) */
export function fitCircle(loop: readonly P2[], tol: number): { c: P2; r: number } | undefined {
  if (loop.length < 8) return undefined;
  const area = Math.abs(signedArea(loop));
  const r = Math.sqrt(area / Math.PI);
  if (r < tol * 2) return undefined;
  const c = centroid(loop);
  for (const p of loop) if (Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r) > Math.max(tol, 0.03 * r)) return undefined;
  return { c, r };
}

export function pointInPolygon(p: P2, poly: readonly P2[]): boolean {
  let inside = false;
  for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
    const pa = poly[a] as P2;
    const pb = poly[b] as P2;
    if (pa.y > p.y !== pb.y > p.y && p.x < ((pb.x - pa.x) * (p.y - pa.y)) / (pb.y - pa.y) + pa.x) inside = !inside;
  }
  return inside;
}

/** 수직선 x 와 닫힌 고리의 교점 y 들 */
export function crossingsAtX(loop: readonly P2[], x: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < loop.length; k++) {
    const a = loop[k] as P2;
    const b = loop[(k + 1) % loop.length] as P2;
    if ((a.x - x) * (b.x - x) > 0 || a.x === b.x) continue;
    out.push(a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
  }
  return out;
}

/** 수평선 y 와 닫힌 고리의 교점 x 들 */
export function crossingsAtY(loop: readonly P2[], y: number): number[] {
  return crossingsAtX(
    loop.map((p) => ({ x: p.y, y: p.x })),
    y,
  );
}
