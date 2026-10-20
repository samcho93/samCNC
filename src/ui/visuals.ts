/**
 * 기계 종류별 3D 표현 (소재 메시·공구 모델). 재생기·컨트롤러 화면이 기계 종류를 몰라도 되게 한다.
 */

import type { Object3D } from 'three';
import type { LatheSimSetup } from '../core/lathe/types';
import type { SimConfig } from '../core/sim/engine';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { SimSetup } from '../core/sim/mill/simulator';
import type { GridInfo } from '../core/sim/protocol';
import type { Vec3 } from '../core/types';
import { LatheStockMesh } from '../render/LatheStockMesh';
import { LatheToolModel } from '../render/LatheToolModel';
import type { PathViewer } from '../render/PathViewer';
import { StockMesh } from '../render/StockMesh';
import { ToolModel } from '../render/ToolModel';

export interface StockVisual {
  readonly object: Object3D;
  applyPatch(rect: DirtyRect, data: Float32Array): void;
  dispose(): void;
}

export interface MachineVisuals {
  readonly toolObject: Object3D;
  /** 지금 쓰는 시뮬레이션 설정 (워커 초기화용) */
  config(): SimConfig;
  createStock(grid: GridInfo, heights: Float32Array): StockVisual;
  /** 공구 번호의 모델로 바꾸고, 기계 좌표 위치에 실제 공구를 놓는다 */
  placeTool(tool: number, machine: Vec3): void;
  /** 소재가 준비됐을 때 보기 조정 (격자 높이 등) */
  onStockReady(viewer: PathViewer, grid: GridInfo): void;
}

/** 격자를 소재 바닥보다 이만큼 아래에 둔다 [mm] */
const GRID_BELOW_STOCK_MM = 0.5;

export function millVisuals(config: () => Extract<SimConfig, { kind: 'mill' }>): MachineVisuals {
  const tool = new ToolModel();
  return {
    toolObject: tool.object,
    config,
    createStock: (grid, heights) => new StockMesh(grid, heights),
    placeTool: (n, m) => {
      const sim: SimSetup = config().sim;
      tool.setTool(sim.tools[n]);
      tool.setPosition(m.x, m.y, m.z);
    },
    onStockReady: (viewer, grid) => viewer.setGridZ(grid.bottom - GRID_BELOW_STOCK_MM),
  };
}

export function latheVisuals(config: () => Extract<SimConfig, { kind: 'lathe' }>): MachineVisuals {
  const tool = new LatheToolModel();
  return {
    toolObject: tool.object,
    config,
    createStock: (grid, heights) => {
      const sim: LatheSimSetup = config().sim;
      return new LatheStockMesh(grid, heights, sim.stock, sim.stockOrigin);
    },
    placeTool: (n, m) => {
      const def = config().sim.tools[n];
      tool.setTool(def);
      // 실제 가상 인선점 = 기계 좌표(터렛 기준점) − 실제 공구 벡터
      tool.setPosition(m.x - (def?.offsetX ?? 0) / 2, 0, m.z - (def?.offsetZ ?? 0));
    },
    onStockReady: () => undefined,
  };
}
