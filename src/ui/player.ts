/**
 * 모의 가공 재생기: 재생/일시정지, 싱글 블록, 옵셔널 스톱, 배속, 되감기, 끝까지, 진행 막대(탐색).
 * 재생 시간에 맞춰 워커에 절삭을 요청하고, 공구 모델 위치와 소재 메시를 갱신한다.
 */

import type { DrawingSource } from '../core/drawing/types';
import type { Motion, TimelineItem } from '../core/interp/types';
import type { Collision } from '../core/sim/collision/types';
import type { Diagnostic } from '../core/types';
import type { SimSummary } from '../core/sim/mill/simulator';
import type { Vec3 } from '../core/types';
import type { MachineVisuals, StockVisual } from './visuals';
import {
  blockAt,
  buildPlayback,
  machinePositionAt,
  motionCursorAt,
  motionTime,
  nextPause,
  type Playback,
  type PauseReason,
} from '../core/sim/playback';
import type { PathViewer } from '../render/PathViewer';
import { CollisionMarkers } from '../render/CollisionMarkers';
import { SimClient } from './simClient';
import { STRINGS } from './strings';

const SPEEDS = [1, 2, 5, 10, 50, 100] as const;
const DEFAULT_SPEED = 10;
/** 한 프레임에 진행할 수 있는 최대 실제 시간 [s] (탭 전환 후 크게 건너뛰지 않게) */
const MAX_FRAME_DT_S = 0.1;
const PROGRESS_STEPS = 1000;

export interface PlayerDeps {
  viewer: PathViewer;
  visuals: MachineVisuals;
  /** 격자 크기 선택값을 바꿀 수 있는 시뮬레이션 설정 */
  cellSize: { get(): number; set(v: number): void };
  cellSizes: readonly number[];
  /** 재생 시작 전 공구 위치 (기계 좌표) */
  startPosition: Vec3;
  /** 실행 중인 블록이 바뀔 때 (블록 ↔ 에디터 연결) */
  onBlock: (blockIndex: number | undefined) => void;
}

export class SimPlayer {
  readonly element: HTMLElement;

  private readonly client = new SimClient();
  private readonly markers = new CollisionMarkers();
  /** 알람 시각(오름차순)과 그 진단 */
  private alarmTimes: number[] = [];
  private alarmDiags: Diagnostic[] = [];
  private stock: StockVisual | undefined;
  private pb: Playback = buildPlayback([]);
  private t = 0;
  private playing = false;
  private speed: number = DEFAULT_SPEED;
  private singleBlock = false;
  private optionalStop = false;
  private lastFrame = 0;
  private lastBlock: number | undefined;

  private readonly playBtn: HTMLButtonElement;
  private readonly progress: HTMLInputElement;
  private readonly timeLabel: HTMLSpanElement;
  private readonly statusLabel: HTMLDivElement;
  private readonly summaryLabel: HTMLDivElement;

