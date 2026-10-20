/**
 * 선반 소재 메시: 프로파일(바깥·안쪽 반경)을 닫힌 꺾은선으로 보고 주축(z) 둘레로 회전시킨다.
 * 꺾은선 = 바깥 반경 (왼쪽→오른쪽) + 안쪽 반경 (오른쪽→왼쪽). 깎인 Z 구간의 정점만 부분 갱신한다.
 * 좌표는 선반 좌표 (x·y = 반경 방향, z = 주축), 소재 기준점(stockOrigin)으로 옮겨 놓는다.
 * 척은 자체 제작 단순 형상(원기둥)이다.
 */

import * as THREE from 'three';
import { latheGaps, type LatheGaps } from '../core/lathe/sim/gaps';
import type { LatheStock } from '../core/lathe/types';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { GridInfo } from '../core/sim/protocol';
import type { Vec3 } from '../core/types';
import { disposeObject } from './materials';
import type { StockColors } from './StockMesh';
import { THEME } from './theme';

/** 둘레 분할 수 (저사양 PC 고려) */
const SEGMENTS = 48;
const CUT_EPSILON_MM = 1e-3;
/** 척 조: 개수, 폭, 깊이(Z), 바깥 끝 (척 반경 비율) */
const JAWS = 3;
const JAW_WIDTH_MM = 18;
const JAW_DEPTH_MM = 14;
const JAW_REACH = 0.85;

export class LatheStockMesh {
  readonly object = new THREE.Group();
  private readonly heights: Float32Array;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly chuck: THREE.Group;
  private readonly uncut: THREE.Color;
  private readonly cut: THREE.Color;
  private readonly profileCount: number;

  /** @param colors 소재 겉면·깎인 면 색 (소재 종류별) */
  constructor(
    private readonly grid: GridInfo,
    heights: Float32Array,
    stock: LatheStock,
    origin: Vec3,
    colors: StockColors = { stock: THEME.stock, cut: THEME.stockCut },
  ) {
    this.uncut = new THREE.Color(colors.stock);
    this.cut = new THREE.Color(colors.cut);
    this.heights = heights;
    this.profileCount = grid.nx * 2;
    this.mesh = this.build();
    this.chuck = buildChuck(stock);
    this.object.add(this.mesh, this.chuck);
    // 단면 보기에서 잘라 보일 물체
    this.mesh.userData.sectionable = true;
    this.object.position.set(origin.x, origin.y, origin.z);
  }

