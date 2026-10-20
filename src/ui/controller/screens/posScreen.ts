/**
 * POS 화면: [절대] [상대] [종합]. 상대 좌표 0 은 Fanuc 계열처럼 축 주소(X 등)를 친 뒤 [원점]
 * (버퍼가 비어 있으면 모든 축).
 */

import type { AxisKey } from '../../../core/controller/types';
import type { Vec3 } from '../../../core/types';
import { formatCoord, h, setText, text } from '../../dom';
import { CTRL } from '../../strings';
import type { AnyController } from '../spec';
import type { EditKey, FunctionScreen, KeyBuffer, SoftKey } from './types';

type View = 'abs' | 'rel' | 'all';

interface CoordBlock {
  root: HTMLElement;
  cells: Partial<Record<AxisKey, HTMLElement>>;
}

export interface PosOptions {
  /** 좌표 표시의 X 를 직경값으로 (선반) */
  xDiameter: boolean;
  touch(): { text: string; near: boolean };
}

export class PosScreen implements FunctionScreen {
  readonly element = h('div', 'ctl-page');
  private view: View = 'all';
  private readonly axes: readonly AxisKey[];
  private readonly big: CoordBlock;
  private readonly bigTitle: HTMLElement;
  private readonly abs: CoordBlock;
  private readonly rel: CoordBlock;
  private readonly mach: CoordBlock;
  private readonly dtg: CoordBlock;
  private readonly small = h('div', 'ctl-coord-row');
  private readonly live = h('div', 'ctl-live');
  private readonly touch = text('div', '', 'ctl-touch');

  constructor(
    private readonly c: AnyController,
    private readonly opts: PosOptions,
  ) {
    this.axes = c.kernel.axes;
    this.big = coordBlock('', this.axes, 'ctl-coord-big');
    this.bigTitle = this.big.root.firstElementChild as HTMLElement;
    this.abs = coordBlock(CTRL.absolute, this.axes);
    this.rel = coordBlock(CTRL.relative, this.axes);
    this.mach = coordBlock(CTRL.machine, this.axes);
    this.dtg = coordBlock(CTRL.distanceToGo, this.axes);
    this.small.append(this.rel.root, this.mach.root, this.dtg.root);
    this.element.append(this.big.root, this.abs.root, this.small, this.live, this.touch);
  }

  softKeys(): SoftKey[] {
    const pick = (v: View, label: string): SoftKey => ({ label, active: this.view === v, run: () => this.show(v) });
    return [
      pick('abs', CTRL.softAbs),
      pick('rel', CTRL.softRel),
      pick('all', CTRL.softAll),
      { label: CTRL.softOrigin, run: (buffer) => this.origin(buffer) },
    ];
  }

  key(k: EditKey, buffer: KeyBuffer): string | undefined {
    return k === 'input' && buffer.text ? this.origin(buffer) : undefined;
  }

  update(): void {
    const c = this.c;
    const dia = this.opts.xDiameter;
    const abs = c.absolutePosition();
    const rel = c.relativePosition();
    const showAll = this.view === 'all';
    this.big.root.hidden = showAll;
    this.abs.root.hidden = !showAll;
    this.small.hidden = !showAll;
    if (showAll) {
      fill(this.abs, abs, dia);
      fill(this.rel, rel, dia);
      fill(this.mach, c.state.machine, dia);
      fill(this.dtg, c.distanceToGo(), dia);
    } else {
      setText(this.bigTitle, this.view === 'abs' ? CTRL.absolute : CTRL.relative);
      fill(this.big, this.view === 'abs' ? abs : rel, dia);
    }
    const l = c.liveContext();
    setText(
      this.live,
      `${CTRL.feedNow} ${Math.round(l.feed)} mm/min · ${CTRL.spindleNow} ${Math.round((l.spindleRpm * c.overrides.spindle) / 100)} rpm ${l.spindleDir.toUpperCase()} · ${CTRL.toolNow} T${String(l.tool).padStart(2, '0')}`,
    );
    const t = this.opts.touch();
    setText(this.touch, t.text);
    this.touch.classList.toggle('ctl-touch-near', t.near);
  }

  private show(v: View): void {
    this.view = v;
    this.update();
  }

  /** 상대 좌표 0: 버퍼의 축 주소들, 비어 있으면 모든 축 */
  private origin(buffer: KeyBuffer): string {
    const letters = buffer.text.toLowerCase().replace(/[^a-z]/g, '');
    const axes = letters ? this.axes.filter((a) => letters.includes(a)) : this.axes;
    if (letters && axes.length === 0) return CTRL.originWrongAxis;
    for (const a of axes) this.c.setRelativeZero(a);
    if (this.view === 'abs') this.view = 'rel';
    this.update();
    return '';
  }
}

function coordBlock(title: string, axes: readonly AxisKey[], extra = ''): CoordBlock {
  const root = h('div', `ctl-coord ${extra}`);
  root.append(text('div', title, 'ctl-coord-title'));
  const cells: CoordBlock['cells'] = {};
  for (const a of axes) {
    const r = h('div', 'ctl-coord-line');
    const v = text('span', '', 'ctl-coord-value');
    r.append(text('span', a.toUpperCase(), 'ctl-coord-axis'), v);
    cells[a] = v;
    root.append(r);
  }
  return { root, cells };
}

/** 선반이면 X 는 직경값으로 (내부는 반경) */
function fill(b: CoordBlock, v: Vec3, xDiameter: boolean): void {
  for (const [a, cell] of Object.entries(b.cells) as [AxisKey, HTMLElement][]) {
    setText(cell, formatCoord(a === 'x' && xDiameter ? 2 * v.x : v[a]));
  }
}
