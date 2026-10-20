/** 머시닝센터·선반 절삭 시뮬레이터 공통 인터페이스 (워커·재생기·파이프라인이 기계 종류를 몰라도 되게) */

import type { MachineSetup, Motion } from '../interp/types';
import { LatheSimulator } from '../lathe/sim/simulator';
import type { LatheSimSetup } from '../lathe/types';
import type { DirtyRect, HeightMap } from './mill/heightmap';
import { MillSimulator, type SimCursor, type SimSetup, type SimSummary } from './mill/simulator';

export interface SimEngine {
  readonly map: HeightMap;
  readonly position: SimCursor;
  readonly motionCount: number;
  cutTo(index: number, fraction: number): DirtyRect | undefined;
  runToEnd(): DirtyRect | undefined;
  append(motions: readonly Motion[]): void;
  skipTo(index: number): void;
  summary(): SimSummary;
}

export type SimConfig = { kind: 'mill'; machine: MachineSetup; sim: SimSetup } | { kind: 'lathe'; sim: LatheSimSetup };

export function createEngine(config: SimConfig, motions: readonly Motion[]): SimEngine {
  return config.kind === 'mill' ? new MillSimulator(motions, config.machine, config.sim) : new LatheSimulator(motions, config.sim);
}
