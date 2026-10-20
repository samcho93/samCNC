/**
 * 3축 머시닝센터 소재 절삭 시뮬레이터.
 *
 * 공구 끝 = 기계 좌표(게이지 라인) − **실제 공구 길이**(공구 목록). 공구 길이 보정값 H 가 실제 길이와 다르면
 * 그만큼 과삭/미삭이 생긴다 — 학생이 보정 입력 실수를 눈으로 확인하게 하기 위함이다.
 */

import { polylineUpTo, tessellateMotion } from '../../interp/tessellate';
import type { MachineSetup, Motion, WorkOffsetName } from '../../interp/types';
import type { Vec3 } from '../../types';
import type { Collision, CollisionKind } from '../collision/types';
import { cutPolyline, type ContactPoint, type CutTool } from './cutter';
import { createHeightMap, unionRect, type DirtyRect, type HeightMap } from './heightmap';
import { holderOf, toolProfile, type ToolDef, type ToolTable } from './tool';

/** 기본 격자 해상도 [mm] (CLAUDE.md 8장) */
export const DEFAULT_CELL_SIZE_MM = 0.25;

/** 이보다 적게 깎이면 접촉으로 보지 않는다 [mm³] */
const CONTACT_VOLUME_EPSILON = 1e-3;

export interface SimSetup {
  /** 직육면체 소재, 기준점(stockOrigin 또는 작업 좌표계 원점) 기준 [mm] */
  stock: { min: Vec3; max: Vec3 };
  /** stockOrigin 이 없을 때 소재 기준으로 쓰는 작업 좌표계 */
  stockWorkOffset: WorkOffsetName;
  /**
   * 소재 기준점의 기계 좌표 (테이블에 고정된 실제 위치). 있으면 작업 좌표계 값과 무관하다.
   * 가상 컨트롤러에서 학생이 G54 를 바꿔도 소재는 움직이지 않아야 하므로 이 값을 쓴다.
   */
  stockOrigin?: Vec3;
  tools: ToolTable;
  cellSize: number;
}

/** 소재에 닿은 이동 (충돌 검사·채점 자료) */
export interface MotionContact {
  motionIndex: number;
  blockIndex: number;
  line: number;
  removed: number;
  /** 급속 이동 중 절삭 (충돌) */
  rapid: boolean;
  /** 주축 정지 상태에서 절삭 */
  spindleOff: boolean;
  tool: number;
}

export interface SimSummary {
  cellSize: number;
  stockVolume: number;
  removedVolume: number;
  contacts: MotionContact[];
  /** 공구 목록에 없는 공구 번호 (그 이동은 깎지 않음) */
  missingTools: number[];
  /** 공구 번호 → 그 공구를 처음 쓴 이동 (missingTools 진단 위치) */
  missingToolMotions: Record<number, number>;
  /** 소재 충돌 (급속·생크·홀더·주축 정지). 이동 순서 */
  collisions: Collision[];
}

export interface SimCursor {
  index: number;
  fraction: number;
}

export class MillSimulator {
  readonly map: HeightMap;
  private cursor: SimCursor = { index: 0, fraction: 0 };
  private readonly polylines = new Map<number, Vec3[]>();
  private readonly cutTools = new Map<number, CutTool>();
  private readonly contacts = new Map<number, MotionContact>();
  private readonly missingTools = new Map<number, number>();
  /** 이동마다 종류별 첫 충돌 */
  private readonly collisions = new Map<string, Collision>();
  private removedVolume = 0;

  private readonly motions: Motion[];

  constructor(
    motions: readonly Motion[],
    machine: MachineSetup,
    private readonly sim: SimSetup,
  ) {
    this.motions = [...motions];
    const w = sim.stockOrigin ?? machine.workOffsets[sim.stockWorkOffset];
    this.map = createHeightMap(
      {
        min: { x: w.x + sim.stock.min.x, y: w.y + sim.stock.min.y, z: w.z + sim.stock.min.z },
        max: { x: w.x + sim.stock.max.x, y: w.y + sim.stock.max.y, z: w.z + sim.stock.max.z },
      },
      sim.cellSize,
    );
  }

  get position(): SimCursor {
    return { ...this.cursor };
  }

