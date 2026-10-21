/**
 * 선반 소재 절삭 시뮬레이터. 머시닝센터 MillSimulator 와 같은 인터페이스 (워커·재생기·파이프라인 공용).
 *
 * 실제 공구 끝 (기계 좌표) = 기계 좌표(터렛 기준점) − 공구 목록의 실제 공구 벡터.
 * 소재 좌표 = 실제 공구 끝 − stockOrigin. 공구 보정값이 실제와 다르면 그만큼 과삭/미삭이 생긴다.
 */

import { polylineUpTo, tessellateMotion } from '../../interp/tessellate';
import type { Motion } from '../../interp/types';
import type { Collision, CollisionKind } from '../../sim/collision/types';
import { unionRect, type DirtyRect, type HeightMap } from '../../sim/mill/heightmap';
import type { MotionContact, SimCursor, SimSummary } from '../../sim/mill/simulator';
import type { Vec3 } from '../../types';
import { TIP_VECTORS, tipVector } from '../nose';
import type { LatheSimSetup, LatheToolDef } from '../types';
import { cutLathePolyline, type ChuckZone, type LatheCutTool } from './cutter';
import { createProfile } from './profile';

const CONTACT_VOLUME_EPSILON = 1e-3;

export class LatheSimulator {
  readonly map: HeightMap;
  private readonly motions: Motion[];
  private cursor: SimCursor = { index: 0, fraction: 0 };
  private readonly polylines = new Map<number, Vec3[]>();
  private readonly contacts = new Map<number, MotionContact>();
  private readonly collisions = new Map<string, Collision>();
  private readonly missingTools = new Map<number, number>();
  private readonly chuck: ChuckZone;
  private removedVolume = 0;

  constructor(
    motions: readonly Motion[],
    private readonly sim: LatheSimSetup,
  ) {
    this.motions = [...motions];
    this.map = createProfile(sim.stock, sim.cellSize);
    this.chuck = { face: -sim.stock.stickOut, radius: sim.stock.chuckDiameter / 2 };
  }

  get position(): SimCursor {
    return { ...this.cursor };
  }

  get motionCount(): number {
    return this.motions.length;
  }

  append(motions: readonly Motion[]): void {
    this.motions.push(...motions);
  }

  skipTo(index: number): void {
    if (index > this.cursor.index) this.cursor = { index: Math.min(index, this.motions.length), fraction: 0 };
  }

  cutTo(index: number, fraction: number): DirtyRect | undefined {
    const end = Math.min(index, this.motions.length);
    let { index: i } = this.cursor;
    if (end < i || (end === i && fraction <= this.cursor.fraction)) return undefined;
    let dirty: DirtyRect | undefined;
    for (; i <= end && i < this.motions.length; i++) {
      const f = i === end ? fraction : 1;
      if (f <= 0) continue;
      dirty = unionRect(dirty, this.cutMotion(i, f));
    }
    this.cursor = end >= this.motions.length ? { index: this.motions.length, fraction: 0 } : { index: end, fraction };
    if (this.cursor.fraction >= 1) this.cursor = { index: end + 1, fraction: 0 };
    return dirty;
  }

  runToEnd(): DirtyRect | undefined {
    return this.cutTo(this.motions.length, 0);
  }

  summary(): SimSummary {
    const p = this.map;
    const r = p.top;
    return {
      cellSize: p.cell,
      stockVolume: Math.PI * r * r * p.cell * p.nx,
      removedVolume: this.removedVolume,
      contacts: [...this.contacts.values()]
        .filter((c) => c.removed > CONTACT_VOLUME_EPSILON)
        .sort((a, b) => a.motionIndex - b.motionIndex)
        .map((c) => ({ ...c })),
      missingTools: [...this.missingTools.keys()].sort((a, b) => a - b),
      missingToolMotions: Object.fromEntries(this.missingTools),
      collisions: [...this.collisions.values()]
        .sort((a, b) => a.motionIndex - b.motionIndex || a.fraction - b.fraction)
        .map((c) => ({ ...c, point: { ...c.point } })),
    };
  }

