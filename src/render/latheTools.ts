/**
 * 선반 공구 형상 (자체 제작 범용 형상): 마름모 인서트 + 클램프 나사 + 각 생크, 홈 바이트, 나사 바이트, 트위스트 드릴.
 * 좌표는 선반 좌표 (x = 반경 방향, z = 주축 방향), 원점 = 실제 가상 인선점.
 * 인서트 윗면(경사면)이 +y 를 보고, 생크는 위(+x)로 터렛 면(top)까지 뻗는다.
 * 특정 제조사 인서트·홀더 형상을 본뜨지 않는다 (국제 규격의 일반적인 인서트 각도·크기 수준).
 */

import * as THREE from 'three';
import { TIP_VECTORS } from '../core/lathe/nose';
import type { LatheToolDef } from '../core/lathe/types';
import { fluteGeometry } from './fluteGeometry';
import { metal } from './materials';

const DEG = Math.PI / 180;
/** 인서트 두께 [mm] */
const INSERT_THICKNESS_MM = 4.76;
/** 생크 단면 (z 폭 · y 높이) [mm] */
const SHANK_SECTION_MM = 20;
/** 마름모 인서트: 일반 80° (변 12.7, 부절삭날 각 5°), 프로파일용 35° (변 16.6) */
const ROUGH_INSERT = { angleDeg: 80, edge: 12.7, endDeg: 5 };
const PROFILE_INSERT = { angleDeg: 35, edge: 16.6 };
/** 나사 인서트 (정삼각형) 변 [mm] */
const THREAD_INSERT_EDGE_MM = 16;
/** 홈 인서트 높이 [mm] */
const GROOVE_INSERT_HEIGHT_MM = 10;
/** 드릴: 날 길이, 슬리브 지름 [mm] */
const DRILL_FLUTE_MM = 45;
const DRILL_SLEEVE_DIAMETER_MM = 25;

/** 평면 (u = z, v = r) 모양을 두께 t 로 밀어 선반 좌표 (x = v, y = −t/2 … +t/2 + yOffset, z = u) 로 */
function extrude(shape: THREE.Shape, t: number, yOffset = 0): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 12 });
  // (sx, sy, sz) → (x = sy, y = sz, z = sx): 순환 치환이라 면 방향이 유지된다
  g.applyMatrix4(new THREE.Matrix4().set(0, 1, 0, 0, 0, 0, 1, yOffset - t / 2, 1, 0, 0, 0, 0, 0, 0, 1));
  g.computeVertexNormals();
  return g;
}