  constructor(private readonly deps: PlayerDeps) {
    this.element = document.createElement('div');
    this.element.className = 'player';

    const row1 = div('player-row');
    const rewind = button(STRINGS.playerRewind, () => this.rewind());
    this.playBtn = button(STRINGS.playerStart, () => this.togglePlay());
    const toEnd = button(STRINGS.playerToEnd, () => this.seek(this.pb.total));
    const speed = select(
      STRINGS.playerSpeed,
      SPEEDS.map((s) => [String(s), `${s}×`]),
      String(DEFAULT_SPEED),
      (v) => (this.speed = Number(v)),
    );
    const quality = select(
      STRINGS.playerQuality,
      deps.cellSizes.map((c) => [String(c), STRINGS.cellSize(c)]),
      String(deps.cellSize.get()),
      (v) => {
        this.deps.cellSize.set(Number(v));
        this.restartAt(this.t);
      },
    );
    row1.append(rewind, this.playBtn, toEnd, speed, quality);

    const row2 = div('player-row');
    row2.append(
      checkbox(STRINGS.playerSingleBlock, false, (v) => (this.singleBlock = v)),
      checkbox(STRINGS.playerOptionalStop, false, (v) => (this.optionalStop = v)),
      checkbox(STRINGS.playerShowPath, true, (v) => deps.viewer.setPathVisible(v)),
    );

    const row3 = div('player-row');
    this.progress = document.createElement('input');
    this.progress.type = 'range';
    this.progress.min = '0';
    this.progress.max = String(PROGRESS_STEPS);
    this.progress.value = '0';
    this.progress.className = 'player-progress';
    this.progress.setAttribute('aria-label', STRINGS.playerProgress);
    this.progress.addEventListener('input', () => {
      this.pause();
      this.seek((Number(this.progress.value) / PROGRESS_STEPS) * this.pb.total);
    });
    this.timeLabel = document.createElement('span');
    this.timeLabel.className = 'player-time';
    row3.append(this.progress, this.timeLabel);

    this.statusLabel = div('player-status');
    this.summaryLabel = div('player-summary');
    this.element.append(row1, row2, row3, this.statusLabel, this.summaryLabel);

    deps.viewer.add(deps.visuals.toolObject);
    deps.viewer.add(this.markers.object);
    this.client.onReady = (grid, heights) => {
      const first = !this.stock;
      if (this.stock) {
        deps.viewer.remove(this.stock.object);
        this.stock.dispose();
      }
      this.stock = deps.visuals.createStock(grid, heights);
      deps.viewer.add(this.stock.object);
      deps.viewer.setFocusObject(this.stock.object);
      deps.visuals.onStockReady(deps.viewer, grid);
      if (first) deps.viewer.fit();
    };
    this.client.onPatch = (rect, data) => {
      this.stock?.applyPatch(rect, data);
      deps.viewer.requestRender();
    };
    this.client.onFeature = (f) => {
      this.stock?.addFeature?.(f);
      deps.viewer.requestRender();
    };
    this.client.onDone = (_cursor, summary) => this.showSummary(summary);
  }

  /** 새 타임라인 (프로그램을 고쳐 다시 실행했을 때) */
  /** 지금까지 깎은 모양 (2D 도면). 모의 가공 전이면 undefined */
  drawingSource(): DrawingSource | undefined {
    return this.stock?.drawingSource?.();
  }

  load(timeline: readonly TimelineItem[]): void {
    this.pause();
    this.pb = buildPlayback(timeline);
    this.setCollisions([]);
    this.restartAt(0);
  }

  /** 충돌 검사 결과: 재생 중 그 시각에 알람으로 멈추고, 위치를 빨간 점으로 표시한다 */
  setCollisions(items: readonly { collision: Collision; diagnostic: Diagnostic }[]): void {
    const timed = items
      .map((it) => ({ ...it, time: motionTime(this.pb, it.collision.motionIndex, it.collision.fraction) }))
      .sort((a, b) => a.time - b.time);
    this.alarmTimes = timed.map((t) => t.time);
    this.alarmDiags = timed.map((t) => t.diagnostic);
    this.markers.setPoints(items.map((it) => it.collision.point));
    this.deps.viewer.requestRender();
  }

  private motions(): Motion[] {
    return this.pb.motions;
  }

  /** 소재를 처음 상태로 되돌리고 time 까지 다시 깎는다 */
  private restartAt(time: number): void {
    this.client.init(this.motions(), this.deps.visuals.config());
    this.t = 0;
    this.lastBlock = undefined;
    this.statusLabel.textContent = '';
    this.seek(time);
  }

  private rewind(): void {
    this.pause();
    this.restartAt(0);
  }

  private seek(time: number): void {
    const target = Math.max(0, Math.min(time, this.pb.total));
    if (target < this.t) {
      this.restartAt(target);
      return;
    }
    this.t = target;
    const c = motionCursorAt(this.pb, this.t);
    this.client.cutTo(c.index, c.fraction);
    this.updateView();
  }

  private togglePlay(): void {
    if (this.playing) {
      this.pause();
      return;
    }
    if (this.t >= this.pb.total) this.restartAt(0);
    this.playing = true;
    this.playBtn.textContent = STRINGS.playerPause;
    this.statusLabel.textContent = '';
    this.statusLabel.classList.remove('player-status-alarm');
    this.lastFrame = -1; // 첫 프레임 시각을 기준으로 삼는다
    requestAnimationFrame((now) => this.frame(now));
  }