  applyPatch(rect: DirtyRect, data: Float32Array): void {
    const { nx } = this.grid;
    const w = rect.i1 - rect.i0 + 1;
    for (let j = rect.j0; j <= rect.j1; j++) {
      this.heights.set(data.subarray((j - rect.j0) * w, (j - rect.j0 + 1) * w), j * nx + rect.i0);
    }
    // 이웃 법선 때문에 한 칸 넓혀 갱신
    const i0 = Math.max(0, rect.i0 - 1);
    const i1 = Math.min(nx - 1, rect.i1 + 1);
    this.write(i0, i1);
    const geom = this.mesh.geometry;
    for (const name of ['position', 'normal', 'color'] as const) {
      (geom.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /** 주축 회전: 소재·척을 주축(Z) 둘레로 angle [rad] 만큼 */
  rotate(angle: number): void {
    this.object.rotation.z += angle;
  }

  /** 소재 좌표(끝면 Z0, 중심선 r0)의 공구 끝과 소재 사이 거리 */
  gaps(r: number, z: number): LatheGaps {
    return latheGaps(this.grid, this.heights, r, z);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    disposeObject(this.chuck);
  }

  /** 꺾은선 점 k 의 (반경, z) */
  private point(k: number): [number, number] {
    const { nx, originX, cell } = this.grid;
    if (k < nx) return [this.heights[k] ?? 0, originX + (k + 0.5) * cell];
    const i = 2 * nx - 1 - k;
    return [this.heights[nx + i] ?? 0, originX + (i + 0.5) * cell];
  }

  private build(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> {
    const n = this.profileCount;
    const ring = SEGMENTS + 1;
    const count = n * ring;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const index = count > 65535 ? new Uint32Array(n * SEGMENTS * 6) : new Uint16Array(n * SEGMENTS * 6);
    let q = 0;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n; // 닫힌 꺾은선
      for (let s = 0; s < SEGMENTS; s++) {
        const a = k * ring + s;
        const b = k * ring + s + 1;
        const c = k2 * ring + s;
        const d = k2 * ring + s + 1;
        index.set([a, c, b, b, c, d], q);
        q += 6;
      }
    }
    geom.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.writeTo(geom, 0, this.grid.nx - 1);
    geom.computeBoundingSphere();
    return mesh;
  }

  /** Z 격자 i0..i1 에 해당하는 바깥·안쪽 꺾은선 점들을 다시 쓴다 */
  private write(i0: number, i1: number): void {
    this.writeTo(this.mesh.geometry, i0, i1);
  }

  private writeTo(geom: THREE.BufferGeometry, i0: number, i1: number): void {
    const { nx } = this.grid;
    for (let i = i0; i <= i1; i++) {
      this.writePoint(geom, i);
      this.writePoint(geom, 2 * nx - 1 - i);
    }
  }

  private writePoint(geom: THREE.BufferGeometry, k: number): void {
    const pos = (geom.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const nor = (geom.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    const col = (geom.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    const n = this.profileCount;
    const [r, z] = this.point(k);
    const [rPrev, zPrev] = this.point((k - 1 + n) % n);
    const [rNext, zNext] = this.point((k + 1) % n);
    // 꺾은선 접선 (dr, dz) 에 수직인 바깥 방향 법선 (회전 전)
    const tr = rNext - rPrev;
    const tz = zNext - zPrev;
    const len = Math.hypot(tr, tz) || 1;
    const nr = tz / len;
    const nz = -tr / len;
    const isOuter = k < this.grid.nx;
    const cut = isOuter ? r < this.grid.top - CUT_EPSILON_MM : r > CUT_EPSILON_MM;
    const c = cut ? this.cut : this.uncut;
    const ring = SEGMENTS + 1;
    for (let s = 0; s <= SEGMENTS; s++) {
      const th = (s / SEGMENTS) * Math.PI * 2;
      const cos = Math.cos(th);
      const sin = Math.sin(th);
      const o = (k * ring + s) * 3;
      pos[o] = r * cos;
      pos[o + 1] = r * sin;
      pos[o + 2] = z;
      nor[o] = nr * cos;
      nor[o + 1] = nr * sin;
      nor[o + 2] = nz;
      col[o] = c.r;
      col[o + 1] = c.g;
      col[o + 2] = c.b;
    }
  }
}

/** 척 몸통 + 조 3개 (조의 앞면 = 척 면, 시뮬레이션의 척 영역과 같은 면) */
function buildChuck(stock: LatheStock): THREE.Group {
  const outer = stock.chuckDiameter / 2;
  const inner = stock.diameter / 2;
  const jawDepth = Math.min(JAW_DEPTH_MM, stock.chuckLength / 2);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geom = new THREE.ExtrudeGeometry(shape, { depth: stock.chuckLength - jawDepth, bevelEnabled: false, curveSegments: SEGMENTS });
  const group = new THREE.Group();
  const body = new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color: THEME.chuck, side: THREE.DoubleSide }));
  // 척 면(−stickOut)에서 −Z 쪽으로 (앞쪽 jawDepth 는 조만 있다)
  body.position.z = -stock.stickOut - stock.chuckLength;
  body.userData.sectionable = true;
  group.add(body);
  const jawLen = outer * JAW_REACH - inner;
  for (let k = 0; k < JAWS; k++) {
    const jaw = new THREE.Mesh(
      new THREE.BoxGeometry(jawLen, JAW_WIDTH_MM, jawDepth),
      new THREE.MeshLambertMaterial({ color: THEME.chuckJaw }),
    );
    const a = (k * 2 * Math.PI) / JAWS;
    const rc = inner + jawLen / 2;
    jaw.position.set(rc * Math.cos(a), rc * Math.sin(a), -stock.stickOut - jawDepth / 2);
    jaw.rotation.z = a;
    jaw.userData.sectionable = true;
    group.add(jaw);
  }
  return group;
}
