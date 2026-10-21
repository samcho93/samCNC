import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { demoSimSetup } from '../../src/core/demo';
import { demoLatheTools } from '../../src/core/lathe/demo';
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
  });

  it('선반 터렛 12 스테이션이 모두 차 있고, 보링 바까지 모양을 만들 수 있다', () => {
    const tools = demoLatheTools();
    expect(Object.keys(tools).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(new Set(Object.values(tools).map((t) => t.kind))).toEqual(new Set(['turning', 'drill', 'grooving', 'threading', 'boring']));
    for (const t of Object.values(tools)) expect(meshes(latheToolParts(t))).toBeGreaterThan(0);
  });
});
