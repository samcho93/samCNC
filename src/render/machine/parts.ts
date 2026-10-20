/**
 * 기계 외관 공통 부품 (자체 디자인): 색 구성, 판금 상자, 유리창, 경광등, 조작반 상자.
 * 특정 제조사 기계의 색·로고·외관을 본뜨지 않는다 (밝은 회색 판금 + 흑연색 + 호박색 띠, 자체 지정).
 */

import * as THREE from 'three';

/** 기계 색 (자체 지정) */
export const MACHINE_COLORS = {
  cover: 0xd9dcd7,
  coverDark: 0x3c4146,
  accent: 0xd98b2b,
  casting: 0x5b636a,
  castingDark: 0x464d53,
  steel: 0xa9b0b6,
  glass: 0x9cc3d6,
  screen: 0x16232c,
  light: 0xfff6dc,
} as const;

export type MachineMaterial = 'cover' | 'coverDark' | 'accent' | 'casting' | 'castingDark' | 'steel' | 'glass' | 'screen' | 'light';

const SPECS: Record<MachineMaterial, THREE.MeshStandardMaterialParameters> = {
  cover: { color: MACHINE_COLORS.cover, metalness: 0.1, roughness: 0.55 },
  coverDark: { color: MACHINE_COLORS.coverDark, metalness: 0.15, roughness: 0.6 },
  accent: { color: MACHINE_COLORS.accent, metalness: 0.1, roughness: 0.5 },
  casting: { color: MACHINE_COLORS.casting, metalness: 0.25, roughness: 0.7 },
  castingDark: { color: MACHINE_COLORS.castingDark, metalness: 0.25, roughness: 0.75 },
  steel: { color: MACHINE_COLORS.steel, metalness: 0.9, roughness: 0.3 },
  glass: { color: MACHINE_COLORS.glass, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false },
  screen: { color: MACHINE_COLORS.screen, metalness: 0.2, roughness: 0.25, emissive: 0x0b2030, emissiveIntensity: 0.6 },
  light: { color: MACHINE_COLORS.light, emissive: MACHINE_COLORS.light, emissiveIntensity: 0.9, roughness: 0.4 },
};

export function machineMaterial(kind: MachineMaterial): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ ...SPECS[kind], side: kind === 'glass' ? THREE.DoubleSide : THREE.FrontSide });
}

/** 축에 나란한 상자 (두 모서리 좌표로) */
export function slab(kind: MachineMaterial, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.Mesh {
  const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const m = new THREE.Mesh(g, machineMaterial(kind));
  if (kind === 'glass') m.renderOrder = 10;
  return m;
}

/** 축(x/y/z)을 따라 놓인 원기둥 */
export function rod(kind: MachineMaterial, axis: 'x' | 'y' | 'z', r: number, from: number, to: number, a = 0, b = 0, segments = 32): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r, r, Math.abs(to - from), segments);
  const mid = (from + to) / 2;
  if (axis === 'x') {
    g.rotateZ(Math.PI / 2);
    g.translate(mid, a, b);
  } else if (axis === 'z') {
    g.rotateX(Math.PI / 2);
    g.translate(a, b, mid);
  } else {
    g.translate(a, mid, b);
  }
  return new THREE.Mesh(g, machineMaterial(kind));
}

/** 경광등 (운전 상태 표시): 아래부터 녹색·호박색·적색 */
export class SignalTower {
  readonly object = new THREE.Group();
  private readonly lamps: THREE.MeshStandardMaterial[] = [];

  constructor(x: number, y: number, z: number) {
    this.object.add(rod('coverDark', 'z', 14, z, z + 90, x, y));
    const colors = [0x2fbf5a, 0xf0a020, 0xe2342d];
    colors.forEach((color, i) => {
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.05, roughness: 0.3, transparent: true, opacity: 0.9 });
      const g = new THREE.CylinderGeometry(26, 26, 44, 24);
      g.rotateX(Math.PI / 2);
      g.translate(x, y, z + 90 + 22 + i * 46);
      this.object.add(new THREE.Mesh(g, mat));
      this.lamps.push(mat);
    });
    this.object.add(rod('coverDark', 'z', 27, z + 90 + 3 * 46, z + 90 + 3 * 46 + 10, x, y));
  }

  /** 운전 중 = 녹색, 일시 정지 = 호박색, 알람 = 적색 */
  setState(state: 'idle' | 'running' | 'hold' | 'alarm'): void {
    const on = state === 'running' ? 0 : state === 'hold' ? 1 : state === 'alarm' ? 2 : -1;
    this.lamps.forEach((m, i) => (m.emissiveIntensity = i === on ? 1.4 : 0.05));
  }
}

/** 조작반 상자 (실제 조작은 화면 오른쪽 패널에서): 화면·키 영역이 있는 단순 상자 */
export function pendant(x: number, y: number, z: number, width = 460, height = 560): THREE.Group {
  const g = new THREE.Group();
  g.add(slab('coverDark', x - width / 2, x + width / 2, y - 60, y, z - height / 2, z + height / 2));
  g.add(slab('screen', x - width * 0.4, x + width * 0.4, y - 62, y - 59, z + height * 0.02, z + height * 0.42));
  g.add(slab('cover', x - width * 0.42, x + width * 0.42, y - 62, y - 59, z - height * 0.45, z - height * 0.05));
  // 비상 정지 버튼
  const red = new THREE.MeshStandardMaterial({ color: 0xd32b25, roughness: 0.35 });
  const btn = new THREE.Mesh(new THREE.CylinderGeometry(26, 30, 22, 24), red);
  btn.position.set(x + width * 0.32, y - 72, z - height * 0.36);
  g.add(btn);
  return g;
}
