/**
 * 기계 종류별 3D 표현 (소재 메시·공구 모델). 재생기·컨트롤러 화면이 기계 종류를 몰라도 되게 한다.
 */

import type { Object3D } from 'three';
import type { LatheSimSetup } from '../core/lathe/types';
import type { SimConfig } from '../core/sim/engine';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { SimSetup } from '../core/sim/mill/simulator';
import type { DrawingSource } from '../core/drawing/types';
import type { CutFeature } from '../core/sim/features';
import type { GridInfo } from '../core/sim/protocol';
import type { Vec3 } from '../core/types';
import { LatheStockMesh } from '../render/LatheStockMesh';
import { LatheToolModel } from '../render/LatheToolModel';
import type { PathViewer } from '../render/PathViewer';
import { StockMesh, type StockColors } from '../render/StockMesh';
import { ToolModel } from '../render/ToolModel';

/** 실제 공구 끝과 소재 사이 거리 (축 이름, 거리 [mm]). 선반 X 는 직경값 */
export interface TouchGap {
  axis: 'X' | 'Z';
  gap: number;
}

export interface StockVisual {
  readonly object: Object3D;
  applyPatch(rect: DirtyRect, data: Float32Array): void;
  dispose(): void;
  /** 공구 번호·기계 좌표에서 실제 공구 끝과 소재 사이 거리 (공구 보정 측정 도우미). 소재가 없는 방향은 빠진다 */
  touch(tool: number, machine: Vec3): TouchGap[];
  /** 다 깎은 탭 구멍·나사 절삭의 나사산 면 */
  addFeature?(feature: CutFeature): void;
  /** 지금 깎인 모양 (2D 도면 만들기) */
  drawingSource?(): DrawingSource;
}

export interface MachineVisuals {
  readonly toolObject: Object3D;
  /** 지금 쓰는 시뮬레이션 설정 (워커 초기화용) */
  config(): SimConfig;
  createStock(grid: GridInfo, heights: Float32Array): StockVisual;
  /** 공구 번호의 모델로 바꾸고, 기계 좌표 위치에 실제 공구를 놓는다. smooth 면 선반 터렛이 animate 로 돌아간다 */
  placeTool(tool: number, machine: Vec3, smooth?: boolean): void;
  /**
   * 주축 회전 표시: 실제 시간 dt [s] 동안 회전수 rpm, 방향 dir 로 돌린다 (머시닝센터는 공구, 선반은 소재·척).
   * 돌렸으면 true (화면을 다시 그려야 한다). 화면 회전 속도는 눈으로 볼 수 있게 상한을 둔다.
   */
  spin(dt: number, rpm: number, dir: string): boolean;
  /** 절삭유 켜짐 (노즐에서 물줄기 표시) */
  setCoolant(on: boolean): void;
  /** 실제 공구 끝 위치 (보기 좌표: 머시닝센터는 기계 좌표, 선반은 선반 좌표) */
  tipPosition(tool: number, machine: Vec3): Vec3;
  /** 소재가 준비됐을 때 보기 조정 (격자 높이 등) */
  onStockReady(viewer: PathViewer, grid: GridInfo): void;
  /** 선반 척 풀기·물기 (조가 움직인다). 머시닝센터는 없음 */
  setChuckOpen?(open: boolean): void;
  /** 움직이는 부분(척 조, 터렛 인덱스) 진행. 움직였으면 true */
  animate?(dt: number): boolean;
}

/** 화면에 보이는 최대 회전 속도 [회전/s] (실제 회전수 그대로면 프레임 사이에 너무 많이 돌아 멈춰 보인다) */
const MAX_VISUAL_REV_PER_S = 4;
const SECONDS_PER_MINUTE = 60;

/** dt 동안 화면에서 돌릴 각도 (방향 부호 없음) */
function spinAngle(dt: number, rpm: number, dir: string): number {
  if (dir !== 'cw' && dir !== 'ccw') return 0;
  const rps = Math.min(Math.abs(rpm) / SECONDS_PER_MINUTE, MAX_VISUAL_REV_PER_S);
  return 2 * Math.PI * rps * dt;
}

/** 격자를 소재 바닥보다 이만큼 아래에 둔다 [mm] */
const GRID_BELOW_STOCK_MM = 0.5;

