/**
 * 지금 고른 소재 (기계별로 브라우저에 저장). 예제를 불러오면 그 예제의 소재로 바뀐다.
 * NC 에디터의 모의 가공과 가상 컨트롤러가 같은 저장소를 쓴다.
 */

import { DEFAULT_MATERIAL, isMaterialKey, MATERIALS, type MaterialDef, type MaterialKey } from '../core/materials';
import type { StockColors } from '../render/StockMesh';

export class MaterialStore {
  private key: MaterialKey;
  private readonly listeners: ((m: MaterialDef) => void)[] = [];
  private readonly storageKey: string;

  constructor(machine: 'mill' | 'lathe') {
    this.storageKey = `vcnc.material.${machine}`;
    this.key = DEFAULT_MATERIAL[machine];
    try {
      const saved = localStorage.getItem(this.storageKey);
      if (saved && isMaterialKey(saved)) this.key = saved;
    } catch {
      // 저장된 값을 읽을 수 없으면 기본 소재
    }
  }

  get(): MaterialDef {
    return MATERIALS[this.key];
  }

  colors(): StockColors {
    const m = this.get();
    return { stock: m.color, cut: m.cutColor };
  }

  set(key: MaterialKey): void {
    if (key === this.key) return;
    this.key = key;
    try {
      localStorage.setItem(this.storageKey, key);
    } catch {
      // 저장할 수 없어도 동작에는 문제 없다
    }
    for (const fn of this.listeners) fn(this.get());
  }

  onChange(fn: (m: MaterialDef) => void): void {
    this.listeners.push(fn);
  }
}
