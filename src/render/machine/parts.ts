/**
 * 기계 외관 공통 부품 (자체 디자인): 색 구성, 판금 상자, 유리창, 경광등, 조작반 상자.
 * 특정 제조사 기계의 색·로고·외관을 본뜨지 않는다 (밝은 회색 판금 + 흑연색 + 호박색 띠, 자체 지정).
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { brushedTexture, noiseTexture } from './textures';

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
  rubber: 0x1b1d20,
} as const;

export type MachineMaterial = 'cover' | 'coverDark' | 'accent' | 'casting' | 'castingDark' | 'steel' | 'glass' | 'screen' | 'light' | 'rubber';

type Spec = THREE.MeshPhysicalMaterialParameters & { texture?: 'paint' | 'paintDark' | 'cast' | 'brushed' };

/** 도장면은 클리어코트(광택 층), 주물은 얼룩, 스테인리스는 헤어라인 질감 */
const SPECS: Record<MachineMaterial, Spec> = {
  cover: { color: 0xffffff, texture: 'paint', metalness: 0.05, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.25 },
  coverDark: { color: 0xffffff, texture: 'paintDark', metalness: 0.1, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.35 },
  accent: { color: MACHINE_COLORS.accent, metalness: 0.05, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.2 },
  casting: { color: 0xffffff, texture: 'cast', metalness: 0.2, roughness: 0.72 },
  castingDark: { color: 0xc8ccd0, texture: 'cast', metalness: 0.2, roughness: 0.78 },
  steel: { color: 0xb4bac0, texture: 'brushed', metalness: 0.88, roughness: 0.34, envMapIntensity: 0.75 },
  glass: {
    color: MACHINE_COLORS.glass,
    metalness: 0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.6,
  },
  screen: { color: MACHINE_COLORS.screen, metalness: 0.2, roughness: 0.15, clearcoat: 1, emissive: 0x0b2030, emissiveIntensity: 0.6 },
  light: { color: MACHINE_COLORS.light, emissive: MACHINE_COLORS.light, emissiveIntensity: 0.9, roughness: 0.4 },
  rubber: { color: MACHINE_COLORS.rubber, metalness: 0, roughness: 0.92 },
};

/** 질감은 한 번만 만든다 (모든 부품이 같이 쓴다) */
const textures = new Map<string, THREE.Texture>();
function texture(kind: NonNullable<Spec['texture']>): THREE.Texture {
  let t = textures.get(kind);
  if (!t) {
    t =
      kind === 'paint'
        ? noiseTexture({ base: MACHINE_COLORS.cover, spread: 7 })
        : kind === 'paintDark'
          ? noiseTexture({ base: MACHINE_COLORS.coverDark, spread: 6 })
          : kind === 'cast'
            ? noiseTexture({ base: MACHINE_COLORS.casting, spread: 22, blotches: 36 })
            : brushedTexture(MACHINE_COLORS.steel);
    t.repeat.set(2, 2);
    textures.set(kind, t);
  }
  return t;
}

export function machineMaterial(kind: MachineMaterial): THREE.MeshPhysicalMaterial {
  const { texture: tex, ...spec } = SPECS[kind];
  const m = new THREE.MeshPhysicalMaterial({ ...spec, side: kind === 'glass' ? THREE.DoubleSide : THREE.FrontSide });
  if (tex) m.map = texture(tex);
  return m;
}

/** 모서리 둥글기 [mm]: 판금·주물 모서리를 살짝 둥글게 (얇은 판은 작게) */
const MAX_EDGE_RADIUS_MM = 18;
const EDGE_RADIUS_RATIO = 0.12;

/** 축에 나란한 상자 (두 모서리 좌표로). 유리 외에는 모서리를 둥글게 */
export function slab(kind: MachineMaterial, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.Mesh {
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  const d = Math.abs(z1 - z0);
  const r = Math.min(MAX_EDGE_RADIUS_MM, Math.min(w, h, d) * EDGE_RADIUS_RATIO);
  const g = kind === 'glass' || r < 0.5 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, r);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const m = new THREE.Mesh(g, machineMaterial(kind));
  if (kind === 'glass') m.renderOrder = 10;
  else addEdges(m);
  return m;
}

/** 모서리 윤곽선 색·투명도 (도면처럼 형상이 또렷하게 보이게) */
const EDGE_COLOR = 0x1a1f24;
const EDGE_OPACITY = 0.32;
/** 이 각도보다 꺾인 모서리에만 선을 그린다 [deg] */
const EDGE_ANGLE_DEG = 40;
let edgeMaterial: THREE.LineBasicMaterial | undefined;

/** 메시에 모서리 윤곽선을 붙인다 (자식으로: 함께 움직인다) */
export function addEdges(mesh: THREE.Mesh, angleDeg = EDGE_ANGLE_DEG): void {
  edgeMaterial ??= new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: EDGE_OPACITY });
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, angleDeg), edgeMaterial);
  lines.userData.edges = true;
  mesh.add(lines);
}

/** 표지·명판 (평면에 붙인 그림). 면 방향: −y = 앞면, +x / −x = 옆면 */
export function decal(tex: THREE.Texture, cx: number, cy: number, cz: number, w: number, h: number, facing: '-y' | '+x' | '-x' = '-y'): THREE.Mesh {
  const g = new THREE.PlaneGeometry(w, h);
  // 평면은 +z 를 본다: X 축으로 세우면 −y(앞)를 보고 그림 위쪽이 +z 가 된다. 옆면은 Z 축으로 돌린다
  g.rotateX(Math.PI / 2);
  if (facing === '+x') g.rotateZ(Math.PI / 2);
  else if (facing === '-x') g.rotateZ(-Math.PI / 2);
  g.translate(cx, cy, cz);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2 }));
  return m;
}

/** 환기구: 가로 홈 여러 줄 (앞면 −y 또는 옆면) */
export function grille(x0: number, x1: number, y: number, z0: number, z1: number, rows = 8): THREE.Group {
  const g = new THREE.Group();
  const pitch = (z1 - z0) / rows;
  for (let i = 0; i < rows; i++) {
    const z = z0 + i * pitch + pitch * 0.3;
    g.add(slab('rubber', x0, x1, y - 3, y + 1, z, z + pitch * 0.4));
  }
  return g;
}

/** 육각 볼트 머리 (축 방향 axis 로 박힌) */
export function bolt(x: number, y: number, z: number, axis: 'x' | 'y' | 'z', r = 9): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r, r, r * 0.7, 6);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return new THREE.Mesh(g, machineMaterial('steel'));
}

/** 유리창 둘레 고무 패킹 (앞면 −y 쪽 창) */
export function gasket(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, t = 14): THREE.Group {
  const g = new THREE.Group();
  g.add(slab('rubber', x0 - t, x1 + t, y0, y1, z0 - t, z0));
  g.add(slab('rubber', x0 - t, x1 + t, y0, y1, z1, z1 + t));
  g.add(slab('rubber', x0 - t, x0, y0, y1, z0, z1));
  g.add(slab('rubber', x1, x1 + t, y0, y1, z0, z1));
  return g;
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
