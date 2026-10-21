/**
 * 시연용 선반 설정 (UI·테스트 공용).
 *
 * - 공구 끝이 소재 기준점(끝면 Z0, 중심선 X0)에 있을 때 공구 끝 기계 좌표: X 반경 −180, Z −320
 * - 터렛 12 스테이션을 모두 채운다 (공구 번호 = 스테이션 = 보정 번호)
 * - T01 외경 황삭 R0.8, T02 외경 중황삭 80° R1.2, T03 외경 정삭 R0.4, T04 보링 바 D16 R0.4 (가상 인선 2),
 * - T05 센터 드릴 D5, T06 드릴 D20, T07 홈 바이트 폭 3, T08 절단 바이트 폭 3, T09 나사 바이트 60° (8),
 * - T10 드릴 D10, T11 외경 프로파일 35° R0.4 (부절삭날 여유 52°), T12 보링 바 D10 R0.2
 * - 보정 표 기본값은 실제 공구에 맞춘 올바른 값 (Fanuc 계열처럼 작업 좌표계는 0, 공구 보정에 모두 담는다)
 * - 소재 Ø50, 끝면 여유 1mm, 척에서 60mm 돌출
 */

import { DEFAULT_LATHE_CELL_MM } from './sim/profile';
import type { Vec3 } from '../types';
import { defaultLatheSetup, type LatheOffset, type LatheSetup, type LatheSimSetup, type LatheToolDef } from './types';

/** 전원 투입 위치 (원점 복귀 전, x 반경) */
export const LATHE_POWER_ON_POSITION: Vec3 = { x: -40, y: 0, z: -80 };

/** 공구 끝이 소재 기준점에 있을 때 공구 끝 기계 좌표 (x 반경) */
const TIP_AT_ORIGIN = { x: -180, y: 0, z: -320 };

/** 실제 공구 벡터(공구 끝 → 터렛 기준점) 를 보정 표의 X(직경)·Z 로 */
function correctOffset(t: LatheToolDef): LatheOffset {
  return { x: 2 * TIP_AT_ORIGIN.x + t.offsetX, z: TIP_AT_ORIGIN.z + t.offsetZ, r: t.noseRadius, tip: t.tip, wearX: 0, wearZ: 0 };
}

export function demoLatheTools(): Record<number, LatheToolDef> {
  return {
    1: { kind: 'turning', name: 'OD ROUGH R0.8', offsetX: 60, offsetZ: 90, noseRadius: 0.8, tip: 3 },
    2: { kind: 'turning', name: 'OD HEAVY R1.2', offsetX: 62, offsetZ: 88, noseRadius: 1.2, tip: 3 },
    // 내경 보링 바: 가상 인선 2 (인선 중심이 날 끝 아래·오른쪽), 바 지름 16 → 구멍 Ø20 이상
    4: { kind: 'boring', name: 'BORING D16 R0.4', offsetX: 40, offsetZ: 150, noseRadius: 0.4, tip: 2, barDiameter: 16 },
    6: { kind: 'drill', name: 'DRILL D20', offsetX: 0, offsetZ: 175, noseRadius: 0, tip: 0, diameter: 20 },
    // 절단 바이트: 홈 바이트와 같은 기준 (왼쪽 모서리), 날이 길다
    8: { kind: 'grooving', name: 'CUT-OFF W3', offsetX: 72, offsetZ: 96, noseRadius: 0.2, tip: 3, width: 3 },
    10: { kind: 'drill', name: 'DRILL D10', offsetX: 0, offsetZ: 160, noseRadius: 0, tip: 0, diameter: 10 },
    12: { kind: 'boring', name: 'BORING D10 R0.2', offsetX: 36, offsetZ: 140, noseRadius: 0.2, tip: 2, barDiameter: 10 },
    3: { kind: 'turning', name: 'OD FINISH R0.4', offsetX: 70, offsetZ: 100, noseRadius: 0.4, tip: 3 },
    5: { kind: 'drill', name: 'CENTER DRILL D5', offsetX: 0, offsetZ: 140, noseRadius: 0, tip: 0, diameter: 5 },
    // 홈 바이트: 기준점은 왼쪽(척 쪽) 모서리, 폭 3mm 는 +Z 쪽
    7: { kind: 'grooving', name: 'GROOVE W3', offsetX: 64, offsetZ: 95, noseRadius: 0.2, tip: 3, width: 3 },
    // 나사 바이트 60°: 기준점은 날 끝(가상 인선 8 = 아래쪽 중심)
    9: { kind: 'threading', name: 'THREAD 60', offsetX: 66, offsetZ: 92, noseRadius: 0, tip: 8, threadAngleDeg: 60 },
    // 외경 프로파일 바이트 (35° 인서트): 부절삭날이 52° 올라가 있어 오목한 형상(내려가는 경사)을 깎을 수 있다
    11: { kind: 'turning', name: 'OD PROFILE 35 R0.4', offsetX: 68, offsetZ: 98, noseRadius: 0.4, tip: 3, endClearanceDeg: 52 },
  };
}

export function demoLatheSetup(): LatheSetup {
  const s = defaultLatheSetup();
  for (const [n, t] of Object.entries(demoLatheTools())) s.toolOffsets[Number(n)] = correctOffset(t);
  return s;
}

export function demoLatheSimSetup(): LatheSimSetup {
  return {
    stock: { diameter: 50, faceAllowance: 1, stickOut: 60, chuckDiameter: 110, chuckLength: 40 },
    stockOrigin: { ...TIP_AT_ORIGIN },
    tools: demoLatheTools(),
    cellSize: DEFAULT_LATHE_CELL_MM,
  };
}
