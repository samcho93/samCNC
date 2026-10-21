/**
 * 휴대용 수동 펄스 발생기 (핸들, MPG): 핸들 모드에서 3D 화면 위에 나타난다. 자체 그림 (상표·로고 없음).
 * - 위 철판: 축 선택 스위치 (OFF·X·Y·Z, 선반은 OFF·X·Z), 배율 스위치 (×1 ×10 ×100). 클릭하면 다음 칸, Shift+클릭·휠은 반대로.
 * - 눈금판 100 칸 + 손잡이 휠: 휠의 손잡이(크랭크)를 잡고 중심을 돌듯 끌면 3.6° 마다 한 칸(펄스). 시계 방향 = +.
 * - 위 손잡이를 끌어 화면 안에서 옮길 수 있다.
 */

import { HANDLE_INCREMENTS, type AxisKey, type HandleIncrement } from '../../core/controller/types';
import { h } from '../dom';
import { CTRL } from '../strings';
import type { AnyController } from './spec';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** 한 바퀴 칸 수 (실제 핸들과 같은 100 펄스) */
const PULSES_PER_REV = 100;
const DEG_PER_PULSE = 360 / PULSES_PER_REV;
/** 휠 중심·반경 (SVG 좌표) */
const WC = { x: 120, y: 292 };
const DIAL_R = 94;
const WHEEL_R = 70;
const CRANK_R = 50;
/** 스위치 칸 각도 [deg] (위 = 0, 시계 방향 +): 칸 사이 40° */
const STEP_DEG = 40;
const stops = (n: number): number[] => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * STEP_DEG);
const SCALE_ANGLES = stops(3);

type AxisPos = AxisKey | 'off';

export class HandPendant {
  readonly element = h('div', 'mpg');
  private readonly svg = document.createElementNS(SVG_NS, 'svg');
  private readonly wheel: SVGGElement;
  private readonly axisPointer: SVGGElement;
  private readonly scalePointer: SVGGElement;
  private readonly led: SVGCircleElement;
  private readonly positions: AxisPos[];
  private readonly axisAngles: number[];
  private axis: AxisPos = 'off';
  private angle = 0;
  /** 끌기 중 쌓인 각도 (아직 펄스로 내보내지 않은 몫) */
  private pending = 0;
  private lastPointerAngle: number | undefined;
  private move: { x: number; y: number; left: number; top: number } | undefined;

  constructor(
    private readonly c: AnyController,
    axes: readonly AxisKey[],
    private readonly onChange: () => void,
  ) {
    this.positions = ['off', ...axes];
    this.axisAngles = stops(this.positions.length);
    this.element.hidden = true;
    this.element.title = CTRL.pendantHint;
    this.svg.setAttribute('viewBox', '0 0 240 480');
    this.svg.setAttribute('class', 'mpg-svg');
    this.svg.innerHTML = defs() + body() + plate(this.positions) + dialRing();
    this.axisPointer = this.knob(78, 112);
    this.scalePointer = this.knob(162, 112);
    this.led = svgEl('circle', { cx: 120, cy: 100, r: 4.2, class: 'mpg-led' });
    this.svg.append(this.led);
    this.wheel = this.buildWheel();
    this.element.append(this.svg);

    this.bindKnob(this.axisPointer, (d) => this.stepAxis(d));
    this.bindKnob(this.scalePointer, (d) => this.stepScale(d));
    this.bindWheel();
    this.bindMove();
  }

  /** 모드·축·배율을 컨트롤러 상태에 맞춘다 (조작반 키로 바꾼 것도) */
  update(): void {
    this.element.hidden = this.c.mode !== 'handle';
    if (this.axis !== 'off' && this.axis !== this.c.handleAxis) this.axis = this.c.handleAxis;
    const ai = Math.max(0, this.positions.indexOf(this.axis));
    this.axisPointer.setAttribute('transform', `translate(78 112) rotate(${this.axisAngles[ai] ?? 0})`);
    const si = Math.max(0, HANDLE_INCREMENTS.indexOf(this.c.handleIncrement));
    this.scalePointer.setAttribute('transform', `translate(162 112) rotate(${SCALE_ANGLES[si] ?? 0})`);
    this.led.classList.toggle('on', this.axis !== 'off');
  }

  // ───────────── 스위치 ─────────────

