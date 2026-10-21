/**
 * CAM 작업 패널 (머시닝센터·선반 공용): 작업 파일, DXF 가져오기/저장, 작업 목록, 고른 작업의 속성, 공구 목록.
 * 기계마다 다른 것(작업 종류·속성 칸·공구 표)은 CamPanelSpec 이 정한다.
 * 모든 변경은 CamStore 를 거친다 (저장·되돌리기·G 코드 다시 만들기).
 */

import { newId, type Entity } from '../../core/cam/geometry';
import { button, h, setText, text } from '../dom';
import { CAM } from '../strings';
import type { CamJobLike, CamStore } from './store';

export interface CamPanelHost {
  /** 지금 스케치에서 고른 형상 id */
  selection(): string[];
  /** 작업을 고르면 그 형상을 스케치에서 강조 */
  highlight(ids: readonly string[]): void;
  importDxf(text: string): string;
  exportDxf(): string;
}

/** 속성 칸 만들기 (값을 바꾸면 되돌리기 기록 → 저장 → 다시 그리기) */
export interface FieldKit {
  num(label: string, value: number, step: number, set: (v: number) => void): HTMLElement;
  text(label: string, value: string, set: (v: string) => void): HTMLElement;
  choice<T extends string>(label: string, options: readonly (readonly [T, string])[], value: T, set: (v: T) => void): HTMLElement;
  check(label: string, value: boolean, set: (v: boolean) => void): HTMLElement;
  note(text: string): HTMLElement;
  action(label: string, run: () => void, title?: string): HTMLElement;
  /** 나중에 (파일을 다 읽은 뒤 등) 바꾸기 */
  later(fn: () => void): void;
}

export interface CamPanelSpec<J extends CamJobLike> {
  addButtons: readonly (readonly [string, string])[];
  opsHint: string;
  /** 새 작업 (고른 형상, 몇 번째) */
  newOp(kind: string, ids: string[], index: number, selected: readonly Entity[], job: J): J['ops'][number] | undefined;
  jobFields(job: J, f: FieldKit): HTMLElement[];
  /** 이름·공구·형상 칸 다음에 오는 작업별 칸 */
  opFields(op: J['ops'][number], f: FieldKit, ctx: { selected(): Entity[] }): HTMLElement[];
  tools(): { n: number; label: string; detail: string[] }[];
  toolsNote: string;
  /** 고른 소재·공구로 권장 조건 넣기 (공구를 바꿀 때도) */
  autoConditions(op: J['ops'][number]): void;
}

export class CamPanel<J extends CamJobLike> {
  readonly element = h('section', 'cam-panel');
  private readonly opList = h('ol', 'cam-ops');
  private readonly props = h('div', 'cam-props');
  private readonly jobBox = h('div', 'cam-job');
  private readonly importMsg = text('p', '', 'op-hint');
  private selectedOp: string | undefined;
  private readonly kit: FieldKit;

