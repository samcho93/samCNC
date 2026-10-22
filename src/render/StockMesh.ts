/**
 * 높이맵 소재 메시. 격자 중심마다 정점 하나 (윗면) + 둘레 옆면 + 바닥면.
 * 깎인 영역만 부분 갱신한다 (매 프레임 전체 재계산 금지).
 */

import * as THREE from 'three';
import type { DrawingSource } from '../core/drawing/types';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { TapHole } from '../core/sim/mill/taps';
import type { GridInfo } from '../core/sim/protocol';
import { THEME } from './theme';

/** 이보다 낮아지면 "깎인 면"으로 색칠 [mm] */
const CUT_COLOR_EPSILON_MM = 1e-3;

/** 소재 겉면·깎인 면 색 */
export interface StockColors {
  stock: number;
  cut: number;
}

/** 옆면은 윗면보다 조금 어둡게 */
const SIDE_SHADE = 0.82;

/**
 * 소재 재질: 금속 가공면처럼 조금 거친 PBR. 화면의 실내 환경광(RoomEnvironment)은 천장 조명이 아주 밝아
 * 그대로 받으면 윗면이 하얗게 떠서 깎인 모양이 보이지 않는다 → 환경광을 조금만 받는다.
 */
const STOCK_ENV_INTENSITY = 0.18;

/** 미터 나사 암나사 산 높이 (≈ 0.541 × 피치) */
const THREAD_DEPTH_PER_PITCH = 0.541;
/** 나사산 면 분할: 둘레, 피치마다 */
const THREAD_SEGMENTS = 40;
const THREAD_ROWS_PER_PITCH = 6;
/** 탭 구멍 윗면을 찾을 때 테두리 바깥으로 더 보는 칸 수 */
const RIM_CELLS = 2;
export function stockMaterial(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.18, ...p });
  // 장면 환경광은 재질 세기를 무시하므로, 보기 화면이 이 값으로 환경 맵을 직접 단다 (PathViewer.add)
  m.userData.envIntensity = STOCK_ENV_INTENSITY;
  return m;
}

export class StockMesh {
  readonly object = new THREE.Group();
  private readonly heights: Float32Array;
  private readonly top: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly skirt: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly uncut: THREE.Color;
  private readonly cut: THREE.Color;
  /** 나사산을 그린 탭 구멍 (도면에 쓴다) */
  private readonly taps: TapHole[] = [];
  private readonly side: THREE.Color;

  /** @param colors 소재 겉면·깎인 면 색 (소재 종류별, 없으면 기본 색) */
  constructor(
    private readonly grid: GridInfo,
    heights: Float32Array,
    colors: StockColors = { stock: THEME.stock, cut: THEME.stockCut },
  ) {
    this.uncut = new THREE.Color(colors.stock);
    this.cut = new THREE.Color(colors.cut);
    this.side = new THREE.Color(colors.stock).multiplyScalar(SIDE_SHADE);
    this.heights = heights;
    this.top = this.buildTop();
    this.skirt = this.buildSkirt();
    this.object.add(this.top, this.skirt, this.buildBottom());
  }

  /** 워커가 보낸 변경 영역을 반영한다 */
  applyPatch(rect: DirtyRect, data: Float32Array): void {
    const { nx } = this.grid;
    const w = rect.i1 - rect.i0 + 1;
    for (let j = rect.j0; j <= rect.j1; j++) {
      this.heights.set(data.subarray((j - rect.j0) * w, (j - rect.j0 + 1) * w), j * nx + rect.i0);
    }
    this.updateTop(rect);
    this.updateSkirt();
  }

