/**
 * 가상 컨트롤러 화면: 표시 화면 + 3D 기계 보기 + 조작반 (머시닝센터·선반 공통, 기계별 차이는 ControllerSpec).
 * 컨트롤러가 실행한 이동은 이 화면 전용 절삭 시뮬레이션 워커로 실시간 전달된다.
 */

import * as THREE from 'three';
import type { ControllerAlarm, MotionSink } from '../../core/controller/types';
import type { Motion } from '../../core/interp';
import { CollisionMarkers } from '../../render/CollisionMarkers';
import { PathViewer, type ViewDirection } from '../../render/PathViewer';
import { button, h, text } from '../dom';
import { SimClient } from '../simClient';
import { CTRL, STRINGS } from '../strings';
import type { MachineModel } from '../../render/machine/types';
import type { StockVisual } from '../visuals';
import { ControllerDisplay } from './display';
import { OperatorPanel } from './panel';
import { HandPendant } from './pendant';
import type { AnyController, ControllerSpec } from './spec';

/** 한 프레임 최대 진행 시간 [s] (탭 전환 후 크게 건너뛰지 않게) */
const MAX_FRAME_DT_S = 0.1;
/** 시뮬레이션 시간 배율 선택지 */
const TIME_SCALES = [1, 2, 5, 10, 20] as const;
/** 가공부 보기의 여유 배율 */
const WORK_ZONE_MARGIN = 2.3;
/** 가공부 보기의 카메라 거리 상한 [mm]: 커버 앞판(주축 중심에서 약 700) 안쪽 */
const WORK_ZONE_CAMERA_MM = 480;
/** "공구 보기" 의 화면 범위 [mm] */
const TOOL_VIEW_SIZE_MM = 120;
/** 표시용 반올림 자릿수 */
const TOUCH_DIGITS = 3;
/** 이보다 가까우면 거리 표시를 강조한다 [mm] */
const TOUCH_NEAR_MM = 1;

export class ControllerScreen {
  private readonly spec: ControllerSpec;
  private readonly controller: AnyController;
  private readonly display: ControllerDisplay;
  private readonly panel: OperatorPanel;
  private readonly pendant: HandPendant;
  private readonly viewer: PathViewer | undefined;
  private readonly sim = new SimClient();
  private readonly markers = new CollisionMarkers();
  private stock: StockVisual | undefined;
  private machine: MachineModel | undefined;
  private machineVisible = true;
  private seenCollisions = 0;
  private collisionPoints: Motion['end'][] = [];
  private visible = false;
  private lastFrame = -1;
  private lastVersion = -1;
  private lastMachine = '';
  private programSource = '';
  private lastCoolant = false;

