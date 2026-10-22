/**
 * 선반 공구대 모델 (자체 제작 범용 형상): 12 스테이션 드럼 터렛 + 장착된 모든 공구.
 * 기준점(object 위치)은 터렛 기준점 = 기계 좌표. 공구 n 은 n 번 스테이션에 달려 있고,
 * 선택한 공구가 주축 쪽(−X)을 보도록 터렛이 Z 축 둘레로 돈다. 공구의 날 끝 = 기준점 − 실제 공구 벡터.
 */

import * as THREE from 'three';
import type { LatheToolDef } from '../core/lathe/types';
import { latheToolParts } from './latheTools';
import { CoolantHose } from './machine/hose';
import { addEdges } from './machine/parts';
import { disposeObject, metal } from './materials';

const STATIONS = 12;
/** 터렛 면 내접 반경 [mm]: 기준점에서 +X 로 이만큼이 터렛 중심 */
const TURRET_APOTHEM_MM = 70;
/** 터렛 앞면·뒷면 Z (기준점 기준) [mm] */
const TURRET_FRONT_Z = -100;
const TURRET_BACK_Z = -10;
/** 터렛 뒤 공구대 몸통 */
const BODY_LENGTH_MM = 60;
/** 터렛 도장 색 (파랑) */
const TURRET_COLOR = 0x2d5fb0;
/** 스테이션마다 붙은 공구 블록 (드럼 면에서 바깥으로) */
const BLOCK = { out: 24, halfWidth: 32, z0: TURRET_FRONT_Z + 6, z1: TURRET_FRONT_Z + 56 };
/** 터렛 인덱스 회전 속도 [rad/s] (한 스테이션 30° ≈ 0.17초) */
const TURRET_INDEX_RAD_PER_S = Math.PI;

export class LatheToolModel {
  readonly object = new THREE.Group();
  /** 터렛 중심(회전축) 그룹: 이 그룹을 돌려 공구를 바꾼다 */
  private readonly drum = new THREE.Group();
  private tools: Record<number, LatheToolDef> | undefined;
  private active = 1;
  /** 지금 드럼 각도 (부드럽게 돌릴 때 목표 −stationAngle(active) 로 다가간다) */
  private angle = 0;
  /** 절삭유 호스 (돌지 않는 몸통에 달려 있고, 선택한 공구 끝을 겨눈다) */
  private readonly hose = new CoolantHose();

  constructor() {
    this.drum.position.set(TURRET_APOTHEM_MM, 0, 0);
    this.object.add(this.drum, body(), this.hose.object);
  }

  setCoolant(on: boolean): void {
    this.hose.setCoolant(on);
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
    // 모든 스테이션의 공구 블록 (빈 스테이션도)
    for (let n = 1; n <= STATIONS; n++) {
      const station = new THREE.Group();
      station.rotation.z = stationAngle(n);
      station.add(toolBlock());
      this.drum.add(station);
    }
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

  /** 선택한 공구 (0 이면 그대로). smooth 면 animate 로 짧은 쪽으로 돌아간다 */
  setActive(tool: number, smooth = false): void {
    if (tool <= 0 || tool === this.active) return;
    this.active = tool;
    if (smooth) this.aimHose();
    else this.applyRotation();
  }

  /** 터렛 인덱스 회전을 dt 만큼 진행. 돌았으면 true */
  animate(dt: number): boolean {
    const target = -stationAngle(this.active);
    let diff = (target - this.angle) % (2 * Math.PI);
    if (diff > Math.PI) diff -= 2 * Math.PI;
    if (diff < -Math.PI) diff += 2 * Math.PI;
    if (Math.abs(diff) < 1e-6) return false;
    const step = TURRET_INDEX_RAD_PER_S * dt;
    this.angle = Math.abs(diff) <= step ? target : this.angle + Math.sign(diff) * step;
    this.drum.rotation.z = this.angle;
    return true;
  }

  setPosition(x: number, y: number, z: number): void {
    this.object.position.set(x, y, z);
  }

  dispose(): void {
    this.hose.dispose();
    disposeObject(this.object);
  }

  private applyRotation(): void {
    this.angle = -stationAngle(this.active);
    this.drum.rotation.z = this.angle;
    this.aimHose();
  }

  /** 호스: 몸통 위 앞쪽에서 나와 선택한 공구 끝 위·앞에서 끝난다 (선반 좌표, 기준점 기준) */
  private aimHose(): void {
    const t = this.tools?.[this.active];
    const tip = t ? new THREE.Vector3(-t.offsetX / 2, 0, -t.offsetZ) : new THREE.Vector3(-30, 0, -90);
    const start = new THREE.Vector3(TURRET_APOTHEM_MM * 1.6, 70, TURRET_BACK_Z + 20);
    const end = tip.clone().add(new THREE.Vector3(26, 34, 30));
    const mid1 = new THREE.Vector3(TURRET_APOTHEM_MM * 1.2, 95, TURRET_FRONT_Z + 30);
    const mid2 = end.clone().add(new THREE.Vector3(30, 30, 10));
    this.hose.setPath([start, mid1, mid2, end], tip);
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
  const mesh = new THREE.Mesh(
    g,
    new THREE.MeshPhysicalMaterial({ color: TURRET_COLOR, metalness: 0.15, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.25 }),
  );
  addEdges(mesh, 20);
  return mesh;
}

/** 공구 블록 하나 (드럼 중심 기준, 0° 스테이션 = −X 면) */
function toolBlock(): THREE.Mesh {
  const g = new THREE.BoxGeometry(BLOCK.out, 2 * BLOCK.halfWidth, BLOCK.z1 - BLOCK.z0);
  g.translate(-TURRET_APOTHEM_MM - BLOCK.out / 2, 0, (BLOCK.z0 + BLOCK.z1) / 2);
  const m = new THREE.Mesh(g, metal('steel'));
  addEdges(m);
  return m;
}

/** 터렛 뒤쪽 공구대 몸통 (회전하지 않는다) */
function body(): THREE.Mesh {
  const g = new THREE.CylinderGeometry(TURRET_APOTHEM_MM * 0.75, TURRET_APOTHEM_MM * 0.85, BODY_LENGTH_MM, 32);
  g.rotateX(Math.PI / 2);
  g.translate(TURRET_APOTHEM_MM, 0, TURRET_BACK_Z + BODY_LENGTH_MM / 2);
  return new THREE.Mesh(g, metal('painted'));
}
