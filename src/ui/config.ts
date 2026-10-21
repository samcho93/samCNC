/**
 * 공유 기계 설정: NC 에디터의 모의 가공과 가상 컨트롤러가 같은 값을 쓴다.
 * 학생이 컨트롤러에서 입력하는 표(작업 좌표계·공구 보정)는 브라우저에 저장한다.
 */

import { demoMachineSetup, demoSimSetup } from '../core/demo';
import { WORK_OFFSET_NAMES, type MachineSetup } from '../core/interp';
import type { SimSetup } from '../core/sim/mill/simulator';
import type { Vec3 } from '../core/types';

export { POWER_ON_POSITION } from '../core/demo';

const STORAGE_KEY = 'vcnc.machine.tables';

export interface MachineConfig {
  setup: MachineSetup;
  sim: SimSetup;
}

function demoConfig(): MachineConfig {
  return { setup: demoMachineSetup(), sim: demoSimSetup() };
}

interface StoredTables {
  workOffsets?: Partial<MachineSetup['workOffsets']>;
  lengthOffsets?: Record<number, number>;
  radiusOffsets?: Record<number, number>;
}

export class ConfigStore {
  readonly config: MachineConfig = demoConfig();
  private readonly listeners: (() => void)[] = [];

  constructor() {
    this.load();
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** 표가 바뀌었음을 알리고 저장한다 */
  changed(): void {
    this.save();
    for (const fn of this.listeners) fn();
  }

  /** 시연용 기본값으로 되돌린다 */
  resetToDefaults(): void {
    const d = demoConfig();
    const s = this.config.setup;
    for (const n of WORK_OFFSET_NAMES) s.workOffsets[n] = { ...d.setup.workOffsets[n] };
    replace(s.lengthOffsets, d.setup.lengthOffsets);
    replace(s.radiusOffsets, d.setup.radiusOffsets);
    this.changed();
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const t = JSON.parse(raw) as StoredTables;
      const s = this.config.setup;
      for (const n of WORK_OFFSET_NAMES) {
        const w = t.workOffsets?.[n];
        if (w && isVec(w)) s.workOffsets[n] = { x: w.x, y: w.y, z: w.z };
      }
      // 저장된 표에 없는 번호(새로 들어온 공구)는 기본값을 남긴다
      if (t.lengthOffsets) replace(s.lengthOffsets, { ...s.lengthOffsets, ...numbers(t.lengthOffsets) });
      if (t.radiusOffsets) replace(s.radiusOffsets, { ...s.radiusOffsets, ...numbers(t.radiusOffsets) });
    } catch {
      // 저장된 값을 읽을 수 없으면 기본값을 쓴다
    }
  }

  private save(): void {
    try {
      const s = this.config.setup;
      const t: StoredTables = { workOffsets: s.workOffsets, lengthOffsets: s.lengthOffsets, radiusOffsets: s.radiusOffsets };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
    } catch {
      // 저장할 수 없어도 동작에는 문제 없다
    }
  }
}

/** 표 객체를 같은 참조로 유지한 채 내용만 바꾼다 (컨트롤러가 같은 객체를 들고 있다) */
function replace(target: Record<number, number>, source: Record<number, number>): void {
  for (const k of Object.keys(target)) Reflect.deleteProperty(target, k);
  Object.assign(target, source);
}

function numbers(o: Record<string, unknown>): Record<number, number> {
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(o)) if (typeof v === 'number' && Number.isFinite(v)) out[Number(k)] = v;
  return out;
}

function isVec(v: unknown): v is Vec3 {
  const o = v as Record<string, unknown>;
  return typeof o.x === 'number' && typeof o.y === 'number' && typeof o.z === 'number';
}
