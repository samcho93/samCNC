/**
 * 공구 반경 보정(G41/G42) 후처리. XY 평면, 기계 좌표에서 계산한다 (작업 좌표계는 평행 이동이라 결과가 같다).
 *
 * 단순화한 모델 (docs/LIMITATIONS.md):
 * - 시작/취소는 "A형"처럼 다음(이전) 이동 방향에 수직인 보정 벡터로 들어가고 나온다.
 * - 안쪽 모서리: 보정 경로끼리의 교점까지 자른다.
 * - 바깥 모서리: 직선-직선이고 각이 90° 이상이면 교점까지 연장, 그 밖에는 모서리를 돌아가는 직선 3개를 넣는다.
 * - 짧은 이동이 여러 개 이어질 때의 파고듦 검사(미리 읽기)는 하지 않는다.
 */

import { LENGTH_EPSILON } from '../constants';
import { InterpCode } from '../messages';
import type { InterpCodeValue, MessageParams } from '../messages';
import type { SourceRef } from './types';

/** 진단을 남길 곳 (머시닝센터 Emitter, 선반 Emitter 모두) */
export interface CompReporter {
  source: SourceRef;
  report(code: InterpCodeValue, params?: MessageParams): void;
}
import { vec } from './geom';
import type { LinearMove, Motion, RapidMove, TimelineItem } from './types';
import { isMotion } from './types';

interface P {
  x: number;
  y: number;
}

const p2 = (x: number, y: number): P => ({ x, y });
const minus = (a: P, b: P): P => p2(a.x - b.x, a.y - b.y);
const plus = (a: P, b: P): P => p2(a.x + b.x, a.y + b.y);
const times = (a: P, k: number): P => p2(a.x * k, a.y * k);
const dot = (a: P, b: P): number => a.x * b.x + a.y * b.y;
const cross = (a: P, b: P): number => a.x * b.y - a.y * b.x;
const len = (a: P): number => Math.hypot(a.x, a.y);
const norm = (a: P): P => {
  const l = len(a);
  return l < LENGTH_EPSILON ? p2(0, 0) : p2(a.x / l, a.y / l);
};
const leftOf = (t: P): P => p2(-t.y, t.x);
const xy = (v: { x: number; y: number }): P => p2(v.x, v.y);

/** 보정 경로의 기하 요소: 무한 직선 또는 원 */
type Geo = { kind: 'line'; p: P; t: P } | { kind: 'circle'; c: P; r: number };

interface Ent {
  m: Motion;
  phase: 'start' | 'active' | 'cancel';
  /** 보정 방향: 왼쪽 +1, 오른쪽 -1 */
  s: number;
  r: number;
  tStart: P;
  tEnd: P;
  /** 보정된 시작/끝 (모서리 처리로 바뀐다) */
  os: P;
  oe: P;
}

function tangents(m: Motion): { tStart: P; tEnd: P } {
  if (m.kind !== 'arc') {
    const t = norm(minus(xy(m.end), xy(m.start)));
    return { tStart: t, tEnd: t };
  }
  const c = xy(m.center);
  const tan = (p: P): P => {
    const u = norm(minus(p, c));
    return m.clockwise ? p2(u.y, -u.x) : p2(-u.y, u.x);
  };
  return { tStart: tan(xy(m.start)), tEnd: tan(xy(m.end)) };
}

function isInPlane(m: Motion): boolean {
  return m.kind === 'arc' || len(minus(xy(m.end), xy(m.start))) > LENGTH_EPSILON;
}

function geoOf(e: Ent): Geo {
  if (e.m.kind === 'arc') {
    const c = xy(e.m.center);
    return { kind: 'circle', c, r: len(minus(e.os, c)) };
  }
  return { kind: 'line', p: e.os, t: e.tStart };
}

