/**
 * 기계 종류(머시닝센터 / 선반)별로 달라지는 것: 문법 검사·인터프리터, 시뮬레이션 설정, 3D 표현, 예제, 표시 옵션.
 * 화면 코드는 이 프로필만 보고 기계 종류를 몰라도 되게 한다.
 */

import { DEFAULT_SAMPLE_IDS } from '../assets/samples';
import { checkProgram, type CheckResult } from '../core/check';
import type { ParseResult } from '../core/gcode/ast';
import { interpret, type MachineSetup, type Motion, type TimelineItem } from '../core/interp';
import { checkLatheProgram } from '../core/lathe/check';
import { interpretLathe } from '../core/lathe/interp';
import { latheReportOptions } from '../core/lathe/pipeline';
import type { LatheSimSetup } from '../core/lathe/types';
import type { ReportOptions } from '../core/sim/collision/report';
import type { ToolTable } from '../core/sim/mill/tool';
import type { Diagnostic, Vec3 } from '../core/types';
import type { ConfigStore } from './config';
import type { LatheConfigStore } from './latheConfig';
import type { MaterialStore } from './materialStore';
import { checkCuttingConditions, latheToolInfo, millToolInfo } from '../core/conditions';
import { latheVisuals, millVisuals, type MachineVisuals } from './visuals';

export type MachineKind = 'mill' | 'lathe';
export const MACHINE_KINDS: readonly MachineKind[] = ['mill', 'lathe'];
const KIND_KEY = 'vcnc.machine.kind';

export interface MachineProfile {
  kind: MachineKind;
  check(source: string): CheckResult;
  interpret(parse: ParseResult): { timeline: TimelineItem[]; diagnostics: Diagnostic[]; totalTimeSec: number };
  travel: MachineSetup['travel'];
  /** 충돌 진단 표시 옵션 */
  report: ReportOptions;
  /** 생크 충돌 메시지용 공구 목록 (머시닝센터만) */
  reportTools: ToolTable;
  visuals: MachineVisuals;
  cellSizes: readonly number[];
  cellSize: { get(): number; set(v: number): void };
  startPosition: Vec3;
  /** 격자·좌표축을 놓을 곳 (기계 좌표) */
  workOrigin: Vec3;
  programKey: string;
  defaultSampleId: string;
  /**
   * 경로 표시용 이동. 머시닝센터는 그대로(프로그램한 공구 끝).
   * 선반은 실제 공구 벡터를 빼서 실제 공구 끝이 지나는 곳에 그린다 — 소재와 같은 좌표계라
   * 공구 보정이 틀리면 경로가 소재에서 벗어나 보인다.
   */
  displayMotions(motions: Motion[]): Motion[];
  /** 소재 종류 (표시 색·절삭 조건 확인) */
  material: MaterialStore;
  /** 소재별 절삭 조건 안내 */
  conditions(motions: readonly Motion[]): Diagnostic[];
}

export function millProfile(store: ConfigStore, material: MaterialStore): MachineProfile {
  const { setup, sim } = store.config;
  const toolInfo = millToolInfo(sim.tools);
  return {
    kind: 'mill',
    check: checkProgram,
    interpret: (parse) => interpret(parse, setup),
    travel: setup.travel,
    report: {},
    reportTools: sim.tools,
    visuals: millVisuals(() => ({ kind: 'mill', machine: setup, sim }), () => material.colors()),
    cellSizes: [0.5, 0.25, 0.1],
    cellSize: { get: () => sim.cellSize, set: (v) => (sim.cellSize = v) },
    startPosition: setup.startMachinePosition,
    workOrigin: setup.workOffsets.G54,
    programKey: 'vcnc.editor.program',
    defaultSampleId: DEFAULT_SAMPLE_IDS.mill,
    displayMotions: (m) => m,
    material,
    conditions: (motions) => checkCuttingConditions(motions, material.get(), toolInfo),
  };
}

/** 선반: 보정 표는 선반 가상 컨트롤러와 공유한다 (학생이 측정한 값으로 모의 가공) */
export function latheProfile(store: LatheConfigStore, material: MaterialStore): MachineProfile {
  const { setup, sim } = store.config;
  const toolInfo = latheToolInfo(sim.tools);
  return {
    kind: 'lathe',
    check: checkLatheProgram,
    interpret: (parse) => interpretLathe(parse, setup),
    travel: setup.travel,
    report: latheReportOptions(sim),
    reportTools: {},
    visuals: latheVisuals(() => ({ kind: 'lathe', sim }), () => material.colors()),
    cellSizes: [0.1, 0.05, 0.02],
    cellSize: { get: () => sim.cellSize, set: (v) => (sim.cellSize = v) },
    startPosition: setup.startMachinePosition,
    workOrigin: sim.stockOrigin,
    programKey: 'vcnc.editor.program.lathe',
    defaultSampleId: DEFAULT_SAMPLE_IDS.lathe,
    displayMotions: (motions) => latheDisplayMotions(sim, motions),
    material,
    conditions: (motions) => checkCuttingConditions(motions, material.get(), toolInfo),
  };
}

/** 선반 경로 표시: 실제 공구 벡터를 빼서 실제 공구 끝이 지나는 곳에 그린다 */
export function latheDisplayMotions(sim: LatheSimSetup, motions: Motion[]): Motion[] {
  return motions.map((m) => {
    const t = sim.tools[m.ctx.tool];
    return { ...m, ctx: { ...m.ctx, tipOffset: { x: (t?.offsetX ?? 0) / 2, y: 0, z: t?.offsetZ ?? 0 } } };
  });
}

export function loadMachineKind(): MachineKind {
  try {
    return localStorage.getItem(KIND_KEY) === 'lathe' ? 'lathe' : 'mill';
  } catch {
    return 'mill';
  }
}

export function saveMachineKind(kind: MachineKind): void {
  try {
    localStorage.setItem(KIND_KEY, kind);
  } catch {
    // 저장할 수 없으면 다음에 열 때 머시닝센터로 시작한다
  }
}
