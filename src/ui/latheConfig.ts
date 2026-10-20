/**
 * 공유 선반 설정: NC 에디터의 모의 가공과 선반 가상 컨트롤러가 같은 값을 쓴다.
 * 학생이 컨트롤러에서 입력하는 표(작업 좌표계·공구 보정)는 브라우저에 저장한다.
 */

import { WORK_OFFSET_NAMES } from '../core/interp';
import { demoLatheSetup, demoLatheSimSetup } from '../core/lathe/demo';
import type { LatheOffset, LatheSetup, LatheSimSetup } from '../core/lathe/types';

const STORAGE_KEY = 'vcnc.lathe.tables';

export interface LatheConfig {
  setup: LatheSetup;
  sim: LatheSimSetup;
}

interface StoredTables {
  workOffsets?: Partial<Record<string, { x: unknown; z: unknown }>>;
  toolOffsets?: Record<string, Partial<Record<keyof LatheOffset, unknown>>>;
}

const OFFSET_FIELDS: readonly (keyof LatheOffset)[] = ['x', 'z', 'r', 'tip', 'wearX', 'wearZ'];

export class LatheConfigStore {
  readonly config: LatheConfig = { setup: demoLatheSetup(), sim: demoLatheSimSetup() };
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

  /** 시연용 기본값으로 되돌린다 (표 객체는 같은 참조 유지: 컨트롤러가 들고 있다) */
  resetToDefaults(): void {
    const d = demoLatheSetup();
    const s = this.config.setup;
    for (const n of WORK_OFFSET_NAMES) s.workOffsets[n] = { ...d.workOffsets[n] };
    for (const k of Object.keys(s.toolOffsets)) Reflect.deleteProperty(s.toolOffsets, k);
    for (const [k, o] of Object.entries(d.toolOffsets)) s.toolOffsets[Number(k)] = { ...o };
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
        if (w && typeof w.x === 'number' && typeof w.z === 'number') s.workOffsets[n] = { x: w.x, y: 0, z: w.z };
      }
      if (t.toolOffsets) {
        for (const k of Object.keys(s.toolOffsets)) Reflect.deleteProperty(s.toolOffsets, k);
        for (const [k, o] of Object.entries(t.toolOffsets)) {
          const n = Number(k);
          if (!Number.isInteger(n) || n <= 0) continue;
          const v: LatheOffset = { x: 0, z: 0, r: 0, tip: 0, wearX: 0, wearZ: 0 };
          for (const f of OFFSET_FIELDS) {
            const x = o[f];
            if (typeof x === 'number' && Number.isFinite(x)) v[f] = x;
          }
          s.toolOffsets[n] = v;
        }
      }
    } catch {
      // 저장된 값을 읽을 수 없으면 기본값을 쓴다
    }
  }

  private save(): void {
    try {
      const s = this.config.setup;
      const t: StoredTables = { workOffsets: s.workOffsets, toolOffsets: s.toolOffsets };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
    } catch {
      // 저장할 수 없어도 동작에는 문제 없다
    }
  }
}
