/**
 * 선반 공구 모델 (자체 제작 단순 형상): 인선 원 + 삼각 인서트 + 사각 홀더, 또는 드릴.
 * 기준점은 실제 가상 인선점 (선반 좌표: x 반경, z). 인서트·홀더는 가상 인선 번호의 반대쪽(몸통 쪽)으로 뻗는다.
 */

import * as THREE from 'three';
import { TIP_VECTORS } from '../core/lathe/nose';
import type { LatheToolDef } from '../core/lathe/types';
import { THEME } from './theme';

const INSERT_SIZE_MM = 12;
const HOLDER_SECTION_MM = 16;
const HOLDER_LENGTH_MM = 60;
const MIN_NOSE_DRAW_MM = 0.3;
const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_INSERT_HALF_DEG = 30;
const PROFILE_INSERT_HALF_DEG = 17.5;

export class LatheToolModel {
  readonly object = new THREE.Group();
  private current: LatheToolDef | undefined;

  setTool(tool: LatheToolDef | undefined): void {
    if (tool === this.current) return;
    this.current = tool;
    this.clear();
    if (!tool) return;
    const parts =
      tool.kind === 'drill'
        ? drill(tool)
        : tool.kind === 'grooving'
          ? grooving(tool)
          : tool.kind === 'threading'
            ? threading(tool)
            : turning(tool);
    this.object.add(...parts);
  }

  /** 실제 가상 인선점 위치 (선반 좌표) */
  setPosition(x: number, y: number, z: number): void {
    this.object.position.set(x, y, z);
  }

  dispose(): void {
    this.clear();
  }

  private clear(): void {
    for (const child of [...this.object.children]) {
      this.object.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }
}

function turning(t: LatheToolDef): THREE.Mesh[] {
  const [kr, kz] = TIP_VECTORS[t.tip] ?? [0, 0];
  const R = Math.max(t.noseRadius, MIN_NOSE_DRAW_MM);
  // 인선 중심 (가상 인선점 기준)
  const cr = kr * t.noseRadius;
  const cz = kz * t.noseRadius;
  // 몸통 방향: 인선 중심에서 가상 인선점 반대쪽. 중심형(0, 9)은 +X(바깥)
  let br = kr;
  let bz = kz;
  if (br === 0 && bz === 0) br = 1;
  const bl = Math.hypot(br, bz);
  br /= bl;
  bz /= bl;

  const insertMat = new THREE.MeshLambertMaterial({ color: THEME.toolFlute, side: THREE.DoubleSide });
  const holderMat = new THREE.MeshLambertMaterial({ color: THEME.holder });

  // 인서트: 인선 중심에서 몸통 방향으로 벌어진 삼각형 (선반 x-z 평면, y 두께 얇게).
  // 부절삭날 여유각이 있는 프로파일 바이트는 좁은 35° 인서트로 그린다
  const spread = (t.endClearanceDeg ? PROFILE_INSERT_HALF_DEG : DEFAULT_INSERT_HALF_DEG) * DEG_TO_RAD;
  const rot = (a: number): [number, number] => [br * Math.cos(a) - bz * Math.sin(a), br * Math.sin(a) + bz * Math.cos(a)];
  const [r1, z1] = rot(spread);
  const [r2, z2] = rot(-spread);
  const verts = new Float32Array([
    cr, 0, cz,
    cr + r1 * INSERT_SIZE_MM, 0, cz + z1 * INSERT_SIZE_MM,
    cr + r2 * INSERT_SIZE_MM, 0, cz + z2 * INSERT_SIZE_MM,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.computeVertexNormals();
  const insert = new THREE.Mesh(g, insertMat);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(R, 12, 8), insertMat.clone());
  nose.position.set(cr, 0, cz);

  // 홀더: 인서트 뒤에서 +X(바깥)로 뻗는 사각 막대
  const holder = new THREE.Mesh(new THREE.BoxGeometry(HOLDER_LENGTH_MM, HOLDER_SECTION_MM, HOLDER_SECTION_MM), holderMat);
  holder.position.set(cr + br * INSERT_SIZE_MM + HOLDER_LENGTH_MM / 2, 0, cz + bz * INSERT_SIZE_MM);
  return [insert, nose, holder];
}

function drill(t: LatheToolDef): THREE.Mesh[] {
  const r = (t.diameter ?? 1) / 2;
  const half = ((t.pointAngleDeg ?? 118) / 2) * DEG_TO_RAD;
  const coneLen = r / Math.tan(half);
  const bodyLen = 40;
  const mat = new THREE.MeshLambertMaterial({ color: THEME.toolFlute });
  // 선반 z 축 방향 원기둥 (Three 원기둥은 y 축이므로 x 축으로 돌려 z 를 향하게)
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r, coneLen, 16), mat);
  cone.rotation.x = -Math.PI / 2; // 꼭짓점이 −z
  cone.position.z = coneLen / 2;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r, bodyLen, 16), mat.clone());
  body.rotation.x = Math.PI / 2;
  body.position.z = coneLen + bodyLen / 2;
  return [cone, body];
}

/** 홈 바이트: 기준점(왼쪽 모서리)에서 +Z 로 폭 w, +X 로 뻗는 얇은 날 + 홀더 */
function grooving(t: LatheToolDef): THREE.Mesh[] {
  const w = t.width ?? 3;
  const bladeLen = 14;
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(bladeLen, HOLDER_SECTION_MM / 3, w),
    new THREE.MeshLambertMaterial({ color: THEME.toolFlute }),
  );
  blade.position.set(bladeLen / 2, 0, w / 2);
  const holder = new THREE.Mesh(
    new THREE.BoxGeometry(HOLDER_LENGTH_MM, HOLDER_SECTION_MM, HOLDER_SECTION_MM),
    new THREE.MeshLambertMaterial({ color: THEME.holder }),
  );
  holder.position.set(bladeLen + HOLDER_LENGTH_MM / 2, 0, w / 2);
  return [blade, holder];
}

/** 나사 바이트: 날 끝(기준점)이 −X 를 향한 V 형 날 + 홀더 */
function threading(t: LatheToolDef): THREE.Mesh[] {
  const half = ((t.threadAngleDeg ?? 60) / 2) * DEG_TO_RAD;
  const h = 5;
  const wHalf = h * Math.tan(half);
  const verts = new Float32Array([0, 0, 0, h, 0, -wHalf, h, 0, wHalf]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.computeVertexNormals();
  const insert = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: THEME.toolFlute, side: THREE.DoubleSide }));
  const holder = new THREE.Mesh(
    new THREE.BoxGeometry(HOLDER_LENGTH_MM, HOLDER_SECTION_MM, HOLDER_SECTION_MM),
    new THREE.MeshLambertMaterial({ color: THEME.holder }),
  );
  holder.position.set(h + HOLDER_LENGTH_MM / 2, 0, 0);
  return [insert, holder];
}
