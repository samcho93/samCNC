/// <reference lib="webworker" />
/**
 * 소재 절삭 시뮬레이션 워커. 메인 스레드의 렌더링을 막지 않도록 높이맵 계산을 여기서 한다.
 * 깎인 영역(dirty)만 잘라 보내고, 전송한 버퍼는 넘겨준다(transfer).
 */

import { extractRect } from '../core/sim/mill/heightmap';
import { MillSimulator } from '../core/sim/mill/simulator';
import type { FromWorker, ToWorker } from '../core/sim/protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let sim: MillSimulator | undefined;
let generation = -1;

function post(msg: FromWorker, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

function finish(dirty: ReturnType<MillSimulator['cutTo']>): void {
  if (!sim) return;
  if (dirty) {
    const data = extractRect(sim.map, dirty);
    post({ type: 'patch', generation, rect: dirty, data }, [data.buffer]);
  }
  post({ type: 'done', generation, cursor: sim.position, summary: sim.summary() });
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    generation = msg.generation;
    sim = new MillSimulator(msg.motions, msg.machine, msg.sim);
    const m = sim.map;
    const heights = m.heights.slice();
    post(
      {
        type: 'ready',
        generation,
        grid: { originX: m.originX, originY: m.originY, cell: m.cell, nx: m.nx, ny: m.ny, top: m.top, bottom: m.bottom },
        heights,
      },
      [heights.buffer],
    );
    return;
  }
  if (!sim || msg.generation !== generation) return;
  switch (msg.type) {
    case 'cutTo':
      finish(sim.cutTo(msg.index, msg.fraction));
      break;
    case 'runToEnd':
      finish(sim.runToEnd());
      break;
    case 'append':
      sim.append(msg.motions);
      break;
    case 'skipTo':
      sim.skipTo(msg.index);
      break;
  }
};
