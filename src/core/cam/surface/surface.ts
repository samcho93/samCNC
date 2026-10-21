/**
 * 3D 곡면 가공 경로 (모델 = 놓기를 적용한 STL 메시, 공구 끝 높이 = dropCutter):
 * - 3D 황삭: Z 층마다 X 방향 지그재그 줄. 줄 위의 높이 = max(층 Z, 공구 끝 높이 + 여유).
 *   위 층에서 이미 깎인 줄(모든 점이 위 층 높이 이상)은 건너뛴다. 줄은 소재 밖에서 시작·끝나므로
 *   내려가기와 다음 줄로 옮기기는 소재 밖(허공)에서 한다.
 * - 3D 정삭: 공구 끝 높이 + 여유를 따라가는 지그재그 한 층 (X 또는 Y 방향).
 * 같은 방향으로 이어지는 점은 줄인다 (허용 오차 0.002 mm).
 */

import { CamCode } from '../../messages';
import type { ToolDef } from '../../sim/mill/tool';
import type { P } from '../geometry';
import type { SurfaceFinishOp, SurfaceRoughOp } from '../job';
import { depthLevels, type Plan, type Report } from '../plan';
import { type GcodeWriter, X, Y, Z } from '../post';
import { DEFAULT_GRID_MM, dropper, heightGrid } from './dropCutter';
import { meshBounds, placeMesh, type Mesh, type ModelPlacement } from './mesh';

interface P3 {
  x: number;
  y: number;
  z: number;
}

const RUNOUT_MM = 2;
const SIMPLIFY_TOL = 0.002;
const MAX_SAMPLE_MM = 0.5;

export interface SurfaceInput {
  mesh: Mesh | undefined;
  placement: ModelPlacement | undefined;
  stock: { min: P; max: P } | undefined;
}

/** 모델·격자·공구 내리기 준비. 안 되면 보고하고 undefined */
function prepare(name: string, tool: ToolDef, input: SurfaceInput, report: Report) {
  if (!input.mesh || !input.placement || input.mesh.positions.length < 9) {
    report(CamCode.NoModel, { op: name });
    return undefined;
  }
  const placed = placeMesh(input.mesh, input.placement);
  const b = meshBounds(placed.positions);
  if (!b) return undefined;
  const area = input.stock ?? { min: { x: b.min.x, y: b.min.y }, max: { x: b.max.x, y: b.max.y } };
  const tol = 1e-3;
  if (input.stock && (b.min.x < area.min.x - tol || b.min.y < area.min.y - tol || b.max.x > area.max.x + tol || b.max.y > area.max.y + tol)) {
    report(CamCode.ModelOutsideStock, { op: name });
  }
  const R = tool.diameter / 2;
  const grid = heightGrid(placed, Math.min(DEFAULT_GRID_MM, Math.max(0.05, R / 10)), R + RUNOUT_MM + 1);
  if (!grid) return undefined;
  return { grid, drop: dropper(grid, tool), area, R };
}

/** 줄마다 샘플 점 (방향 'x' = X 를 따라가는 줄, Y 로 옮겨 감) */
function rows(area: { min: P; max: P }, R: number, step: number, dir: 'x' | 'y', sample: number): P[][] {
  const along = dir === 'x' ? [area.min.x - R - RUNOUT_MM, area.max.x + R + RUNOUT_MM] : [area.min.y - R - RUNOUT_MM, area.max.y + R + RUNOUT_MM];
  const across = dir === 'x' ? [area.min.y, area.max.y] : [area.min.x, area.max.x];
  const [a0 = 0, a1 = 0] = along;
  const [c0 = 0, c1 = 0] = across;
  const n = Math.max(1, Math.ceil((c1 - c0) / step - 1e-9));
  const m = Math.max(1, Math.ceil((a1 - a0) / sample));
  const out: P[][] = [];
  for (let i = 0; i <= n; i++) {
    const c = c0 + ((c1 - c0) * i) / n;
    const row: P[] = [];
    for (let k = 0; k <= m; k++) {
      const a = a0 + ((a1 - a0) * k) / m;
      row.push(dir === 'x' ? { x: a, y: c } : { x: c, y: a });
    }
    out.push(row);
  }
  return out;
}

/** 같은 직선 위의 가운데 점 빼기: 기준점 a 에서 i 까지 곧게 가도 사이 점이 모두 tol 안이면 사이 점을 뺀다 */
export function simplify(pts: readonly P3[], tol = SIMPLIFY_TOL): P3[] {
  const first = pts[0];
  const end = pts.at(-1);
  if (!first || !end || pts.length <= 2) return [...pts];
  const out: P3[] = [first];
  let a = 0;
  for (let i = 2; i < pts.length; i++) {
    const pa = pts[a] as P3;
    const pi = pts[i] as P3;
    let ok = true;
    for (let k = a + 1; k < i; k++) {
      if (distToSeg(pts[k] as P3, pa, pi) > tol) {
        ok = false;
        break;
      }
    }
    if (!ok) {
      out.push(pts[i - 1] as P3);
      a = i - 1;
    }
  }
  out.push(end);
  return out;
}

