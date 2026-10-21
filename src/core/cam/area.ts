/**
 * 2.5D 영역 가공 경로 (CAM 이 공구 중심 경로를 계산, 보정 G40):
 * - 포켓: 영역을 (공구 반경 + 벽 여유) 만큼 줄인 경로부터 옆 간격씩 더 줄여 가며, 가장 안쪽부터 바깥으로.
 *   바깥 경로 CCW · 섬 둘레 CW → M03 에서 하향 절삭. 같은 영역 안에서 가까우면 바닥에서 이어 가고,
 *   아니면 올라갔다가 경사(가공한 경로를 따라 내려가기)로 다시 들어간다.
 * - 면삭: 테두리 사각형을 X 방향 지그재그. 옆 이동은 소재 밖에서 한다.
 * - 모따기: 모따기 공구 원뿔면이 모서리에 폭 C 로 닿도록 공구 중심을 벽에서 (끝 반경 + 끝 여유·tanα) 만큼 띄운다.
 */

import { CamCode } from '../messages';
import { DEFAULT_CHAMFER_ANGLE_DEG, type ToolDef } from '../sim/mill/tool';
import { buildChains, type Chain } from './chain';
import { dist, type Entity, type P } from './geometry';
import type { ChamferOp, FaceOp, PocketOp } from './job';
import { chainPolygon, insideRegion, offsetRegion, perimeter, polygonArea, region, rotateToNearest, type Polygon } from './offset';
import { add, depthLevels, type Plan, type Report } from './plan';
import { type GcodeWriter, X, Y, Z } from './post';

const MAX_LOOPS = 400;
const MAX_STEPOVER_PCT = 90;
const MIN_STEPOVER_PCT = 5;
/** 바닥에서 이어 갈 수 있는 거리 (옆 간격의 배수) */
const LINK_FACTOR = 2.5;
const LINK_SAMPLES = 8;
/** 경사 진입을 할 수 없는 짧은 경로 [mm] */
const MIN_RAMP_PERIMETER = 1;
/** 면삭: 공구가 소재 테두리 밖으로 더 나가는 비율 (반경 기준) */
const FACE_OVERHANG = 0.2;
const FACE_RUNOUT_MM = 2;
const DEG = Math.PI / 180;

/** 고른 형상 → 닫힌 체인들 (점은 무시). 안 되면 보고하고 undefined */
function closedChains(name: string, entities: Entity[], report: Report): Chain[] | undefined {
  const r = buildChains(entities.filter((e) => e.kind !== 'point'));
  if (r.error) {
    const code = r.error === 'empty' ? CamCode.NoGeometry : r.error === 'gap' ? CamCode.ChainGap : CamCode.ChainBranch;
    // 끊긴 형상은 닫힌 형상이 필요하다는 안내가 더 알기 쉽다
    report(r.error === 'gap' ? CamCode.NeedClosed : code, { op: name });
    return undefined;
  }
  if (r.chains.some((c) => !c.closed)) {
    report(CamCode.NeedClosed, { op: name });
    return undefined;
  }
  return r.chains;
}

// ───────────── 포켓 ─────────────

