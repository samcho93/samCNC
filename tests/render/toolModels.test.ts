import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { demoSimSetup } from '../../src/core/demo';
import { demoLatheSimSetup, demoLatheTools } from '../../src/core/lathe/demo';
import { createProfile } from '../../src/core/lathe/sim/profile';
import { LatheStockMesh } from '../../src/render/LatheStockMesh';
import { LatheToolModel } from '../../src/render/LatheToolModel';
import { latheToolParts } from '../../src/render/latheTools';
import { StockMesh } from '../../src/render/StockMesh';
import { toolPreview } from '../../src/render/ToolModel';

/** 모든 꼭짓점이 유한한 값인 메시 개수 */
function meshes(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => {
    if (!(c instanceof THREE.Mesh)) return;
    const pos = (c.geometry as THREE.BufferGeometry).getAttribute('position');
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
    n++;
  });
  return n;
}

describe('공구 3D 모델', () => {
  it('머시닝센터 매거진 24 포켓이 모두 차 있고, 모든 공구 모양을 만들 수 있다', () => {
    const tools = demoSimSetup().tools;
    expect(Object.keys(tools).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    const kinds = new Set(Object.values(tools).map((t) => t.kind));
    expect([...kinds].sort()).toEqual(['ball', 'bull', 'chamfer', 'drill', 'face', 'flat', 'reamer', 'tap']);
    for (const t of Object.values(tools)) {
      const g = toolPreview(t);
      expect(meshes(g)).toBeGreaterThan(1);
      // 공구 끝이 게이지 라인에서 공구 길이만큼 아래
      const box = new THREE.Box3().setFromObject(g);
      expect(box.min.z).toBeCloseTo(-t.length, 0);
    }
  }, 20000);

  it('선반 터렛 12 스테이션이 모두 차 있고, 보링 바까지 모양을 만들 수 있다', () => {
    const tools = demoLatheTools();
    expect(Object.keys(tools).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(new Set(Object.values(tools).map((t) => t.kind))).toEqual(new Set(['turning', 'drill', 'grooving', 'threading', 'boring']));
    for (const t of Object.values(tools)) expect(meshes(latheToolParts(t))).toBeGreaterThan(0);
  });
});

describe('선반 척', () => {
  it('척을 풀면 조 3개가 바깥으로 물러나고, 물면 돌아온다', () => {
    const sim = demoLatheSimSetup();
    const p = createProfile(sim.stock, 0.5);
    const mesh = new LatheStockMesh(p, p.heights, sim.stock, sim.stockOrigin);
    const jawShift = (): number[] =>
      mesh.object.children
        .flatMap((c) => c.children)
        .filter((c) => c instanceof THREE.Group)
        .map((g) => Math.hypot(g.position.x, g.position.y));
    expect(jawShift()).toEqual([0, 0, 0]);
    mesh.setChuckOpen(true);
    expect(mesh.animate(0.1)).toBe(true);
    for (let i = 0; i < 20; i++) mesh.animate(0.1);
    expect(jawShift().map((v) => Math.round(v))).toEqual([6, 6, 6]);
    expect(mesh.animate(0.1)).toBe(false);
    mesh.setChuckOpen(false);
    for (let i = 0; i < 20; i++) mesh.animate(0.1);
    expect(jawShift()).toEqual([0, 0, 0]);
  });
});

describe('선반 터렛', () => {
  it('공구를 바꾸면 짧은 쪽으로 돌아가 선택한 스테이션에 멈춘다', () => {
    const t = new LatheToolModel();
    t.setTools(demoLatheTools());
    const drum = t.object.children[0] as THREE.Object3D;
    expect(drum.rotation.z).toBeCloseTo(0, 9);
    // T12 는 T01 에서 −330° 쪽이 아니라 +30° 쪽(한 스테이션)이 짧다
    t.setActive(12, true);
    expect(drum.rotation.z).toBeCloseTo(0, 9);
    expect(t.animate(0.05)).toBe(true);
    expect(drum.rotation.z).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) t.animate(0.05);
    // 같은 방향 (2π 차이는 같은 자세)
    expect(Math.cos(drum.rotation.z)).toBeCloseTo(Math.cos(Math.PI / 6), 6);
    expect(Math.sin(drum.rotation.z)).toBeCloseTo(Math.sin(Math.PI / 6), 6);
    expect(t.animate(0.05)).toBe(false);
    // 바로 놓기 (NC 에디터 재생)
    t.setActive(4);
    expect(drum.rotation.z).toBeCloseTo(-Math.PI / 2, 6);
  });
});

describe('선반 소재 메시', () => {
  it('드릴 구멍 입구가 끝면에 열려 있다 (끝면이 중심축까지 내려가 구멍을 막지 않는다)', () => {
    const sim = demoLatheSimSetup();
    const p = createProfile(sim.stock, 0.5);
    const R = sim.stock.diameter / 2;
    // 끝면 Z0 까지 남기고, Z−20 까지 Ø20 구멍
    for (let i = 0; i < p.nx; i++) {
      const z = p.originX + (i + 0.5) * p.cell;
      p.heights[i] = z < 0 ? R : 0;
      p.heights[p.nx + i] = z < 0 && z > -20 ? 10 : 0;
    }
    const mesh = new LatheStockMesh(p, p.heights, sim.stock, sim.stockOrigin);
    const body = mesh.object.children[0] as THREE.Mesh;
    const pos = body.geometry.getAttribute('position');
    // 끝면 근처(Z > −1)의 모든 정점은 구멍 반경(10) 이상
    let minR = Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getZ(k) > -1) minR = Math.min(minR, Math.hypot(pos.getX(k), pos.getY(k)));
    }
    expect(minR).toBeCloseTo(10, 3);
  });
});