/** 두 기하 요소의 교점들 */
function intersect(g1: Geo, g2: Geo): P[] {
  if (g1.kind === 'line' && g2.kind === 'line') {
    const den = cross(g1.t, g2.t);
    if (Math.abs(den) < LENGTH_EPSILON) return [];
    const k = cross(minus(g2.p, g1.p), g2.t) / den;
    return [plus(g1.p, times(g1.t, k))];
  }
  if (g1.kind === 'circle' && g2.kind === 'circle') {
    const d = len(minus(g2.c, g1.c));
    if (d < LENGTH_EPSILON || d > g1.r + g2.r + LENGTH_EPSILON || d < Math.abs(g1.r - g2.r) - LENGTH_EPSILON) return [];
    const a = (g1.r * g1.r - g2.r * g2.r + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, g1.r * g1.r - a * a));
    const u = norm(minus(g2.c, g1.c));
    const base = plus(g1.c, times(u, a));
    return [plus(base, times(leftOf(u), h)), minus(base, times(leftOf(u), h))];
  }
  const line = g1.kind === 'line' ? g1 : (g2 as Extract<Geo, { kind: 'line' }>);
  const circ = g1.kind === 'circle' ? g1 : (g2 as Extract<Geo, { kind: 'circle' }>);
  const f = minus(line.p, circ.c);
  const b = dot(f, line.t);
  const disc = b * b - (dot(f, f) - circ.r * circ.r);
  if (disc < -LENGTH_EPSILON) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  return [plus(line.p, times(line.t, -b + sq)), plus(line.p, times(line.t, -b - sq))];
}

function nearest(points: P[], to: P): P | undefined {
  let best: P | undefined;
  for (const q of points) if (!best || len(minus(q, to)) < len(minus(best, to))) best = q;
  return best;
}

/** 타임라인의 보정 구간을 보정 경로로 바꾼 새 타임라인을 돌려준다. */
export function applyCutterComp(timeline: TimelineItem[], em: CompReporter): TimelineItem[] {
  const motions = timeline.filter(isMotion);
  if (!motions.some((m) => m.comp)) return timeline;

  const inserted = new Map<Motion, Motion[]>();
  const report = (m: Motion, radius: number): void => {
    em.source = m.source;
    em.report(InterpCode.CompInterference, { radius });
  };

  // 보정 구간마다 처리
  let i = 0;
  while (i < motions.length) {
    const first = motions[i];
    if (!first?.comp || first.comp.phase !== 'start') {
      i++;
      continue;
    }
    const run: Motion[] = [];
    while (i < motions.length) {
      const m = motions[i];
      if (!m?.comp) break;
      run.push(m);
      i++;
      if (m.comp.phase === 'cancel') break;
    }
    processRun(run, inserted, report);
  }

  const out: TimelineItem[] = [];
  for (const item of timeline) {
    out.push(item);
    if (isMotion(item)) out.push(...(inserted.get(item) ?? []));
  }
  fixContinuity(out);
  return out;
}

function processRun(run: Motion[], inserted: Map<Motion, Motion[]>, report: (m: Motion, r: number) => void): void {
  const ents: Ent[] = [];
  for (const m of run) {
    if (!m.comp || !isInPlane(m)) continue;
    const { tStart, tEnd } = tangents(m);
    const s = m.comp.side === 'left' ? 1 : -1;
    const r = m.comp.radius;
    ents.push({
      m,
      phase: m.comp.phase,
      s,
      r,
      tStart,
      tEnd,
      os: plus(xy(m.start), times(leftOf(tStart), s * r)),
      oe: plus(xy(m.end), times(leftOf(tEnd), s * r)),
    });
  }

  // 안쪽 원호의 보정 반경이 0 이하이면 파고듦
  for (const e of ents) {
    if (e.m.kind === 'arc' && e.phase === 'active') {
      const c = xy(e.m.center);
      const origR = len(minus(xy(e.m.start), c));
      const towardCenter = dot(minus(e.os, xy(e.m.start)), minus(c, xy(e.m.start))) > 0;
      if (towardCenter && e.r >= origR - LENGTH_EPSILON) report(e.m, e.r);
    }
  }

  for (let k = 0; k < ents.length; k++) {
    const e = ents[k];
    if (!e) continue;
    const prev = ents[k - 1];
    const next = ents[k + 1];
    if (e.phase === 'start') {
      e.os = xy(e.m.start);
      e.oe = next ? plus(xy(e.m.end), times(leftOf(next.tStart), next.s * next.r)) : e.oe;
    } else if (e.phase === 'cancel') {
      e.os = prev ? prev.oe : xy(e.m.start);
      e.oe = xy(e.m.end);
    } else if (prev && prev.phase === 'active') {
      corner(prev, e, inserted, report);
    }
  }

  for (const e of ents) {
    e.m.start = vec(e.os.x, e.os.y, e.m.start.z);
    e.m.end = vec(e.oe.x, e.oe.y, e.m.end.z);
  }
}