export function millVisuals(config: () => Extract<SimConfig, { kind: 'mill' }>, colors: () => StockColors): MachineVisuals {
  const tool = new ToolModel();
  return {
    toolObject: tool.object,
    config,
    createStock: (grid, heights) => {
      const mesh = new StockMesh(grid, heights, colors());
      return {
        object: mesh.object,
        applyPatch: (rect, data) => mesh.applyPatch(rect, data),
        dispose: () => mesh.dispose(),
        addFeature: (f) => {
          if (f.kind === 'tap') mesh.addTapThread(f);
        },
        drawingSource: () => mesh.drawingSource(),
        touch: (n, m) => {
          // 실제 공구 끝(게이지 라인 − 실제 공구 길이)과 그 아래 소재 윗면
          const t = config().sim.tools[n];
          const top = mesh.maxHeightUnder(m.x, m.y, (t?.diameter ?? 0) / 2);
          return top === undefined ? [] : [{ axis: 'Z', gap: m.z - (t?.length ?? 0) - top }];
        },
      };
    },
    placeTool: (n, m) => {
      const sim: SimSetup = config().sim;
      tool.setTool(sim.tools[n]);
      tool.setPosition(m.x, m.y, m.z);
    },
    spin: (dt, rpm, dir) => {
      const a = spinAngle(dt, rpm, dir);
      // M03(정회전) = 주축 쪽(위)에서 볼 때 시계 방향 = Z 축 둘레 − 방향
      if (a > 0) tool.rotate(dir === 'cw' ? -a : a);
      return a > 0;
    },
    setCoolant: (on) => tool.setCoolant(on),
    tipPosition: (n, m) => ({ x: m.x, y: m.y, z: m.z - (config().sim.tools[n]?.length ?? 0) }),
    onStockReady: (viewer, grid) => viewer.setGridZ(grid.bottom - GRID_BELOW_STOCK_MM),
  };
}

export function latheVisuals(config: () => Extract<SimConfig, { kind: 'lathe' }>, colors: () => StockColors): MachineVisuals {
  const tool = new LatheToolModel();
  let stock: LatheStockMesh | undefined;
  let chuckOpen = false;
  return {
    setChuckOpen: (open) => {
      chuckOpen = open;
      stock?.setChuckOpen(open);
    },
    animate: (dt) => {
      const jaws = stock?.animate(dt) ?? false;
      return tool.animate(dt) || jaws;
    },
    toolObject: tool.object,
    config,
    createStock: (grid, heights) => {
      const sim: LatheSimSetup = config().sim;
      const mesh = new LatheStockMesh(grid, heights, sim.stock, sim.stockOrigin, colors());
      stock = mesh;
      // 새 소재(소재 교체·되감기)도 지금 척 상태로
      mesh.setChuckOpen(chuckOpen);
      mesh.animate(1);
      return {
        object: mesh.object,
        applyPatch: (rect, data) => mesh.applyPatch(rect, data),
        dispose: () => mesh.dispose(),
        addFeature: (f) => {
          if (f.kind === 'thread') mesh.addThread(f);
        },
        drawingSource: () => mesh.drawingSource(),
        touch: (n, m) => {
          const tip = latheTip(config().sim, n, m);
          const g = mesh.gaps(tip.x - sim.stockOrigin.x, tip.z - sim.stockOrigin.z);
          const out: TouchGap[] = [];
          if (g.radial !== undefined) out.push({ axis: 'X', gap: 2 * g.radial });
          if (g.axial !== undefined) out.push({ axis: 'Z', gap: g.axial });
          return out;
        },
      };
    },
    placeTool: (n, m, smooth) => {
      // 터렛 전체를 터렛 기준점(기계 좌표)에 놓고, 선택한 공구가 주축을 보게 돌린다
      tool.setTools(config().sim.tools);
      tool.setActive(n, smooth);
      tool.setPosition(m.x, 0, m.z);
    },
    spin: (dt, rpm, dir) => {
      const a = spinAngle(dt, rpm, dir);
      // M03(정회전) = 주축대 쪽에서 심압대 쪽(+Z)을 볼 때 시계 방향 = Z 축 둘레 + 방향
      if (a > 0) stock?.rotate(dir === 'cw' ? a : -a);
      return a > 0 && stock !== undefined;
    },
    setCoolant: (on) => tool.setCoolant(on),
    tipPosition: (n, m) => latheTip(config().sim, n, m),
    onStockReady: () => undefined,
  };
}

/** 실제 가상 인선점 = 기계 좌표(터렛 기준점) − 실제 공구 벡터 (x 반경) */
function latheTip(sim: LatheSimSetup, n: number, m: Vec3): Vec3 {
  const def = sim.tools[n];
  return { x: m.x - (def?.offsetX ?? 0) / 2, y: 0, z: m.z - (def?.offsetZ ?? 0) };
}
