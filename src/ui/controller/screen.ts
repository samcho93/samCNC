/**
 * 가상 컨트롤러 화면: 표시 화면 + 3D 기계 보기 + 조작반.
 * 컨트롤러가 실행한 이동은 이 화면 전용 절삭 시뮬레이션 워커로 실시간 전달된다.
 */

import { Controller } from '../../core/controller/controller';
import type { ControllerAlarm, MotionSink } from '../../core/controller/types';
import { initialInterpState, interpret, isMotion, type Motion } from '../../core/interp';
import { collisionDiagnostic } from '../../core/sim/collision/report';
import { CollisionMarkers } from '../../render/CollisionMarkers';
import { PathViewer } from '../../render/PathViewer';
import { StockMesh } from '../../render/StockMesh';
import { ToolModel } from '../../render/ToolModel';
import { POWER_ON_POSITION, type ConfigStore } from '../config';
import { button, h, text } from '../dom';
import { SimClient } from '../simClient';
import { CTRL, STRINGS } from '../strings';
import { ControllerDisplay } from './display';
import { OperatorPanel } from './panel';

/** 한 프레임 최대 진행 시간 [s] (탭 전환 후 크게 건너뛰지 않게) */
const MAX_FRAME_DT_S = 0.1;
/** 시뮬레이션 시간 배율 선택지 */
const TIME_SCALES = [1, 2, 5, 10, 20] as const;
/** 격자를 소재 바닥보다 이만큼 아래에 둔다 [mm] */
const GRID_BELOW_STOCK_MM = 0.5;

export class ControllerScreen {
  private readonly controller: Controller;
  private readonly display: ControllerDisplay;
  private readonly panel: OperatorPanel;
  private readonly viewer: PathViewer | undefined;
  private readonly sim = new SimClient();
  private readonly tool = new ToolModel();
  private readonly markers = new CollisionMarkers();
  private stock: StockMesh | undefined;
  private seenCollisions = 0;
  private collisionPoints: Motion['end'][] = [];
  private visible = false;
  private lastFrame = -1;
  private lastVersion = -1;
  private lastMachine = '';
  private programSource = '';

  constructor(
    host: HTMLElement,
    private readonly store: ConfigStore,
  ) {
    const sink: MotionSink = {
      append: (m) => this.sim.append(m),
      cutTo: (i, f) => this.sim.cutTo(i, f),
      skipTo: (i) => this.sim.skipTo(i),
    };
    this.controller = new Controller({
      setup: store.config.setup,
      tools: store.config.sim.tools,
      powerOnPosition: POWER_ON_POSITION,
      sink,
    });
    this.controller.lockstep = true;

    this.display = new ControllerDisplay(this.controller, store, () => this.touchDistance());
    this.panel = new OperatorPanel(this.controller);

    const center = h('section', 'panel ctl-view');
    const viewHost = h('div', 'view-host');
    const toolbar = h('div', 'toolbar');
    center.append(text('h2', STRINGS.viewTitle), toolbar, viewHost);
    host.append(this.display.element, center, this.panel.element);

    try {
      this.viewer = new PathViewer(viewHost);
      this.viewer.add(this.tool.object);
      this.viewer.add(this.markers.object);
      this.viewer.onPick = () => undefined;
    } catch {
      viewHost.append(text('p', STRINGS.webglUnavailable, 'hint'));
    }
    toolbar.append(
      button(STRINGS.viewIso, () => this.viewer?.setView('iso')),
      button(STRINGS.viewTop, () => this.viewer?.setView('top')),
      button(STRINGS.viewFront, () => this.viewer?.setView('front')),
      button(STRINGS.viewFit, () => this.viewer?.fit()),
      button(CTRL.newStock, () => this.newStock()),
      this.timeScaleSelect(),
    );

    this.sim.onReady = (grid, heights) => {
      if (this.stock) {
        this.viewer?.remove(this.stock.object);
        this.stock.dispose();
      }
      const first = !this.stock;
      this.stock = new StockMesh(grid, heights);
      this.viewer?.add(this.stock.object);
      this.viewer?.setFocusObject(this.stock.object);
      this.viewer?.setGridZ(grid.bottom - GRID_BELOW_STOCK_MM);
      if (first) this.viewer?.fit();
    };
    this.sim.onPatch = (rect, data) => {
      this.stock?.applyPatch(rect, data);
      this.viewer?.requestRender();
    };
    this.sim.onDone = (cursor, summary) => {
      this.controller.acknowledge(cursor.index, cursor.fraction);
      const fresh = summary.collisions.slice(this.seenCollisions);
      this.seenCollisions = summary.collisions.length;
      for (const c of fresh) {
        const d = collisionDiagnostic(c, store.config.sim.tools);
        const alarm: ControllerAlarm = { code: d.code, message: d.message };
        if (d.hint) alarm.hint = d.hint;
        if (c.line > 0) alarm.line = c.line;
        if (c.blockNumber !== undefined) alarm.blockNumber = c.blockNumber;
        this.controller.reportCollision(c.motionIndex, c.fraction, alarm);
        this.collisionPoints.push(c.point);
      }
      if (fresh.length > 0) this.markers.setPoints(this.collisionPoints);
    };
    this.startSimulation();

    // 보정값이 바뀌면 프로그램 경로 미리보기도 다시
    store.onChange(() => this.refreshPath());
  }

