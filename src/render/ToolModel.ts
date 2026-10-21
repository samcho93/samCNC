/**
 * 머시닝센터 공구 모델 (자체 제작 범용 형상): 나선 날부 + 생크 + 콜릿 홀더 + 주축 머리.
 * 기준점은 주축 게이지 라인(z = 0). 공구는 아래로 실제 공구 길이만큼, 홀더는 위로 홀더 길이만큼
 * (절삭 시뮬레이션의 홀더 충돌 판정과 같은 범위). 특정 제조사 홀더·공구 형상을 본뜨지 않는다.
 */

import * as THREE from 'three';
import { DEFAULT_HOLDER_DIAMETER_MM, DEFAULT_HOLDER_LENGTH_MM, holderOf, type ToolDef } from '../core/sim/mill/tool';
import { fluteGeometry, revolve, type FluteParams } from './fluteGeometry';
import { CoolantHose } from './machine/hose';
import { disposeObject, metal } from './materials';

/** 날 수·나선각 (표시용 일반값) */
const END_MILL_FLUTES = 4;
const BALL_FLUTES = 2;
const DRILL_FLUTES = 2;
const END_MILL_HELIX_DEG = 35;
const DRILL_HELIX_DEG = 30;
/** 생크가 날부보다 이만큼 가늘다 (날 지름 대비) */
const SHANK_RATIO = 0.96;
/** 주축 머리 반경·높이 [mm] */
const SPINDLE_RADIUS_MM = 60;
const SPINDLE_HEIGHT_MM = 140;

export class ToolModel {
  readonly object = new THREE.Group();
  /** 주축과 함께 도는 부분 (홀더·공구). 주축 머리는 돌지 않는다 */
  private readonly rotor = new THREE.Group();
  private current: ToolDef | undefined;
  private built = false;
  /** 주축 머리에 달린 절삭유 호스 2개 (돌지 않는다, 공구 날부를 겨눈다) */
  private readonly hoses = [new CoolantHose(), new CoolantHose()];
  private coolant = false;

  /** 공구가 바뀌면 다시 만든다. undefined 면 홀더 없이 주축 머리만 (공구를 꽂지 않은 상태) */
  setTool(tool: ToolDef | undefined): void {
    if (this.built && tool === this.current) return;
    this.built = true;
    this.current = tool;
    this.clear();
    const holder = tool ? holderOf(tool) : { diameter: DEFAULT_HOLDER_DIAMETER_MM, length: DEFAULT_HOLDER_LENGTH_MM };
    this.object.add(spindle(tool ? holder.length : 0), this.rotor);
    this.aimHoses(tool, holder.length);
    if (!tool) return;
    this.rotor.add(holderMesh(holder.diameter, holder.length, tool.diameter / 2));
    this.rotor.add(...cutter(tool));
  }

  setCoolant(on: boolean): void {
    this.coolant = on;
    for (const h of this.hoses) h.setCoolant(on);
  }

  /** 호스: 주축 머리 아래 양옆에서 내려와 날부 가운데를 겨눈다 (기준 = 게이지 라인) */
  private aimHoses(tool: ToolDef | undefined, holderLength: number): void {
    const tipZ = tool ? -tool.length + Math.min(tool.fluteLength, tool.length) * 0.35 : -60;
    const target = new THREE.Vector3(0, 0, tipZ);
    const top = holderLength + 8;
    const sides: [number, number][] = [
      [-1, -0.6],
      [1, -0.6],
    ];
    this.hoses.forEach((h, i) => {
      const [sx, sy] = sides[i] ?? [1, -1];
      const r = SPINDLE_RADIUS_MM * 0.9;
      const start = new THREE.Vector3(sx * r * 0.8, sy * r, top);
      const mid = new THREE.Vector3(sx * r * 0.95, sy * r * 1.2, top - 60);
      const end = new THREE.Vector3(sx * 34, sy * 40, tipZ + 45);
      h.setPath([start, mid, end], target);
      h.setCoolant(this.coolant);
      this.object.add(h.object);
    });
  }

  /** 주축 회전: angle [rad] 만큼 Z 축 둘레로 (위에서 볼 때 + 가 반시계) */
  rotate(angle: number): void {
    this.rotor.rotation.z += angle;
  }

  setPosition(x: number, y: number, z: number): void {
    this.object.position.set(x, y, z);
  }

  dispose(): void {
    this.clear();
    for (const h of this.hoses) h.dispose();
  }

  private clear(): void {
    for (const child of [...this.rotor.children]) {
      this.rotor.remove(child);
      disposeObject(child);
    }
    const keep = new Set<THREE.Object3D>([this.rotor, ...this.hoses.map((h) => h.object)]);
    for (const child of [...this.object.children]) {
      this.object.remove(child);
      if (!keep.has(child)) disposeObject(child);
    }
  }
}

