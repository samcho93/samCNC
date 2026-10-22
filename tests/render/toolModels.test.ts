import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { demoSimSetup } from '../../src/core/demo';
import { demoLatheSimSetup, demoLatheTools } from '../../src/core/lathe/demo';
import { createProfile } from '../../src/core/lathe/sim/profile';
import { LatheStockMesh } from '../../src/render/LatheStockMesh';
import { LatheToolModel } from '../../src/render/LatheToolModel';
import { latheToolParts } from '../../src/render/latheTools';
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
