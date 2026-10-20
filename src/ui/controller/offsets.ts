/**
 * 머시닝센터 OFFSET 화면: 소프트 키 [공구 보정] [작업 좌표] [공구 목록] + 동작 [측정] [+입력] [입력].
 * Fanuc 계열 입력 방식: ▲▼ 로 행을 고르고, 키 입력 버퍼에 "Z0." 처럼 주소+값을 친 뒤 소프트 키.
 */

import type { Controller } from '../../core/controller/controller';
import { parseOffsetInput } from '../../core/controller/input';
import { AXIS_KEYS, type AxisKey } from '../../core/controller/types';
import { WORK_OFFSET_NAMES, type WorkOffsetName } from '../../core/interp';
import type { ConfigStore } from '../config';
import { button, formatCoord, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import type { EditKey, FunctionScreen, KeyBuffer, SoftKey } from './screens/types';

/** 공구 보정 표의 행 수 */
const TOOL_OFFSET_ROWS = 10;

type Page = 'tool' | 'work' | 'toolList';
type Action = 'measure' | 'add' | 'set';

export class OffsetTables implements FunctionScreen {
  readonly element = h('div', 'ctl-page');
  private page: Page = 'tool';
  private readonly pages: Record<Page, HTMLElement> = { tool: h('div'), work: h('div'), toolList: h('div') };
  private workRow: WorkOffsetName = 'G54';
  private toolRow = 1;
  private readonly workCells = new Map<WorkOffsetName, Record<AxisKey, HTMLElement>>();
  private readonly workRows = new Map<WorkOffsetName, HTMLElement>();
  private readonly toolCells = new Map<number, { h: HTMLElement; d: HTMLElement; row: HTMLElement }>();

  constructor(
    private readonly c: Controller,
    private readonly store: ConfigStore,
  ) {
    this.buildWork();
    this.buildTool();
    this.buildToolList();
    for (const p of Object.values(this.pages)) this.element.append(p);
    this.show('tool');
  }

  softKeys(): SoftKey[] {
    const pick = (p: Page, label: string): SoftKey => ({ label, active: this.page === p, run: () => this.show(p) });
    const keys = [pick('tool', CTRL.softToolOffset), pick('work', CTRL.softWork), pick('toolList', CTRL.softToolList)];
    if (this.page === 'toolList') return keys;
    const act = (a: Action, label: string): SoftKey => ({ label, run: (b) => this.apply(a, b) });
    return [...keys, act('measure', CTRL.softMeasure), act('add', CTRL.softAddInput), act('set', CTRL.softInput)];
  }

  key(k: EditKey, buffer: KeyBuffer): string | undefined {
    if (k === 'input') return this.page === 'toolList' ? undefined : this.apply('set', buffer);
    if (k === 'up' || k === 'down') {
      const d = k === 'down' ? 1 : -1;
      if (this.page === 'tool') this.toolRow = Math.min(TOOL_OFFSET_ROWS, Math.max(1, this.toolRow + d));
      if (this.page === 'work') {
        const i = WORK_OFFSET_NAMES.indexOf(this.workRow);
        this.workRow = WORK_OFFSET_NAMES[Math.min(WORK_OFFSET_NAMES.length - 1, Math.max(0, i + d))] ?? this.workRow;
      }
      this.update();
      return '';
    }
    return undefined;
  }

  update(): void {
    const s = this.c.setup;
    if (this.page === 'work') {
      for (const n of WORK_OFFSET_NAMES) {
        const cells = this.workCells.get(n);
        if (!cells) continue;
        for (const a of AXIS_KEYS) setText(cells[a], formatCoord(s.workOffsets[n][a]));
        const row = this.workRows.get(n);
        row?.classList.toggle('selected', n === this.workRow);
        row?.classList.toggle('active', n === this.c.state.workOffset);
      }
    }
    if (this.page === 'tool') {
      for (const [n, cell] of this.toolCells) {
        setText(cell.h, formatCoord(s.lengthOffsets[n] ?? 0));
        setText(cell.d, formatCoord(s.radiusOffsets[n] ?? 0));
        cell.row.classList.toggle('selected', n === this.toolRow);
        cell.row.classList.toggle('active', n === this.c.state.lengthOffsetNumber || n === this.c.state.cutter.d);
      }
    }
  }

  private show(p: Page): void {
    this.page = p;
    for (const [k, el] of Object.entries(this.pages)) el.hidden = k !== p;
    this.update();
  }

  /** 버퍼의 "주소+값" 으로 [측정]·[+입력]·[입력] */
  private apply(action: Action, buffer: KeyBuffer): string {
    if (this.page === 'work') {
      const r = parseOffsetInput(buffer.text, ['X', 'Y', 'Z']);
      if (!r.ok) return CTRL.inputError[r.reason];
      const axis = r.letter.toLowerCase() as AxisKey;
      const cur = this.c.setup.workOffsets[this.workRow][axis];
      if (action === 'measure') this.c.measureWorkOffset(this.workRow, axis, r.value);
      else this.c.setWorkOffset(this.workRow, axis, action === 'add' ? cur + r.value : r.value);
    } else {
      const r = parseOffsetInput(buffer.text, action === 'measure' ? ['Z'] : ['H', 'D']);
      if (!r.ok) return CTRL.inputError[r.reason];
      const s = this.c.setup;
      if (action === 'measure') this.c.measureLengthOffset(this.toolRow, r.value);
      else if (r.letter === 'H') this.c.setLengthOffset(this.toolRow, (action === 'add' ? (s.lengthOffsets[this.toolRow] ?? 0) : 0) + r.value);
      else this.c.setRadiusOffset(this.toolRow, (action === 'add' ? (s.radiusOffsets[this.toolRow] ?? 0) : 0) + r.value);
    }
    this.store.changed();
    this.update();
    return '';
  }

  private buildWork(): void {
    const table = h('table', 'ctl-table');
    const head = h('tr');
    head.append(text('th', ''), ...AXIS_KEYS.map((a) => text('th', a.toUpperCase())));
    table.append(head);
    for (const n of WORK_OFFSET_NAMES) {
      const tr = h('tr', 'ctl-row');
      const cells = {} as Record<AxisKey, HTMLElement>;
      tr.append(text('th', n));
      for (const a of AXIS_KEYS) {
        const td = text('td', '', 'num');
        cells[a] = td;
        tr.append(td);
      }
      tr.addEventListener('click', () => {
        this.workRow = n;
        this.update();
      });
      this.workCells.set(n, cells);
      this.workRows.set(n, tr);
      table.append(tr);
    }
    this.pages.work.append(text('div', CTRL.tabWork, 'ctl-prog-title'), table, text('p', CTRL.inputHintWork, 'op-hint'), button(CTRL.resetTables, () => this.resetTables(), 'btn btn-small'));
  }

  private buildTool(): void {
    const table = h('table', 'ctl-table');
    const head = h('tr');
    head.append(text('th', CTRL.colNo), text('th', CTRL.colLength), text('th', CTRL.colRadius));
    table.append(head);
    for (let n = 1; n <= TOOL_OFFSET_ROWS; n++) {
      const tr = h('tr', 'ctl-row');
      const hCell = text('td', '', 'num');
      const dCell = text('td', '', 'num');
      tr.append(text('th', String(n).padStart(2, '0')), hCell, dCell);
      tr.addEventListener('click', () => {
        this.toolRow = n;
        this.update();
      });
      this.toolCells.set(n, { h: hCell, d: dCell, row: tr });
      table.append(tr);
    }
    this.pages.tool.append(text('div', CTRL.tabTool, 'ctl-prog-title'), table, text('p', CTRL.inputHintTool, 'op-hint'));
  }

  private buildToolList(): void {
    const table = h('table', 'ctl-table');
    const head = h('tr');
    head.append(text('th', 'T'), text('th', CTRL.colKind), text('th', CTRL.colDiameter), text('th', CTRL.colFlute));
    table.append(head);
    for (const [n, tool] of Object.entries(this.store.config.sim.tools)) {
      const tr = h('tr');
      tr.append(
        text('th', String(n).padStart(2, '0')),
        text('td', `${CTRL.toolKinds[tool.kind]}${tool.name ? ` (${tool.name})` : ''}`),
        text('td', `${tool.diameter} mm`, 'num'),
        text('td', `${tool.fluteLength} mm`, 'num'),
      );
      table.append(tr);
    }
    this.pages.toolList.append(text('div', CTRL.tabToolList, 'ctl-prog-title'), text('p', CTRL.toolListNote, 'op-hint'), table);
  }

  private resetTables(): void {
    this.store.resetToDefaults();
    this.c.offsetsChanged();
    this.update();
  }
}
