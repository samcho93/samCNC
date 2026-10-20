/**
 * 실사풍 렌더링 환경 (자체 제작): 공장 바닥(콘크리트 질감), 배경 그라데이션, 반구광 + 그림자 주광 + 보조광.
 * 그림자는 기계 크기에 맞춘 주광 하나만 (저사양 PC 고려: 그림자 지도 2048, 부드러운 PCF).
 */

import * as THREE from 'three';
import { noiseTexture } from './machine/textures';

const SHADOW_MAP_SIZE = 2048;
/** 기본 화면 / 실사풍 화면의 조명 세기 */
export const PLAIN_LIGHT = { ambient: 0.9, sun: 2.2 } as const;
const STUDIO_LIGHT = { ambient: 0.25, sun: 0.8, exposure: 1.05 } as const;
const MAX_PIXEL_RATIO = 2;
const STUDIO_MIN_PIXEL_RATIO = 1.5;
/** 바닥을 기계보다 이만큼 넓게 [배] */
const FLOOR_SCALE = 3;

export interface Studio {
  readonly objects: THREE.Object3D[];
  readonly background: THREE.Texture;
  dispose(): void;
}

/**
 * @param bounds 기계 전체 범위 (화면 좌표)
 */
export function createStudio(bounds: THREE.Box3): Studio {
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);

  // 바닥: 콘크리트 (얼룩진 회색, 반사 약간)
  const floorTex = noiseTexture({ base: 0x8a8d8e, spread: 26, blotches: 40, size: 512 });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(6, 6);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(span * FLOOR_SCALE, span * FLOOR_SCALE),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85, metalness: 0 }),
  );
  floor.position.set(center.x, center.y, bounds.min.z - 1);
  floor.receiveShadow = true;
  floor.userData.studio = true;

  // 바닥에 칠한 안전 구역 선 (노란색)
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe5b42c, roughness: 0.6 });
  const margin = 220;
  const lines: THREE.Mesh[] = [];
  const x0 = bounds.min.x - margin;
  const x1 = bounds.max.x + margin;
  const y0 = bounds.min.y - margin;
  const y1 = bounds.max.y + margin;
  const w = 60;
  for (const [ax0, ax1, ay0, ay1] of [
    [x0, x1, y0, y0 + w],
    [x0, x1, y1 - w, y1],
    [x0, x0 + w, y0, y1],
    [x1 - w, x1, y0, y1],
  ] as const) {
    const g = new THREE.PlaneGeometry(ax1 - ax0, ay1 - ay0);
    const m = new THREE.Mesh(g, lineMat);
    m.position.set((ax0 + ax1) / 2, (ay0 + ay1) / 2, bounds.min.z - 0.5);
    m.receiveShadow = true;
    lines.push(m);
  }

  // 빛: 하늘·바닥 반구광, 그림자를 만드는 주광(앞 왼쪽 위), 보조광(뒤 오른쪽)
  const hemi = new THREE.HemisphereLight(0xeef3ff, 0x5a5650, 1.1);
  const key = new THREE.DirectionalLight(0xfff4e6, 2.4);
  key.position.set(center.x - span * 0.6, center.y - span * 0.9, center.z + span * 1.2);
  key.target.position.copy(center);
  key.castShadow = true;
  key.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const half = span * 0.9;
  const cam = key.shadow.camera;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  cam.bottom = -half;
  cam.near = 1;
  cam.far = span * 4;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 2;
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
  fill.position.set(center.x + span, center.y + span * 0.6, center.z + span * 0.4);

  const background = gradientTexture('#5d6670', '#1f2428');
  const objects: THREE.Object3D[] = [floor, ...lines, hemi, key, key.target, fill];
  return {
    objects,
    background,
    dispose: () => {
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      floorTex.dispose();
      for (const l of lines) l.geometry.dispose();
      lineMat.dispose();
      background.dispose();
      key.shadow.map?.dispose();
    },
  };
}

/** 위→아래 세로 그라데이션 배경 */
function gradientTexture(top: string, bottom: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, c.height);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface StudioTarget {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** 기본 화면용 조명 (실사풍에서는 약하게) */
  ambient: THREE.AmbientLight;
  sun: THREE.DirectionalLight;
  /** 그림자를 켤 물체들의 그룹 */
  roots: THREE.Object3D[];
}

/** 실사풍 환경을 켜거나(bounds) 끈다(undefined). 이전 환경은 정리한다 */
export function applyStudio(t: StudioTarget, prev: Studio | undefined, bounds: THREE.Box3 | undefined): Studio | undefined {
  if (prev) {
    for (const o of prev.objects) t.scene.remove(o);
    prev.dispose();
  }
  const on = bounds !== undefined;
  t.renderer.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  t.renderer.toneMappingExposure = on ? STUDIO_LIGHT.exposure : 1;
  t.renderer.shadowMap.enabled = on;
  t.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // 실사풍에서는 화소를 더 촘촘히 그려 가장자리를 매끈하게 (초표본화)
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  t.renderer.setPixelRatio(on ? Math.min(MAX_PIXEL_RATIO, Math.max(dpr, STUDIO_MIN_PIXEL_RATIO)) : Math.min(dpr, MAX_PIXEL_RATIO));
  t.ambient.intensity = on ? STUDIO_LIGHT.ambient : PLAIN_LIGHT.ambient;
  t.sun.intensity = on ? STUDIO_LIGHT.sun : PLAIN_LIGHT.sun;
  if (!bounds) {
    t.scene.background = null;
    return undefined;
  }
  const studio = createStudio(bounds);
  t.scene.add(...studio.objects);
  t.scene.background = studio.background;
  for (const root of t.roots) enableShadows(root);
  return studio;
}

/** 메시마다 그림자 드리우기·받기 (유리처럼 반투명한 것은 받기만) */
export function enableShadows(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.Material;
    o.castShadow = !m.transparent;
    o.receiveShadow = true;
  });
}