  private stepAxis(d: 1 | -1): void {
    const i = this.positions.indexOf(this.axis);
    const next = this.positions[Math.min(this.positions.length - 1, Math.max(0, i + d))] ?? 'off';
    this.axis = next;
    if (next !== 'off') this.c.handleAxis = next;
    this.onChange();
    this.update();
  }

  private stepScale(d: 1 | -1): void {
    const i = HANDLE_INCREMENTS.indexOf(this.c.handleIncrement);
    const next: HandleIncrement = HANDLE_INCREMENTS[Math.min(HANDLE_INCREMENTS.length - 1, Math.max(0, i + d))] ?? HANDLE_INCREMENTS[0];
    this.c.handleIncrement = next;
    this.onChange();
    this.update();
  }

  /** 손잡이: 클릭 = 다음 칸 (Shift = 앞 칸), 휠 = 한 칸씩 */
  private bindKnob(g: SVGGElement, step: (d: 1 | -1) => void): void {
    g.addEventListener('click', (e) => step(e.shiftKey ? -1 : 1));
    g.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      step(-1);
    });
    g.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        step(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false },
    );
  }

  private knob(cx: number, cy: number): SVGGElement {
    // 바깥 주름(널링) 링 + 윗면 + 흰 표시선. 돌아가는 부분만 그룹으로
    const base = svgEl('circle', { cx, cy, r: 19, fill: 'url(#mpgKnobShadow)' });
    this.svg.append(base);
    const g = svgEl('g', { class: 'mpg-knob', transform: `translate(${cx} ${cy})` });
    const ridges: string[] = [];
    for (let i = 0; i < 36; i++) {
      const a = (i * Math.PI * 2) / 36;
      ridges.push(`M${(15.2 * Math.cos(a)).toFixed(2)} ${(15.2 * Math.sin(a)).toFixed(2)}L${(16.8 * Math.cos(a)).toFixed(2)} ${(16.8 * Math.sin(a)).toFixed(2)}`);
    }
    g.innerHTML = `<circle r="16.8" fill="#0b0d10"/><path d="${ridges.join('')}" stroke="#3a3f46" stroke-width="1.4"/><circle r="13.2" fill="url(#mpgKnobTop)"/><circle r="13.2" fill="none" stroke="#000" stroke-opacity=".6"/><rect x="-1.4" y="-13" width="2.8" height="9" rx="1.2" fill="#f4f6f8"/>`;
    this.svg.append(g);
    return g;
  }

  // ───────────── 휠 ─────────────

  private buildWheel(): SVGGElement {
    const g = svgEl('g', { class: 'mpg-wheel', transform: `translate(${WC.x} ${WC.y})` });
    const knurl: string[] = [];
    for (let i = 0; i < 90; i++) {
      const a = (i * Math.PI * 2) / 90;
      knurl.push(`M${(WHEEL_R * Math.cos(a)).toFixed(2)} ${(WHEEL_R * Math.sin(a)).toFixed(2)}L${((WHEEL_R - 4) * Math.cos(a)).toFixed(2)} ${((WHEEL_R - 4) * Math.sin(a)).toFixed(2)}`);
    }
    const crank = { x: CRANK_R * Math.cos(Math.PI * 0.3), y: CRANK_R * Math.sin(Math.PI * 0.3) };
    g.innerHTML = `
      <circle r="${WHEEL_R + 2}" fill="#000" opacity=".55" transform="translate(2 4)"/>
      <circle r="${WHEEL_R}" fill="url(#mpgWheel)"/>
      <path d="${knurl.join('')}" stroke="#2c323a" stroke-width="1.2"/>
      <circle r="${WHEEL_R - 5}" fill="none" stroke="#000" stroke-opacity=".7" stroke-width="1.5"/>
      <circle r="${WHEEL_R - 6}" fill="url(#mpgWheelFace)"/>
      <circle r="${WHEEL_R - 6}" fill="url(#mpgSheen)"/>
      <circle r="6" fill="#0a0c0f" stroke="#262b31"/>
      <g class="mpg-crank" transform="translate(${crank.x.toFixed(2)} ${crank.y.toFixed(2)})">
        <circle r="13" fill="#000" opacity=".5" transform="translate(1.5 3)"/>
        <circle r="12" fill="url(#mpgCrank)"/>
        <circle r="12" fill="none" stroke="#000" stroke-opacity=".7"/>
        <circle r="7.5" fill="url(#mpgCrankTop)"/>
        <ellipse cx="-2.6" cy="-3.2" rx="3.2" ry="2" fill="#fff" opacity=".35"/>
      </g>`;
    this.svg.append(g);
    return g;
  }

  private bindWheel(): void {
    const target = this.wheel;
    target.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      capture(target, e.pointerId);
      this.lastPointerAngle = this.pointerAngle(e);
      this.element.classList.add('turning');
    });
    target.addEventListener('pointermove', (e) => {
      if (this.lastPointerAngle === undefined) return;
      const a = this.pointerAngle(e);
      let d = a - this.lastPointerAngle;
      // −180 ~ 180 로 (중심을 지나갈 때 튀지 않게)
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      this.lastPointerAngle = a;
      this.turn(d);
    });
    const end = (): void => {
      this.lastPointerAngle = undefined;
      this.pending = 0;
      this.element.classList.remove('turning');
    };
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
    target.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // 휠을 위로 굴리면 + (시계 방향 한 칸)
        this.turn(e.deltaY < 0 ? DEG_PER_PULSE : -DEG_PER_PULSE);
      },
      { passive: false },
    );
  }

  /** 각도만큼 돌린다: 한 칸(3.6°)마다 펄스 하나, 휠은 칸 단위로 딸깍 */
  private turn(deg: number): void {
    this.pending += deg;
    const pulses = Math.trunc(this.pending / DEG_PER_PULSE);
    if (pulses === 0) return;
    this.pending -= pulses * DEG_PER_PULSE;
    this.angle += pulses * DEG_PER_PULSE;
    this.wheel.setAttribute('transform', `translate(${WC.x} ${WC.y}) rotate(${this.angle})`);
    if (this.axis === 'off') return;
    if (this.c.mode !== 'handle') return;
    this.c.handleStep(pulses > 0 ? 1 : -1, Math.abs(pulses));
    this.onChange();
  }

  /** 휠 중심에서 본 포인터 각도 [deg] (화면 아래로 y, 시계 방향 +) */
  private pointerAngle(e: PointerEvent): number {
    const m = this.svg.getScreenCTM();
    if (!m) return 0;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return (Math.atan2(p.y - WC.y, p.x - WC.x) * 180) / Math.PI;
  }

  // ───────────── 옮기기 ─────────────

  private bindMove(): void {
    const grip = this.svg.querySelector('.mpg-grip');
    if (!grip) return;
    grip.addEventListener('pointerdown', (e) => {
      const ev = e as PointerEvent;
      ev.preventDefault();
      capture(grip as SVGElement, ev.pointerId);
      this.move = { x: ev.clientX, y: ev.clientY, left: this.element.offsetLeft, top: this.element.offsetTop };
    });
    grip.addEventListener('pointermove', (e) => {
      const ev = e as PointerEvent;
      if (!this.move) return;
      const parent = this.element.offsetParent as HTMLElement | null;
      const maxL = (parent?.clientWidth ?? 9999) - this.element.offsetWidth;
      const maxT = (parent?.clientHeight ?? 9999) - this.element.offsetHeight;
      this.element.style.left = `${Math.min(maxL, Math.max(0, this.move.left + ev.clientX - this.move.x))}px`;
      this.element.style.top = `${Math.min(maxT, Math.max(0, this.move.top + ev.clientY - this.move.y))}px`;
      this.element.style.right = 'auto';
      this.element.style.bottom = 'auto';
    });
    const end = (): void => {
      this.move = undefined;
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }
}

