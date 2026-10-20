/**
 * 보정 화면: 작업 좌표계(G54~G59), 공구 보정(H 길이 · D 반경), 공구 목록.
 * 입력 방식: 행 선택 → "X0." 같은 주소+값 입력 → [입력](값 그대로) 또는 [측정](현재 위치 기준).
 */

import type { Controller } from '../../core/controller/controller';
import { parseOffsetInput } from '../../core/controller/input';
import { AXIS_KEYS, type AxisKey } from '../../core/controller/types';
import { WORK_OFFSET_NAMES, type WorkOffsetName } from '../../core/interp';
import type { ConfigStore } from '../config';
import { button, formatCoord, h, setText, text } from '../dom';
import { CTRL } from '../strings';

/** 공구 보정 표의 행 수 */
const TOOL_OFFSET_ROWS = 10;

export class OffsetTables {
  readonly workPage = h('div', 'ctl-page');
  readonly toolPage = h('div', 'ctl-page');
  readonly toolListPage = h('div', 'ctl-page');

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
  }

  update(tab: string): void {
    const s = this.c.setup;
    if (tab === 'work') {
      for (const n of WORK_OFFSET_NAMES) {
        const cells = this.workCells.get(n);
        if (!cells) continue;
        for (const a of AXIS_KEYS) setText(cells[a], formatCoord(s.workOffsets[n][a]));
        const row = this.workRows.get(n);
        row?.classList.toggle('selected', n === this.workRow);
        row?.classList.toggle('active', n === this.c.state.workOffset);
      }
    }
    if (tab === 'tool') {
      for (const [n, cell] of this.toolCells) {
        setText(cell.h, formatCoord(s.lengthOffsets[n] ?? 0));
        setText(cell.d, formatCoord(s.radiusOffsets[n] ?? 0));
        cell.row.classList.toggle('selected', n === this.toolRow);
        cell.row.classList.toggle('active', n === this.c.state.lengthOffsetNumber || n === this.c.state.cutter.d);
      }
    }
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
        this.update('work');
      });
      this.workCells.set(n, cells);
      this.workRows.set(n, tr);
      table.append(tr);
    }
    const form = inputForm(CTRL.inputHintWork, (raw, measure, say) => {
      const r = parseOffsetInput(raw, ['X', 'Y', 'Z']);
      if (!r.ok) return say(CTRL.inputError[r.reason]);
      const axis = r.letter.toLowerCase() as AxisKey;
      if (measure) this.c.measureWorkOffset(this.workRow, axis, r.value);
      else this.c.setWorkOffset(this.workRow, axis, r.value);
      this.store.changed();
      this.update('work');
      say('');
    });
    this.workPage.append(table, form, button(CTRL.resetTables, () => this.resetTables(), 'btn btn-small'));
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
        this.update('tool');
      });
      this.toolCells.set(n, { h: hCell, d: dCell, row: tr });
      table.append(tr);
    }
    const form = inputForm(CTRL.inputHintTool, (raw, measure, say) => {
      const r = parseOffsetInput(raw, measure ? ['Z'] : ['H', 'D']);
      if (!r.ok) return say(CTRL.inputError[r.reason]);
      if (measure) this.c.measureLengthOffset(this.toolRow, r.value);
      else if (r.letter === 'H') this.c.setLengthOffset(this.toolRow, r.value);
      else this.c.setRadiusOffset(this.toolRow, r.value);
      this.store.changed();
      this.update('tool');
      say('');
    });
    this.toolPage.append(table, form);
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
    this.toolListPage.append(text('p', CTRL.toolListNote, 'op-hint'), table);
  }

  private resetTables(): void {
    this.store.resetToDefaults();
    this.c.offsetsChanged();
    this.update('work');
  }
}

/** 입력 줄: [입력칸] [입력] [측정] + 안내 */
export function inputForm(hint: string, onSubmit: (raw: string, measure: boolean, say: (msg: string) => void) => void): HTMLElement {
  const form = h('div', 'ctl-input');
  const input = h('input', 'ctl-input-field');
  input.type = 'text';
  input.spellcheck = false;
  input.setAttribute('aria-label', CTRL.inputLabel);
  const msg = text('div', '', 'ctl-input-msg');
  const say = (m: string): void => setText(msg, m);
  const submit = (measure: boolean): void => {
    onSubmit(input.value, measure, say);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit(false);
  });
  const row = h('div', 'ctl-input-row');
  row.append(input, button(CTRL.inputSet, () => submit(false), 'btn'), button(CTRL.inputMeasure, () => submit(true), 'btn'));
  form.append(row, msg, text('p', hint, 'op-hint'));
  return form;
}
