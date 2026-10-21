/**
 * 나선 날 형상 (엔드밀·드릴 날부, 자체 제작 범용 형상): 날 수만큼 홈이 파인 단면을 나선각만큼 비틀며 쌓는다.
 * 축은 +Z, 공구 끝이 z = 0. 끝 모양(평평 / 볼 / 코너 R / 드릴 선단)은 끝 쪽 단면을 줄여서 만든다.
 */

import * as THREE from 'three';

export type FluteTip = 'flat' | 'ball' | 'bull' | 'drill' | 'chamfer';

export interface FluteParams {
  radius: number;
  /** 날부 길이 [mm] */
  length: number;
  flutes: number;
  /** 나선각 [deg] */
  helixDeg: number;
  tip: FluteTip;
  /** 코너 반경 (bull) */
  cornerRadius?: number;
  /** 드릴·모따기 선단각 [deg] */
  pointAngleDeg?: number;
  /** 모따기 공구 끝 반경 */
  tipRadius?: number;
}

/** 심재 반경 비율 (홈 바닥) */
const CORE_RATIO = 0.55;
/** 날 끝 랜드(원통면) 비율: 한 날 간격 중 이만큼은 바깥 반경 */
const LAND_FRACTION = 0.2;
/** 홈 모양 지수 (작을수록 홈이 넓고 둥글다) */
const GULLET_EXPONENT = 0.7;
const SAMPLES_PER_FLUTE = 24;
const BODY_RINGS = 40;
const TIP_RINGS = 14;
const DEG = Math.PI / 180;

/** 단면 반경 비율 (각도 θ, 비틀림 없음) */
function sectionRatio(theta: number, flutes: number): number {
  const phase = ((((theta * flutes) / (2 * Math.PI)) % 1) + 1) % 1;
  if (phase < LAND_FRACTION) return 1;
  const t = (phase - LAND_FRACTION) / (1 - LAND_FRACTION);
  return 1 - (1 - CORE_RATIO) * Math.pow(Math.sin(Math.PI * t), GULLET_EXPONENT);
}

/** 공구 끝에서 높이 z 의 단면 축소 비율 (끝 모양) */
function tipScale(p: FluteParams, z: number): number {
  const R = p.radius;
  switch (p.tip) {
    case 'flat':
      return 1;
    case 'ball':
      return z >= R ? 1 : Math.sqrt(Math.max(0, 1 - ((R - z) / R) ** 2));
    case 'bull': {
      const rc = Math.min(Math.max(p.cornerRadius ?? 0, 0), R);
      if (z >= rc || rc === 0) return 1;
      return (R - rc + Math.sqrt(Math.max(0, rc * rc - (rc - z) ** 2))) / R;
    }
    case 'drill': {
      const h = tipHeight(p);
      return z >= h ? 1 : z / h;
    }
    case 'chamfer': {
      const h = tipHeight(p);
      const tip = chamferTip(p);
      return z >= h || h === 0 ? 1 : (tip + ((R - tip) * z) / h) / R;
    }
  }
}

export function tipHeight(p: FluteParams): number {
  const R = p.radius;
  if (p.tip === 'ball') return R;
  if (p.tip === 'bull') return Math.min(Math.max(p.cornerRadius ?? 0, 0), R);
  if (p.tip === 'drill') return R / Math.tan(((p.pointAngleDeg ?? 118) / 2) * DEG);
  if (p.tip === 'chamfer') return (R - chamferTip(p)) / Math.tan(((p.pointAngleDeg ?? 90) / 2) * DEG);
  return 0;
}

function chamferTip(p: FluteParams): number {
  return Math.min(Math.max(p.tipRadius ?? 0, 0), p.radius);
}

export function fluteGeometry(p: FluteParams): THREE.BufferGeometry {
  const R = p.radius;
  const n = Math.max(1, Math.round(p.flutes));
  const M = SAMPLES_PER_FLUTE * n;
  const tipH = Math.min(tipHeight(p), p.length);
  // 끝 부분은 촘촘히
  const zs: number[] = [];
  if (tipH > 0) for (let i = 0; i < TIP_RINGS; i++) zs.push((tipH * i) / TIP_RINGS);
  for (let i = 0; i <= BODY_RINGS; i++) zs.push(tipH + ((p.length - tipH) * i) / BODY_RINGS);
  const twistPerMm = Math.tan(p.helixDeg * DEG) / R;

  const pos: number[] = [];
  for (const z of zs) {
    const s = tipScale(p, z);
    for (let j = 0; j < M; j++) {
      const theta = (2 * Math.PI * j) / M;
      const r = R * s * sectionRatio(theta, n);
      const a = theta + z * twistPerMm;
      pos.push(r * Math.cos(a), r * Math.sin(a), z);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i + 1 < zs.length; i++) {
    for (let j = 0; j < M; j++) {
      const a = i * M + j;
      const b = i * M + ((j + 1) % M);
      const c = (i + 1) * M + j;
      const d = (i + 1) * M + ((j + 1) % M);
      idx.push(a, b, d, a, d, c);
    }
  }
  // 아래(평평한 끝)·위 뚜껑
  const capBottom = pos.length / 3;
  pos.push(0, 0, zs[0] ?? 0);
  for (let j = 0; j < M; j++) idx.push(capBottom, (j + 1) % M, j);
  const capTop = pos.length / 3;
  const last = (zs.length - 1) * M;
  pos.push(0, 0, zs.at(-1) ?? p.length);
  for (let j = 0; j < M; j++) idx.push(capTop, last + j, last + ((j + 1) % M));

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * 축 대칭 형상 (홀더·생크·주축 머리): (반경, z) 꺾은선을 Z 축 둘레로 돌린다.
 * THREE.LatheGeometry 는 Y 축 둘레라 Z 축으로 세운다.
 */
export function revolve(profile: readonly [number, number][], segments = 48): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    segments,
  );
  g.rotateX(Math.PI / 2);
  return g;
}