/** 포인터 잡기 (펜·합성 포인터처럼 잡을 수 없는 포인터면 그냥 둔다) */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // 잡지 못해도 같은 요소 위에서는 이동 이벤트가 온다
  }
}

// ───────────── 그림 (SVG 문자열) ─────────────

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function defs(): string {
  return `<defs>
    <linearGradient id="mpgBody" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0c121b"/><stop offset=".12" stop-color="#1f2b3c"/><stop offset=".5" stop-color="#1a2535"/>
      <stop offset=".88" stop-color="#141d2a"/><stop offset="1" stop-color="#070a0f"/>
    </linearGradient>
    <linearGradient id="mpgBodyTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".25" stop-color="#fff" stop-opacity="0"/>
      <stop offset=".85" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/>
    </linearGradient>
    <linearGradient id="mpgHandle" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2a3647"/><stop offset=".5" stop-color="#151d29"/><stop offset="1" stop-color="#0b1018"/>
    </linearGradient>
    <linearGradient id="mpgSteel" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#e3e6e9"/><stop offset=".35" stop-color="#b7bdc3"/><stop offset=".6" stop-color="#d4d8dc"/><stop offset="1" stop-color="#9ba2a9"/>
    </linearGradient>
    <pattern id="mpgBrush" width="240" height="2" patternUnits="userSpaceOnUse">
      <rect width="240" height="1" fill="#fff" opacity=".10"/><rect y="1" width="240" height="1" fill="#000" opacity=".05"/>
    </pattern>
    <radialGradient id="mpgKnobTop" cx=".38" cy=".32" r=".8">
      <stop offset="0" stop-color="#4a5058"/><stop offset=".45" stop-color="#1b1e23"/><stop offset="1" stop-color="#050608"/>
    </radialGradient>
    <radialGradient id="mpgKnobShadow" cx=".55" cy=".6" r=".6">
      <stop offset=".6" stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="mpgDial" cx=".5" cy=".42" r=".62">
      <stop offset="0" stop-color="#1c2533"/><stop offset=".8" stop-color="#121a25"/><stop offset="1" stop-color="#0a0f16"/>
    </radialGradient>
    <radialGradient id="mpgWheel" cx=".4" cy=".35" r=".75">
      <stop offset="0" stop-color="#3b4047"/><stop offset=".55" stop-color="#16191d"/><stop offset="1" stop-color="#060708"/>
    </radialGradient>
    <radialGradient id="mpgWheelFace" cx=".42" cy=".36" r=".8">
      <stop offset="0" stop-color="#2c3037"/><stop offset=".6" stop-color="#121417"/><stop offset="1" stop-color="#08090b"/>
    </radialGradient>
    <linearGradient id="mpgSheen" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".35" stop-color="#fff" stop-opacity=".02"/>
      <stop offset=".6" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".05"/>
    </linearGradient>
    <radialGradient id="mpgCrank" cx=".4" cy=".35" r=".8">
      <stop offset="0" stop-color="#555b63"/><stop offset=".6" stop-color="#1a1d21"/><stop offset="1" stop-color="#050506"/>
    </radialGradient>
    <radialGradient id="mpgCrankTop" cx=".4" cy=".35" r=".8">
      <stop offset="0" stop-color="#3d434a"/><stop offset="1" stop-color="#0d0f12"/>
    </radialGradient>
    <linearGradient id="mpgCable" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#050608"/><stop offset=".45" stop-color="#2d333b"/><stop offset="1" stop-color="#050608"/>
    </linearGradient>
  </defs>`;
}

