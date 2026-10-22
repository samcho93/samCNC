/**
 * 선반 소재 메시: 프로파일(바깥·안쪽 반경)을 닫힌 꺾은선으로 보고 주축(z) 둘레로 회전시킨다.
 * 꺾은선 = 바깥 반경 (왼쪽→오른쪽) + 안쪽 반경 (오른쪽→왼쪽). 깎인 Z 구간의 정점만 부분 갱신한다.
 * 소재가 없는 칸(끝면 너머, 절단 홈)은 옆 소재 칸의 구멍 가장자리로 모은다: 그대로 반경 0 으로 그리면
 * 끝면이 중심축까지 내려가 드릴·보링 구멍 입구를 막아 버린다.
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
import { stockMaterial, type StockColors } from './StockMesh';
import { THEME } from './theme';

/** 둘레 분할 수 (저사양 PC 고려) */
const SEGMENTS = 48;
const CUT_EPSILON_MM = 1e-3;
/** 빈 칸에서 소재 칸을 찾는 최대 거리 [칸] */
const SOLID_SEARCH_CELLS = 4000;
/** 척 조: 개수, 폭, 깊이(Z), 바깥 끝 (척 반경 비율) */
const JAWS = 3;
const JAW_WIDTH_MM = 18;
const JAW_DEPTH_MM = 14;
const JAW_REACH = 0.85;
/** 계단형 조: 단 수, 단마다 줄어드는 깊이 비율 */
const JAW_STEPS = 3;
const JAW_STEP_DROP = 0.28;
/** 척을 풀면 조가 바깥으로 물러나는 거리 [mm] */
const JAW_OPEN_MM = 6;
/** 조가 움직이는 속도 [mm/s] (눈으로 볼 수 있게) */
const JAW_SPEED_MM_S = 24;

export class LatheStockMesh {
  readonly object = new THREE.Group();
  private readonly heights: Float32Array;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly chuck: THREE.Group;
  /** 조 3개 (각자 바깥 방향 단위 벡터) */
  private readonly jaws: { group: THREE.Group; dir: THREE.Vector2 }[];
  private jawOpen = 0;
  private jawTarget = 0;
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
    const built = buildChuck(stock);
    this.chuck = built.group;
    this.jaws = built.jaws;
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
    // 이웃 법선 때문에 한 칸, 그리고 바뀐 소재 칸에 모이는 옆 빈 칸들까지 넓혀 갱신
    let i0 = Math.max(0, rect.i0 - 1);
    let i1 = Math.min(nx - 1, rect.i1 + 1);
    while (i0 > 0 && !this.solid(i0 - 1) && rect.i0 - i0 < SOLID_SEARCH_CELLS) i0--;
    while (i1 < nx - 1 && !this.solid(i1 + 1) && i1 - rect.i1 < SOLID_SEARCH_CELLS) i1++;
    i0 = Math.max(0, i0 - 1);
    i1 = Math.min(nx - 1, i1 + 1);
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

  /** 척 풀기(open)·물기: 조가 목표 위치로 움직이기 시작한다 */
  setChuckOpen(open: boolean): void {
    this.jawTarget = open ? JAW_OPEN_MM : 0;
  }

  /** dt [s] 만큼 조를 움직인다. 움직였으면 true (다시 그려야 함) */
  animate(dt: number): boolean {
    if (this.jawOpen === this.jawTarget) return false;
    const step = JAW_SPEED_MM_S * dt;
    const d = this.jawTarget - this.jawOpen;
    this.jawOpen = Math.abs(d) <= step ? this.jawTarget : this.jawOpen + Math.sign(d) * step;
    for (const j of this.jaws) j.group.position.set(j.dir.x * this.jawOpen, j.dir.y * this.jawOpen, 0);
    return true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    disposeObject(this.chuck);
  }

  /** 꺾은선 점 k 의 (반경, z) */
  private point(k: number): [number, number] {
    const { nx } = this.grid;
    if (k < nx) {
      const [outer, , z] = this.cellShape(k);
      return [outer, z];
    }
    const [, inner, z] = this.cellShape(2 * nx - 1 - k);
    return [inner, z];
  }

  /** 칸 i 에 소재가 있나 (바깥 반경 > 안쪽 반경) */
  private solid(i: number): boolean {
    const nx = this.grid.nx;
    return (this.heights[i] ?? 0) > (this.heights[nx + i] ?? 0) + CUT_EPSILON_MM;
  }

