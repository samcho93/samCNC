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
import type { MaterialStore } from '../materialStore';
import { latheDisplayMotions } from '../machines';
import { CTRL } from '../strings';
import { latheVisuals, millVisuals, type MachineVisuals } from '../visuals';
import { LatheOffsetTables } from './latheOffsets';
import { OffsetTables } from './offsets';
import type { PanelExtra } from './panel';
import type { FunctionScreen } from './screens/types';

export type AnyController = CncController<KernelState>;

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
  /** OFFSET/SETTING 기능 화면 */
  offsets(): FunctionScreen;
  /** 기계 조작 버튼 (문·절삭유·작업등, 선반은 척·터렛) */
  panelExtras(): PanelExtra[];
  /** SYSTEM 화면의 기계 정보 */
  systemInfo: readonly [string, string][];
  onTablesChange(fn: () => void): void;
  /** 원점 복귀한 상태에서 현재 보정값으로 프로그램을 실행했을 때의 경로 (표시용) */
  preview(program: CheckResult): Motion[];
  collisionAlarm(c: Collision): Diagnostic;
  /** 3D 기계 모델 (외관·내부·축 이송) */
  createMachine(viewer: PathViewer): MachineModel;
}

export function millSpec(store: ConfigStore, sink: MotionSink, material: MaterialStore): ControllerSpec {
  const { setup, sim } = store.config;
  const c = new Controller({ setup, tools: sim.tools, powerOnPosition: POWER_ON_POSITION, powerOnTool: 1, sink });
  return {
    controller: c,
    lathe: false,
    xDiameter: false,
    visuals: millVisuals(() => ({ kind: 'mill', machine: setup, sim }), () => material.colors()),
    workOrigin: setup.workOffsets.G54,
    refAllLabel: CTRL.refAll,
    touchLabel: CTRL.touchDistance,
    offsets: () => new OffsetTables(c, store),
    panelExtras: () => commonExtras(c),
    systemInfo: [
      [CTRL.sysMachine, CTRL.sysMill],
      [CTRL.sysControl, CTRL.sysControlValue],
      [CTRL.sysTravel, travelText(setup.travel, false)],
      [CTRL.sysRapid, `${setup.rapidRateMmPerMin} mm/min`],
      [CTRL.sysTools, `${Object.keys(sim.tools).length}`],
    ],
    onTablesChange: (fn) => store.onChange(fn),
    preview: (prog) => interpret(prog.parse, setup, initialInterpState(setup)).timeline.filter(isMotion),
    collisionAlarm: (col) => collisionDiagnostic(col, sim.tools),
    createMachine: () => {
      const o = sim.stockOrigin ?? setup.workOffsets[sim.stockWorkOffset];
      const add = (a: Vec3): Vec3 => ({ x: o.x + a.x, y: o.y + a.y, z: o.z + a.z });
      return new MillMachine({
        travel: setup.travel,
        tableTopZ: o.z + sim.stock.min.z,
        stock: { min: add(sim.stock.min), max: add(sim.stock.max) },
        tools: sim.tools,
      });
    },
  };
}

export function latheSpec(store: LatheConfigStore, sink: MotionSink, material: MaterialStore): ControllerSpec {
  const { setup, sim } = store.config;
  const c = new LatheController({
    setup,
    powerOnPosition: LATHE_POWER_ON_POSITION,
    powerOnTool: 1,
    stations: Object.keys(sim.tools).map(Number),
    sink,
  });
  return {
    controller: c,
    lathe: true,
    xDiameter: true,
    visuals: latheVisuals(() => ({ kind: 'lathe', sim }), () => material.colors()),
    workOrigin: sim.stockOrigin,
    refAllLabel: CTRL.refAllLathe,
    touchLabel: CTRL.touchDistanceLathe,
    offsets: () => new LatheOffsetTables(c, store),
    panelExtras: () => [
      ...commonExtras(c),
      { label: CTRL.chuckUnclamp, labelOn: CTRL.chuckClamp, run: () => c.toggleChuck(), isOn: () => !c.chuckClamped },
      { label: CTRL.turretIndex, run: () => c.indexTurret() },
    ],
    systemInfo: [
      [CTRL.sysMachine, CTRL.sysLathe],
      [CTRL.sysControl, CTRL.sysControlValue],
      [CTRL.sysTravel, travelText(setup.travel, true)],
      [CTRL.sysRapid, `${setup.rapidRateMmPerMin} mm/min`],
      [CTRL.sysMaxRpm, `${setup.maxSpindleRpm} rpm`],
      [CTRL.sysChuck, `Ø${sim.stock.chuckDiameter} mm`],
      [CTRL.sysTurret, CTRL.sysTurretValue(Object.keys(sim.tools).length)],
    ],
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

/** 문·절삭유·작업등 (머시닝센터·선반 공통) */
function commonExtras(c: AnyController): PanelExtra[] {
  return [
    { label: CTRL.doorOpen, labelOn: CTRL.doorClose, run: () => c.setDoor(!c.doorOpen), isOn: () => c.doorOpen },
    { label: CTRL.coolantLabel, run: () => c.toggleCoolant(), isOn: () => c.state.coolant },
    { label: CTRL.workLightLabel, run: () => c.toggleWorkLight(), isOn: () => c.workLight },
  ];
}

/** 이송 범위 문구 (선반 X 는 직경값) */
function travelText(t: { min: Vec3; max: Vec3 }, lathe: boolean): string {
  const span = (a: 'x' | 'y' | 'z'): number => Math.round((t.max[a] - t.min[a]) * (lathe && a === 'x' ? 2 : 1));
  return lathe ? `X${span('x')} Z${span('z')}` : `X${span('x')} Y${span('y')} Z${span('z')}`;
}
