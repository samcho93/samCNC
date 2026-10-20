/**
 * 선반 보정 화면: 작업 좌표계(G54~G59, X 직경 · Z), 공구 보정(형상 / 마모: X 직경 · Z · R · 가상 인선 T), 공구 목록.
 * 입력 방식은 머시닝센터와 같다: 행 선택 → "X45.2" 같은 주소+값 → [입력](값 그대로) 또는 [측정](현재 위치 기준).
 */

import { parseOffsetInput } from '../../core/controller/input';
import type { LatheController, LatheOffsetField } from '../../core/controller/lathe';
import { LEAST_INPUT_INCREMENT_MM } from '../../core/constants';
import { WORK_OFFSET_NAMES, type WorkOffsetName } from '../../core/interp';
import type { LatheOffset } from '../../core/lathe/types';
import type { LatheConfigStore } from '../latheConfig';
import { button, formatCoord, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import { inputForm } from './offsets';

/** 공구 보정 표의 행 수 */
const TOOL_OFFSET_ROWS = 12;

type ToolView = 'geometry' | 'wear';

const GEOMETRY_COLUMNS: readonly (keyof LatheOffset)[] = ['x', 'z', 'r', 'tip'];
const WEAR_COLUMNS: readonly (keyof LatheOffset)[] = ['wearX', 'wearZ'];

export class LatheOffsetTables {
  readonly workPage = h('div', 'ctl-page');
  readonly toolPage = h('div', 'ctl-page');
  readonly toolListPage = h('div', 'ctl-page');

  private workRow: WorkOffsetName = 'G54';
  private toolRow = 1;
  private toolView: ToolView = 'geometry';
  private readonly workCells = new Map<WorkOffsetName, { x: HTMLElement; z: HTMLElement; row: HTMLElement }>();
  private readonly toolCells = new Map<number, { cells: HTMLElement[]; row: HTMLElement }>();
  private readonly toolHead = h('tr');
  private readonly viewButtons = new Map<ToolView, HTMLButtonElement>();

  constructor(
    private readonly c: LatheController,
    private readonly store: LatheConfigStore,
  ) {
    this.buildWork();
    this.buildTool();
    this.buildToolList();
  }

  update(tab: string): void {
    const s = this.c.setup;
    if (tab === 'work') {
      for (const n of WORK_OFFSET_NAMES) {
        const w = this.workCells.get(n);
        if (!w) continue;
        setText(w.x, formatCoord(s.workOffsets[n].x));
        setText(w.z, formatCoord(s.workOffsets[n].z));
        w.row.classList.toggle('selected', n === this.workRow);
        w.row.classList.toggle('active', n === this.c.state.workOffset);
      }
    }
    if (tab === 'tool') {
      const cols = this.columns();
      for (const [n, t] of this.toolCells) {
        const o = s.toolOffsets[n];
        t.cells.forEach((cell, i) => {
          const f = cols[i];
          cell.hidden = f === undefined;
          if (f === undefined) return;
          const v = o?.[f] ?? 0;
          setText(cell, f === 'tip' ? String(v) : formatCoord(v));
        });
        t.row.classList.toggle('selected', n === this.toolRow);
        t.row.classList.toggle('active', n === this.c.state.offsetNo);
      }
      for (const [v, b] of this.viewButtons) b.classList.toggle('active', v === this.toolView);
    }
  }

  private columns(): readonly (keyof LatheOffset)[] {
    return this.toolView === 'geometry' ? GEOMETRY_COLUMNS : WEAR_COLUMNS;
  }

  private buildWork(): void {
    const table = h('table', 'ctl-table');
    const head = h('tr');
    head.append(text('th', ''), text('th', CTRL.latheColX), text('th', 'Z'));
    table.append(head);
    for (const n of WORK_OFFSET_NAMES) {
      const tr = h('tr', 'ctl-row');
      const x = text('td', '', 'num');
      const z = text('td', '', 'num');
      tr.append(text('th', n), x, z);
      tr.addEventListener('click', () => {
        this.workRow = n;
        this.update('work');
      });
      this.workCells.set(n, { x, z, row: tr });
      table.append(tr);
    }
    const form = inputForm(CTRL.latheInputHintWork, (raw, measure, say) => {
      const r = parseOffsetInput(raw, ['X', 'Z']);
      if (!r.ok) return say(CTRL.inputError[r.reason]);
      const axis = r.letter === 'X' ? 'x' : 'z';
      if (measure) this.c.measureWorkOffset(this.workRow, axis, r.value);
      else this.c.setWorkOffset(this.workRow, axis, r.value);
      this.store.changed();
      this.update('work');
      say('');
    });
    this.workPage.append(table, form, button(CTRL.resetTables, () => this.resetTables(), 'btn btn-small'));
  }

  private buildTool(): void {
    const views = h('div', 'ctl-rel-buttons');
    for (const [v, label] of [
      ['geometry', CTRL.latheGeometry],
      ['wear', CTRL.latheWear],
    ] as const) {
      const b = button(label, () => {
        this.toolView = v;
        this.renderToolHead();
        this.update('tool');
      }, 'btn btn-small ctl-tab');
      this.viewButtons.set(v, b);
      views.append(b);
    }
    const table = h('table', 'ctl-table');
    table.append(this.toolHead);
    this.renderToolHead();
    for (let n = 1; n <= TOOL_OFFSET_ROWS; n++) {
      const tr = h('tr', 'ctl-row');
      const cells = GEOMETRY_COLUMNS.map(() => text('td', '', 'num'));
      tr.append(text('th', String(n).padStart(2, '0')), ...cells);
      tr.addEventListener('click', () => {
        this.toolRow = n;
        this.update('tool');
      });
      this.toolCells.set(n, { cells, row: tr });
      table.append(tr);
    }
    const form = inputForm(CTRL.latheInputHintTool, (raw, measure, say) => {
      const wear = this.toolView === 'wear';
      const r = parseOffsetInput(raw, measure || wear ? ['X', 'Z'] : ['X', 'Z', 'R', 'T']);
      if (!r.ok) return say(CTRL.inputError[r.reason]);
      if (measure) {
        if (wear) return say(CTRL.latheWearNoMeasure);
        this.c.measureToolOffset(this.toolRow, r.letter === 'X' ? 'x' : 'z', r.value);
      } else {
        // 가상 인선 번호는 정수 (T3 = 3, 0.001 단위가 아니다)
        const value = r.letter === 'T' && !r.hasDecimalPoint ? Math.round(r.value / LEAST_INPUT_INCREMENT_MM) : r.value;
        this.c.setToolOffset(this.toolRow, fieldOf(r.letter, wear), value);
      }
      this.store.changed();
      this.update('tool');
      say('');
    });
    this.toolPage.append(views, table, form);
  }

  private renderToolHead(): void {
    const labels = this.toolView === 'geometry' ? [CTRL.latheColX, 'Z', 'R', CTRL.latheColTip] : [CTRL.latheColWearX, CTRL.latheColWearZ];
    this.toolHead.replaceChildren(text('th', CTRL.colNo), ...labels.map((l) => text('th', l)));
  }

  private buildToolList(): void {
    const table = h('table', 'ctl-table');
    const head = h('tr');
    head.append(text('th', 'T'), text('th', CTRL.colKind), text('th', 'R'), text('th', CTRL.latheColTip));
    table.append(head);
    for (const [n, tool] of Object.entries(this.store.config.sim.tools)) {
      const tr = h('tr');
      tr.append(
        text('th', String(n).padStart(2, '0')),
        text('td', `${CTRL.latheToolKinds[tool.kind]}${tool.name ? ` (${tool.name})` : ''}`),
        text('td', `${tool.noseRadius} mm`, 'num'),
        text('td', String(tool.tip), 'num'),
      );
      table.append(tr);
    }
    this.toolListPage.append(text('p', CTRL.latheToolListNote, 'op-hint'), table);
  }

  private resetTables(): void {
    this.store.resetToDefaults();
    this.c.offsetsChanged();
    this.update('work');
  }
}

function fieldOf(letter: string, wear: boolean): LatheOffsetField {
  if (wear) return letter === 'X' ? 'wearX' : 'wearZ';
  return letter === 'X' ? 'x' : letter === 'Z' ? 'z' : letter === 'R' ? 'r' : 'tip';
}
