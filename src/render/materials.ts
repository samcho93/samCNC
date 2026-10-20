/**
 * 공구·홀더용 금속 재질 (자체 지정 색). 금속 느낌은 PathViewer 의 환경 조명(scene.environment)에서 나온다.
 * 소재는 깎인 면 색 구분이 중요해 기존 램버트 재질을 그대로 쓴다.
 */

import * as THREE from 'three';

export type MetalKind = 'coated' | 'carbide' | 'steel' | 'blackOxide' | 'painted' | 'insert';

const SPECS: Record<MetalKind, { color: number; metalness: number; roughness: number }> = {
  /** 코팅된 날부 (금색 계열 TiN 코팅 느낌) */
  coated: { color: 0xd8b25a, metalness: 0.85, roughness: 0.28 },
  /** 초경 생크 (밝은 회색) */
  carbide: { color: 0xb9bec4, metalness: 0.9, roughness: 0.25 },
  /** 강철 홀더 (연마 면) */
  steel: { color: 0x8c949b, metalness: 0.9, roughness: 0.38 },
  /** 흑착색 홀더·클램프 */
  blackOxide: { color: 0x3b4046, metalness: 0.7, roughness: 0.45 },
  /** 도장된 주축 머리·터렛 */
  painted: { color: 0x59626b, metalness: 0.2, roughness: 0.6 },
  /** 인서트 (어두운 코팅) */
  insert: { color: 0x2f3337, metalness: 0.6, roughness: 0.32 },
};

export function metal(kind: MetalKind, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const s = SPECS[kind];
  return new THREE.MeshStandardMaterial({ color: s.color, metalness: s.metalness, roughness: s.roughness, side });
}

/** 그룹 아래 메시의 형상·재질 정리 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    // 윤곽선은 재질을 함께 쓰므로 형상만 정리한다
    if (o instanceof THREE.LineSegments && o.userData.edges === true) {
      o.geometry.dispose();
      return;
    }
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats as THREE.Material[]) m.dispose();
  });
}