  private cutMotion(i: number, f: number): DirtyRect | undefined {
    const m = this.motions[i];
    if (!m) return undefined;
    const def = this.sim.tools[m.ctx.tool];
    if (!def) {
      if (m.ctx.tool !== 0 && !this.missingTools.has(m.ctx.tool)) this.missingTools.set(m.ctx.tool, i);
      return undefined;
    }
    let pts = this.polylines.get(i);
    if (!pts) {
      // 기계 좌표 − 실제 공구 벡터 − 소재 기준점 = 소재 좌표의 실제 공구 끝
      const o = this.sim.stockOrigin;
      pts = tessellateMotion(m, { x: def.offsetX / 2 + o.x, y: 0, z: def.offsetZ + o.z });
      this.polylines.set(i, pts);
    }
    const partial = f < 1;
    const path = partial ? polylineUpTo(pts, f) : pts;
    const r = cutLathePolyline(this.map, path, cutToolOf(def), this.chuck, m.thread?.lead);
    const scale = partial ? f : 1;
    if (r.chuckHit) this.record('chuck', i, m, r.chuckHit, scale);
    if (r.removed > 0) {
      this.removedVolume += r.removed;
      const prev = this.contacts.get(i);
      if (prev) prev.removed += r.removed;
      else {
        this.contacts.set(i, {
          motionIndex: i,
          blockIndex: m.source.blockIndex,
          line: m.source.line,
          removed: r.removed,
          rapid: m.kind === 'rapid',
          spindleOff: m.ctx.spindleDir === 'off',
          tool: m.ctx.tool,
        });
      }
      if (r.firstRemoval) {
        if (m.kind === 'rapid') this.record('rapid', i, m, r.firstRemoval, scale);
        else if (m.ctx.spindleDir === 'off') this.record('spindleOff', i, m, r.firstRemoval, scale);
      }
    }
    return r.dirty;
  }

  private record(kind: CollisionKind, i: number, m: Motion, at: { fraction: number; point: Vec3 }, scale: number): void {
    const key = `${i}:${kind}`;
    if (this.collisions.has(key)) return;
    if (kind === 'chuck' && this.collisions.has(`${i - 1}:chuck`)) return;
    // 표시용 충돌 위치는 기계 좌표계의 공구 끝 (경로 화면과 같은 좌표)
    const o = this.sim.stockOrigin;
    const c: Collision = {
      kind,
      motionIndex: i,
      blockIndex: m.source.blockIndex,
      line: m.source.line,
      fraction: at.fraction * scale,
      point: { x: at.point.x + o.x, y: 0, z: at.point.z + o.z },
      tool: m.ctx.tool,
    };
    if (m.source.blockNumber !== undefined) c.blockNumber = m.source.blockNumber;
    // 선반의 "들어가는 급속" = 중심 쪽(−X)으로 가는 이동
    if (kind === 'rapid') c.descending = m.end.x < m.start.x - 1e-9;
    this.collisions.set(key, c);
  }
}

function cutToolOf(def: LatheToolDef): LatheCutTool {
  if (def.kind === 'drill') {
    const t: LatheCutTool = { kind: 'drill', radius: (def.diameter ?? 0) / 2 };
    if (def.pointAngleDeg !== undefined) t.pointAngleDeg = def.pointAngleDeg;
    return t;
  }
  if (def.kind === 'threading') {
    const half = ((def.threadAngleDeg ?? DEFAULT_THREAD_ANGLE_DEG) / 2) * (Math.PI / 180);
    return { kind: 'thread', halfAngleRad: half, halfWidth: THREAD_INSERT_HALF_WIDTH_MM };
  }
  const tv = tipVector(def.tip, def.noseRadius);
  if (def.kind === 'boring') return { kind: 'boring', noseRadius: def.noseRadius, tipToCenter: { r: tv.x, z: tv.z }, bodyLength: BORING_INSERT_BODY_MM };
  // 몸통은 인선 중심에서 가상 인선점 반대쪽으로 뻗는다 (가상 인선 3: +Z, 4: −Z)
  const [, kz] = TIP_VECTORS[def.tip] ?? [0, 0];
  const bodyZ = kz > 0 ? 1 : kz < 0 ? -1 : 0;
  const t: LatheCutTool = { kind: 'turning', noseRadius: def.noseRadius, tipToCenter: { r: tv.x, z: tv.z }, bodyZ };
  // 홈 바이트: 바닥 날이 폭만큼 (인선 중심부터 폭 − R)
  if (def.kind === 'grooving') t.bodyLength = Math.max(0, (def.width ?? 0) - def.noseRadius);
  if (def.endClearanceDeg) t.endClearanceRad = def.endClearanceDeg * (Math.PI / 180);
  return t;
}

const DEFAULT_THREAD_ANGLE_DEG = 60;
/** 보링 인서트 몸통 날 길이 [mm] */
const BORING_INSERT_BODY_MM = 4;
/** 나사 인서트의 절반 폭 [mm] (V 날이 닿을 수 있는 범위) */
const THREAD_INSERT_HALF_WIDTH_MM = 3;
