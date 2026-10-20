/**
 * 공유 기계 설정: NC 에디터의 모의 가공과 가상 컨트롤러가 같은 값을 쓴다.
 * 학생이 컨트롤러에서 입력하는 표(작업 좌표계·공구 보정)는 브라우저에 저장한다.
 */

import { defaultSetup, WORK_OFFSET_NAMES, type MachineSetup } from '../core/interp';
import { DEFAULT_CELL_SIZE_MM, type SimSetup } from '../core/sim/mill/simulator';
import type { Vec3 } from '../core/types';

const STORAGE_KEY = 'vcnc.machine.tables';

/**
 * 시연용 소재의 실제 위치 (기계 좌표): 소재 윗면 기준점이 기계 X-250 Y-150 Z-400.
 * G54 기본값도 같은 위치로 맞춰 두었다 (학생이 다시 측정해 바꿀 수 있다).
 */
export const DEMO_STOCK_ORIGIN: Vec3 = { x: -250, y: -150, z: -400 };

/** 전원 투입 위치 (원점 복귀 전) */
export const POWER_ON_POSITION: Vec3 = { x: -120, y: -90, z: -60 };

export interface MachineConfig {
  setup: MachineSetup;
  sim: SimSetup;
}

function demoConfig(): MachineConfig {
  const setup = defaultSetup();
  setup.workOffsets.G54 = { ...DEMO_STOCK_ORIGIN };
  setup.lengthOffsets = { 1: 100, 2: 120 };
  setup.radiusOffsets = { 1: 5 };
  return {
    setup,
    sim: {
      // 소재 X-5~85 Y-5~65 Z-20~0, T1 플랫 D10 (실제 길이 100), T2 드릴 D6 (실제 길이 120)
      stock: { min: { x: -5, y: -5, z: -20 }, max: { x: 85, y: 65, z: 0 } },
      stockWorkOffset: 'G54',
      stockOrigin: { ...DEMO_STOCK_ORIGIN },
      tools: {
        1: { kind: 'flat', diameter: 10, length: 100, fluteLength: 25, name: 'FLAT D10' },
        2: { kind: 'drill', diameter: 6, length: 120, fluteLength: 40, name: 'DRILL D6' },
      },
      cellSize: DEFAULT_CELL_SIZE_MM,
    },
  };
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
      if (t.lengthOffsets) replace(s.lengthOffsets, numbers(t.lengthOffsets));
      if (t.radiusOffsets) replace(s.radiusOffsets, numbers(t.radiusOffsets));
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
