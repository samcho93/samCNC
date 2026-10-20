/**
 * 인선 R 보정 (G41/G42) 후처리.
 *
 * 머시닝센터 반경 보정 엔진(applyCutterComp)을 그대로 쓴다: 선반 ZX 평면을 (x' = Z, y' = 반경) 의 XY 평면으로 옮겨
 * 인선 중심 경로를 구한 뒤, 가상 인선 번호로 "인선 중심 → 가상 인선점" 만큼 되돌린다.
 * G42 (외경, −Z 방향 진행) 이면 공구가 경로의 오른쪽(+X 쪽)에 있다.
 */

import { applyCutterComp, type CompReporter } from '../interp/cutterComp';
import { vec } from '../interp/geom';
import { isMotion, type Motion, type TimelineItem } from '../interp/types';
import type { Vec3 } from '../types';
import type { LatheSetup } from './types';

/** 가상 인선 번호 → 인선 중심 − 가상 인선점 (반경 r, z) 의 R 배수. 후면 공구대(X+ 위, Z+ 오른쪽) 기준
 *    2 6 1
 *    7 0 5      (3 = 일반 외경 바이트, 2 = 일반 내경 보링 바이트, 0·9 = 중심)
 *    3 8 4
 */
export const TIP_VECTORS: Readonly<Record<number, readonly [number, number]>> = {
  0: [0, 0],
  1: [-1, -1],
  2: [-1, 1],
  3: [1, 1],
  4: [1, -1],
  5: [0, -1],
  6: [-1, 0],
  7: [0, 1],
  8: [1, 0],
  9: [0, 0],
};

const toPlane = (p: Vec3): Vec3 => vec(p.z, p.x, 0);
const fromPlane = (p: Vec3): Vec3 => vec(p.y, 0, p.x);

/** 인선 중심 − 가상 인선점 (x 반경, z) */
export function tipVector(tip: number, r: number): Vec3 {
  const [kr, kz] = TIP_VECTORS[tip] ?? [0, 0];
  return vec(kr * r, 0, kz * r);
}

export function applyNoseComp(timeline: TimelineItem[], em: CompReporter, setup: LatheSetup): TimelineItem[] {
  if (!timeline.some((t) => isMotion(t) && t.comp)) return timeline;

  const mapped: TimelineItem[] = timeline.map((item) => {
    if (!isMotion(item)) return item;
    const m: Motion = { ...item, start: toPlane(item.start), end: toPlane(item.end) };
    if (m.kind === 'arc' && item.kind === 'arc') {
      m.center = toPlane(item.center);
      m.plane = 'XY';
    }
    if (item.comp) m.comp = { ...item.comp, radius: setup.toolOffsets[item.ctx.lengthOffsetNumber]?.r ?? 0 };
    return m;
  });

  return applyCutterComp(mapped, em).map((item) => {
    if (!isMotion(item)) return item;
    const back: Motion = { ...item, start: fromPlane(item.start), end: fromPlane(item.end) };
    if (back.kind === 'arc' && item.kind === 'arc') {
      back.center = fromPlane(item.center);
      back.plane = 'ZX';
    }
    if (back.comp) {
      // 인선 중심 경로 → 가상 인선점 경로 (시작 블록의 시작점·취소 블록의 끝점은 보정 전 위치 그대로)
      const o = setup.toolOffsets[back.ctx.lengthOffsetNumber];
      const tv = tipVector(o?.tip ?? 0, o?.r ?? 0);
      const sub = (p: Vec3): Vec3 => vec(p.x - tv.x, 0, p.z - tv.z);
      if (back.comp.phase !== 'start') back.start = sub(back.start);
      if (back.comp.phase !== 'cancel') back.end = sub(back.end);
      if (back.kind === 'arc') back.center = sub(back.center);
    }
    return back;
  });
}