  /**
   * 탭 구멍의 나사산 면을 덧그린다 (높이맵은 나사산을 나타낼 수 없어 구멍 벽이 계단처럼 보인다).
   * 구멍 둘레 윗면부터 탭 끝 조금 위까지, 호칭 지름(골)과 안지름(산) 사이를 오가는 나선 면.
   */
  addTapThread(hole: TapHole): void {
    this.taps.push(hole);
    const R = hole.diameter / 2;
    // 구멍 안은 이미 깎였으므로 테두리 조금 바깥의 윗면을 본다
    const top = this.maxHeightUnder(hole.x, hole.y, R + RIM_CELLS * this.grid.cell);
    if (top === undefined) return;
    const depth = THREAD_DEPTH_PER_PITCH * hole.pitch;
    const end = hole.bottom + depth;
    if (top - end <= hole.pitch) return;
    const material = stockMaterial({ color: this.cut, side: THREE.DoubleSide });
    // 보기 화면이 붙여 준 환경 맵을 그대로 쓴다 (나중에 더하는 물체라 PathViewer.add 를 거치지 않는다)
    const ref = this.top.material;
    material.envMap = ref.envMap;
    material.envMapIntensity = ref.envMapIntensity;
    const mesh = new THREE.Mesh(tapThreadGeometry(R, depth, hole.pitch, top, end), material);
    mesh.position.set(hole.x, hole.y, 0);
    mesh.userData.tapThread = true;
    this.object.add(mesh);
  }

  /** 지금 깎인 모양 (도면 만들기) */
  drawingSource(): DrawingSource {
    return { kind: 'mill', grid: { ...this.grid }, heights: this.heights.slice(), taps: this.taps.map((t) => ({ ...t })) };
  }

