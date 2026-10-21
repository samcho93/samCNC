/**
 * 시연용 기계 설정 (소재·공구·보정 기본값). UI 와 테스트(샘플 회귀 검사)가 같은 값을 쓴다.
 */

import { defaultSetup, type MachineSetup } from './interp';
import { DEFAULT_CELL_SIZE_MM, type SimSetup } from './sim/mill/simulator';
import type { Vec3 } from './types';

/**
 * 시연용 소재의 실제 위치 (기계 좌표): 소재 윗면 기준점이 기계 X-250 Y-150 Z-400.
 * G54 기본값도 같은 위치로 맞춰 두었다 (학생이 다시 측정해 바꿀 수 있다).
 */
export const DEMO_STOCK_ORIGIN: Vec3 = { x: -250, y: -150, z: -400 };

/** 전원 투입 위치 (원점 복귀 전) */
export const POWER_ON_POSITION: Vec3 = { x: -120, y: -90, z: -60 };

export function demoMachineSetup(): MachineSetup {
  const setup = defaultSetup();
  setup.workOffsets.G54 = { ...DEMO_STOCK_ORIGIN };
  setup.lengthOffsets = { 1: 100, 2: 120, 3: 90, 4: 130, 5: 95, 6: 85 };
  setup.radiusOffsets = { 1: 5, 3: 3, 5: 4 };
  return setup;
}

/**
 * 소재 X-5~85 Y-5~65 Z-20~0 (기준점 기준). 공구: T1 플랫 D10 (길이 100), T2 드릴 D6 (120), T3 플랫 D6 (90),
 * T4 드릴 D10 (130), T5 볼 D8 (95). 보정 표 기본값은 실제 공구와 같다.
 */
export function demoSimSetup(): SimSetup {
  return {
    stock: { min: { x: -5, y: -5, z: -20 }, max: { x: 85, y: 65, z: 0 } },
    stockWorkOffset: 'G54',
    stockOrigin: { ...DEMO_STOCK_ORIGIN },
    tools: {
      1: { kind: 'flat', diameter: 10, length: 100, fluteLength: 25, name: 'FLAT D10' },
      2: { kind: 'drill', diameter: 6, length: 120, fluteLength: 40, name: 'DRILL D6' },
      3: { kind: 'flat', diameter: 6, length: 90, fluteLength: 18, name: 'FLAT D6' },
      4: { kind: 'drill', diameter: 10, length: 130, fluteLength: 50, name: 'DRILL D10' },
      5: { kind: 'ball', diameter: 8, length: 95, fluteLength: 20, name: 'BALL D8' },
      6: { kind: 'chamfer', diameter: 10, tipDiameter: 1, pointAngleDeg: 90, flutes: 2, length: 85, fluteLength: 8, name: 'CHAMFER D10 90' },
    },
    cellSize: DEFAULT_CELL_SIZE_MM,
  };
}