  /** @param onProgramEdit 컨트롤러 EDIT 모드에서 프로그램을 고쳤을 때 (NC 에디터에 반영) */
  constructor(
    host: HTMLElement,
    makeSpec: (sink: MotionSink) => ControllerSpec,
    private readonly onProgramEdit: (source: string) => void = () => undefined,
  ) {
    const sink: MotionSink = {
      append: (m) => this.sim.append(m),
      cutTo: (i, f) => this.sim.cutTo(i, f),
      skipTo: (i) => this.sim.skipTo(i),
    };
    this.spec = makeSpec(sink);
    const spec = this.spec;
    this.controller = spec.controller;
    this.controller.lockstep = true;

    this.display = new ControllerDisplay(this.controller, {
      xDiameter: spec.xDiameter,
      touch: () => this.touchText(),
      offsets: spec.offsets(),
      systemInfo: spec.systemInfo,
      onProgramEdit: (src) => this.programEdited(src),
      onGraph: () => this.viewWorkZone(),
    });
    this.display.attachKeyboard(() => this.visible);
    this.panel = new OperatorPanel(this.controller, spec.refAllLabel, spec.panelExtras());

    const center = h('section', 'panel ctl-view');
    const viewHost = h('div', 'view-host');
    const toolbar = h('div', 'toolbar');
    // 핸들 모드에서만 보이는 휴대용 핸들 (3D 화면 위)
    this.pendant = new HandPendant(this.controller, this.controller.kernel.axes, () => this.controller.version++);
    center.append(text('h2', STRINGS.viewTitle), toolbar, viewHost, this.pendant.element);
    host.append(this.display.element, center, this.panel.element);

    try {
      this.viewer = new PathViewer(viewHost);
      this.viewer.setLatheMode(spec.lathe);
      if (spec.lathe) this.viewer.setWorkOrigin(spec.workOrigin.x, spec.workOrigin.y, spec.workOrigin.z);
      this.viewer.add(spec.visuals.toolObject);
      this.viewer.setExtraFocus([spec.visuals.toolObject]);
      this.viewer.add(this.markers.object);
      this.viewer.onPick = () => undefined;
      this.machine = spec.createMachine(this.viewer);
      this.viewer.addWorld(this.machine.world);
      this.viewer.add(this.machine.content);
      this.viewer.setStudio(new THREE.Box3().setFromObject(this.machine.world));
    } catch {
      viewHost.append(text('p', STRINGS.webglUnavailable, 'hint'));
    }
    const views: [ViewDirection, string][] = spec.lathe
      ? [
          ['front', STRINGS.viewLatheFront],
          ['iso', STRINGS.viewIso],
          ['top', STRINGS.viewTop],
        ]
      : [
          ['iso', STRINGS.viewIso],
          ['top', STRINGS.viewTop],
          ['front', STRINGS.viewFront],
        ];
    for (const [dir, label] of views) toolbar.append(button(label, () => this.viewer?.setView(dir)));
    toolbar.append(
      button(CTRL.viewWorkZone, () => this.viewWorkZone()),
      button(STRINGS.viewFit, () => this.viewer?.fit()),
      button(CTRL.viewTool, () => this.focusTool()),
    );
    if (spec.lathe) {
      let section = false;
      const sectionBtn = button(STRINGS.viewSection, () => {
        section = !section;
        sectionBtn.classList.toggle('active', section);
        this.viewer?.setSection(section);
      });
      toolbar.append(sectionBtn);
    }
    const machineBtn = button(CTRL.viewMachine, () => {
      this.machineVisible = !this.machineVisible;
      machineBtn.classList.toggle('active', this.machineVisible);
      this.showMachine();
    });
    machineBtn.classList.add('active');
    const coverBtn = button(CTRL.viewCover, () => {
      const on = !coverBtn.classList.contains('active');
      coverBtn.classList.toggle('active', on);
      this.machine?.setCover(on);
      this.viewer?.requestRender();
    });
    coverBtn.classList.add('active');
    toolbar.append(
      machineBtn,
      coverBtn,
      button(CTRL.viewWholeMachine, () => {
        if (this.machine && this.machineVisible) this.viewer?.fitObject(this.machine.world);
      }),
      button(CTRL.newStock, () => this.newStock()),
      this.timeScaleSelect(),
    );

    this.sim.onReady = (grid, heights) => {
      if (this.stock) {
        this.viewer?.remove(this.stock.object);
        this.stock.dispose();
      }
      const first = !this.stock;
      this.stock = spec.visuals.createStock(grid, heights);
      if (this.viewer) {
        this.viewer.add(this.stock.object);
        this.viewer.setFocusObject(this.stock.object);
        spec.visuals.onStockReady(this.viewer, grid);
        if (first) this.viewWorkZone();
      }
    };
    this.sim.onPatch = (rect, data) => {
      this.stock?.applyPatch(rect, data);
      this.viewer?.requestRender();
    };
    this.sim.onFeature = (f) => {
      this.stock?.addFeature?.(f);
      this.viewer?.requestRender();
    };
    this.sim.onDone = (cursor, summary) => {
      this.controller.acknowledge(cursor.index, cursor.fraction);
      const fresh = summary.collisions.slice(this.seenCollisions);
      this.seenCollisions = summary.collisions.length;
      for (const c of fresh) {
        const d = spec.collisionAlarm(c);
        const alarm: ControllerAlarm = { code: d.code, message: d.message };
        if (d.hint) alarm.hint = d.hint;
        if (c.line > 0) alarm.line = c.line;
        if (c.blockNumber !== undefined) alarm.blockNumber = c.blockNumber;
        this.controller.reportCollision(c.motionIndex, c.fraction, alarm);
        this.collisionPoints.push(c.point);
      }
      if (fresh.length > 0) this.markers.setPoints(this.collisionPoints);
    };
    // 첫 화면 맞춤(소재 준비 때)에 공구도 들어가도록 먼저 놓는다
    spec.visuals.placeTool(this.controller.state.tool, this.controller.state.machine);
    this.startSimulation();

    // 보정값이 바뀌면 프로그램 경로 미리보기도 다시
    spec.onTablesChange(() => this.refreshPath());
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
      this.spec.visuals.placeTool(c.state.tool, m, true);
      this.moveMachine();
      this.viewer?.requestRender();
    }
    const live = c.liveContext();
    if (this.spec.visuals.spin(dt, (live.spindleRpm * c.overrides.spindle) / 100, live.spindleDir)) this.viewer?.requestRender();
    if (live.coolant !== this.lastCoolant) {
      this.lastCoolant = live.coolant;
      this.spec.visuals.setCoolant(live.coolant);
      this.viewer?.requestRender();
    }
    if (this.spec.visuals.animate?.(dt)) this.viewer?.requestRender();
    if (c.version !== this.lastVersion) {
      this.lastVersion = c.version;
      if ('chuckClamped' in c) this.spec.visuals.setChuckOpen?.(!c.chuckClamped);
      this.machine?.setRunState(c.run);
      this.machine?.setDoor(c.doorOpen);
      this.machine?.setWorkLight(c.workLight);
      this.display.update();
      this.panel.update();
      this.pendant.update();
      const cur = c.currentBlock;
      this.viewer?.highlightBlock(cur?.kind === 'auto' ? cur.blockIndex : undefined);
    }
    requestAnimationFrame((t) => this.frame(t));
  }

  /** 프로그램 경로 미리보기: 원점 복귀한 상태에서 현재 보정값으로 실행했을 때의 경로 */
  private refreshPath(): void {
    const prog = this.controller.program;
    if (!prog || !this.viewer) return;
    this.viewer.setMotions(this.spec.preview(prog));
  }

  /** 컨트롤러에서 프로그램을 고쳤다: 메모리 프로그램·경로 미리보기·NC 에디터에 반영 */
  private programEdited(source: string): void {
    this.programSource = source;
    if (this.controller.run === 'idle' || this.controller.run === 'alarm') this.controller.setProgram(source);
    this.refreshPath();
    this.onProgramEdit(source);
  }

  /** 기계 축 이송 표시: 머시닝센터는 테이블·새들·주축 머리, 선반은 캐리지·크로스 슬라이드 */
  private moveMachine(): void {
    if (!this.machine || !this.viewer) return;
    const m = this.controller.state.machine;
    this.machine.update(m);
    const o = this.machineVisible ? this.machine.contentOffset(m) : { x: 0, y: 0, z: 0 };
    this.viewer.setContentOffset(o.x, o.y, o.z);
  }

  private showMachine(): void {
    if (!this.machine) return;
    this.machine.world.visible = this.machineVisible;
    this.machine.content.visible = this.machineVisible;
    // 실사풍 환경(바닥·그림자)은 기계를 보일 때만
    this.viewer?.setStudio(this.machineVisible ? new THREE.Box3().setFromObject(this.machine.world) : undefined);
    this.moveMachine();
    this.viewer?.requestRender();
  }

  /**
   * 가공부 보기 (기본 보기): 소재와 공구 끝을 함께, 비스듬히 앞 위에서 가까이.
   * 머시닝센터는 앞 오른쪽 위, 선반은 경사 평면 정면에서 조금 오른쪽으로 돌려 척·터렛이 함께 보이게.
   */
  private viewWorkZone(): void {
    const v = this.viewer;
    if (!v || !this.stock) return;
    const c = this.controller;
    const box = new THREE.Box3().setFromObject(this.stock.object);
    if (this.spec.lathe) {
      // 척까지 넣으면 너무 넓다: 소재(척 제외)만
      box.makeEmpty();
      this.stock.object.traverse((o) => {
        if (o instanceof THREE.Mesh && o.userData.chuck !== true) box.expandByObject(o);
      });
    }
    box.expandByPoint(v.contentPointToWorld(this.spec.visuals.tipPosition(c.state.tool, c.state.machine)));
    const dir = this.spec.lathe ? new THREE.Vector3(0.45, -0.75, 0.9) : new THREE.Vector3(0.9, -1.4, 1);
    v.viewBox(box, dir, WORK_ZONE_MARGIN, WORK_ZONE_CAMERA_MM);
  }

  /** 공구 끝을 가운데에 두고 가까이 (공구 보정 측정할 때) */
  private focusTool(): void {
    const c = this.controller;
    this.viewer?.focusPoint(this.spec.visuals.tipPosition(c.state.tool, c.state.machine), TOOL_VIEW_SIZE_MM);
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
    this.sim.init([], this.spec.visuals.config());
  }

  private newStock(): void {
    this.controller.restartSimulation();
    this.startSimulation();
  }

  /** 실제 공구 끝과 소재 사이 거리 문구 (선반 X 는 직경값) */
  private touchText(): { text: string; near: boolean } {
    const c = this.controller;
    const gaps = this.stock?.touch(c.state.tool, c.state.machine) ?? [];
    const label = this.spec.touchLabel;
    if (gaps.length === 0) return { text: `${label}: ${this.spec.lathe ? CTRL.touchNoneLathe : CTRL.touchNone}`, near: false };
    // 반올림 뒤 +0 으로 "-0.000" 표시를 없앤다
    const fmt = (v: number): string => (Math.round(v * 10 ** TOUCH_DIGITS) / 10 ** TOUCH_DIGITS + 0).toFixed(TOUCH_DIGITS);
    const parts = gaps.map((g) => (this.spec.lathe ? `${CTRL.touchAxisLathe[g.axis]} ${fmt(g.gap)}` : fmt(g.gap)));
    return { text: `${label}: ${parts.join(' · ')} mm`, near: gaps.some((g) => g.gap < TOUCH_NEAR_MM) };
  }
}