/** 위 손잡이 + 몸통 (양옆 미끄럼 방지 홈) + 케이블 */
function body(): string {
  const ridges: string[] = [];
  for (let i = 0; i < 16; i++) {
    const y = 172 + i * 13;
    ridges.push(`<rect x="13" y="${y}" width="5" height="8" rx="2" fill="#070a0f" opacity=".75"/>`, `<rect x="222" y="${y}" width="5" height="8" rx="2" fill="#070a0f" opacity=".75"/>`);
  }
  // 나선 케이블
  const coil: string[] = [];
  for (let i = 0; i < 9; i++) {
    const y = 420 + i * 7;
    coil.push(`<ellipse cx="120" cy="${y}" rx="11" ry="4.2" fill="none" stroke="url(#mpgCable)" stroke-width="5"/>`);
  }
  return `
    <g class="mpg-grip">
      <path d="M62 64 V22 a18 18 0 0 1 18 -18 h80 a18 18 0 0 1 18 18 V64 h-16 V26 a6 6 0 0 0 -6 -6 h-72 a6 6 0 0 0 -6 6 V64 z" fill="url(#mpgHandle)" stroke="#05070a"/>
      <path d="M66 24 a14 14 0 0 1 14 -14 h80" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="2"/>
    </g>
    <rect x="12" y="56" width="216" height="352" rx="26" fill="#000" opacity=".45" transform="translate(3 6)"/>
    <rect x="10" y="52" width="220" height="352" rx="26" fill="url(#mpgBody)" stroke="#05070a" stroke-width="1.5"/>
    <rect x="10" y="52" width="220" height="352" rx="26" fill="url(#mpgBodyTop)"/>
    <rect x="16" y="58" width="208" height="340" rx="21" fill="none" stroke="#fff" stroke-opacity=".05"/>
    ${ridges.join('')}
    <rect x="104" y="404" width="32" height="18" rx="3" fill="#0b0e12" stroke="#000"/>
    <rect x="108" y="406" width="24" height="3" fill="#fff" opacity=".08"/>
    ${coil.join('')}`;
}

