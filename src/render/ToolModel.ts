/**
 * 공구 모델 (자체 제작 단순 형상): 날부 + 생크 + 홀더. 기준점은 주축 게이지 라인.
 * 실제 공구 길이만큼 아래가 공구 끝이다.
 */

import * as THREE from 'three';
import { DEFAULT_HOLDER_DIAMETER_MM, DEFAULT_HOLDER_LENGTH_MM, holderOf, type ToolDef } from '../core/sim/mill/tool';
import { THEME } from './theme';

const RADIAL_SEGMENTS = 24;

export class ToolModel {
  readonly object = new THREE.Group();
  private current: ToolDef | undefined;

  /** 공구가 바뀌면 다시 만든다. undefined 면 홀더만 */
  setTool(tool: ToolDef | undefined): void {
    if (tool === this.current) return;
    this.current = tool;
    this.disposeChildren();
    this.object.add(this.holder(tool));
    if (tool) this.object.add(...this.cutter(tool));
  }

  setPosition(x: number, y: number, z: number): void {
    this.object.position.set(x, y, z);
  }

  dispose(): void {
    this.disposeChildren();
  }

  private holder(tool: ToolDef | undefined): THREE.Mesh {
    const { diameter, length } = tool
      ? holderOf(tool)
      : { diameter: DEFAULT_HOLDER_DIAMETER_MM, length: DEFAULT_HOLDER_LENGTH_MM };
    const g = new THREE.CylinderGeometry(diameter / 2, diameter / 2, length, RADIAL_SEGMENTS);
    const m = upright(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: THEME.holder })));
    m.position.z = length / 2;
    return m;
  }

  private cutter(tool: ToolDef): THREE.Mesh[] {
    const r = tool.diameter / 2;
    const flute = Math.min(tool.fluteLength, tool.length);
    const shank = tool.length - flute;
    const fluteMat = new THREE.MeshLambertMaterial({ color: THEME.toolFlute });
    const shankMat = new THREE.MeshLambertMaterial({ color: THEME.toolShank });
    const parts: THREE.Mesh[] = [];

    // 공구 끝 모양에 따라 날부 아래쪽 높이를 정한다
    let tipHeight = 0;
    if (tool.kind === 'ball') {
      const s = new THREE.Mesh(new THREE.SphereGeometry(r, RADIAL_SEGMENTS, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), fluteMat);
      s.rotation.x = Math.PI / 2;
      s.position.z = -tool.length + r;
      parts.push(s);
      tipHeight = r;
    } else if (tool.kind === 'drill') {
      const half = ((tool.pointAngleDeg ?? 118) / 2) * (Math.PI / 180);
      tipHeight = r / Math.tan(half);
      const cone = upright(new THREE.Mesh(new THREE.ConeGeometry(r, tipHeight, RADIAL_SEGMENTS), fluteMat));
      cone.rotation.x = -Math.PI / 2; // 뾰족한 쪽이 아래
      cone.position.z = -tool.length + tipHeight / 2;
      parts.push(cone);
    }

    const fluteBody = Math.max(0.1, flute - tipHeight);
    const body = upright(new THREE.Mesh(new THREE.CylinderGeometry(r, r, fluteBody, RADIAL_SEGMENTS), fluteMat));
    body.position.z = -tool.length + tipHeight + fluteBody / 2;
    parts.push(body);

    if (shank > 0) {
      const s = upright(new THREE.Mesh(new THREE.CylinderGeometry(r, r, shank, RADIAL_SEGMENTS), shankMat));
      s.position.z = -shank / 2;
      parts.push(s);
    }
    return parts;
  }

  private disposeChildren(): void {
    for (const child of [...this.object.children]) {
      this.object.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }
}

/** Three.js 원기둥은 Y 축 방향이므로 Z 축(위쪽)으로 세운다 */
function upright<T extends THREE.Mesh>(mesh: T): T {
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}
