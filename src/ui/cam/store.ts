/** CAM 작업 파일 저장소 (브라우저에 저장, 되돌리기 기록). 머시닝센터·선반 작업 파일 모두 */

import type { Entity } from '../../core/cam/geometry';

const UNDO_LIMIT = 50;

/** 화면이 공통으로 다루는 작업 파일 모양 */
export interface CamJobLike {
  programNumber: number;
  programName: string;
  entities: Entity[];
  ops: CamOpLike[];
}

export interface CamOpLike {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  entityIds: string[];
  tool: number;
  coolant: boolean;
}

export class CamStore<J extends CamJobLike> {
  job: J;
  private readonly listeners: (() => void)[] = [];
  private readonly undoStack: string[] = [];

  constructor(
    private readonly key: string,
    empty: () => J,
    private readonly isJob: (v: unknown) => v is J,
  ) {
    this.job = this.load() ?? empty();
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** 바꾸기 전에 부른다 (되돌리기 기록) */
  checkpoint(): void {
    this.undoStack.push(JSON.stringify(this.job));
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }

  /** 바꾼 뒤에 부른다 (저장 + 알림) */
  changed(): void {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.job));
    } catch {
      // 저장할 수 없어도 동작에는 문제 없다
    }
    for (const fn of this.listeners) fn();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    const j = JSON.parse(prev) as unknown;
    if (!this.isJob(j)) return false;
    this.job = j;
    this.changed();
    return true;
  }

  replace(job: J): void {
    this.checkpoint();
    this.job = job;
    this.changed();
  }

  private load(): J | undefined {
    try {
      const raw = localStorage.getItem(this.key);
      if (!raw) return undefined;
      const j = JSON.parse(raw) as unknown;
      return this.isJob(j) ? j : undefined;
    } catch {
      return undefined;
    }
  }
}
