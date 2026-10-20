/**
 * 가상 컨트롤러 화면이 기계 종류(머시닝센터 / 선반)마다 다르게 쓰는 것을 한곳에 모은다.
 * 화면(screen·display·panel)은 이 명세만 보고 기계 종류를 몰라도 되게 한다.
 */

import type { CheckResult } from '../../core/check';
import type { CncController } from '../../core/controller/cnc';
import { Controller } from '../../core/controller/controller';
import type { KernelState } from '../../core/controller/kernel';
import { LatheController } from '../../core/controller/lathe';
import type { MotionSink } from '../../core/controller/types';
import { initialInterpState, interpret, isMotion, type Motion } from '../../core/interp';
import { LATHE_POWER_ON_POSITION } from '../../core/lathe/demo';
import { interpretLathe } from '../../core/lathe/interp';
import { latheReportOptions } from '../../core/lathe/pipeline';
import { collisionDiagnostic } from '../../core/sim/collision/report';
import type { Collision } from '../../core/sim/collision/types';
import type { Diagnostic, Vec3 } from '../../core/types';
import { LatheMachine } from '../../render/machine/latheMachine';
import { MillMachine } from '../../render/machine/millMachine';
import type { MachineModel } from '../../render/machine/types';
import type { PathViewer } from '../../render/PathViewer';
import { POWER_ON_POSITION, type ConfigStore } from '../config';
import type { LatheConfigStore } from '../latheConfig';
import { latheDisplayMotions } from '../machines';
import { CTRL } from '../strings';
import { latheVisuals, millVisuals, type MachineVisuals } from '../visuals';
import { LatheOffsetTables } from './latheOffsets';
import { OffsetTables } from './offsets';

export type AnyController = CncController<KernelState>;

/** 작업 좌표계 / 공구 보정 / 공구 목록 탭 */
export interface OffsetPages {
  readonly workPage: HTMLElement;
  readonly toolPage: HTMLElement;
  readonly toolListPage: HTMLElement;
  update(tab: string): void;
}

export interface ControllerSpec {
  controller: AnyController;
  lathe: boolean;
  /** 좌표 표시의 X 를 직경값으로 (선반) */
  xDiameter: boolean;
  visuals: MachineVisuals;
  /** 격자·좌표축을 놓을 곳 (기계 좌표) */
  workOrigin: Vec3;
  refAllLabel: string;
  touchLabel: string;
  offsets(): OffsetPages;
  onTablesChange(fn: () => void): void;
  /** 원점 복귀한 상태에서 현재 보정값으로 프로그램을 실행했을 때의 경로 (표시용) */
  preview(program: CheckResult): Motion[];
  collisionAlarm(c: Collision): Diagnostic;
  /** 3D 기계 모델 (외관·내부·축 이송) */
  createMachine(viewer: PathViewer): MachineModel;
}

export function millSpec(store: ConfigStore, sink: MotionSink): ControllerSpec {
  const { setup, sim } = store.config;
  const c = new Controller({ setup, tools: sim.tools, powerOnPosition: POWER_ON_POSITION, powerOnTool: 1, sink });
  return {
    controller: c,
    lathe: false,
    xDiameter: false,
    visuals: millVisuals(() => ({ kind: 'mill', machine: setup, sim })),
    workOrigin: setup.workOffsets.G54,
    refAllLabel: CTRL.refAll,
    touchLabel: CTRL.touchDistance,
    offsets: () => new OffsetTables(c, store),
    onTablesChange: (fn) => store.onChange(fn),
    preview: (prog) => interpret(prog.parse, setup, initialInterpState(setup)).timeline.filter(isMotion),
    collisionAlarm: (col) => collisionDiagnostic(col, sim.tools),
    createMachine: () => new MillMachine({ travel: setup.travel, tableTopZ: (sim.stockOrigin ?? setup.workOffsets[sim.stockWorkOffset]).z + sim.stock.min.z }),
  };
}

export function latheSpec(store: LatheConfigStore, sink: MotionSink): ControllerSpec {
  const { setup, sim } = store.config;
  const c = new LatheController({ setup, powerOnPosition: LATHE_POWER_ON_POSITION, powerOnTool: 1, sink });
  return {
    controller: c,
    lathe: true,
    xDiameter: true,
    visuals: latheVisuals(() => ({ kind: 'lathe', sim })),
    workOrigin: sim.stockOrigin,
    refAllLabel: CTRL.refAllLathe,
    touchLabel: CTRL.touchDistanceLathe,
    offsets: () => new LatheOffsetTables(c, store),
    onTablesChange: (fn) => store.onChange(fn),
    preview: (prog) => latheDisplayMotions(sim, interpretLathe(prog.parse, setup).timeline.filter(isMotion)),
    collisionAlarm: (col) => collisionDiagnostic(col, {}, latheReportOptions(sim)),
    createMachine: (viewer) =>
      new LatheMachine({
        axisX: sim.stockOrigin.x,
        chuckBackZ: sim.stockOrigin.z - sim.stock.stickOut - sim.stock.chuckLength,
        toWorld: (p) => viewer.contentToWorld(p),
      }),
  };
}