function box(z0: number, z1: number, x0: number, x1: number, y0: number, y1: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

interface Built {
  meshes: THREE.Mesh[];
}

/**
 * 공구 하나 (기준 = 가상 인선점). top = 생크 윗면의 x (터렛 면, 실제 공구 벡터의 반경 성분).
 * 가상 인선 3 이 기준이고, 다른 번호는 x·z 를 뒤집는다.
 */
export function latheToolParts(t: LatheToolDef): THREE.Object3D {
  const top = Math.max(t.offsetX / 2, SHANK_SECTION_MM);
  const built = t.kind === 'drill' ? drill(t) : t.kind === 'boring' ? boring(t) : t.kind === 'threading' ? threading(top) : t.kind === 'grooving' ? grooving(t, top) : turning(t, top);
  const g = new THREE.Group();
  g.add(...built.meshes);
  if (t.kind !== 'drill' && t.kind !== 'threading' && t.kind !== 'boring') {
    const [kr, kz] = TIP_VECTORS[t.tip] ?? [1, 1];
    const sx = kr < 0 ? -1 : 1;
    const sz = kz < 0 ? -1 : 1;
    if (sx < 0 || sz < 0) {
      g.scale.set(sx, 1, sz);
      for (const m of built.meshes) (m.material as THREE.Material).side = THREE.DoubleSide;
    }
  }
  return g;
}

/** 외경 바이트: 마름모 인서트 (노즈 R 은 가상 인선점에서 (R, R) 인 원) + 클램프 + 생크 */
function turning(t: LatheToolDef, top: number): Built {
  const spec = t.endClearanceDeg ? { ...PROFILE_INSERT, endDeg: t.endClearanceDeg } : ROUGH_INSERT;
  const alpha = spec.angleDeg * DEG;
  const eps = spec.endDeg * DEG;
  const R = Math.max(t.noseRadius, 0.05);
  const dA = new THREE.Vector2(Math.cos(eps), Math.sin(eps));
  const dB = new THREE.Vector2(Math.cos(eps + alpha), Math.sin(eps + alpha));
  const beta = eps + alpha / 2;
  // 노즈 원 중심 C = (R, R) 에 두 변이 접하도록 꼭짓점 P0 를 정한다
  const C = new THREE.Vector2(R, R);
  const P0 = C.clone().sub(new THREE.Vector2(Math.cos(beta), Math.sin(beta)).multiplyScalar(R / Math.sin(alpha / 2)));
  const tan = R / Math.tan(alpha / 2);
  const L = spec.edge;
  const P1 = P0.clone().addScaledVector(dA, L);
  const P3 = P0.clone().addScaledVector(dB, L);
  const P2 = P1.clone().addScaledVector(dB, L);
  const TA = P0.clone().addScaledVector(dA, tan);
  const TB = P0.clone().addScaledVector(dB, tan);
  const shape = new THREE.Shape();
  shape.moveTo(TA.x, TA.y);
  shape.lineTo(P1.x, P1.y);
  shape.lineTo(P2.x, P2.y);
  shape.lineTo(P3.x, P3.y);
  shape.lineTo(TB.x, TB.y);
  const aB = Math.atan2(TB.y - C.y, TB.x - C.x);
  let aA = Math.atan2(TA.y - C.y, TA.x - C.x);
  while (aA < aB) aA += 2 * Math.PI;
  shape.absarc(C.x, C.y, R, aB, aA, false);
  const center = P0.clone().add(P2).multiplyScalar(0.5);
  const hole = new THREE.Path();
  hole.absarc(center.x, center.y, 2.6, 0, 2 * Math.PI, true);
  shape.holes.push(hole);

  const tt = INSERT_THICKNESS_MM;
  const insert = new THREE.Mesh(extrude(shape, tt), metal('insert'));
  // 클램프 나사 머리 (윗면)
  const screw = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1.4, 20), metal('blackOxide'));
  screw.position.set(center.y, tt / 2 + 0.7, center.x);
  // 시트(인서트 밑받침): 인서트를 조금 키운 모양, 노즈 쪽은 비켜서
  const seatShape = new THREE.Shape([P1, P2, P3].map((p) => p.clone().sub(center).multiplyScalar(1.1).add(center)));
  seatShape.lineTo(center.x, center.y);
  const seat = new THREE.Mesh(extrude(seatShape, SHANK_SECTION_MM - tt, -SHANK_SECTION_MM / 2), metal('blackOxide'));
  // 생크: 터렛 면까지 (윗면이 인서트 윗면과 같은 높이 = 주축 중심 높이)
  const yTop = tt / 2;
  // 인서트와 겹치지 않게 인서트 위쪽 꼭짓점부터
  const shankFrom = Math.min(Math.max(P2.y, P3.y), top - 1);
  const shank = new THREE.Mesh(
    box(center.x - SHANK_SECTION_MM / 2, center.x + SHANK_SECTION_MM / 2, shankFrom, top, yTop - SHANK_SECTION_MM, yTop),
    metal('blackOxide'),
  );
  return { meshes: [insert, screw, seat, shank] };
}

/** 홈 바이트: 기준점 = 왼쪽(−Z) 모서리, 폭 w 는 +Z 쪽 */
function grooving(t: LatheToolDef, top: number): Built {
  const w = t.width ?? 3;
  const h = GROOVE_INSERT_HEIGHT_MM;
  const r = Math.min(Math.max(t.noseRadius, 0), w / 3);
  const s = new THREE.Shape();
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  if (r > 0) s.absarc(w - r, r, r, -Math.PI / 2, 0, false);
  s.lineTo(w * 0.94, h);
  s.lineTo(w * 0.06, h);
  s.lineTo(0, r);
  if (r > 0) s.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);
  const tt = 6;
  const insert = new THREE.Mesh(extrude(s, tt), metal('insert'));
  // 날 받침 (블레이드): 폭보다 얇게, 위로
  const bladeT = w * 0.8;
  const blade = new THREE.Mesh(box(w / 2 - bladeT / 2, w / 2 + bladeT / 2, h * 0.6, h + 22, -12, tt / 2), metal('steel'));
  const shank = new THREE.Mesh(box(w / 2 - 12, w / 2 + 8, h + 22, top, tt / 2 - SHANK_SECTION_MM, tt / 2), metal('blackOxide'));
  return { meshes: [insert, blade, shank] };
}

