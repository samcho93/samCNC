/**
 * 컨트롤러 표시 화면 (자체 디자인): 위치 / 프로그램 / 작업 좌표계 / 공구 보정 / 공구 목록 탭.
 */

import type { Controller } from '../../core/controller/controller';
import { AXIS_KEYS, type AxisKey } from '../../core/controller/types';
import type { Vec3 } from '../../core/types';
import type { ConfigStore } from '../config';
import { button, formatCoord, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import { OffsetTables } from './offsets';

type Tab = 'position' | 'program' | 'work' | 'tool' | 'toolList';
const TABS: [Tab, string][] = [
  ['position', CTRL.tabPosition],
  ['program', CTRL.tabProgram],
  ['work', CTRL.tabWork],
  ['tool', CTRL.tabTool],
  ['toolList', CTRL.tabToolList],
];

/** 표시용 반올림 자릿수 */
const TOUCH_DIGITS = 3;

interface CoordBlock {
  root: HTMLElement;
  cells: Record<AxisKey, HTMLElement>;
}

export class ControllerDisplay {
  readonly element = h('section', 'ctl-display');
  private tab: Tab = 'position';
  private readonly tabButtons = new Map<Tab, HTMLButtonElement>();
  private readonly pages = new Map<Tab, HTMLElement>();
  private readonly statusMode = text('span', '', 'ctl-chip');
  private readonly statusRun = text('span', '', 'ctl-chip');
  private readonly message = h('div', 'ctl-message');
  private readonly homedBanner = text('div', CTRL.notHomedBanner, 'ctl-banner');
  private readonly abs: CoordBlock;
  private readonly rel: CoordBlock;
  private readonly mach: CoordBlock;
  private readonly dtg: CoordBlock;
  private readonly live = h('div', 'ctl-live');
  private readonly touch = text('div', '', 'ctl-touch');
  private readonly blockLine = text('div', '', 'ctl-block');
  private readonly programList = h('ol', 'ctl-program');
  private programLines: string[] = [];
  private lastHighlight = -1;
  private readonly offsets: OffsetTables;

  /**
   * @param touchDistance 공구 끝과 그 아래 소재 윗면 사이 거리 (소재가 없으면 undefined)
   */
  constructor(
    private readonly c: Controller,
    store: ConfigStore,
    private readonly touchDistance: () => number | undefined,
  ) {
    const bar = h('div', 'ctl-tabs');
    for (const [t, label] of TABS) {
      const b = button(label, () => this.showTab(t), 'ctl-tab');
      this.tabButtons.set(t, b);
      bar.append(b);
    }
    const status = h('div', 'ctl-status');
    status.append(this.statusMode, this.statusRun);

    // 위치 탭
    const position = h('div', 'ctl-page');
    this.abs = coordBlock(CTRL.absolute, 'ctl-coord-big');
    this.rel = coordBlock(CTRL.relative);
    this.mach = coordBlock(CTRL.machine);
    this.dtg = coordBlock(CTRL.distanceToGo);
    const relButtons = h('div', 'ctl-rel-buttons');
    for (const a of AXIS_KEYS) relButtons.append(button(CTRL.relZero(a.toUpperCase()), () => this.c.setRelativeZero(a), 'btn btn-small'));
    this.rel.root.append(relButtons);
    const small = h('div', 'ctl-coord-row');
    small.append(this.rel.root, this.mach.root, this.dtg.root);
    position.append(this.abs.root, small, this.live, this.touch, this.blockLine);

    // 프로그램 탭
    const program = h('div', 'ctl-page');
    program.append(this.programList);

    this.offsets = new OffsetTables(c, store);
    this.pages.set('position', position);
    this.pages.set('program', program);
    this.pages.set('work', this.offsets.workPage);
    this.pages.set('tool', this.offsets.toolPage);
    this.pages.set('toolList', this.offsets.toolListPage);

    const pages = h('div', 'ctl-pages');
    for (const p of this.pages.values()) pages.append(p);
    this.element.append(status, this.message, this.homedBanner, bar, pages);
    this.showTab('position');
  }

  setProgram(source: string): void {
    this.programLines = source.split(/\r?\n/);
    this.programList.replaceChildren(...this.programLines.map((l, i) => text('li', l || ' ', i % 2 ? 'odd' : '')));
    this.lastHighlight = -1;
  }

  update(): void {
    const c = this.c;
    const [ko, en] = CTRL.modes[c.mode];
    setText(this.statusMode, `${ko} ${en}`);
    setText(this.statusRun, CTRL.runState[c.run]);
    this.statusRun.dataset.state = c.run;

    const shown = c.alarm ?? c.notice;
    this.message.hidden = !shown;
    if (shown) {
      const where = shown.line !== undefined && shown.line > 0 ? `${shown.line}줄${shown.blockNumber !== undefined ? ` (N${shown.blockNumber})` : ''} · ` : '';
      setText(this.message, `${shown.code} · ${where}${shown.message}${shown.hint ? ` — ${shown.hint}` : ''}`);
      this.message.dataset.kind = c.alarm ? 'alarm' : shown.code.startsWith('E') ? 'error' : 'notice';
    }
    this.homedBanner.hidden = c.allHomed;

    if (this.tab === 'position') {
      fill(this.abs, c.absolutePosition());
      fill(this.rel, c.relativePosition());
      fill(this.mach, c.state.machine);
      fill(this.dtg, c.distanceToGo());
      const l = c.liveContext();
      setText(
        this.live,
        `${CTRL.feedNow} ${Math.round(l.feed)} mm/min · ${CTRL.spindleNow} ${Math.round((l.spindleRpm * c.overrides.spindle) / 100)} rpm ${l.spindleDir.toUpperCase()} · ${CTRL.toolNow} T${String(l.tool).padStart(2, '0')}`,
      );
      const d = this.touchDistance();
      // 반올림 뒤 +0 으로 "-0.000" 표시를 없앤다
      const shown = d === undefined ? undefined : Math.round(d * 10 ** TOUCH_DIGITS) / 10 ** TOUCH_DIGITS + 0;
      setText(this.touch, shown === undefined ? `${CTRL.touchDistance}: ${CTRL.touchNone}` : `${CTRL.touchDistance}: ${shown.toFixed(TOUCH_DIGITS)} mm`);
      this.touch.classList.toggle('ctl-touch-near', d !== undefined && d < 1);
    }

    // 실행 중인 블록 (자동 운전만 프로그램 줄과 연결된다)
    const cur = c.currentBlock;
    const line = cur?.kind === 'auto' ? c.program?.parse.blocks[cur.blockIndex]?.line : undefined;
    setText(this.blockLine, line ? `${line}: ${this.programLines[line - 1] ?? ''}` : '');
    const idx = (line ?? 0) - 1;
    if (idx !== this.lastHighlight) {
      this.programList.children[this.lastHighlight]?.classList.remove('current');
      const el = this.programList.children[idx];
      el?.classList.add('current');
      if (this.tab === 'program') el?.scrollIntoView({ block: 'nearest' });
      this.lastHighlight = idx;
    }

    this.offsets.update(this.tab);
  }

  private showTab(t: Tab): void {
    this.tab = t;
    for (const [k, b] of this.tabButtons) b.classList.toggle('active', k === t);
    for (const [k, p] of this.pages) p.hidden = k !== t;
    this.update();
  }
}

function coordBlock(title: string, extra = ''): CoordBlock {
  const root = h('div', `ctl-coord ${extra}`);
  root.append(text('div', title, 'ctl-coord-title'));
  const cells = {} as Record<AxisKey, HTMLElement>;
  for (const a of AXIS_KEYS) {
    const r = h('div', 'ctl-coord-line');
    const v = text('span', '', 'ctl-coord-value');
    r.append(text('span', a.toUpperCase(), 'ctl-coord-axis'), v);
    cells[a] = v;
    root.append(r);
  }
  return { root, cells };
}

function fill(b: CoordBlock, v: Vec3): void {
  for (const a of AXIS_KEYS) setText(b.cells[a], formatCoord(v[a]));
}