  /** 현재 위치에서 (index, fraction) 까지 깎는다. 뒤로 가는 요청은 무시한다 (되감기는 새 시뮬레이터). */
  cutTo(index: number, fraction: number): DirtyRect | undefined {
    const end = Math.min(index, this.motions.length);
    let dirty: DirtyRect | undefined;
    let { index: i } = this.cursor;
    if (end < i || (end === i && fraction <= this.cursor.fraction)) return undefined;

    for (; i <= end && i < this.motions.length; i++) {
      const f = i === end ? fraction : 1;
      if (f <= 0) continue;
      dirty = unionRect(dirty, this.cutMotion(i, f));
    }
    this.cursor = end >= this.motions.length ? { index: this.motions.length, fraction: 0 } : { index: end, fraction };
    if (this.cursor.fraction >= 1) this.cursor = { index: end + 1, fraction: 0 };
    return dirty;
  }

  /** 이동을 뒤에 덧붙인다 (가상 컨트롤러가 실행하는 이동을 실시간으로) */
  append(motions: readonly Motion[]): void {
    this.motions.push(...motions);
  }

  get motionCount(): number {
    return this.motions.length;
  }

  /** 깎지 않고 이동 index 의 시작으로 건너뛴다 (리셋으로 중단된 이동의 나머지를 버릴 때) */
  skipTo(index: number): void {
    if (index > this.cursor.index) this.cursor = { index: Math.min(index, this.motions.length), fraction: 0 };
  }

  runToEnd(): DirtyRect | undefined {
    return this.cutTo(this.motions.length, 0);
  }

  summary(): SimSummary {
    const m = this.map;
    return {
      cellSize: m.cell,
      stockVolume: m.nx * m.ny * m.cell * m.cell * (m.top - m.bottom),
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

  /** 이동 i 의 처음부터 비율 f 까지 깎는다 (이미 깎인 부분을 다시 지나도 결과는 같다) */
  private cutMotion(i: number, f: number): DirtyRect | undefined {
    const m = this.motions[i];
    if (!m) return undefined;
    const tool = this.toolFor(m, i);
    if (!tool) return undefined;
    let pts = this.polylines.get(i);
    if (!pts) {
      pts = tessellateMotion(m, tool.def.length);
      this.polylines.set(i, pts);
    }
    const partial = f < 1;
    const path = partial ? polylineUpTo(pts, f) : pts;
    const r = cutPolyline(this.map, path, tool.cut);
    // 부분 경로 기준 비율 → 이동 전체 기준 비율
    const scale = partial ? f : 1;

    if (r.shankHit) this.recordCollision('shank', i, m, r.shankHit, scale);
    if (r.holderHit) this.recordCollision('holder', i, m, r.holderHit, scale);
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
        if (m.kind === 'rapid') this.recordCollision('rapid', i, m, r.firstRemoval, scale);
        else if (m.ctx.spindleDir === 'off') this.recordCollision('spindleOff', i, m, r.firstRemoval, scale);
      }
    }
    return r.dirty;
  }

  private recordCollision(kind: CollisionKind, i: number, m: Motion, at: ContactPoint, scale: number): void {
    const key = `${i}:${kind}`;
    if (this.collisions.has(key)) return;
    // 바로 앞 이동에서 이어지는 같은 생크·홀더 접촉(예: 부딪힌 뒤 빠져나오는 이동)은 같은 사고로 본다
    if ((kind === 'shank' || kind === 'holder') && this.collisions.has(`${i - 1}:${kind}`)) return;
    const c: Collision = {
      kind,
      motionIndex: i,
      blockIndex: m.source.blockIndex,
      line: m.source.line,
      fraction: at.fraction * scale,
      point: at.point,
      tool: m.ctx.tool,
    };
    if (m.source.blockNumber !== undefined) c.blockNumber = m.source.blockNumber;
    if (kind === 'rapid') c.descending = m.end.z < m.start.z - 1e-9;
    this.collisions.set(key, c);
  }

  private toolFor(m: Motion, motionIndex: number): { def: ToolDef; cut: CutTool } | undefined {
    const n = m.ctx.tool;
    const def = this.sim.tools[n];
    if (!def) {
      if (n !== 0 && !this.missingTools.has(n)) this.missingTools.set(n, motionIndex);
      return undefined;
    }
    let cut = this.cutTools.get(n);
    if (!cut) {
      cut = {
        radius: def.diameter / 2,
        profile: toolProfile(def),
        fluteLength: Math.min(def.fluteLength, def.length),
        length: def.length,
        holderRadius: holderOf(def).diameter / 2,
      };
      this.cutTools.set(n, cut);
    }
    return { def, cut };
  }
}