/** 위 철판: 축 스위치·배율 스위치 글자, 가운데 표시등 자리 */
function plate(positions: readonly AxisPos[]): string {
  const axisAngles = stops(positions.length);
  const label = (cx: number, cy: number, deg: number, t: string): string => {
    const a = ((deg - 90) * Math.PI) / 180;
    const r = 27;
    return `<text x="${(cx + r * Math.cos(a)).toFixed(1)}" y="${(cy + r * Math.sin(a) + 3).toFixed(1)}" class="mpg-plate-text">${t}</text>`;
  };
  const axisLabels = positions.map((p, i) => label(78, 112, axisAngles[i] ?? 0, p === 'off' ? 'OFF' : p.toUpperCase()));
  const scaleLabels = ['×1', '×10', '×100'].map((t, i) => label(162, 112, SCALE_ANGLES[i] ?? 0, t));
  return `
    <rect x="30" y="66" width="180" height="88" rx="4" fill="#000" opacity=".4" transform="translate(1 2)"/>
    <rect x="30" y="66" width="180" height="88" rx="4" fill="url(#mpgSteel)"/>
    <rect x="30" y="66" width="180" height="88" rx="4" fill="url(#mpgBrush)"/>
    <rect x="30.5" y="66.5" width="179" height="87" rx="3.5" fill="none" stroke="#fff" stroke-opacity=".5"/>
    ${axisLabels.join('')}${scaleLabels.join('')}
    <circle cx="120" cy="100" r="6.5" fill="#6d747b"/><circle cx="120" cy="100" r="5.4" fill="#1b1f24"/>
    <text x="120" y="142" class="mpg-plate-text mpg-plate-small">AXIS · SCALE</text>`;
}

/** 눈금판: 100 칸, 10 칸마다 숫자 (0 이 위, 시계 방향으로 늘어남) + − ▼ + 표시 */
function dialRing(): string {
  const ticks: string[] = [];
  const nums: string[] = [];
  for (let i = 0; i < PULSES_PER_REV; i++) {
    const a = ((i * DEG_PER_PULSE - 90) * Math.PI) / 180;
    const long = i % 5 === 0;
    const r0 = DIAL_R - (long ? 9 : 5);
    ticks.push(`M${(WC.x + DIAL_R * Math.cos(a)).toFixed(2)} ${(WC.y + DIAL_R * Math.sin(a)).toFixed(2)}L${(WC.x + r0 * Math.cos(a)).toFixed(2)} ${(WC.y + r0 * Math.sin(a)).toFixed(2)}`);
    if (i % 10 === 0) {
      const rt = DIAL_R - 15;
      const deg = i * DEG_PER_PULSE;
      nums.push(`<text class="mpg-dial-num" transform="translate(${(WC.x + rt * Math.cos(a)).toFixed(1)} ${(WC.y + rt * Math.sin(a)).toFixed(1)}) rotate(${deg})" y="2.6">${i}</text>`);
    }
  }
  return `
    <text x="94" y="182" class="mpg-sign">−</text>
    <path d="M114 168 h12 l-6 16 z" fill="#f4f6f8"/>
    <text x="146" y="182" class="mpg-sign">+</text>
    <circle cx="${WC.x}" cy="${WC.y}" r="${DIAL_R + 6}" fill="#06090d"/>
    <circle cx="${WC.x}" cy="${WC.y}" r="${DIAL_R + 3}" fill="url(#mpgDial)" stroke="#000"/>
    <path d="${ticks.join('')}" stroke="#e8ecef" stroke-width="1"/>
    ${nums.join('')}`;
}