  private pause(reason?: PauseReason, alarmIndex?: number): void {
    this.playing = false;
    this.playBtn.textContent = STRINGS.playerStart;
    this.statusLabel.classList.toggle('player-status-alarm', reason === 'alarm');
    if (!reason) return;
    const d = alarmIndex === undefined ? undefined : this.alarmDiags[alarmIndex];
    this.statusLabel.textContent = d
      ? STRINGS.alarmPause(STRINGS.diagnosticLine(d.line, d.blockNumber), d.message)
      : STRINGS.pauseReason[reason];
  }

  private frame(now: number): void {
    if (!this.playing) return;
    // rAF 시각은 시작 버튼을 누른 시각보다 이를 수 있다: 음수 진행(되감기)을 막는다
    const dt = this.lastFrame < 0 ? 0 : Math.max(0, Math.min(MAX_FRAME_DT_S, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const target = Math.min(this.pb.total, this.t + dt * this.speed);
    const stop = nextPause(this.pb, this.t, target, {
      singleBlock: this.singleBlock,
      optionalStop: this.optionalStop,
      alarms: this.alarmTimes,
    });
    if (stop) {
      this.seek(stop.time);
      this.pause(stop.reason, stop.alarmIndex);
      // 정지 지점을 지나가도록 아주 조금 앞으로 (다시 시작하면 같은 곳에서 멈추지 않게)
      this.t = stop.time + 1e-9;
      return;
    }
    this.seek(target);
    const m = this.motions()[Math.min(motionCursorAt(this.pb, this.t).index, this.motions().length - 1)];
    if (m && this.deps.visuals.spin(dt, m.ctx.spindleRpm, m.ctx.spindleDir)) this.deps.viewer.requestRender();
    if (m) this.deps.visuals.setCoolant(m.ctx.coolant);
    requestAnimationFrame((n) => this.frame(n));
  }

  private updateView(): void {
    const pos = machinePositionAt(this.pb, this.t) ?? this.deps.startPosition;
    const { index } = motionCursorAt(this.pb, this.t);
    const m = this.motions()[Math.min(index, this.motions().length - 1)];
    this.deps.visuals.placeTool(m?.ctx.tool ?? 0, pos);
    this.deps.viewer.requestRender();

    const total = this.pb.total;
    this.progress.value = String(total > 0 ? Math.round((this.t / total) * PROGRESS_STEPS) : 0);
    this.timeLabel.textContent = STRINGS.playerTime(this.t, total);

    const block = this.t > 0 ? blockAt(this.pb, this.t) : undefined;
    if (block !== this.lastBlock) {
      this.lastBlock = block;
      this.deps.onBlock(block);
    }
  }

  private showSummary(s: SimSummary): void {
    const parts = [STRINGS.removedVolume(s.removedVolume)];
    if (s.missingTools.length > 0) parts.push(STRINGS.missingTools(s.missingTools));
    const rapid = s.contacts.filter((c) => c.rapid).length;
    if (rapid > 0) parts.push(STRINGS.rapidContacts(rapid));
    this.summaryLabel.textContent = parts.join(' · ');
    this.summaryLabel.classList.toggle('player-summary-alert', rapid > 0 || s.missingTools.length > 0);
  }
}

function div(className: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  return d;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
  const l = document.createElement('label');
  l.className = 'player-check';
  const c = document.createElement('input');
  c.type = 'checkbox';
  c.checked = checked;
  c.addEventListener('change', () => onChange(c.checked));
  l.append(c, document.createTextNode(label));
  return l;
}

function select(label: string, options: [string, string][], value: string, onChange: (v: string) => void): HTMLLabelElement {
  const l = document.createElement('label');
  l.className = 'player-select';
  const s = document.createElement('select');
  for (const [v, text] of options) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = text;
    s.append(o);
  }
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  l.append(document.createTextNode(label), s);
  return l;
}