export function planPocket(op: PocketOp, entities: Entity[], tool: ToolDef, report: Report): Plan | undefined {
  const chains = closedChains(op.name, entities, report);
  if (!chains) return undefined;
  const area = region(chains.map(chainPolygon));
  const r = tool.diameter / 2;
  let pct = op.stepoverPct;
  if (pct > MAX_STEPOVER_PCT) {
    report(CamCode.StepoverLarge, { op: op.name, pct });
    pct = MAX_STEPOVER_PCT;
  }
  const step = (Math.max(MIN_STEPOVER_PCT, pct) / 100) * tool.diameter;
  const first = r + Math.max(0, op.wallStock);
  const valid = offsetRegion(area, -first);
  if (valid.length === 0) {
    report(CamCode.ToolTooBig, { op: op.name, tool: op.tool, diameter: tool.diameter });
    return undefined;
  }
  const levels: Polygon[][] = [valid];
  for (let k = 1; k < MAX_LOOPS; k++) {
    const l = offsetRegion(area, -(first + k * step));
    if (l.length === 0) break;
    levels.push(l);
  }
  const loops = orderLoops(levels.reverse());
  const start = loops[0]?.[0];
  if (!start) return undefined;
  const linkMax = step * LINK_FACTOR;
  const canLink = (a: P, b: P): boolean => {
    if (dist(a, b) > linkMax) return false;
    for (let i = 1; i < LINK_SAMPLES; i++) {
      const t = i / LINK_SAMPLES;
      if (!insideRegion({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, valid)) return false;
    }
    return true;
  };

  return {
    start,
    depth: op.depth,
    emit: (w, job) => {
      let prev = 0;
      for (const z of depthLevels(op.depth, op.stepDown)) {
        let cur: P | undefined;
        for (const loop of loops) {
          const s = loop[0];
          if (!s) continue;
          if (cur && canLink(cur, s)) {
            w.block('G01', X(s.x), Y(s.y), w.feed(op.feed));
            cur = cutLoop(w, loop, 0, op.feed);
            continue;
          }
          // 다시 들어가기: 소재 위로 올라가 옮긴 뒤 지난 층 바닥 위 접근 높이까지 급속, 경사로 내려간다 (섬을 넘을 수 있다)
          if (cur) w.block('G00', Z(job.clearance));
          w.block('G00', X(s.x), Y(s.y));
          w.block(Z(job.clearance - prev));
          cur = enter(w, loop, prev, z, op);
        }
        w.block('G00', Z(job.clearance));
        prev = z;
      }
    },
  };
}

/** 안쪽 층부터: 각 층에서 지금 위치에서 가까운 경로 차례, 시작점도 가까운 꼭짓점 */
function orderLoops(levels: readonly Polygon[][]): Polygon[] {
  const out: Polygon[] = [];
  let cur: P | undefined;
  for (const level of levels) {
    const left = [...level];
    while (left.length > 0) {
      let k = 0;
      if (cur) {
        const c = cur;
        let best = Infinity;
        left.forEach((p, i) => {
          const d = Math.min(...p.map((v) => dist(v, c)));
          if (d < best) {
            best = d;
            k = i;
          }
        });
      }
      const p = left.splice(k, 1)[0];
      if (!p) break;
      const loop = cur ? rotateToNearest(p, cur) : p;
      out.push(loop);
      cur = loop[0];
    }
  }
  return out;
}

/**
 * 경사 진입: 경로를 따라 from → to 깊이까지 내려간 뒤, 그 점에서 경로 한 바퀴.
 * 경로가 짧거나 경사각이 0 이면 수직으로 내려간다.
 */
function enter(w: GcodeWriter, loop: Polygon, from: number, to: number, op: PocketOp): P | undefined {
  const L = perimeter(loop);
  if (op.rampDeg <= 0 || L < MIN_RAMP_PERIMETER) {
    w.block('G01', Z(-to), w.feed(op.plungeFeed));
    return cutLoop(w, loop, 0, op.feed);
  }
  const rampLen = (to - from) / Math.tan(Math.min(op.rampDeg, 45) * DEG);
  let walked = 0;
  let i = 0;
  const n = loop.length;
  for (;;) {
    const a = loop[i % n];
    const b = loop[(i + 1) % n];
    if (!a || !b) return undefined;
    const d = dist(a, b);
    if (walked + d >= rampLen) {
      const t = d > 0 ? (rampLen - walked) / d : 0;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      w.block('G01', X(p.x), Y(p.y), Z(-to), w.feed(op.plungeFeed));
      // 그 점에서 한 바퀴: 다음 꼭짓점부터 돌아와 그 점까지
      const k = (i + 1) % n;
      const around = [...loop.slice(k), ...loop.slice(0, k)];
      for (const v of around) w.block('G01', X(v.x), Y(v.y), w.feed(op.feed));
      w.block('G01', X(p.x), Y(p.y));
      return p;
    }
    walked += d;
    w.block('G01', X(b.x), Y(b.y), Z(-(from + ((to - from) * walked) / rampLen)), w.feed(op.plungeFeed));
    i++;
  }
}

/** 경로 한 바퀴 (시작 꼭짓점 k 에서 돌아와 닫음). 끝 위치를 돌려준다 */
function cutLoop(w: GcodeWriter, loop: Polygon, k: number, feed: number): P | undefined {
  const n = loop.length;
  for (let i = 1; i <= n; i++) {
    const v = loop[(k + i) % n];
    if (v) w.block('G01', X(v.x), Y(v.y), w.feed(feed));
  }
  return loop[k];
}

// ───────────── 면삭 ─────────────

export function planFace(op: FaceOp, entities: Entity[], tool: ToolDef, stock: { min: P; max: P } | undefined, report: Report): Plan | undefined {
  let box = stock;
  if (entities.some((e) => e.kind !== 'point')) {
    const chains = closedChains(op.name, entities, report);
    if (!chains) return undefined;
    const pts = chains.flatMap(chainPolygon);
    box = {
      min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) },
      max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) },
    };
  }
  if (!box || box.max.x - box.min.x <= 0 || box.max.y - box.min.y <= 0) {
    report(CamCode.NoFaceArea, { op: op.name });
    return undefined;
  }
  const r = tool.diameter / 2;
  let pct = op.stepoverPct;
  if (pct > MAX_STEPOVER_PCT) {
    report(CamCode.StepoverLarge, { op: op.name, pct });
    pct = MAX_STEPOVER_PCT;
  }
  const step = (Math.max(MIN_STEPOVER_PCT, pct) / 100) * tool.diameter;
  const ov = r * FACE_OVERHANG;
  const y0 = box.min.y + r - ov;
  const y1 = box.max.y - r + ov;
  const rows: number[] = [];
  if (y1 <= y0) rows.push((box.min.y + box.max.y) / 2);
  else {
    const n = Math.ceil((y1 - y0) / step - 1e-9);
    for (let i = 0; i <= n; i++) rows.push(y0 + ((y1 - y0) * i) / n);
  }
  const xa = box.min.x - r - FACE_RUNOUT_MM;
  const xb = box.max.x + r + FACE_RUNOUT_MM;
  const start = { x: xa, y: rows[0] ?? y0 };

  return {
    start,
    depth: op.depth,
    emit: (w, job) => {
      depthLevels(op.depth, op.stepDown).forEach((z, li) => {
        if (li > 0) {
          w.block('G00', Z(job.clearance));
          w.block('G00', X(start.x), Y(start.y));
        }
        w.block('G00', Z(job.clearance));
        // 소재 밖에서 내려간다
        w.block('G01', Z(-z), w.feed(op.feed));
        rows.forEach((y, i) => {
          if (i > 0) w.block('G01', Y(y));
          w.block('G01', X(i % 2 === 0 ? xb : xa));
        });
      });
      w.block('G00', Z(job.clearance));
    },
  };
}

