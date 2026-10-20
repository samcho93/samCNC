/**
 * 조작반 회전 스위치·다이얼 (실제 기계의 모드 선택 스위치, 이송·주축 오버라이드 다이얼과 같은 형태).
 * 손잡이 둘레 호 위에 눈금 이름을 놓고, 이름을 누르거나 손잡이 왼쪽/오른쪽 절반을 누르거나 마우스 휠로 돌린다.
 */

import { h, setText, text } from '../dom';

export interface RotaryStop<T> {
  value: T;
  label: string;
}

/** 눈금이 놓이는 각도 범위 [deg] (위쪽 0°, 시계 방향 +) */
const SWEEP_DEG = 240;
/** 휠 한 칸 [px] */
const WHEEL_STEP_PX = 40;

export class RotarySwitch<T> {
  readonly element = h('div', 'rot');
  private readonly knob = h('div', 'rot-knob');
  private readonly labels: HTMLElement[] = [];
  private readonly title: HTMLElement;
  private readonly readout = text('div', '', 'rot-readout');
  private index = 0;
  private wheelAccum = 0;

  /**
   * @param showReadout 손잡이 아래에 지금 값을 크게 보일지 (다이얼)
   */
  constructor(
    title: string,
    private readonly stops: readonly RotaryStop<T>[],
    private readonly onSelect: (value: T) => void,
    showReadout = false,
    variant: 'switch' | 'dial' = 'switch',
  ) {
    this.element.classList.add(`rot-${variant}`);
    this.title = text('div', title, 'rot-title');
    const face = h('div', 'rot-face');
    const n = stops.length;
    stops.forEach((s, i) => {
      const a = this.angleOf(i, n);
      const lab = text('button', s.label, 'rot-label');
      const rad = (a * Math.PI) / 180;
      // 손잡이 중심 기준 반지름 46% 원 위
      lab.style.left = `${50 + 46 * Math.sin(rad)}%`;
      lab.style.top = `${50 - 46 * Math.cos(rad)}%`;
      lab.addEventListener('click', () => this.pick(i));
      this.labels.push(lab);
      face.append(lab);
    });
    this.knob.append(h('div', 'rot-pointer'));
    this.knob.addEventListener('click', (e) => {
      const r = this.knob.getBoundingClientRect();
      this.pick(this.index + (e.clientX < r.left + r.width / 2 ? -1 : 1));
    });
    face.append(this.knob);
    face.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.wheelAccum += e.deltaY;
        const steps = Math.trunc(this.wheelAccum / WHEEL_STEP_PX);
        if (steps !== 0) {
          this.wheelAccum -= steps * WHEEL_STEP_PX;
          this.pick(this.index - steps);
        }
      },
      { passive: false },
    );
    this.element.append(this.title, face);
    if (showReadout) this.element.append(this.readout);
  }

  /** 지금 값에 맞춰 손잡이·글자 표시 (가장 가까운 눈금) */
  update(value: T, readout?: string): void {
    const i = this.stops.findIndex((s) => s.value === value);
    if (i >= 0) this.index = i;
    const a = this.angleOf(this.index, this.stops.length);
    this.knob.style.transform = `rotate(${a}deg)`;
    this.labels.forEach((l, k) => l.classList.toggle('on', k === this.index));
    if (readout !== undefined) setText(this.readout, readout);
  }

  private pick(i: number): void {
    const k = Math.min(this.stops.length - 1, Math.max(0, i));
    const s = this.stops[k];
    if (!s) return;
    this.index = k;
    this.onSelect(s.value);
  }

  private angleOf(i: number, n: number): number {
    return n <= 1 ? 0 : -SWEEP_DEG / 2 + (SWEEP_DEG * i) / (n - 1);
  }
}

/** 0, 10, 20 … 같은 숫자 눈금 (라벨은 every 칸마다) */
export function numericStops(min: number, max: number, step: number, every: number, suffix = ''): RotaryStop<number>[] {
  const out: RotaryStop<number>[] = [];
  for (let v = min, i = 0; v <= max + 1e-9; v += step, i++) out.push({ value: v, label: i % every === 0 ? `${v}${suffix}` : '·' });
  return out;
}
