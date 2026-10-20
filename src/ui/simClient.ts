/**
 * 시뮬레이션 워커 클라이언트. 절삭 요청은 한 번에 하나만 보내고, 응답 전에 들어온 요청은
 * 가장 최근 것만 남긴다 (재생 속도가 빨라도 요청이 쌓이지 않게).
 */

import type { MachineSetup, Motion } from '../core/interp/types';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { SimCursor, SimSetup, SimSummary } from '../core/sim/mill/simulator';
import type { FromWorker, GridInfo, ToWorker } from '../core/sim/protocol';

export class SimClient {
  onReady: (grid: GridInfo, heights: Float32Array) => void = () => undefined;
  onPatch: (rect: DirtyRect, data: Float32Array) => void = () => undefined;
  onDone: (cursor: SimCursor, summary: SimSummary) => void = () => undefined;

  private readonly worker: Worker;
  private generation = 0;
  private busy = false;
  private pending: ToWorker | undefined;

  constructor() {
    this.worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.handle(e.data);
  }

  /** 새 프로그램(또는 되감기): 소재를 처음 상태로 */
  init(motions: Motion[], machine: MachineSetup, sim: SimSetup): void {
    this.generation++;
    this.busy = false;
    this.pending = undefined;
    this.worker.postMessage({ type: 'init', generation: this.generation, motions, machine, sim } satisfies ToWorker);
  }

  cutTo(index: number, fraction: number): void {
    this.send({ type: 'cutTo', generation: this.generation, index, fraction });
  }

  runToEnd(): void {
    this.send({ type: 'runToEnd', generation: this.generation });
  }

  dispose(): void {
    this.worker.terminate();
  }

  private send(msg: ToWorker): void {
    if (this.busy) {
      this.pending = msg;
      return;
    }
    this.busy = true;
    this.worker.postMessage(msg);
  }

  private handle(msg: FromWorker): void {
    if (msg.generation !== this.generation) return;
    if (msg.type === 'ready') this.onReady(msg.grid, msg.heights);
    else if (msg.type === 'patch') this.onPatch(msg.rect, msg.data);
    else {
      this.onDone(msg.cursor, msg.summary);
      this.busy = false;
      const next = this.pending;
      this.pending = undefined;
      if (next) this.send(next);
    }
  }
}