// ───────────── 모따기 ─────────────

export function planChamfer(op: ChamferOp, entities: Entity[], tool: ToolDef, report: Report): Plan | undefined {
  if (tool.kind !== 'chamfer') {
    report(CamCode.NotChamferTool, { op: op.name, tool: op.tool });
    return undefined;
  }
  const chains = closedChains(op.name, entities, report);
  if (!chains) return undefined;
  const tanA = Math.tan(((tool.pointAngleDeg ?? DEFAULT_CHAMFER_ANGLE_DEG) / 2) * DEG);
  const tipR = Math.min((tool.tipDiameter ?? 0) / 2, tool.diameter / 2);
  const R = tool.diameter / 2;
  const clear = Math.max(0, op.tipClearance);
  // 공구 끝 깊이, 벽에서 공구 중심까지
  const zc = op.width / tanA + clear;
  const offset = tipR + clear * tanA;
  const maxWidth = R - offset;
  if (op.width <= 0 || op.width > maxWidth + 1e-9) {
    report(CamCode.ChamferTooWide, { op: op.name, width: op.width, tool: op.tool, max: Math.round(Math.max(0, maxWidth) * 1000) / 1000 });
    return undefined;
  }
  const outside = op.side === 'outside';
  const loops: { path: Polygon; lead: P }[] = [];
  for (const c of chains) {
    const res = offsetRegion(region([chainPolygon(c)]), outside ? offset : -offset).filter((p) => polygonArea(p) > 0);
    for (const p of res) {
      // 하향 절삭: 바깥은 시계 방향, 안쪽은 반시계 방향. 가장 긴 변의 가운데에서 시작
      const path = startAtLongestEdge(outside ? [...p].reverse() : p);
      const a = path[0];
      const b = path[1];
      if (!a || !b) continue;
      const d = dist(a, b) || 1;
      // 진행 방향 왼쪽 = 벽에서 먼 쪽
      const nrm = { x: -(b.y - a.y) / d, y: (b.x - a.x) / d };
      let lead = add(a, nrm, Math.max(0, op.lead));
      if (!outside && !insideRegion(lead, [p])) lead = a;
      loops.push({ path, lead });
    }
  }
  if (loops.length === 0) {
    report(CamCode.ToolTooBig, { op: op.name, tool: op.tool, diameter: tool.diameter });
    return undefined;
  }
  const start = loops[0]?.lead ?? { x: 0, y: 0 };
  return {
    start,
    depth: zc,
    emit: (w, job) => {
      loops.forEach(({ path, lead }, i) => {
        if (i > 0) {
          w.block('G00', Z(job.clearance));
          w.block('G00', X(lead.x), Y(lead.y));
        }
        w.block('G00', Z(job.clearance));
        w.block('G01', Z(-zc), w.feed(op.plungeFeed));
        const s = path[0];
        if (!s) return;
        w.block('G01', X(s.x), Y(s.y), w.feed(op.feed));
        cutLoop(w, path, 0, op.feed);
        w.block('G01', X(lead.x), Y(lead.y));
      });
      w.block('G00', Z(job.clearance));
    },
  };
}

/** 가장 긴 변의 가운데 점을 넣고 그 점부터 시작하게 돌린다 (모서리에서 들어가지 않게) */
function startAtLongestEdge(p: Polygon): Polygon {
  let k = 0;
  let best = -1;
  p.forEach((v, i) => {
    const u = p[(i + 1) % p.length];
    if (u && dist(v, u) > best) {
      best = dist(v, u);
      k = i;
    }
  });
  const a = p[k];
  const b = p[(k + 1) % p.length];
  if (!a || !b) return p;
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return [m, ...p.slice(k + 1), ...p.slice(0, k + 1)];
}
