/**
 * 기계 조작반 (실제 기계와 같은 배치, 상표·로고 없음):
 * 위 줄 손잡이 3개(모드 선택 스위치 · 이송 오버라이드 · 주축 오버라이드) → 프로그램 확인 키 → 급속 오버라이드 키 →
 * 조그(선반은 십자 배치) · 핸들 → 주축 · 원점 복귀 → 기계 기능 키 → 사이클 스타트 · 피드 홀드 · 리셋 · 비상 정지.
 * 키는 LED 가 들어오는 사각 키로 그린다. MDI 프로그램은 표시 장치의 PROG 화면에서 MDI 키패드로 입력한다.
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
import { numericStops, RotarySwitch } from './rotary';
import type { AnyController } from './spec';

/** 모드 선택 스위치 순서 (실제 기계와 같은 차례) */
const MODES: readonly ControllerMode[] = ['edit', 'auto', 'mdi', 'ref', 'jog', 'handle'];
const SWITCHES: readonly (keyof Switches)[] = ['singleBlock', 'blockDelete', 'optionalStop', 'dryRun'];
/** 핸들 휠 한 칸 = 마우스 휠 이 정도 [px] */
const WHEEL_PIXELS_PER_STEP = 40;
/** 다이얼 눈금 이름 간격 (칸) */
const FEED_LABEL_EVERY = 5;
const SPINDLE_LABEL_EVERY = 1;

export class OperatorPanel {
  readonly element = h('section', 'op-panel');
  private readonly modeSwitch: RotarySwitch<ControllerMode>;
  private readonly feedDial: RotarySwitch<number>;
  private readonly spindleDial: RotarySwitch<number>;
  private readonly switchButtons = new Map<keyof Switches, HTMLButtonElement>();
  private readonly rapidButtons = new Map<number, HTMLButtonElement>();
  private readonly handleAxisButtons = new Map<AxisKey, HTMLButtonElement>();
  private readonly handleIncButtons = new Map<number, HTMLButtonElement>();
  private readonly homedLamps = new Map<AxisKey, HTMLElement>();
  private readonly spindleButtons = new Map<'cw' | 'off' | 'ccw', HTMLButtonElement>();
  private readonly estopButton: HTMLButtonElement;
  private readonly rapidJogButton: HTMLButtonElement;
  private readonly startButton: HTMLButtonElement;
  private readonly holdButton: HTMLButtonElement;
  private readonly modeHint = text('p', '', 'op-hint op-mode-hint');
  private readonly extraButtons: { b: HTMLButtonElement; extra: PanelExtra }[] = [];
  private wheelAccum = 0;

