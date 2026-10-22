/**
 * 시뮬레이션 워커 클라이언트. 절삭 요청은 한 번에 하나만 보내고, 응답 전에 들어온 요청은
 * 가장 최근 것만 남긴다 (재생 속도가 빨라도 요청이 쌓이지 않게).
 */

import type { Motion } from '../core/interp/types';
import type { SimConfig } from '../core/sim/engine';
import type { DirtyRect } from '../core/sim/mill/heightmap';
import type { SimCursor, SimSummary } from '../core/sim/mill/simulator';
import { findTapHoles, type TapHole } from '../core/sim/mill/taps';
import type { ToolDef } from '../core/sim/mill/tool';
import type { FromWorker, GridInfo, ToWorker } from '../core/sim/protocol';

export class SimClient {
  onReady: (grid: GridInfo, heights: Float32Array) => void = () => undefined;
  onPatch: (rect: DirtyRect, data: Float32Array) => void = () => undefined;
  onDone: (cursor: SimCursor, summary: SimSummary) => void = () => undefined;
  /** 탭 구멍 하나를 다 깎았다 (머시닝센터: 나사산 면을 덧그린다) */
  onTap: (hole: TapHole) => void = () => undefined;

  /** 탭 구멍 (이동 번호 순), 다음에 알릴 것, 지금까지 받은 이동 수, 가장 멀리 요청한 절삭 위치 */
  private taps: TapHole[] = [];
  private nextTap = 0;
  private motionCount = 0;
  private cutRequested = 0;
  private tools: Readonly<Record<number, ToolDef>> | undefined;

  private readonly worker: Worker;
  private generation = 0;
  private busy = false;
  private pending: ToWorker | undefined;

  constructor() {
    this.worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.handle(e.data);
  }

  /** 새 프로그램(또는 되감기): 소재를 처음 상태로 */
  init(motions: Motion[], config: SimConfig): void {
    this.generation++;
    this.busy = false;
    this.pending = undefined;
    this.tools = config.kind === 'mill' ? config.sim.tools : undefined;
    this.taps = this.tools ? findTapHoles(motions, this.tools) : [];
    this.nextTap = 0;
    this.motionCount = motions.length;
    this.cutRequested = 0;
    this.worker.postMessage({ type: 'init', generation: this.generation, motions, config } satisfies ToWorker);
  }

  cutTo(index: number, fraction: number): void {
    this.cutRequested = Math.max(this.cutRequested, index);
    this.send({ type: 'cutTo', generation: this.generation, index, fraction });
  }

  runToEnd(): void {
    this.cutRequested = Number.POSITIVE_INFINITY;
    this.send({ type: 'runToEnd', generation: this.generation });
  }

  /**
   * 이동 덧붙이기·건너뛰기는 응답이 없고 순서가 중요하므로 바로 보낸다.
   * (대기 중인 절삭 요청은 그 뒤에 처리된다 — 워커는 메시지를 순서대로 처리한다)
   */
  append(motions: Motion[]): void {
    this.flushPending();
    if (this.tools) {
      const base = this.motionCount;
      for (const h of findTapHoles(motions, this.tools)) this.taps.push({ ...h, motionIndex: h.motionIndex + base });
    }
    this.motionCount += motions.length;
    this.worker.postMessage({ type: 'append', generation: this.generation, motions } satisfies ToWorker);
  }

  skipTo(index: number): void {
    this.flushPending();
    // 건너뛴 이동(깎지 않음)의 탭 구멍은 알리지 않는다
    this.taps = this.taps.filter((h, k) => k < this.nextTap || h.motionIndex < this.cutRequested || h.motionIndex >= index);
    this.worker.postMessage({ type: 'skipTo', generation: this.generation, index } satisfies ToWorker);
  }

  /** 대기 중인 절삭 요청을 버리지 않고 먼저 보낸다 (덧붙이기 전에 앞 이동을 다 깎도록) */
  private flushPending(): void {
    const next = this.pending;
    if (!next) return;
    this.pending = undefined;
    this.worker.postMessage(next);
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
      for (let h = this.taps[this.nextTap]; h && h.motionIndex < msg.cursor.index; h = this.taps[++this.nextTap]) this.onTap(h);
      this.onDone(msg.cursor, msg.summary);
      this.busy = false;
      const next = this.pending;
      this.pending = undefined;
      if (next) this.send(next);
    }
  }
}