/** 나사 바이트: 정삼각형 인서트, 한 꼭짓점(60°)이 날 끝 (가상 인선 8 = 아래 중심) */
function threading(top: number): Built {
  const e = THREAD_INSERT_EDGE_MM;
  const hgt = (e * Math.sqrt(3)) / 2;
  const s = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(e / 2, hgt), new THREE.Vector2(-e / 2, hgt)]);
  const hole = new THREE.Path();
  hole.absarc(0, (hgt * 2) / 3, 2.4, 0, 2 * Math.PI, true);
  s.holes.push(hole);
  const tt = 3.5;
  const insert = new THREE.Mesh(extrude(s, tt), metal('insert'));
  const screw = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 1.2, 20), metal('blackOxide'));
  screw.position.set((hgt * 2) / 3, tt / 2 + 0.6, 0);
  const shank = new THREE.Mesh(box(-SHANK_SECTION_MM / 2, SHANK_SECTION_MM / 2, hgt * 0.55, top, tt / 2 - SHANK_SECTION_MM, tt / 2), metal('blackOxide'));
  return { meshes: [insert, screw, shank] };
}

/**
 * 내경 보링 바: 날 끝이 원점 (가상 인선 2 = 위 왼쪽), 둥근 바가 +Z 로 터렛까지, 끝에 작은 55° 인서트.
 * 바 중심은 날 끝보다 아래(−x), 터렛 쪽 끝에서 홀더 블록이 터렛 면(top)까지 올라간다.
 */
function boring(t: LatheToolDef): Built {
  const barR = (t.barDiameter ?? 16) / 2;
  const top = t.offsetX / 2;
  const cx = -barR * 1.1;
  const len = Math.max(30, t.offsetZ - 10);
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(barR, barR, len, 32), metal('blackOxide'));
  bar.rotation.x = Math.PI / 2;
  bar.position.set(cx, 0, len / 2 + 2);
  // 인서트: 날 끝에서 −x·+z 로 펼쳐지는 작은 마름모 (윗면 = 주축 중심 높이)
  const R = Math.max(t.noseRadius, 0.05);
  const s = new THREE.Shape();
  s.moveTo(0, R);
  s.lineTo(6, 0.4);
  s.lineTo(9, -5);
  s.lineTo(3, -6);
  s.lineTo(R * 0.3, -0.2);
  s.absarc(R, R * 0.2, R, Math.PI * 1.1, Math.PI * 0.6, true);
  const insert = new THREE.Mesh(extrude(s, 3), metal('insert'));
  // 홀더 블록 (터렛 면까지)
  const block = new THREE.Mesh(box(len - 28, len + 4, cx - barR - 4, top, -14, 14), metal('steel'));
  return { meshes: [bar, insert, block] };
}

/** 트위스트 드릴: 날 끝이 원점, +Z 로 날부 → 슬리브 (터렛 면까지는 터렛 쪽에서 그린다) */
function drill(t: LatheToolDef): Built {
  const r = (t.diameter ?? 5) / 2;
  const flute = new THREE.Mesh(
    fluteGeometry({ radius: r, length: DRILL_FLUTE_MM, flutes: 2, helixDeg: 30, tip: 'drill', pointAngleDeg: t.pointAngleDeg ?? 118 }),
    metal('carbide'),
  );
  const sleeveLen = Math.max(10, t.offsetZ - DRILL_FLUTE_MM);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(DRILL_SLEEVE_DIAMETER_MM / 2, DRILL_SLEEVE_DIAMETER_MM / 2, sleeveLen, 32), metal('steel'));
  sleeve.rotation.x = Math.PI / 2;
  sleeve.position.z = DRILL_FLUTE_MM + sleeveLen / 2;
  return { meshes: [flute, sleeve] };
}