function corner(a: Ent, b: Ent, inserted: Map<Motion, Motion[]>, report: (m: Motion, r: number) => void): void {
  if (len(minus(a.oe, b.os)) < LENGTH_EPSILON) return;
  const p = xy(a.m.end);
  const turn = cross(a.tEnd, b.tStart);
  const inside = a.s * turn > LENGTH_EPSILON;
  const bothLines = a.m.kind !== 'arc' && b.m.kind !== 'arc';

  if (inside) {
    const x = nearest(intersect(geoOf(a), geoOf(b)), p);
    if (!x) {
      report(b.m, b.r);
      return;
    }
    // 직선이 뒤집힐 만큼 잘리면 파고듦
    if (a.m.kind !== 'arc' && dot(minus(x, a.os), a.tEnd) < -LENGTH_EPSILON) report(a.m, a.r);
    if (b.m.kind !== 'arc' && dot(minus(b.oe, x), b.tStart) < -LENGTH_EPSILON) report(b.m, b.r);
    a.oe = x;
    b.os = x;
    return;
  }

  if (bothLines && dot(a.tEnd, b.tStart) >= 0) {
    const x = nearest(intersect(geoOf(a), geoOf(b)), p);
    if (x) {
      a.oe = x;
      b.os = x;
      return;
    }
  }

  // 모서리를 돌아가는 직선 3개
  const q1 = plus(a.oe, times(a.tEnd, a.r));
  const q2 = minus(b.os, times(b.tStart, b.r));
  const z = a.m.end.z;
  const extra: Motion[] = [];
  let from = a.oe;
  for (const to of [q1, q2, b.os]) {
    if (len(minus(to, from)) > LENGTH_EPSILON) extra.push(cornerMove(a.m, from, to, z));
    from = to;
  }
  inserted.set(a.m, [...(inserted.get(a.m) ?? []), ...extra]);
}

function cornerMove(model: Motion, from: P, to: P, z: number): Motion {
  const move: RapidMove | LinearMove = {
    kind: model.kind === 'rapid' ? 'rapid' : 'linear',
    source: model.source,
    start: vec(from.x, from.y, z),
    end: vec(to.x, to.y, z),
    programEnd: { ...model.programEnd },
    feed: model.feed,
    ctx: model.ctx,
    timeSec: 0,
  };
  if (model.comp) move.comp = { ...model.comp, phase: 'active' };
  return move;
}

/** 각 이동의 시작점을 직전 이동의 끝점과 맞춘다. 평면 이동이 없는 이동(Z만)은 XY 를 따라간다. */
function fixContinuity(items: TimelineItem[]): void {
  let prev: Motion | undefined;
  for (const item of items) {
    if (!isMotion(item)) continue;
    if (prev && item.comp) {
      const planar = item.kind === 'arc' || len(minus(xy(item.end), xy(item.start))) > LENGTH_EPSILON;
      const wasAt = xy(item.start);
      item.start = vec(prev.end.x, prev.end.y, item.start.z);
      if (!planar && len(minus(wasAt, xy(item.end))) < LENGTH_EPSILON) {
        item.end = vec(prev.end.x, prev.end.y, item.end.z);
      }
    }
    prev = item;
  }
}