  /** 칸 i 를 그릴 (바깥 반경, 안쪽 반경, z). 빈 칸은 가장 가까운 소재 칸의 구멍 가장자리 한 점 */
  private cellShape(i: number): [number, number, number] {
    const { nx, originX, cell } = this.grid;
    const z = originX + (i + 0.5) * cell;
    if (this.solid(i)) return [this.heights[i] ?? 0, this.heights[nx + i] ?? 0, z];
    for (let d = 1; d <= SOLID_SEARCH_CELLS; d++) {
      const l = i - d;
      const r = i + d;
      if (l < 0 && r >= nx) break;
      if (l >= 0 && this.solid(l)) {
        const h = this.heights[nx + l] ?? 0;
        return [h, h, originX + (l + 1) * cell];
      }
      if (r < nx && this.solid(r)) {
        const h = this.heights[nx + r] ?? 0;
        return [h, h, originX + r * cell];
      }
    }
    return [0, 0, z];
  }

  private build(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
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
    const mesh = new THREE.Mesh(geom, stockMaterial({ vertexColors: true, side: THREE.DoubleSide }));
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

/**
 * 척: 금속 몸통(앞면 볼트 6개·조 안내 홈) + 계단형 경질 조 3개.
 * 조의 앞면 = 척 면(−stickOut) = 시뮬레이션의 척 영역 경계. 모든 부품은 userData.chuck 표시 (화면 맞춤에서 뺄 수 있게).
 */
function buildChuck(stock: LatheStock): { group: THREE.Group; jaws: { group: THREE.Group; dir: THREE.Vector2 }[] } {
  const outer = stock.chuckDiameter / 2;
  const inner = stock.diameter / 2;
  const face = -stock.stickOut;
  const jawDepth = Math.min(JAW_DEPTH_MM, stock.chuckLength / 2);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x7c848b, metalness: 0.65, roughness: 0.38, side: THREE.DoubleSide });
  const jawMat = new THREE.MeshStandardMaterial({ color: 0xbfc6cc, metalness: 0.85, roughness: 0.28 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2b3035, metalness: 0.4, roughness: 0.6 });
  const group = new THREE.Group();
  const add = (m: THREE.Mesh): void => {
    m.userData.sectionable = true;
    m.userData.chuck = true;
    group.add(m);
  };

  // 몸통 (앞쪽 jawDepth 는 조만 있다) + 앞면 모따기 링
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const body = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: stock.chuckLength - jawDepth, bevelEnabled: true, bevelThickness: 2, bevelSize: 2, bevelSegments: 2, curveSegments: SEGMENTS }),
    bodyMat,
  );
  body.position.z = face - stock.chuckLength;
  add(body);

  const slotLen = outer - inner - 6;
  const jaws: { group: THREE.Group; dir: THREE.Vector2 }[] = [];
  for (let k = 0; k < JAWS; k++) {
    const a = (k * 2 * Math.PI) / JAWS;
    // 조와 조 볼트는 한 묶음으로 움직인다 (척을 풀면 바깥으로)
    const jaw = new THREE.Group();
    jaws.push({ group: jaw, dir: new THREE.Vector2(Math.cos(a), Math.sin(a)) });
    group.add(jaw);
    const addJaw = (m: THREE.Mesh): void => {
      m.userData.sectionable = true;
      m.userData.chuck = true;
      jaw.add(m);
    };
    const rot = (m: THREE.Mesh, r: number, z: number): THREE.Mesh => {
      m.position.set(r * Math.cos(a), r * Math.sin(a), z);
      m.rotation.z = a;
      return m;
    };
    // 조 안내 홈 (어두운 T 홈)
    add(rot(new THREE.Mesh(new THREE.BoxGeometry(slotLen, JAW_WIDTH_MM + 8, 2), darkMat), inner + 3 + slotLen / 2, face - jawDepth - 0.5));
    // 계단형 조: 안쪽(소재 쪽) 단이 가장 깊고, 바깥으로 갈수록 낮아진다
    const jawLen = outer * JAW_REACH - inner;
    const step = jawLen / JAW_STEPS;
    for (let i = 0; i < JAW_STEPS; i++) {
      const d = jawDepth * (1 - i * JAW_STEP_DROP);
      addJaw(rot(new THREE.Mesh(new THREE.BoxGeometry(step, JAW_WIDTH_MM, d), jawMat), inner + step * (i + 0.5), face - d / 2));
    }
    // 조 고정 볼트 2개
    for (const r of [inner + jawLen * 0.55, inner + jawLen * 0.85]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 3, 6), darkMat);
      b.rotation.x = Math.PI / 2;
      b.position.set(r * Math.cos(a), r * Math.sin(a), face - jawDepth * (1 - JAW_STEP_DROP * 2) + 1);
      addJaw(b);
    }
  }
  // 몸통 앞면 볼트 6개 (조 사이)
  for (let k = 0; k < 6; k++) {
    const a = ((k + 0.5) * Math.PI) / 3;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 4, 6), darkMat);
    b.rotation.x = Math.PI / 2;
    b.position.set(outer * 0.78 * Math.cos(a), outer * 0.78 * Math.sin(a), face - jawDepth + 2);
    b.userData.sectionable = true;
    b.userData.chuck = true;
    group.add(b);
  }
  return { group, jaws };
}