  /** NC 에디터의 프로그램을 컨트롤러 메모리로 */
  setProgram(source: string): void {
    if (source === this.programSource) return;
    this.programSource = source;
    if (this.controller.run === 'idle' || this.controller.run === 'alarm') this.controller.setProgram(source);
    this.display.setProgram(source);
    this.refreshPath();
  }

  show(): void {
    this.visible = true;
    this.lastFrame = -1;
    requestAnimationFrame((t) => this.frame(t));
  }

  hide(): void {
    this.visible = false;
    this.controller.jogStop();
  }

  private frame(now: number): void {
    if (!this.visible) return;
    const dt = this.lastFrame < 0 ? 0 : Math.min(MAX_FRAME_DT_S, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const c = this.controller;
    c.tick(dt);

    const m = c.state.machine;
    const key = `${m.x},${m.y},${m.z},${c.state.tool}`;
    if (key !== this.lastMachine) {
      this.lastMachine = key;
      this.tool.setTool(this.store.config.sim.tools[c.state.tool]);
      this.tool.setPosition(m.x, m.y, m.z);
      this.viewer?.requestRender();
    }
    if (c.version !== this.lastVersion) {
      this.lastVersion = c.version;
      this.display.update();
      this.panel.update();
      const cur = c.currentBlock;
      this.viewer?.highlightBlock(cur?.kind === 'auto' ? cur.blockIndex : undefined);
    }
    requestAnimationFrame((t) => this.frame(t));
  }

  /** 프로그램 경로 미리보기: 원점 복귀한 상태에서 현재 보정값으로 실행했을 때의 경로 */
  private refreshPath(): void {
    const prog = this.controller.program;
    if (!prog || !this.viewer) return;
    const setup = this.store.config.setup;
    const run = interpret(prog.parse, setup, initialInterpState(setup));
    this.viewer.setMotions(run.timeline.filter(isMotion));
  }

  private timeScaleSelect(): HTMLElement {
    const label = h('label', 'player-select');
    const sel = h('select');
    for (const v of TIME_SCALES) {
      const o = text('option', `×${v}`);
      o.value = String(v);
      sel.append(o);
    }
    sel.value = '1';
    sel.addEventListener('change', () => (this.controller.timeScale = Number(sel.value)));
    label.title = CTRL.timeScaleHint;
    label.append(document.createTextNode(CTRL.timeScale), sel);
    return label;
  }

  private startSimulation(): void {
    this.seenCollisions = 0;
    this.collisionPoints = [];
    this.markers.setPoints([]);
    this.sim.init([], { kind: 'mill', machine: this.store.config.setup, sim: this.store.config.sim });
  }

  private newStock(): void {
    this.controller.restartSimulation();
    this.startSimulation();
  }

  /** 실제 공구 끝(게이지 라인 − 실제 공구 길이)과 그 아래 소재 윗면 사이 거리 */
  private touchDistance(): number | undefined {
    const c = this.controller;
    const t = this.store.config.sim.tools[c.state.tool];
    if (!this.stock) return undefined;
    const tipZ = c.state.machine.z - (t?.length ?? 0);
    const top = this.stock.maxHeightUnder(c.state.machine.x, c.state.machine.y, (t?.diameter ?? 0) / 2);
    return top === undefined ? undefined : tipZ - top;
  }
}