function fluteParams(tool: ToolDef, length: number): FluteParams {
  const radius = tool.diameter / 2;
  switch (tool.kind) {
    case 'drill':
      return { radius, length, flutes: DRILL_FLUTES, helixDeg: DRILL_HELIX_DEG, tip: 'drill', pointAngleDeg: tool.pointAngleDeg ?? 118 };
    case 'ball':
      return { radius, length, flutes: BALL_FLUTES, helixDeg: END_MILL_HELIX_DEG, tip: 'ball' };
    case 'bull':
      return { radius, length, flutes: END_MILL_FLUTES, helixDeg: END_MILL_HELIX_DEG, tip: 'bull', cornerRadius: tool.cornerRadius ?? 0 };
    case 'flat':
      return { radius, length, flutes: END_MILL_FLUTES, helixDeg: END_MILL_HELIX_DEG, tip: 'flat' };
    case 'chamfer':
      // 모따기 공구는 곧은 날
      return { radius, length, flutes: tool.flutes ?? 2, helixDeg: 0, tip: 'chamfer', pointAngleDeg: tool.pointAngleDeg ?? 90, tipRadius: (tool.tipDiameter ?? 0) / 2 };
    case 'tap':
      // 곧은 홈 3날, 끝 모따기
      return { radius, length, flutes: tool.flutes ?? 3, helixDeg: 0, tip: 'chamfer', pointAngleDeg: 90, tipRadius: Math.max(0, radius - 0.65 * (tool.pitch ?? 1)) };
    case 'reamer':
      return { radius, length, flutes: tool.flutes ?? 6, helixDeg: 0, tip: 'chamfer', pointAngleDeg: 90, tipRadius: Math.max(0, radius - 0.2) };
    case 'face':
      return { radius, length, flutes: tool.flutes ?? 5, helixDeg: 0, tip: 'bull', cornerRadius: tool.cornerRadius ?? 0.8 };
  }
}

/** 날부 (공구 끝 z = −length) + 생크 (게이지 라인까지) */
function cutter(tool: ToolDef): THREE.Mesh[] {
  const flute = Math.min(tool.fluteLength, tool.length);
  const fluteMesh = new THREE.Mesh(fluteGeometry(fluteParams(tool, flute)), metal(tool.kind === 'drill' || tool.kind === 'reamer' ? 'carbide' : tool.kind === 'tap' ? 'steel' : 'coated'));
  fluteMesh.position.z = -tool.length;
  const parts = [fluteMesh];
  const shank = tool.length - flute;
  if (shank > 0) {
    const r = (tool.diameter / 2) * SHANK_RATIO;
    const chamfer = Math.min(0.5, shank / 4);
    // 날부 끝의 목(살짝 가는 부분) → 생크
    const g = revolve([
      [0, -shank],
      [r * 0.9, -shank],
      [r, -shank + chamfer],
      [r, 0],
      [0, 0],
    ]);
    parts.push(new THREE.Mesh(g, metal('carbide', THREE.DoubleSide)));
  }
  return parts;
}

/** 매거진에 꽂힌 공구 (홀더 + 공구). 기준 = 게이지 라인, 공구는 −Z 쪽 */
export function toolPreview(tool: ToolDef): THREE.Group {
  const g = new THREE.Group();
  const holder = holderOf(tool);
  g.add(holderMesh(holder.diameter, holder.length, tool.diameter / 2), ...cutter(tool));
  return g;
}

/** 콜릿 홀더: 너트(아래) → 몸통 → V 홈 플랜지(위). 아래면 = 게이지 라인 */
function holderMesh(diameter: number, length: number, toolRadius: number): THREE.Group {
  const R = diameter / 2;
  const nutH = Math.min(16, length * 0.35);
  const flangeH = Math.min(14, length * 0.3);
  const g = new THREE.Group();
  const nut = revolve([
    [toolRadius * 1.02, 0],
    [R * 0.9, 0],
    [R, 1.5],
    [R, nutH - 1.5],
    [R * 0.9, nutH],
    [toolRadius * 1.02, nutH],
  ]);
  const body = revolve([
    [R * 0.78, nutH],
    [R * 0.92, length - flangeH],
    [R * 1.3, length - flangeH],
    [R * 1.3, length - flangeH * 0.65],
    [R * 1.18, length - flangeH * 0.5],
    [R * 1.3, length - flangeH * 0.35],
    [R * 1.3, length],
    [R * 0.5, length],
  ]);
  g.add(new THREE.Mesh(nut, metal('steel', THREE.DoubleSide)), new THREE.Mesh(body, metal('blackOxide', THREE.DoubleSide)));
  return g;
}

/** 주축 머리 (도장) + 주축 코(연마 링·드라이브 키 2개): 홀더 위쪽 */
function spindle(bottom: number): THREE.Group {
  const g = new THREE.Group();
  const housing = revolve([
    [SPINDLE_RADIUS_MM * 0.72, bottom + 14],
    [SPINDLE_RADIUS_MM * 0.95, bottom + 14],
    [SPINDLE_RADIUS_MM, bottom + 18],
    [SPINDLE_RADIUS_MM, bottom + SPINDLE_HEIGHT_MM],
    [0, bottom + SPINDLE_HEIGHT_MM],
  ]);
  const nose = revolve([
    [SPINDLE_RADIUS_MM * 0.42, bottom],
    [SPINDLE_RADIUS_MM * 0.7, bottom],
    [SPINDLE_RADIUS_MM * 0.72, bottom + 2],
    [SPINDLE_RADIUS_MM * 0.72, bottom + 14],
  ]);
  g.add(new THREE.Mesh(housing, metal('painted', THREE.DoubleSide)), new THREE.Mesh(nose, metal('steel', THREE.DoubleSide)));
  for (const sx of [-1, 1]) {
    const key = new THREE.Mesh(new THREE.BoxGeometry(10, 16, 10), metal('blackOxide'));
    key.position.set(sx * SPINDLE_RADIUS_MM * 0.52, 0, bottom - 3);
    g.add(key);
  }
  return g;
}