describe('머시닝센터 소재 메시', () => {
  it('탭 구멍에 윗면부터 탭 끝 위까지 나사산 면을 덧그린다 (골 = 호칭 반경, 산 = 반경 − 0.541 × 피치)', () => {
    // 40 × 40 소재 (윗면 Z0), 가운데 M10 구멍 Z−14
    const cell = 0.5;
    const nx = 80;
    const heights = new Float32Array(nx * nx);
    for (let j = 0; j < nx; j++) {
      for (let i = 0; i < nx; i++) heights[j * nx + i] = Math.hypot((i + 0.5) * cell - 20, (j + 0.5) * cell - 20) <= 5 ? -14 : 0;
    }
    const mesh = new StockMesh({ originX: 0, originY: 0, cell, nx, ny: nx, top: 0, bottom: -30 }, heights);
    const before = mesh.object.children.length;
    mesh.addTapThread({ motionIndex: 0, x: 20, y: 20, bottom: -14, diameter: 10, pitch: 1.5 });
    expect(mesh.object.children.length).toBe(before + 1);
    const thread = mesh.object.children.at(-1) as THREE.Mesh;
    const box = new THREE.Box3().setFromObject(thread);
    expect(box.max.z).toBeCloseTo(0, 6);
    expect(box.min.z).toBeCloseTo(-14 + 0.541 * 1.5, 6);
    const pos = thread.geometry.getAttribute('position');
    let rMin = Infinity;
    let rMax = 0;
    for (let k = 0; k < pos.count; k++) {
      const r = Math.hypot(pos.getX(k), pos.getY(k));
      rMin = Math.min(rMin, r);
      rMax = Math.max(rMax, r);
    }
    expect(rMax).toBeCloseTo(5, 3);
    expect(rMin).toBeCloseTo(5 - 0.541 * 1.5, 3);
  });
});

describe('선반 나사산', () => {
  it('나사 구간은 골 반경으로 펴고, 골~산 사이 나선 면을 덧그린다', () => {
    const sim = demoLatheSimSetup();
    const p = createProfile(sim.stock, 0.05);
    // Z−17 ~ Z0 에 리드 1.5, 산 Ø40 · 골 Ø38.16 톱니
    const lead = 1.5;
    for (let i = 0; i < p.nx; i++) {
      const z = p.originX + (i + 0.5) * p.cell;
      if (z >= 0) p.heights[i] = 0;
      else if (z > -17) {
        const ph = (((z / lead) % 1) + 1) % 1;
        p.heights[i] = 19.08 + 0.92 * Math.abs(2 * ph - 1);
      } else p.heights[i] = 20;
    }
    const mesh = new LatheStockMesh(p, p.heights, sim.stock, sim.stockOrigin);
    mesh.addThread({ motionIndex: 0, z0: -17, z1: 0, lead });
    const body = mesh.object.children[0] as THREE.Mesh;
    const thread = mesh.object.children.at(-1) as THREE.Mesh;
    expect(thread).not.toBe(body);
    const radii = (m: THREE.Mesh, z0: number, z1: number): [number, number] => {
      const pos = m.geometry.getAttribute('position');
      let lo = Infinity;
      let hi = 0;
      for (let k = 0; k < pos.count; k++) {
        const z = pos.getZ(k);
        if (z < z0 || z > z1) continue;
        const r = Math.hypot(pos.getX(k), pos.getY(k));
        // 바깥 면만 (안쪽 프로파일 = 중심선)
        if (r < 1) continue;
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      return [lo, hi];
    };
    // 소재 면: 나사 구간 안은 골 반경 하나
    const [blo, bhi] = radii(body, -16, -1);
    expect(blo).toBeCloseTo(19.08, 1);
    expect(bhi).toBeCloseTo(blo, 4);
    // 나선 면: 골 ~ 산
    const [tlo, thi] = radii(thread, -17, 0);
    expect(tlo).toBeCloseTo(blo, 4);
    expect(thi).toBeCloseTo(20, 1);
  });
});
