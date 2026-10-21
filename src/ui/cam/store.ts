/** CAM 작업 파일 저장소 (브라우저에 저장, 되돌리기 기록) */

import { emptyJob, isCamJob, type CamJob } from '../../core/cam/job';

const STORAGE_KEY = 'vcnc.cam.job';
const UNDO_LIMIT = 50;

export class CamStore {
  job: CamJob;
  private readonly listeners: (() => void)[] = [];
  private readonly undoStack: string[] = [];

  constructor() {
    this.job = load() ?? emptyJob();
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.job));
    } catch {
      // 저장할 수 없어도 동작에는 문제 없다
    }
    for (const fn of this.listeners) fn();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    const j = JSON.parse(prev) as unknown;
    if (!isCamJob(j)) return false;
    this.job = j;
    this.changed();
    return true;
  }

  replace(job: CamJob): void {
    this.checkpoint();
    this.job = job;
    this.changed();
  }
}

function load(): CamJob | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const j = JSON.parse(raw) as unknown;
    return isCamJob(j) ? j : undefined;
  } catch {
    return undefined;
  }
}
