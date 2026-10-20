/**
 * 조작반 (자체 디자인 범용 레이아웃): 모드, 사이클 스타트·피드 홀드·리셋·비상 정지,
 * 스위치, 오버라이드, 조그, 핸들, 수동 주축, 원점 복귀, 기계 조작(문·절삭유·작업등, 선반은 척·터렛).
 * MDI 프로그램은 표시 화면의 PROG 화면에서 MDI 키패드로 입력한다.
 */

import {
  FEED_OVERRIDE_MAX,
  FEED_OVERRIDE_STEP,
  HANDLE_INCREMENTS,
  RAPID_OVERRIDES,
  SPINDLE_OVERRIDE_MAX,
  SPINDLE_OVERRIDE_MIN,
  SPINDLE_OVERRIDE_STEP,
  type AxisKey,
  type ControllerMode,
  type Switches,
} from '../../core/controller/types';
import { button, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import type { AnyController } from './spec';

const MODES: readonly ControllerMode[] = ['edit', 'auto', 'mdi', 'jog', 'handle', 'ref'];
const SWITCHES: readonly (keyof Switches)[] = ['singleBlock', 'dryRun', 'optionalStop', 'blockDelete'];
/** 핸들 휠 한 칸 = 마우스 휠 이 정도 [px] */
const WHEEL_PIXELS_PER_STEP = 40;

export class OperatorPanel {
  readonly element = h('section', 'op-panel');
  private readonly modeButtons = new Map<ControllerMode, HTMLButtonElement>();
  private readonly switchButtons = new Map<keyof Switches, HTMLButtonElement>();
  private readonly rapidButtons = new Map<number, HTMLButtonElement>();
  private readonly handleAxisButtons = new Map<AxisKey, HTMLButtonElement>();
  private readonly handleIncButtons = new Map<number, HTMLButtonElement>();
  private readonly homedLamps = new Map<AxisKey, HTMLElement>();
  private readonly feedValue = text('span', '', 'op-value');
  private readonly spindleValue = text('span', '', 'op-value');
  private readonly estopButton: HTMLButtonElement;
  private readonly rapidJogButton: HTMLButtonElement;
  private readonly startButton: HTMLButtonElement;
  private readonly holdButton: HTMLButtonElement;
  private readonly sections: Record<'jog' | 'handle' | 'ref' | 'mdi' | 'edit' | 'spindle', HTMLElement>;
  private readonly extraButtons: { b: HTMLButtonElement; extra: PanelExtra }[] = [];
  private wheelAccum = 0;

  /**
   * @param refAllLabel 전체 원점 복귀 버튼 문구 (축 순서가 기계마다 다르다)
   * @param extras 기계 조작 버튼 (문·절삭유·작업등, 선반은 척·터렛)
   */
  constructor(
    private readonly c: AnyController,
    refAllLabel: string,
    extras: readonly PanelExtra[],
  ) {
    const axes = c.kernel.axes;
    // 모드
    const modes = group(CTRL.modeGroup, 'op-modes');
    for (const m of MODES) {
      const [ko, en] = CTRL.modes[m];
      const b = button('', () => this.c.setMode(m), 'op-key op-mode');
      b.append(text('span', ko, 'op-key-main'), text('span', en, 'op-key-sub'));
      this.modeButtons.set(m, b);
      modes.body.append(b);
    }

    // 운전
    const run = group('', 'op-run');
    this.startButton = button(CTRL.cycleStart, () => this.c.cycleStart(), 'op-key op-start');
    this.holdButton = button(CTRL.feedHold, () => this.c.feedHold(), 'op-key op-hold');
    const reset = button(CTRL.reset, () => this.c.reset(), 'op-key op-reset');
    this.estopButton = button(CTRL.estop, () => this.c.setEmergencyStop(!this.c.estop), 'op-estop');
    run.body.append(this.startButton, this.holdButton, reset, this.estopButton);

    // 스위치
    const sw = group(CTRL.switchesGroup, 'op-switches');
    for (const k of SWITCHES) {
      const b = button(CTRL[k], () => {
        this.c.switches[k] = !this.c.switches[k];
        this.c.version++;
      }, 'op-key op-toggle');
      this.switchButtons.set(k, b);
      sw.body.append(b);
    }

    // 오버라이드
    const ov = group(CTRL.overrideGroup, 'op-overrides');
    const feedRow = row(CTRL.feedOverride);
    feedRow.append(
      button('−', () => this.bumpFeed(-FEED_OVERRIDE_STEP), 'op-key op-small'),
      this.feedValue,
      button('+', () => this.bumpFeed(FEED_OVERRIDE_STEP), 'op-key op-small'),
    );
    const rapidRow = row(CTRL.rapidOverride);
    for (const r of RAPID_OVERRIDES) {
      const b = button(r === 0 ? CTRL.rapidF0 : `${r}%`, () => {
        this.c.overrides.rapid = r;
        this.c.version++;
      }, 'op-key op-small');
      this.rapidButtons.set(r, b);
      rapidRow.append(b);
    }
    const spRow = row(CTRL.spindleOverride);
    spRow.append(
      button('−', () => this.bumpSpindle(-SPINDLE_OVERRIDE_STEP), 'op-key op-small'),
      this.spindleValue,
      button('+', () => this.bumpSpindle(SPINDLE_OVERRIDE_STEP), 'op-key op-small'),
    );
    ov.body.append(feedRow, rapidRow, spRow);

    // 조그 (REF 모드에서는 + 버튼이 그 축의 원점 복귀)
    const jog = group(CTRL.jogGroup, 'op-jog');
    const grid = h('div', 'op-jog-grid');
    for (const axis of axes) {
      for (const dir of [-1, 1] as const) {
        const b = button(`${axis.toUpperCase()}${dir > 0 ? '+' : '−'}`, () => undefined, 'op-key op-jog-key');
        b.addEventListener('pointerdown', (e) => {
          b.setPointerCapture(e.pointerId);
          this.c.jogStart(axis, dir);
        });
        const stop = (): void => this.c.jogStop();
        b.addEventListener('pointerup', stop);
        b.addEventListener('pointercancel', stop);
        b.addEventListener('lostpointercapture', stop);
        grid.append(b);
      }
    }
    this.rapidJogButton = button(CTRL.rapidJog, () => {
      this.c.rapidJog = !this.c.rapidJog;
      this.c.version++;
    }, 'op-key op-toggle');
    jog.body.append(grid, this.rapidJogButton);

    // 핸들
    const handle = group(CTRL.handleGroup, 'op-handle');
    const axisRow = row(CTRL.handleAxis);
    for (const axis of axes) {
      const b = button(axis.toUpperCase(), () => {
        this.c.handleAxis = axis;
        this.c.version++;
      }, 'op-key op-small');
      this.handleAxisButtons.set(axis, b);
      axisRow.append(b);
    }
    const incRow = row(CTRL.handleScale);
    HANDLE_INCREMENTS.forEach((inc, i) => {
      const b = button(`×${10 ** i}`, () => {
        this.c.handleIncrement = inc;
        this.c.version++;
      }, 'op-key op-small');
      b.title = `${inc}mm`;
      this.handleIncButtons.set(inc, b);
      incRow.append(b);
    });
    const wheel = h('div', 'op-wheel');
    wheel.append(
      button('−', () => this.c.handleStep(-1), 'op-key op-wheel-key'),
      text('span', '◎', 'op-wheel-face'),
      button('+', () => this.c.handleStep(1), 'op-key op-wheel-key'),
    );
    wheel.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.wheelAccum += e.deltaY;
        const steps = Math.trunc(this.wheelAccum / WHEEL_PIXELS_PER_STEP);
        if (steps !== 0) {
          this.wheelAccum -= steps * WHEEL_PIXELS_PER_STEP;
          // 휠을 위로 굴리면 + 방향
          this.c.handleStep(steps < 0 ? 1 : -1, Math.abs(steps));
        }
      },
      { passive: false },
    );
    handle.body.append(axisRow, incRow, wheel, text('p', CTRL.handleHint, 'op-hint'));

    // 수동 주축
    const spindle = group(CTRL.spindleGroup, 'op-spindle');
    spindle.body.append(
      button(CTRL.spindleCw, () => this.c.spindle('cw'), 'op-key op-small'),
      button(CTRL.spindleStop, () => this.c.spindle('off'), 'op-key op-small'),
      button(CTRL.spindleCcw, () => this.c.spindle('ccw'), 'op-key op-small'),
    );

    // 원점 복귀
    const ref = group(CTRL.refGroup, 'op-ref');
    const lamps = h('div', 'op-lamps');
    for (const axis of axes) {
      const lamp = text('span', CTRL.homedLamp(axis.toUpperCase()), 'op-lamp');
      this.homedLamps.set(axis, lamp);
      lamps.append(lamp);
    }
    ref.body.append(button(refAllLabel, () => this.c.referenceReturn(), 'op-key'), lamps, text('p', CTRL.refHint, 'op-hint'));

    // MDI / 편집 안내 (입력은 표시 화면의 PROG 화면 + MDI 키패드)
    const mdi = group(CTRL.mdiTitle, 'op-mdi-group');
    mdi.body.append(text('p', CTRL.mdiHint, 'op-hint'));
    const edit = group('', 'op-edit');
    edit.body.append(text('p', CTRL.editHint, 'op-hint'));

    // 기계 조작
    const machine = group(CTRL.machineGroup, 'op-machine');
    for (const extra of extras) {
      const b = button(extra.label, () => {
        extra.run();
        this.c.version++;
      }, 'op-key op-small op-toggle');
      this.extraButtons.push({ b, extra });
      machine.body.append(b);
    }

    this.sections = {
      jog: jog.root,
      handle: handle.root,
      ref: ref.root,
      mdi: mdi.root,
      edit: edit.root,
      spindle: spindle.root,
    };
    this.element.append(
      modes.root,
      run.root,
      edit.root,
      mdi.root,
      jog.root,
      handle.root,
      spindle.root,
      ref.root,
      machine.root,
      sw.root,
      ov.root,
    );
  }

  update(): void {
    const c = this.c;
    for (const [m, b] of this.modeButtons) b.classList.toggle('on', c.mode === m);
    for (const [k, b] of this.switchButtons) b.classList.toggle('on', c.switches[k]);
    for (const [r, b] of this.rapidButtons) b.classList.toggle('on', c.overrides.rapid === r);
    for (const [a, b] of this.handleAxisButtons) b.classList.toggle('on', c.handleAxis === a);
    for (const [inc, b] of this.handleIncButtons) b.classList.toggle('on', c.handleIncrement === inc);
    for (const [a, lamp] of this.homedLamps) lamp.classList.toggle('on', c.homed[a]);
    this.rapidJogButton.classList.toggle('on', c.rapidJog);
    this.startButton.classList.toggle('on', c.run === 'running');
    this.holdButton.classList.toggle('on', c.run === 'hold');
    this.estopButton.classList.toggle('on', c.estop);
    setText(this.estopButton, c.estop ? CTRL.estopRelease : CTRL.estop);
    setText(this.feedValue, `${c.overrides.feed}%`);
    setText(this.spindleValue, `${c.overrides.spindle}%`);
    for (const { b, extra } of this.extraButtons) {
      const on = extra.isOn?.() ?? false;
      b.classList.toggle('on', on);
      if (extra.labelOn) setText(b, on ? extra.labelOn : extra.label);
    }

    const m = c.mode;
    this.sections.jog.hidden = m !== 'jog' && m !== 'ref';
    this.sections.handle.hidden = m !== 'handle';
    this.sections.spindle.hidden = m !== 'jog' && m !== 'handle';
    this.sections.ref.hidden = m !== 'ref';
    this.sections.mdi.hidden = m !== 'mdi';
    this.sections.edit.hidden = m !== 'edit';
  }

  private bumpFeed(delta: number): void {
    this.c.overrides.feed = clamp(this.c.overrides.feed + delta, 0, FEED_OVERRIDE_MAX);
    this.c.version++;
  }

  private bumpSpindle(delta: number): void {
    this.c.overrides.spindle = clamp(this.c.overrides.spindle + delta, SPINDLE_OVERRIDE_MIN, SPINDLE_OVERRIDE_MAX);
    this.c.version++;
  }
}

/** 기계 조작 버튼 하나 */
export interface PanelExtra {
  label: string;
  /** 켜져 있을 때 문구 (없으면 label 그대로) */
  labelOn?: string;
  run(): void;
  isOn?(): boolean;
}

function group(title: string, className: string): { root: HTMLElement; body: HTMLElement } {
  const root = h('div', `op-group ${className}`);
  if (title) root.append(text('div', title, 'op-group-title'));
  const body = h('div', 'op-group-body');
  root.append(body);
  return { root, body };
}

function row(label: string): HTMLElement {
  const r = h('div', 'op-row');
  r.append(text('span', label, 'op-row-label'));
  return r;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