  /**
   * @param refAllLabel 전체 원점 복귀 버튼 문구 (축 순서가 기계마다 다르다)
   * @param extras 기계 기능 키 (문·절삭유·작업등, 선반은 척·터렛)
   */
  constructor(
    private readonly c: AnyController,
    refAllLabel: string,
    extras: readonly PanelExtra[],
  ) {
    const axes = c.kernel.axes;
    const bump = (): void => {
      this.c.version++;
    };

    // ── 손잡이 3개
    const knobs = h('div', 'op-knobs');
    this.modeSwitch = new RotarySwitch(
      CTRL.modeGroup,
      MODES.map((m) => ({ value: m, label: CTRL.modes[m][1] })),
      (m) => this.c.setMode(m),
    );
    this.feedDial = new RotarySwitch(
      CTRL.feedOverrideDial,
      numericStops(0, FEED_OVERRIDE_MAX, FEED_OVERRIDE_STEP, FEED_LABEL_EVERY),
      (v) => {
        this.c.overrides.feed = clamp(v, 0, FEED_OVERRIDE_MAX);
        bump();
      },
      true,
      'dial',
    );
    this.spindleDial = new RotarySwitch(
      CTRL.spindleOverrideDial,
      numericStops(SPINDLE_OVERRIDE_MIN, SPINDLE_OVERRIDE_MAX, SPINDLE_OVERRIDE_STEP, SPINDLE_LABEL_EVERY),
      (v) => {
        this.c.overrides.spindle = clamp(v, SPINDLE_OVERRIDE_MIN, SPINDLE_OVERRIDE_MAX);
        bump();
      },
      true,
      'dial',
    );
    knobs.append(this.modeSwitch.element, this.feedDial.element, this.spindleDial.element);

    // ── 프로그램 확인 키
    const sw = group(CTRL.switchesGroup, 'op-switches');
    for (const k of SWITCHES) {
      const b = ledKey(CTRL[k], () => {
        this.c.switches[k] = !this.c.switches[k];
        bump();
      });
      this.switchButtons.set(k, b);
      sw.body.append(b);
    }

    // ── 급속 오버라이드 키
    const rapid = group(CTRL.rapidOverride, 'op-rapid');
    for (const r of RAPID_OVERRIDES) {
      const b = ledKey(r === 0 ? CTRL.rapidF0 : `${r}%`, () => {
        this.c.overrides.rapid = r;
        bump();
      });
      this.rapidButtons.set(r, b);
      rapid.body.append(b);
    }

    // ── 조그 (REF 모드에서는 + 키가 그 축의 원점 복귀). 선반은 X 위·아래, Z 왼쪽·오른쪽, 가운데 급속
    const jog = group(CTRL.jogGroup, 'op-jog');
    this.rapidJogButton = ledKey(CTRL.rapidJog, () => {
      this.c.rapidJog = !this.c.rapidJog;
      bump();
    });
    const jogKey = (axis: AxisKey, dir: 1 | -1, label?: string): HTMLButtonElement => {
      const b = button(label ?? `${dir > 0 ? '+' : '−'}${axis.toUpperCase()}`, () => undefined, 'op-key op-jog-key');
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        this.c.jogStart(axis, dir);
      });
      const stop = (): void => this.c.jogStop();
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointercancel', stop);
      b.addEventListener('lostpointercapture', stop);
      return b;
    };
    if (!axes.includes('y')) {
      const cross = h('div', 'op-jog-cross');
      const blank = (): HTMLElement => h('span');
      cross.append(blank(), jogKey('x', 1, '+X ▲'), blank(), jogKey('z', -1, '◀ −Z'), this.rapidJogButton, jogKey('z', 1, '+Z ▶'), blank(), jogKey('x', -1, '−X ▼'), blank());
      jog.body.append(cross);
    } else {
      const grid = h('div', 'op-jog-grid');
      for (const axis of axes) for (const dir of [-1, 1] as const) grid.append(jogKey(axis, dir));
      jog.body.append(grid, this.rapidJogButton);
    }

    // ── 핸들 (MPG)
    const handle = group(CTRL.handleGroup, 'op-handle');
    const axisRow = row(CTRL.handleAxis);
    for (const axis of axes) {
      const b = ledKey(axis.toUpperCase(), () => {
        this.c.handleAxis = axis;
        bump();
      });
      this.handleAxisButtons.set(axis, b);
      axisRow.append(b);
    }
    const incRow = row(CTRL.handleScale);
    HANDLE_INCREMENTS.forEach((inc, i) => {
      const b = ledKey(`×${10 ** i}`, () => {
        this.c.handleIncrement = inc;
        bump();
      });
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
    handle.body.append(axisRow, incRow, wheel);

    // ── 주축 · 원점 복귀
    const spindle = group(CTRL.spindleGroup, 'op-spindle');
    for (const [dir, label] of [
      ['cw', CTRL.spindleCw],
      ['off', CTRL.spindleStop],
      ['ccw', CTRL.spindleCcw],
    ] as const) {
      const b = ledKey(label, () => this.c.spindle(dir));
      this.spindleButtons.set(dir, b);
      spindle.body.append(b);
    }
    const ref = group(CTRL.refGroup, 'op-ref');
    const lamps = h('div', 'op-lamps');
    for (const axis of axes) {
      const lamp = text('span', CTRL.homedLamp(axis.toUpperCase()), 'op-lamp');
      this.homedLamps.set(axis, lamp);
      lamps.append(lamp);
    }
    ref.body.append(button(refAllLabel, () => this.c.referenceReturn(), 'op-key'), lamps);

    // ── 기계 기능 키
    const machine = group(CTRL.machineGroup, 'op-machine');
    for (const extra of extras) {
      const b = ledKey(extra.label, () => {
        extra.run();
        bump();
      });
      this.extraButtons.push({ b, extra });
      machine.body.append(b);
    }

    // ── 운전 (맨 아래)
    const run = group('', 'op-run');
    this.startButton = button(CTRL.cycleStart, () => this.c.cycleStart(), 'op-key op-start');
    this.holdButton = button(CTRL.feedHold, () => this.c.feedHold(), 'op-key op-hold');
    const reset = button(CTRL.reset, () => this.c.reset(), 'op-key op-reset');
    this.estopButton = button(CTRL.estop, () => this.c.setEmergencyStop(!this.c.estop), 'op-estop');
    run.body.append(this.startButton, this.holdButton, reset, this.estopButton);

    const middle = h('div', 'op-columns');
    const left = h('div', 'op-col');
    const right = h('div', 'op-col');
    left.append(sw.root, rapid.root, spindle.root, ref.root);
    right.append(jog.root, handle.root);
    middle.append(left, right);
    this.element.append(knobs, this.modeHint, middle, machine.root, run.root);
  }

  update(): void {
    const c = this.c;
    this.modeSwitch.update(c.mode);
    this.feedDial.update(nearestStep(c.overrides.feed, FEED_OVERRIDE_STEP), `${c.overrides.feed}%`);
    this.spindleDial.update(nearestStep(c.overrides.spindle, SPINDLE_OVERRIDE_STEP), `${c.overrides.spindle}%`);
    for (const [k, b] of this.switchButtons) b.classList.toggle('on', c.switches[k]);
    for (const [r, b] of this.rapidButtons) b.classList.toggle('on', c.overrides.rapid === r);
    for (const [a, b] of this.handleAxisButtons) b.classList.toggle('on', c.handleAxis === a);
    for (const [inc, b] of this.handleIncButtons) b.classList.toggle('on', c.handleIncrement === inc);
    for (const [a, lamp] of this.homedLamps) lamp.classList.toggle('on', c.homed[a]);
    for (const [d, b] of this.spindleButtons) b.classList.toggle('on', c.state.spindleDir === d);
    this.rapidJogButton.classList.toggle('on', c.rapidJog);
    this.startButton.classList.toggle('on', c.run === 'running');
    this.holdButton.classList.toggle('on', c.run === 'hold');
    this.estopButton.classList.toggle('on', c.estop);
    setText(this.estopButton, c.estop ? CTRL.estopRelease : CTRL.estop);
    for (const { b, extra } of this.extraButtons) {
      const on = extra.isOn?.() ?? false;
      b.classList.toggle('on', on);
      if (extra.labelOn) setText(b.firstChild instanceof HTMLElement ? b.firstChild : b, on ? extra.labelOn : extra.label);
    }
    const hints: Partial<Record<ControllerMode, string>> = {
      edit: CTRL.editHint,
      mdi: CTRL.mdiHint,
      ref: CTRL.refHint,
      handle: CTRL.handleHint,
    };
    setText(this.modeHint, hints[c.mode] ?? '');
    this.modeHint.hidden = !hints[c.mode];
  }
}

/** 기계 기능 키 하나 */
export interface PanelExtra {
  label: string;
  /** 켜져 있을 때 문구 (없으면 label 그대로) */
  labelOn?: string;
  run(): void;
  isOn?(): boolean;
}

/** LED 가 달린 사각 키 (켜지면 LED 와 키 안쪽이 밝아진다) */
function ledKey(label: string, onClick: () => void): HTMLButtonElement {
  const b = button('', onClick, 'op-key op-ledkey');
  b.append(text('span', label, 'op-ledkey-label'));
  return b;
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

function nearestStep(v: number, step: number): number {
  return Math.round(v / step) * step;
}
