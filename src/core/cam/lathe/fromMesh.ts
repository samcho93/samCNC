/**
 * STL 회전체 → 선반 반단면 형상: 주축으로 쓸 모델 축을 정하고, 그 축을 따라 잘라 단면마다 가장 큰 반경을 구한다.
 * 반경은 다른 두 축의 가운데(테두리 상자 중심)를 지나는 축에서 잰다.
 * 결과는 스케치 좌표(x = Z, y = 반경)의 선 형상: 모델 오른쪽 끝(축 방향 가장 큰 쪽)이 Z0, 척 쪽으로 −Z.
 */

import { newId, type Entity, type P } from '../geometry';
import { meshBounds, type Mesh } from '../surface/mesh';

export type MeshAxis = 'x' | 'y' | 'z';

const SLICE_MM = 0.1;
/** 꺾은선 줄이기 허용 오차 [mm] */
const SIMPLIFY_MM = 0.01;
const MAX_SLICES = 20000;

/** 가장 긴 축 (회전체는 보통 길이 방향이 가장 길다) */
export function longestAxis(mesh: Mesh): MeshAxis {
  const b = meshBounds(mesh.positions);
  if (!b) return 'z';
  const d = { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z };
  return d.x >= d.y && d.x >= d.z ? 'x' : d.y >= d.z ? 'y' : 'z';
}

export interface TurnProfile {
  entities: Entity[];
  length: number;
  maxDiameter: number;
}

export function latheProfileFromMesh(mesh: Mesh, axis: MeshAxis, scale = 1): TurnProfile | undefined {
  const b = meshBounds(mesh.positions);
  if (!b) return undefined;
  const ax = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const u = (ax + 1) % 3;
  const v = (ax + 2) % 3;
  const lo = [b.min.x, b.min.y, b.min.z];
  const hi = [b.max.x, b.max.y, b.max.z];
  const a0 = lo[ax] ?? 0;
  const a1 = hi[ax] ?? 0;
  const cu = ((lo[u] ?? 0) + (hi[u] ?? 0)) / 2;
  const cv = ((lo[v] ?? 0) + (hi[v] ?? 0)) / 2;
  const len = a1 - a0;
  if (len <= 0) return undefined;
  let step = SLICE_MM;
  while (len / step > MAX_SLICES) step *= 2;
  const n = Math.ceil(len / step);
  const r = new Float64Array(n + 1);
  const rad = (p: readonly number[]): number => Math.hypot((p[u] ?? 0) - cu, (p[v] ?? 0) - cv);
  const pos = mesh.positions;
  for (let t = 0; t + 8 < pos.length; t += 9) {
    const tri = [0, 1, 2].map((k) => [pos[t + k * 3] ?? 0, pos[t + k * 3 + 1] ?? 0, pos[t + k * 3 + 2] ?? 0]);
    const as = tri.map((p) => p[ax] ?? 0);
    const i0 = Math.max(0, Math.ceil((Math.min(...as) - a0) / step));
    const i1 = Math.min(n, Math.floor((Math.max(...as) - a0) / step));
    // 단면 위에 있는 꼭짓점 (끝면 원판처럼 단면과 겹치는 면). 가까운 단면으로 옮기면 경사면에 혹이 생긴다
    tri.forEach((p, k) => {
      const f = ((as[k] ?? 0) - a0) / step;
      const i = Math.round(f);
      if (Math.abs(f - i) < 1e-6 && i >= 0 && i <= n) r[i] = Math.max(r[i] ?? 0, rad(p));
    });
    for (let i = i0; i <= i1; i++) {
      const s = a0 + i * step;
      // 단면과 삼각형 변의 교점 (축에서의 거리는 선분 끝점에서 가장 크다)
      for (let e = 0; e < 3; e++) {
        const p = tri[e] as number[];
        const q = tri[(e + 1) % 3] as number[];
        const pa = p[ax] ?? 0;
        const qa = q[ax] ?? 0;
        if ((pa - s) * (qa - s) > 0 || pa === qa) continue;
        const k = (s - pa) / (qa - pa);
        const x = p.map((c, j) => c + ((q[j] ?? 0) - c) * k);
        r[i] = Math.max(r[i] ?? 0, rad(x));
      }
    }
  }
  // 오른쪽(축 끝)이 Z0
  const pts: P[] = [];
  for (let i = n; i >= 0; i--) pts.push({ x: (a0 + i * step - a1) * scale, y: (r[i] ?? 0) * scale });
  const simple = simplify2(pts, SIMPLIFY_MM * scale);
  const entities: Entity[] = [];
  for (let i = 0; i + 1 < simple.length; i++) {
    const a = simple[i] as P;
    const c = simple[i + 1] as P;
    entities.push({ id: newId('e'), kind: 'line', a, b: c });
  }
  return { entities, length: len * scale, maxDiameter: 2 * Math.max(...r) * scale };
}

function simplify2(pts: readonly P[], tol: number): P[] {
  const first = pts[0];
  const end = pts.at(-1);
  if (!first || !end || pts.length <= 2) return [...pts];
  const out: P[] = [first];
  let a = 0;
  for (let i = 2; i < pts.length; i++) {
    const pa = pts[a] as P;
    const pi = pts[i] as P;
    for (let k = a + 1; k < i; k++) {
      if (segDist(pts[k] as P, pa, pi) > tol) {
        out.push(pts[i - 1] as P);
        a = i - 1;
        break;
      }
    }
  }
  out.push(end);
  return out;
}

function segDist(p: P, a: P, b: P): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const L = vx * vx + vy * vy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / L)) : 0;
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

/** 시험·예제용 회전체 메시: 반경 함수 r(a), a = 0..length 를 Z 축으로 돌린다 */
export function revolveMesh(radius: (a: number) => number, length: number, segments = 48, step = 0.5): Mesh {
  const tri: number[] = [];
  const n = Math.ceil(length / step);
  const ring = (i: number, k: number): [number, number, number] => {
    const a = Math.min(length, i * step);
    const ang = (k / segments) * Math.PI * 2;
    const rr = radius(a);
    return [rr * Math.cos(ang), rr * Math.sin(ang), a];
  };
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < segments; k++) {
      const p = ring(i, k);
      const q = ring(i, k + 1);
      const s = ring(i + 1, k + 1);
      const t = ring(i + 1, k);
      tri.push(...p, ...q, ...s, ...p, ...s, ...t);
    }
  }
  for (const [i, sign] of [
    [0, -1],
    [n, 1],
  ] as const) {
    for (let k = 0; k < segments; k++) {
      const p = ring(i, k);
      const q = ring(i, k + 1);
      const c: [number, number, number] = [0, 0, p[2]];
      tri.push(...(sign > 0 ? [...c, ...p, ...q] : [...c, ...q, ...p]));
    }
  }
  return { positions: Float32Array.from(tri) };
}
