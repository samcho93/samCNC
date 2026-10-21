/** 소재 윗면 XY 범위를 작업 좌표(G54)로 (CAM 스케치·면삭용) */

import type { MachineSetup } from '../interp';
import type { SimSetup } from '../sim/mill/simulator';
import type { P } from './geometry';

export function stockWorkXY(setup: MachineSetup, sim: SimSetup): { min: P; max: P } {
  const origin = sim.stockOrigin ?? setup.workOffsets[sim.stockWorkOffset];
  const g54 = setup.workOffsets.G54;
  const dx = origin.x - g54.x;
  const dy = origin.y - g54.y;
  return {
    min: { x: sim.stock.min.x + dx, y: sim.stock.min.y + dy },
    max: { x: sim.stock.max.x + dx, y: sim.stock.max.y + dy },
  };
}
