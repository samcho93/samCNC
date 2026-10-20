/**
 * 선반 공구대 모델 (자체 제작 범용 형상): 12 스테이션 드럼 터렛 + 장착된 모든 공구.
 * 기준점(object 위치)은 터렛 기준점 = 기계 좌표. 공구 n 은 n 번 스테이션에 달려 있고,
 * 선택한 공구가 주축 쪽(−X)을 보도록 터렛이 Z 축 둘레로 돈다. 공구의 날 끝 = 기준점 − 실제 공구 벡터.
 */

import * as THREE from 'three';
import type { LatheToolDef } from '../core/lathe/types';
import { latheToolParts } from './latheTools';
import { disposeObject, metal } from './materials';

const STATIONS = 12;
/** 터렛 면 내접 반경 [mm]: 기준점에서 +X 로 이만큼이 터렛 중심 */
const TURRET_APOTHEM_MM = 70;
/** 터렛 앞면·뒷면 Z (기준점 기준) [mm] */
const TURRET_FRONT_Z = -100;
const TURRET_BACK_Z = -10;
/** 터렛 뒤 공구대 몸통 */
const BODY_LENGTH_MM = 60;

export class LatheToolModel {
  readonly object = new THREE.Group();
  /** 터렛 중심(회전축) 그룹: 이 그룹을 돌려 공구를 바꾼다 */
  private readonly drum = new THREE.Group();
  private tools: Record<number, LatheToolDef> | undefined;
  private active = 1;

  constructor() {
    this.drum.position.set(TURRET_APOTHEM_MM, 0, 0);
    this.object.add(this.drum, body());
  }

  /** 장착 공구 목록 (바뀔 때만 다시 만든다) */
  setTools(tools: Record<number, LatheToolDef>): void {
    if (tools === this.tools) return;
    this.tools = tools;
    for (const c of [...this.drum.children]) {
      this.drum.remove(c);
      disposeObject(c);
    }
    this.drum.add(disc());
    for (const [k, t] of Object.entries(tools)) {
      // 스테이션 그룹: 터렛 중심 기준, 0° 일 때 공구가 −X(주축 쪽)를 본다
      const station = new THREE.Group();
      station.rotation.z = stationAngle(Number(k));
      const tool = latheToolParts(t);
      // 날 끝 = 기준점 − 실제 공구 벡터 (터렛 중심 기준으로 옮김)
      tool.position.set(-t.offsetX / 2 - TURRET_APOTHEM_MM, 0, -t.offsetZ);
      station.add(tool);
      this.drum.add(station);
    }
    this.applyRotation();
  }

  /** 선택한 공구 (0 이면 그대로) */
  setActive(tool: number): void {
    if (tool <= 0 || tool === this.active) return;
    this.active = tool;
    this.applyRotation();
  }

  setPosition(x: number, y: number, z: number): void {
    this.object.position.set(x, y, z);
  }

  dispose(): void {
    disposeObject(this.object);
  }

  private applyRotation(): void {
    this.drum.rotation.z = -stationAngle(this.active);
  }
}

function stationAngle(n: number): number {
  return ((n - 1) * 2 * Math.PI) / STATIONS;
}

/** 다각형 드럼 (면마다 공구 하나) */
function disc(): THREE.Mesh {
  const circum = TURRET_APOTHEM_MM / Math.cos(Math.PI / STATIONS);
  const g = new THREE.CylinderGeometry(circum, circum, TURRET_BACK_Z - TURRET_FRONT_Z, STATIONS, 1);
  g.rotateX(Math.PI / 2);
  // 한 면이 −X 를 보게 (원기둥 꼭짓점이 0° 에서 시작하므로 반 칸 돌린다)
  g.rotateZ(Math.PI / STATIONS);
  g.translate(0, 0, (TURRET_FRONT_Z + TURRET_BACK_Z) / 2);
  return new THREE.Mesh(g, metal('painted'));
}

/** 터렛 뒤쪽 공구대 몸통 (회전하지 않는다) */
function body(): THREE.Mesh {
  const g = new THREE.CylinderGeometry(TURRET_APOTHEM_MM * 0.75, TURRET_APOTHEM_MM * 0.85, BODY_LENGTH_MM, 32);
  g.rotateX(Math.PI / 2);
  g.translate(TURRET_APOTHEM_MM, 0, TURRET_BACK_Z + BODY_LENGTH_MM / 2);
  return new THREE.Mesh(g, metal('painted'));
}
