/**
 * 시연용 기계 설정 (소재·공구·보정 기본값). UI 와 테스트(샘플 회귀 검사)가 같은 값을 쓴다.
 */

import { defaultSetup, type MachineSetup } from './interp';
import { DEFAULT_CELL_SIZE_MM, type SimSetup } from './sim/mill/simulator';
import { isHoleTool, type ToolTable } from './sim/mill/tool';
import type { Vec3 } from './types';

/**
 * 시연용 소재의 실제 위치 (기계 좌표): 소재 윗면 기준점이 기계 X-250 Y-150 Z-400.
 * G54 기본값도 같은 위치로 맞춰 두었다 (학생이 다시 측정해 바꿀 수 있다).
 */
export const DEMO_STOCK_ORIGIN: Vec3 = { x: -250, y: -150, z: -400 };

/** 전원 투입 위치 (원점 복귀 전) */
export const POWER_ON_POSITION: Vec3 = { x: -120, y: -90, z: -60 };

/**
 * 시연용 공구 (매거진 24 포켓을 모두 채움). 공구 번호 = 포켓 번호 = 보정 번호(H·D).
 * T1~T6 은 예전 예제가 쓰는 공구라 번호를 바꾸지 않는다.
 */
export function demoTools(): ToolTable {
  return {
    1: { kind: 'flat', diameter: 10, length: 100, fluteLength: 25, name: 'FLAT D10' },
    2: { kind: 'drill', diameter: 6, length: 120, fluteLength: 40, name: 'DRILL D6' },
    3: { kind: 'flat', diameter: 6, length: 90, fluteLength: 18, name: 'FLAT D6' },
    4: { kind: 'drill', diameter: 10, length: 130, fluteLength: 50, name: 'DRILL D10' },
    5: { kind: 'ball', diameter: 8, length: 95, fluteLength: 20, name: 'BALL D8' },
    6: { kind: 'chamfer', diameter: 10, tipDiameter: 1, pointAngleDeg: 90, flutes: 2, length: 85, fluteLength: 8, name: 'CHAMFER D10 90' },
    7: { kind: 'face', diameter: 50, cornerRadius: 0.8, flutes: 5, length: 80, fluteLength: 6, holderDiameter: 50, holderLength: 50, name: 'FACE MILL D50' },
    8: { kind: 'flat', diameter: 16, flutes: 3, length: 110, fluteLength: 32, name: 'FLAT D16' },
    9: { kind: 'flat', diameter: 3, length: 75, fluteLength: 9, name: 'FLAT D3' },
    10: { kind: 'ball', diameter: 4, length: 80, fluteLength: 10, name: 'BALL D4' },
    11: { kind: 'bull', diameter: 12, cornerRadius: 1, length: 105, fluteLength: 26, name: 'BULL D12 R1' },
    12: { kind: 'ball', diameter: 12, length: 105, fluteLength: 24, name: 'BALL D12' },
    13: { kind: 'drill', diameter: 10, pointAngleDeg: 90, length: 90, fluteLength: 20, name: 'SPOT D10 90' },
    14: { kind: 'drill', diameter: 12, length: 140, fluteLength: 60, name: 'DRILL D12' },
    15: { kind: 'drill', diameter: 4.2, length: 100, fluteLength: 35, name: 'DRILL D4.2' },
    16: { kind: 'drill', diameter: 5, length: 105, fluteLength: 40, name: 'DRILL D5' },
    17: { kind: 'drill', diameter: 8.5, length: 125, fluteLength: 50, name: 'DRILL D8.5' },
    18: { kind: 'tap', diameter: 5, pitch: 0.8, length: 100, fluteLength: 14, name: 'TAP M5X0.8' },
    19: { kind: 'tap', diameter: 6, pitch: 1, length: 105, fluteLength: 16, name: 'TAP M6X1.0' },
    20: { kind: 'tap', diameter: 10, pitch: 1.5, length: 115, fluteLength: 22, name: 'TAP M10X1.5' },
    21: { kind: 'drill', diameter: 5.8, length: 105, fluteLength: 40, name: 'DRILL D5.8' },
    22: { kind: 'reamer', diameter: 6, length: 110, fluteLength: 25, name: 'REAMER D6' },
    23: { kind: 'drill', diameter: 9.7, length: 125, fluteLength: 50, name: 'DRILL D9.7' },
    24: { kind: 'reamer', diameter: 10, length: 125, fluteLength: 30, name: 'REAMER D10' },
  };
}

export function demoMachineSetup(): MachineSetup {
  const setup = defaultSetup();
  setup.workOffsets.G54 = { ...DEMO_STOCK_ORIGIN };
  // 보정 표 기본값 = 실제 공구 (길이 H, 옆으로 깎는 공구의 반경 D)
  const tools = demoTools();
  setup.lengthOffsets = {};
  setup.radiusOffsets = {};
  for (const [k, t] of Object.entries(tools)) {
    setup.lengthOffsets[Number(k)] = t.length;
    if (!isHoleTool(t.kind)) setup.radiusOffsets[Number(k)] = t.diameter / 2;
  }
  return setup;
}

/**
 * 소재 X-5~85 Y-5~65 Z-20~0 (기준점 기준). 공구는 demoTools (24개). 보정 표 기본값은 실제 공구와 같다.
 */
export function demoSimSetup(): SimSetup {
  return {
    stock: { min: { x: -5, y: -5, z: -20 }, max: { x: 85, y: 65, z: 0 } },
    stockWorkOffset: 'G54',
    stockOrigin: { ...DEMO_STOCK_ORIGIN },
    tools: demoTools(),
    cellSize: DEFAULT_CELL_SIZE_MM,
  };
}
