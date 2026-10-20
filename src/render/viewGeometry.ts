/**
 * 3D 뷰어 보조: 선반 슬랜트 평면 좌표 변환, 경로 선 만들기·정리.
 *
 * 선반 좌표 (x 반경, y, z 주축) → 화면 좌표: X 축(공구대 이동 방향)이 수직에서 뒤쪽으로 θ 만큼 기운다 (슬랜트 베드).
 *   x_l → (0, sinθ, cosθ), y_l → (0, −cosθ, sinθ), z_l → 화면 x   (직교, 행렬식 +1)
 */

import * as THREE from 'three';

/** 선반 베드 경사각 [deg] */
export const LATHE_SLANT_DEG = 45;
/** 점선 길이 [mm] */
const DASH_MM = 2;
const GAP_MM = 1.5;

function slant(): { s: number; c: number } {
  const t = (LATHE_SLANT_DEG * Math.PI) / 180;
  return { s: Math.sin(t), c: Math.cos(t) };
}

/** 선반 좌표 → 화면 좌표 회전 행렬 */
export function latheBaseMatrix(): THREE.Matrix4 {
  const { s, c } = slant();
  return new THREE.Matrix4().set(0, 0, 1, 0, s, -c, 0, 0, c, s, 0, 0, 0, 0, 0, 1);
}

/** 선반 정면 보기 방향: 경사진 X-Z 평면에 수직 (선반 +y 쪽에서, X 가 화면 위로 보인다) */
export function latheFrontDirection(): THREE.Vector3 {
  const { s, c } = slant();
  return new THREE.Vector3(0, -c, s);
}

/** 선반 단면 평면의 법선: 선반 −y 쪽(뒤쪽 절반)을 남긴다 */
export function latheSectionNormal(): THREE.Vector3 {
  const { s, c } = slant();
  return new THREE.Vector3(0, c, -s);
}

/** 경로 선분 (급속은 점선) */
export function makeLines(positions: Float32Array, dashed: boolean, color: number): THREE.LineSegments {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, dashSize: DASH_MM, gapSize: GAP_MM })
    : new THREE.LineBasicMaterial({ color });
  const lines = new THREE.LineSegments(geom, material);
  if (dashed) lines.computeLineDistances();
  return lines;
}

/** 그룹 안의 선을 지우고 형상·재질을 정리한다 */
export function disposeLines(group: THREE.Group): void {
  for (const child of [...group.children]) {
    group.remove(child);
    if (child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
  }
}