  /** (x, y) 중심 반경 radius 안 소재의 가장 높은 윗면 Z. 소재 밖이면 undefined */
  maxHeightUnder(x: number, y: number, radius: number): number | undefined {
    const { originX, originY, cell, nx, ny } = this.grid;
    const i0 = Math.max(0, Math.floor((x - radius - originX) / cell));
    const i1 = Math.min(nx - 1, Math.floor((x + radius - originX) / cell));
    const j0 = Math.max(0, Math.floor((y - radius - originY) / cell));
    const j1 = Math.min(ny - 1, Math.floor((y + radius - originY) / cell));
    let best: number | undefined;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (Math.hypot(this.x(i) - x, this.y(j) - y) > radius) continue;
        const v = this.heights[j * nx + i];
        if (v !== undefined && (best === undefined || v > best)) best = v;
      }
    }
    return best;
  }

  dispose(): void {
    for (const child of this.object.children) {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }

  private x(i: number): number {
    return this.grid.originX + (i + 0.5) * this.grid.cell;
  }

  private y(j: number): number {
    return this.grid.originY + (j + 0.5) * this.grid.cell;
  }

  private h(i: number, j: number): number {
    const { nx, ny } = this.grid;
    const ci = Math.min(nx - 1, Math.max(0, i));
    const cj = Math.min(ny - 1, Math.max(0, j));
    return this.heights[cj * nx + ci] ?? this.grid.bottom;
  }

  private buildTop(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
    const { nx, ny } = this.grid;
    const n = nx * ny;
    const pos = new Float32Array(n * 3);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = (j * nx + i) * 3;
        pos[k] = this.x(i);
        pos[k + 1] = this.y(j);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));

    const quads = Math.max(0, nx - 1) * Math.max(0, ny - 1);
    const index = n > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
    let q = 0;
    for (let j = 0; j + 1 < ny; j++) {
      for (let i = 0; i + 1 < nx; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        index.set([a, b, d, a, d, c], q);
        q += 6;
      }
    }
    geom.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.Mesh(geom, stockMaterial({ vertexColors: true }));
    this.writeTop(mesh.geometry, { i0: 0, j0: 0, i1: nx - 1, j1: ny - 1 });
    geom.computeBoundingSphere();
    return mesh;
  }

  private updateTop(rect: DirtyRect): void {
    const geom = this.top.geometry;
    // 법선은 이웃 격자에 따라 바뀌므로 한 칸 넓혀 갱신
    const r = {
      i0: Math.max(0, rect.i0 - 1),
      j0: Math.max(0, rect.j0 - 1),
      i1: Math.min(this.grid.nx - 1, rect.i1 + 1),
      j1: Math.min(this.grid.ny - 1, rect.j1 + 1),
    };
    this.writeTop(geom, r);
    const start = r.j0 * this.grid.nx * 3;
    const count = (r.j1 - r.j0 + 1) * this.grid.nx * 3;
    for (const name of ['position', 'normal', 'color'] as const) {
      const attr = geom.getAttribute(name) as THREE.BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(start, count);
      attr.needsUpdate = true;
    }
  }

  private writeTop(geom: THREE.BufferGeometry, r: DirtyRect): void {
    const { nx, cell, top } = this.grid;
    const pos = (geom.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const nor = (geom.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    const col = (geom.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    for (let j = r.j0; j <= r.j1; j++) {
      for (let i = r.i0; i <= r.i1; i++) {
        const k = (j * nx + i) * 3;
        const z = this.h(i, j);
        pos[k + 2] = z;
        const gx = (this.h(i + 1, j) - this.h(i - 1, j)) / (2 * cell);
        const gy = (this.h(i, j + 1) - this.h(i, j - 1)) / (2 * cell);
        const len = Math.hypot(gx, gy, 1);
        nor[k] = -gx / len;
        nor[k + 1] = -gy / len;
        nor[k + 2] = 1 / len;
        const c = z < top - CUT_COLOR_EPSILON_MM ? this.cut : this.uncut;
        col[k] = c.r;
        col[k + 1] = c.g;
        col[k + 2] = c.b;
      }
    }
  }

  /** 둘레를 따라 윗면 높이 ~ 바닥을 잇는 옆면 */
  private perimeter(): [number, number][] {
    const { nx, ny } = this.grid;
    const pts: [number, number][] = [];
    for (let i = 0; i < nx; i++) pts.push([i, 0]);
    for (let j = 1; j < ny; j++) pts.push([nx - 1, j]);
    for (let i = nx - 2; i >= 0; i--) pts.push([i, ny - 1]);
    for (let j = ny - 2; j > 0; j--) pts.push([0, j]);
    return pts;
  }

  private buildSkirt(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
    const per = this.perimeter();
    const n = per.length;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    const index: number[] = [];
    for (let k = 0; k < n; k++) {
      const a = k * 2;
      const b = ((k + 1) % n) * 2;
      index.push(a, a + 1, b + 1, a, b + 1, b);
    }
    geom.setIndex(index);
    const mesh = new THREE.Mesh(geom, stockMaterial({ color: this.side, side: THREE.DoubleSide }));
    this.writeSkirt(geom);
    return mesh;
  }

  private writeSkirt(geom: THREE.BufferGeometry): void {
    const attr = geom.getAttribute('position') as THREE.BufferAttribute;
    const pos = attr.array as Float32Array;
    this.perimeter().forEach(([i, j], k) => {
      const x = this.x(i);
      const y = this.y(j);
      pos.set([x, y, this.h(i, j), x, y, this.grid.bottom], k * 6);
    });
    attr.needsUpdate = true;
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
  }

  private updateSkirt(): void {
    this.writeSkirt(this.skirt.geometry);
  }

  private buildBottom(): THREE.Mesh {
    const { nx, ny, cell, bottom } = this.grid;
    const w = (nx - 1) * cell;
    const h = (ny - 1) * cell;
    const geom = new THREE.PlaneGeometry(w, h);
    const mesh = new THREE.Mesh(geom, stockMaterial({ color: this.side, side: THREE.DoubleSide }));
    mesh.position.set(this.x(0) + w / 2, this.y(0) + h / 2, bottom);
    return mesh;
  }
}

/**
 * 암나사 면 (원점 중심, z = top → end). 반경 = R − depth × 삼각파(나선 위상):
 * 위상 0 이 골(R), 0.5 가 산(R − depth). 한 바퀴에 피치만큼 내려간다 (오른나사).
 */
function tapThreadGeometry(R: number, depth: number, pitch: number, top: number, end: number): THREE.BufferGeometry {
  const rows = Math.max(2, Math.ceil(((top - end) / pitch) * THREAD_ROWS_PER_PITCH));
  const ring = THREAD_SEGMENTS + 1;
  const pos = new Float32Array((rows + 1) * ring * 3);
  for (let j = 0; j <= rows; j++) {
    const z = top - ((top - end) * j) / rows;
    for (let s = 0; s <= THREAD_SEGMENTS; s++) {
      const th = (s / THREAD_SEGMENTS) * Math.PI * 2;
      const phase = (((top - z) / pitch + th / (Math.PI * 2)) % 1 + 1) % 1;
      const r = R - depth * (1 - Math.abs(2 * phase - 1));
      const o = (j * ring + s) * 3;
      pos[o] = r * Math.cos(th);
      pos[o + 1] = r * Math.sin(th);
      pos[o + 2] = z;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let s = 0; s < THREAD_SEGMENTS; s++) {
      const a = j * ring + s;
      const b = a + 1;
      const c = a + ring;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