  constructor(
    private readonly store: CamStore<J>,
    private readonly spec: CamPanelSpec<J>,
    private readonly host: CamPanelHost,
  ) {
    this.kit = fieldKit((fn) => this.edit(fn));
    // 작업 파일
    const file = section(CAM.jobTitle);
    const fileInput = h('input');
    fileInput.type = 'file';
    fileInput.accept = '.dxf';
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      void f.text().then((t) => setText(this.importMsg, this.host.importDxf(t)));
      fileInput.value = '';
    });
    const actions = h('div', 'cam-actions');
    actions.append(
      button(CAM.newJob, () => this.newJob(), 'btn btn-small'),
      button(CAM.importDxf, () => fileInput.click(), 'btn btn-small'),
      button(CAM.exportDxf, () => this.download(), 'btn btn-small'),
      fileInput,
    );
    file.append(this.jobBox, actions, this.importMsg);

    // 공구 목록
    const toolsBox = section(CAM.toolsTitle);
    const table = h('table', 'cam-table');
    for (const t of spec.tools()) {
      const tr = h('tr');
      tr.append(text('th', `T${two(t.n)}`), text('td', t.label), ...t.detail.map((d) => text('td', d)));
      table.append(tr);
    }
    toolsBox.append(table, text('p', spec.toolsNote, 'op-hint'));

    // 작업
    const opsBox = section(CAM.opsTitle);
    const add = h('div', 'cam-actions');
    for (const [k, label] of spec.addButtons) add.append(button(label, () => this.addOp(k), 'btn btn-small'));
    opsBox.append(add, this.opList, text('p', spec.opsHint, 'op-hint'));

    const propsBox = section(CAM.propsTitle);
    propsBox.append(this.props);
    this.element.append(file, opsBox, propsBox, toolsBox);
    store.onChange(() => this.render());
    this.render();
  }

  render(): void {
    this.jobBox.replaceChildren(...this.spec.jobFields(this.store.job, this.kit));
    this.renderOps();
    this.renderProps();
  }

  private renderOps(): void {
    const ops = this.store.job.ops;
    if (ops.length === 0) {
      this.opList.replaceChildren(text('li', CAM.noOps, 'op-hint'));
      return;
    }
    this.opList.replaceChildren(
      ...ops.map((op, i) => {
        const li = h('li', `cam-op${op.id === this.selectedOp ? ' selected' : ''}${op.enabled ? '' : ' off'}`);
        const on = h('input');
        on.type = 'checkbox';
        on.checked = op.enabled;
        on.title = CAM.enabled;
        on.addEventListener('click', (e) => e.stopPropagation());
        on.addEventListener('change', () => this.edit(() => (op.enabled = on.checked)));
        const label = text('span', `${i + 1}. ${op.name} · T${two(op.tool)}`, 'cam-op-label');
        const up = button('▲', () => this.move(i, -1), 'btn btn-tiny');
        const down = button('▼', () => this.move(i, 1), 'btn btn-tiny');
        const del = button('✕', () => this.remove(op.id), 'btn btn-tiny');
        for (const b of [up, down, del]) b.addEventListener('click', (e) => e.stopPropagation());
        li.append(on, label, up, down, del);
        li.addEventListener('click', () => {
          this.selectedOp = op.id;
          this.host.highlight(op.entityIds);
          this.render();
        });
        return li;
      }),
    );
  }

  private renderProps(): void {
    const op = this.store.job.ops.find((o) => o.id === this.selectedOp);
    if (!op) {
      this.props.replaceChildren(text('p', CAM.pickOp, 'op-hint'));
      return;
    }
    const f = this.kit;
    const geo = h('span');
    geo.append(text('span', CAM.geometryCount(op.entityIds.length)), button(CAM.assign, () => this.assign(op), 'btn btn-tiny'));
    const rows: HTMLElement[] = [f.text(CAM.opName, op.name, (v) => (op.name = v)), field(CAM.tool, this.toolSelect(op)), field(CAM.geometry, geo)];
    const byId = new Map(this.store.job.entities.map((e) => [e.id, e] as const));
    const selected = (): Entity[] => this.host.selection().flatMap((id) => byId.get(id) ?? []);
    rows.push(...this.spec.opFields(op, f, { selected }));
    rows.push(f.check(CAM.coolant, op.coolant, (v) => (op.coolant = v)));
    rows.push(f.action(CAM.autoConditions, () => this.spec.autoConditions(op), CAM.autoHint));
    this.props.replaceChildren(...rows);
  }

  private toolSelect(op: J['ops'][number]): HTMLSelectElement {
    const sel = h('select');
    for (const t of this.spec.tools()) {
      const o = text('option', `T${two(t.n)} ${t.label}`);
      o.value = String(t.n);
      sel.append(o);
    }
    sel.value = String(op.tool);
    sel.addEventListener('change', () =>
      this.edit(() => {
        op.tool = Number(sel.value);
        this.spec.autoConditions(op);
      }),
    );
    return sel;
  }

  private addOp(kind: string): void {
    const ids = this.host.selection();
    const byId = new Map(this.store.job.entities.map((e) => [e.id, e] as const));
    const op = this.spec.newOp(kind, ids, this.store.job.ops.length + 1, ids.flatMap((id) => byId.get(id) ?? []), this.store.job);
    if (!op) return;
    if (!op.id) op.id = newId('op');
    this.edit(() => this.store.job.ops.push(op));
    this.selectedOp = op.id;
    this.render();
  }

  private assign(op: J['ops'][number]): void {
    const ids = this.host.selection();
    this.edit(() => (op.entityIds = ids));
    this.host.highlight(ids);
  }

  private move(i: number, d: -1 | 1): void {
    const ops = this.store.job.ops;
    const j = i + d;
    if (j < 0 || j >= ops.length) return;
    this.edit(() => {
      const [a] = ops.splice(i, 1);
      if (a) ops.splice(j, 0, a);
    });
  }

  private remove(id: string): void {
    this.edit(() => (this.store.job.ops = this.store.job.ops.filter((o) => o.id !== id)));
    if (this.selectedOp === id) this.selectedOp = undefined;
    this.render();
  }

  private newJob(): void {
    if (!window.confirm(CAM.newJobConfirm)) return;
    this.store.checkpoint();
    const j = this.store.job;
    j.entities = [];
    j.ops = [];
    this.selectedOp = undefined;
    this.store.changed();
  }

  private download(): void {
    const blob = new Blob([this.host.exportDxf()], { type: 'application/dxf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.store.job.programName.replace(/[^\w-]+/g, '_') || 'cam'}.dxf`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /** 되돌리기 기록 → 바꾸기 → 저장·알림 */
  private edit(fn: () => void): void {
    this.store.checkpoint();
    fn();
    this.store.changed();
  }
}

const two = (n: number): string => String(n).padStart(2, '0');

function fieldKit(edit: (fn: () => void) => void): FieldKit {
  return {
    num: (label, value, step, set) => field(label, numberInput(value, step, (v) => edit(() => set(v)))),
    text: (label, value, set) => field(label, textInput(value, (v) => edit(() => set(v)))),
    choice: (label, options, value, set) => {
      const sel = h('select');
      for (const [v, l] of options) {
        const o = text('option', l);
        o.value = v;
        sel.append(o);
      }
      sel.value = value;
      sel.addEventListener('change', () => edit(() => set(sel.value as typeof value)));
      return field(label, sel);
    },
    check: (label, value, set) => {
      const c = h('input');
      c.type = 'checkbox';
      c.checked = value;
      c.addEventListener('change', () => edit(() => set(c.checked)));
      return field(label, c);
    },
    note: (t) => text('p', t, 'op-hint'),
    action: (label, run, title) => {
      const b = button(label, () => edit(run), 'btn btn-small');
      if (title) b.title = title;
      return b;
    },
    later: (fn) => edit(fn),
  };
}

function section(title: string): HTMLElement {
  const s = h('div', 'cam-section');
  s.append(text('h3', title));
  return s;
}

function field(label: string, input: HTMLElement): HTMLElement {
  const row = h('label', 'cam-field');
  row.append(text('span', label), input);
  return row;
}

function numberInput(value: number, step: number, onChange: (v: number) => void): HTMLInputElement {
  const i = h('input');
  i.type = 'number';
  i.step = String(step);
  i.value = String(value);
  i.addEventListener('change', () => {
    const v = Number(i.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return i;
}

function textInput(value: string, onChange: (v: string) => void): HTMLInputElement {
  const i = h('input');
  i.type = 'text';
  i.value = value;
  i.addEventListener('change', () => onChange(i.value));
  return i;
}