function distToSeg(p: P3, a: P3, b: P3): number {
  const vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z;
  const L = vx * vx + vy * vy + vz * vz;
  const t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy + (p.z - a.z) * vz) / L)) : 0;
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t), p.z - (a.z + vz * t));
}

/** 바뀐 좌표만 쓰는 G01 */
function emitPath(w: GcodeWriter, pts: readonly P3[], feed: number, last: { p?: P3 }): void {
  for (const p of pts) {
    const q = last.p;
    const words = [!q || Math.abs(q.x - p.x) > 5e-4 ? X(p.x) : undefined, !q || Math.abs(q.y - p.y) > 5e-4 ? Y(p.y) : undefined, !q || Math.abs(q.z - p.z) > 5e-4 ? Z(p.z) : undefined];
    if (words.some((v) => v)) w.block('G01', ...words, w.feed(feed));
    last.p = p;
  }
}

// ───────────── 3D 황삭 ─────────────

export function planSurfaceRough(op: SurfaceRoughOp, tool: ToolDef, input: SurfaceInput, report: Report): Plan | undefined {
  const s = prepare(op.name, tool, input, report);
  if (!s) return undefined;
  const { drop, area, R } = s;
  const step = (Math.min(90, Math.max(5, op.stepoverPct)) / 100) * tool.diameter;
  const sample = Math.min(MAX_SAMPLE_MM, R / 4);
  const lines = rows(area, R, step, 'x', sample).map((row) => row.map((p) => ({ ...p, t: drop(p.x, p.y) + op.allowance })));
  const bottom = Math.min(...lines.flatMap((r) => r.map((p) => p.t)));
  const levels = depthLevels(Math.max(0, -bottom), op.stepDown).map((d) => -d);
  const start = lines[0]?.[0] ?? { x: 0, y: 0 };
  return {
    start,
    depth: -bottom,
    emit: (w, job) => {
      let prev = 0;
      const last: { p?: P3 } = {};
      for (const z of levels) {
        let atRight = false;
        let first = true;
        for (const row of lines) {
          const pts = row.map((p) => ({ x: p.x, y: p.y, z: Math.max(z, p.t) }));
          // 이 층에서 깎을 곳이 없는 줄
          if (pts.every((p) => p.z >= prev - 1e-6)) continue;
          const path = simplify(atRight ? pts.reverse() : pts);
          const a = path[0];
          if (!a) continue;
          if (first) {
            w.block('G00', Z(job.clearance));
            w.block('G00', X(a.x), Y(a.y));
            w.block('G01', Z(a.z), w.feed(op.plungeFeed));
            last.p = a;
            first = false;
          }
          emitPath(w, path, op.feed, last);
          atRight = !atRight;
        }
        w.block('G00', Z(job.clearance));
        last.p = undefined;
        prev = z;
      }
    },
  };
}

// ───────────── 3D 정삭 ─────────────

export function planSurfaceFinish(op: SurfaceFinishOp, tool: ToolDef, input: SurfaceInput, report: Report): Plan | undefined {
  const s = prepare(op.name, tool, input, report);
  if (!s) return undefined;
  if (tool.kind !== 'ball' && tool.kind !== 'bull') report(CamCode.FinishNotBall, { op: op.name, tool: op.tool });
  const { drop, area, R } = s;
  const step = Math.max(0.05, op.stepover);
  const sample = Math.min(MAX_SAMPLE_MM, step, R / 4);
  const lines = rows(area, R, step, op.direction, sample).map((row) => row.map((p) => ({ x: p.x, y: p.y, z: drop(p.x, p.y) + op.allowance })));
  const bottom = Math.min(...lines.flatMap((r) => r.map((p) => p.z)));
  const start = lines[0]?.[0] ?? { x: 0, y: 0 };
  return {
    start,
    depth: -bottom,
    emit: (w, job) => {
      const last: { p?: P3 } = {};
      lines.forEach((row, i) => {
        const path = simplify(i % 2 === 1 ? [...row].reverse() : row);
        const a = path[0];
        if (!a) return;
        if (i === 0) {
          w.block('G00', Z(job.clearance));
          w.block('G00', X(a.x), Y(a.y));
          w.block('G01', Z(a.z), w.feed(op.plungeFeed));
          last.p = a;
        }
        emitPath(w, path, op.feed, last);
      });
      w.block('G00', Z(job.clearance));
    },
  };
}
