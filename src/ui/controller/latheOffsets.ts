/**
 * 선반 OFFSET 화면 (Fanuc 계열 방식): 소프트 키 [마모] [형상] [작업 좌표] [공구 목록] + 동작 [측정] [+입력] [입력].
 * ▲▼ 로 번호를 고르고 "X45.2" 처럼 친 뒤 [측정] → 지금 위치에서 그 값이 되도록 형상 보정을 정한다.
 * 마모는 보통 [+입력] 으로 조금씩 더한다 (예: 지름이 0.02 크면 마모 X 에 "X-0.02" [+입력]).
 */

import { parseOffsetInput } from '../../core/controller/input';
import type { LatheController, LatheOffsetField } from '../../core/controller/lathe';
import { LEAST_INPUT_INCREMENT_MM } from '../../core/constants';
import { WORK_OFFSET_NAMES, type WorkOffsetName } from '../../core/interp';
import type { LatheOffset } from '../../core/lathe/types';
import type { LatheConfigStore } from '../latheConfig';
import { button, formatCoord, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import type { EditKey, FunctionScreen, KeyBuffer, SoftKey } from './screens/types';

/** 공구 보정 표의 행 수 */
const TOOL_OFFSET_ROWS = 12;

type Page = 'wear' | 'geometry' | 'work' | 'toolList';
type Action = 'measure' | 'add' | 'set';

const GEOMETRY_COLUMNS: readonly (keyof LatheOffset)[] = ['x', 'z', 'r', 'tip'];
const WEAR_COLUMNS: readonly (keyof LatheOffset)[] = ['wearX', 'wearZ'];

export class LatheOffsetTables implements FunctionScreen {
  readonly element = h('div', 'ctl-page');
  private page: Page = 'geometry';
  private readonly toolPage = h('div');
  private readonly workPage = h('div');
  private readonly listPage = h('div');
  private readonly toolTitle = text('div', '', 'ctl-prog-title');
  private workRow: WorkOffsetName = 'G54';
  private toolRow = 1;
  private readonly workCells = new Map<WorkOffsetName, { x: HTMLElement; z: HTMLElement; row: HTMLElement }>();
  private readonly toolCells = new Map<number, { cells: HTMLElement[]; row: HTMLElement }>();
  private readonly toolHead = h('tr');

  constructor(
    private readonly c: LatheController,
    private readonly store: LatheConfigStore,
  ) {
    this.buildWork();
    this.buildTool();
    this.buildToolList();
    this.element.append(this.toolPage, this.workPage, this.listPage);
    this.show('geometry');
  }

  softKeys(): SoftKey[] {
    const pick = (p: Page, label: string): SoftKey => ({ label, active: this.page === p, run: () => this.show(p) });
    const keys = [pick('wear', CTRL.latheWear), pick('geometry', CTRL.latheGeometry), pick('work', CTRL.softWork), pick('toolList', CTRL.softToolList)];
    if (this.page === 'toolList') return keys;
    const act = (a: Action, label: string): SoftKey => ({ label, run: (b) => this.apply(a, b) });
    return [...keys, act('measure', CTRL.softMeasure), act('add', CTRL.softAddInput), act('set', CTRL.softInput)];
  }

  key(k: EditKey, buffer: KeyBuffer): string | undefined {
    if (k === 'input') return this.page === 'toolList' ? undefined : this.apply('set', buffer);
    if (k === 'up' || k === 'down') {
      const d = k === 'down' ? 1 : -1;
      if (this.page === 'work') {
        const i = WORK_OFFSET_NAMES.indexOf(this.workRow);
        this.workRow = WORK_OFFSET_NAMES[Math.min(WORK_OFFSET_NAMES.length - 1, Math.max(0, i + d))] ?? this.workRow;
      } else this.toolRow = Math.min(TOOL_OFFSET_ROWS, Math.max(1, this.toolRow + d));
      this.update();
      return '';
    }
    return undefined;
  }

  update(): void {
    const s = this.c.setup;
    if (this.page === 'work') {
      for (const n of WORK_OFFSET_NAMES) {
        const w = this.workCells.get(n);
        if (!w) continue;
        setText(w.x, formatCoord(s.workOffsets[n].x));
        setText(w.z, formatCoord(s.workOffsets[n].z));
        w.row.classList.toggle('selected', n === this.workRow);
        w.row.classList.toggle('active', n === this.c.state.workOffset);
      }
    }
    if (this.page === 'geometry' || this.page === 'wear') {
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
    }
  }

  private columns(): readonly (keyof LatheOffset)[] {
    return this.page === 'wear' ? WEAR_COLUMNS : GEOMETRY_COLUMNS;
  }

  private show(p: Page): void {
    this.page = p;
    this.toolPage.hidden = p !== 'geometry' && p !== 'wear';
    this.workPage.hidden = p !== 'work';
    this.listPage.hidden = p !== 'toolList';
    if (p === 'geometry' || p === 'wear') {
      setText(this.toolTitle, p === 'wear' ? CTRL.latheWearTitle : CTRL.latheGeometryTitle);
      this.renderToolHead();
    }
    this.update();
  }

  private apply(action: Action, buffer: KeyBuffer): string {
    const raw = buffer.text;
    if (this.page === 'work') {
      const r = parseOffsetInput(raw, ['X', 'Z']);
      if (!r.ok) return CTRL.inputError[r.reason];
      const axis = r.letter === 'X' ? 'x' : 'z';
      const cur = this.c.setup.workOffsets[this.workRow][axis];
      if (action === 'measure') this.c.measureWorkOffset(this.workRow, axis, r.value);
      else this.c.setWorkOffset(this.workRow, axis, action === 'add' ? cur + r.value : r.value);
    } else {
      const wear = this.page === 'wear';
      const r = parseOffsetInput(raw, action === 'measure' || wear ? ['X', 'Z'] : ['X', 'Z', 'R', 'T']);
      if (!r.ok) return CTRL.inputError[r.reason];
      if (action === 'measure') {
        if (wear) return CTRL.latheWearNoMeasure;
        this.c.measureToolOffset(this.toolRow, r.letter === 'X' ? 'x' : 'z', r.value);
      } else {
        // 가상 인선 번호는 정수 (T3 = 3, 0.001 단위가 아니다)
        const value = r.letter === 'T' && !r.hasDecimalPoint ? Math.round(r.value / LEAST_INPUT_INCREMENT_MM) : r.value;
        const field = fieldOf(r.letter, wear);
        const cur = this.c.setup.toolOffsets[this.toolRow]?.[field] ?? 0;
        this.c.setToolOffset(this.toolRow, field, action === 'add' && field !== 'tip' ? cur + value : value);
      }
    }
    this.store.changed();
    this.update();
    return '';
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
        this.update();
      });
      this.workCells.set(n, { x, z, row: tr });
      table.append(tr);
    }
    this.workPage.append(text('div', CTRL.tabWork, 'ctl-prog-title'), table, text('p', CTRL.latheInputHintWork, 'op-hint'), button(CTRL.resetTables, () => this.resetTables(), 'btn btn-small'));
  }

  private buildTool(): void {
    const table = h('table', 'ctl-table');
    table.append(this.toolHead);
    for (let n = 1; n <= TOOL_OFFSET_ROWS; n++) {
      const tr = h('tr', 'ctl-row');
      const cells = GEOMETRY_COLUMNS.map(() => text('td', '', 'num'));
      tr.append(text('th', String(n).padStart(2, '0')), ...cells);
      tr.addEventListener('click', () => {
        this.toolRow = n;
        this.update();
      });
      this.toolCells.set(n, { cells, row: tr });
      table.append(tr);
    }
    this.toolPage.append(this.toolTitle, table, text('p', CTRL.latheInputHintTool, 'op-hint'));
  }

  private renderToolHead(): void {
    const labels = this.page === 'wear' ? [CTRL.latheColWearX, CTRL.latheColWearZ] : [CTRL.latheColX, 'Z', 'R', CTRL.latheColTip];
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
    this.listPage.append(text('div', CTRL.tabToolList, 'ctl-prog-title'), text('p', CTRL.latheToolListNote, 'op-hint'), table);
  }

  private resetTables(): void {
    this.store.resetToDefaults();
    this.c.offsetsChanged();
    this.update();
  }
}

function fieldOf(letter: string, wear: boolean): LatheOffsetField {
  if (wear) return letter === 'X' ? 'wearX' : 'wearZ';
  return letter === 'X' ? 'x' : letter === 'Z' ? 'z' : letter === 'R' ? 'r' : 'tip';
}
