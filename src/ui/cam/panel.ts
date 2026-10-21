/**
 * CAM 작업 패널: 작업 파일(프로그램 번호·이름·높이), DXF 가져오기/저장, 공구 목록, 작업 목록, 고른 작업의 속성.
 * 모든 변경은 CamStore 를 거친다 (저장·되돌리기·G 코드 다시 만들기).
 */

import { recommend } from '../../core/cam/feeds';
import { newId } from '../../core/cam/geometry';
import { newChamferOp, newContourOp, newDrillOp, newFaceOp, newPocketOp, type CamOp, type CamOpKind, type ContourSide } from '../../core/cam/job';
import type { ToolTable } from '../../core/sim/mill/tool';
import { button, h, setText, text } from '../dom';
import type { MaterialStore } from '../materialStore';
import { CAM } from '../strings';
import type { CamStore } from './store';

export interface CamPanelHost {
  /** 지금 스케치에서 고른 형상 id */
  selection(): string[];
  /** 작업을 고르면 그 형상을 스케치에서 강조 */
  highlight(ids: readonly string[]): void;
  importDxf(text: string): string;
  exportDxf(): string;
}

const SIDES: readonly [ContourSide, string][] = [
  ['outside', CAM.sideOutside],
  ['inside', CAM.sideInside],
  ['on', CAM.sideOn],
  ['left', CAM.sideLeft],
  ['right', CAM.sideRight],
];

const ADD_BUTTONS: readonly [CamOpKind, string][] = [
  ['face', CAM.addFace],
  ['contour', CAM.addContour],
  ['pocket', CAM.addPocket],
  ['chamfer', CAM.addChamfer],
  ['drill', CAM.addDrill],
];

const OP_NAMES: Record<CamOpKind, string> = {
  contour: CAM.contourName,
  drill: CAM.drillName,
  pocket: CAM.pocketName,
  face: CAM.faceName,
  chamfer: CAM.chamferName,
};

export class CamPanel {
  readonly element = h('section', 'cam-panel');
  private readonly opList = h('ol', 'cam-ops');
  private readonly props = h('div', 'cam-props');
  private readonly jobBox = h('div', 'cam-job');
  private readonly importMsg = text('p', '', 'op-hint');
  private selectedOp: string | undefined;

  constructor(
    private readonly store: CamStore,
    private readonly tools: ToolTable,
    private readonly material: MaterialStore,
    private readonly host: CamPanelHost,
  ) {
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
    for (const [n, t] of Object.entries(tools)) {
      const tr = h('tr');
      tr.append(text('th', `T${n.padStart(2, '0')}`), text('td', t.name ?? t.kind), text('td', `Ø${t.diameter}`), text('td', `${CAM.flute} ${t.fluteLength}`));
      table.append(tr);
    }
    toolsBox.append(table, text('p', CAM.toolsNote, 'op-hint'));

    // 작업
    const opsBox = section(CAM.opsTitle);
    const add = h('div', 'cam-actions');
    for (const [k, label] of ADD_BUTTONS) add.append(button(label, () => this.addOp(k), 'btn btn-small'));
    opsBox.append(add, this.opList, text('p', CAM.opsHint, 'op-hint'));

    const propsBox = section(CAM.propsTitle);
    propsBox.append(this.props);
    this.element.append(file, opsBox, propsBox, toolsBox);
    store.onChange(() => this.render());
    this.render();
  }

  render(): void {
    this.renderJob();
    this.renderOps();
    this.renderProps();
  }

  private renderJob(): void {
    const j = this.store.job;
    this.jobBox.replaceChildren(
      field(CAM.programNumber, numberInput(j.programNumber, 1, (v) => this.edit(() => (j.programNumber = Math.round(v))))),
      field(CAM.programName, textInput(j.programName, (v) => this.edit(() => (j.programName = v)))),
      field(CAM.safeZ, numberInput(j.safeZ, 1, (v) => this.edit(() => (j.safeZ = v)))),
      field(CAM.clearance, numberInput(j.clearance, 0.5, (v) => this.edit(() => (j.clearance = v)))),
      text('p', `${CAM.materialNow}: ${this.material.get().name}`, 'op-hint'),
    );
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
        const label = text('span', `${i + 1}. ${op.name} · T${String(op.tool).padStart(2, '0')}`, 'cam-op-label');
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
    const rows: HTMLElement[] = [
      field(CAM.opName, textInput(op.name, (v) => this.edit(() => (op.name = v)))),
      field(CAM.tool, this.toolSelect(op)),
      field(CAM.geometry, h('span')),
    ];
    const geo = rows[2]?.lastElementChild;
    if (geo) {
      geo.append(text('span', CAM.geometryCount(op.entityIds.length)), button(CAM.assign, () => this.assign(op), 'btn btn-tiny'));
    }
    const num = (label: string, value: number, step: number, set: (v: number) => void): HTMLElement => field(label, numberInput(value, step, (v) => this.edit(() => set(v))));
    switch (op.kind) {
      case 'contour':
        rows.push(
          field(CAM.side, choice<ContourSide>(SIDES, op.side, (v) => this.edit(() => (op.side = v)))),
          num(CAM.depth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
          num(CAM.stepDown, op.stepDown, 0.5, (v) => (op.stepDown = Math.max(0.05, v))),
          num(CAM.lead, op.lead, 1, (v) => (op.lead = Math.max(0, v))),
        );
        break;
      case 'pocket':
        rows.push(
          num(CAM.depth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
          num(CAM.stepDown, op.stepDown, 0.5, (v) => (op.stepDown = Math.max(0.05, v))),
          num(CAM.stepover, op.stepoverPct, 5, (v) => (op.stepoverPct = Math.max(5, v))),
          num(CAM.wallStock, op.wallStock, 0.1, (v) => (op.wallStock = Math.max(0, v))),
          num(CAM.rampDeg, op.rampDeg, 1, (v) => (op.rampDeg = Math.min(45, Math.max(0, v)))),
        );
        break;
      case 'face':
        rows.push(
          num(CAM.faceDepth, op.depth, 0.1, (v) => (op.depth = Math.max(0, v))),
          num(CAM.stepDown, op.stepDown, 0.1, (v) => (op.stepDown = Math.max(0.05, v))),
          num(CAM.stepover, op.stepoverPct, 5, (v) => (op.stepoverPct = Math.max(5, v))),
          text('p', CAM.faceHint, 'op-hint'),
        );
        break;
      case 'chamfer':
        rows.push(
          field(CAM.side, choice<'outside' | 'inside'>(CHAMFER_SIDES, op.side, (v) => this.edit(() => (op.side = v)))),
          num(CAM.chamferWidth, op.width, 0.1, (v) => (op.width = Math.max(0, v))),
          num(CAM.tipClearance, op.tipClearance, 0.1, (v) => (op.tipClearance = Math.max(0, v))),
          num(CAM.lead, op.lead, 1, (v) => (op.lead = Math.max(0, v))),
        );
        break;
      case 'drill':
        rows.push(
          num(CAM.drillDepth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
          num(CAM.peck, op.peck, 0.5, (v) => (op.peck = Math.max(0, v))),
          num(CAM.retract, op.retract, 0.5, (v) => (op.retract = Math.max(0.1, v))),
        );
        break;
    }
    rows.push(
      field(CAM.rpm, numberInput(op.rpm, 10, (v) => this.edit(() => (op.rpm = Math.max(1, Math.round(v)))))),
      field(CAM.feed, numberInput(op.feed, 5, (v) => this.edit(() => (op.feed = Math.max(1, Math.round(v)))))),
    );
    if (op.kind === 'contour' || op.kind === 'pocket' || op.kind === 'chamfer') {
      rows.push(num(CAM.plunge, op.plungeFeed, 5, (v) => (op.plungeFeed = Math.max(1, Math.round(v)))));
    }
    const cool = h('input');
    cool.type = 'checkbox';
    cool.checked = op.coolant;
    cool.addEventListener('change', () => this.edit(() => (op.coolant = cool.checked)));
    rows.push(field(CAM.coolant, cool));
    const auto = button(CAM.autoConditions, () => this.autoConditions(op), 'btn btn-small');
    auto.title = CAM.autoHint;
    this.props.replaceChildren(...rows, auto);
  }

  private toolSelect(op: CamOp): HTMLSelectElement {
    const sel = h('select');
    for (const [n, t] of Object.entries(this.tools)) {
      const o = text('option', `T${n.padStart(2, '0')} ${t.name ?? t.kind}`);
      o.value = n;
      sel.append(o);
    }
    sel.value = String(op.tool);
    sel.addEventListener('change', () =>
      this.edit(() => {
        op.tool = Number(sel.value);
        this.applyRecommendation(op);
      }),
    );
    return sel;
  }

  private addOp(kind: CamOpKind): void {
    const ids = this.host.selection();
    const toolNo = this.defaultTool(kind);
    const tool = this.tools[toolNo];
    if (!tool) return;
    const rec = recommend(tool, this.material.get());
    const name = `${OP_NAMES[kind]} ${this.store.job.ops.length + 1}`;
    const id = newId('op');
    const op: CamOp =
      kind === 'contour'
        ? newContourOp(id, name, ids, toolNo, rec)
        : kind === 'pocket'
          ? newPocketOp(id, name, ids, toolNo, rec)
          : kind === 'face'
            ? newFaceOp(id, name, ids, toolNo, rec)
            : kind === 'chamfer'
              ? newChamferOp(id, name, ids, toolNo, rec)
              : newDrillOp(id, name, ids, toolNo, rec);
    this.edit(() => this.store.job.ops.push(op));
    this.selectedOp = op.id;
    this.render();
  }

  /** 작업 종류에 맞는 첫 공구: 드릴 → 드릴, 모따기 → 모따기, 면삭 → 가장 큰 평엔드밀, 포켓 → 가장 작은 평엔드밀 */
  private defaultTool(kind: CamOpKind): number {
    const all = Object.entries(this.tools).map(([n, t]) => ({ n: Number(n), t }));
    const pick = (pred: (t: ToolTable[number]) => boolean, by?: (a: number, b: number) => number): number => {
      const hits = all.filter((x) => pred(x.t));
      if (by) hits.sort((a, b) => by(a.t.diameter, b.t.diameter));
      return hits[0]?.n ?? all.find((x) => x.t.kind !== 'drill')?.n ?? 1;
    };
    switch (kind) {
      case 'drill':
        return pick((t) => t.kind === 'drill');
      case 'chamfer':
        return pick((t) => t.kind === 'chamfer');
      case 'face':
        return pick((t) => t.kind === 'flat', (a, b) => b - a);
      case 'pocket':
        return pick((t) => t.kind === 'flat', (a, b) => a - b);
      case 'contour':
        return pick((t) => t.kind === 'flat' || t.kind === 'bull');
    }
  }

  private assign(op: CamOp): void {
    const ids = this.host.selection();
    this.edit(() => (op.entityIds = ids));
    this.host.highlight(ids);
  }

  private autoConditions(op: CamOp): void {
    this.edit(() => this.applyRecommendation(op));
  }

  private applyRecommendation(op: CamOp): void {
    const tool = this.tools[op.tool];
    if (!tool) return;
    const rec = recommend(tool, this.material.get());
    op.rpm = rec.rpm;
    op.feed = rec.feed;
    if (op.kind === 'contour' || op.kind === 'pocket' || op.kind === 'chamfer') op.plungeFeed = rec.plungeFeed;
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

const CHAMFER_SIDES: readonly ['outside' | 'inside', string][] = [
  ['outside', CAM.sideOutside],
  ['inside', CAM.sideInside],
];

function choice<T extends string>(options: readonly (readonly [T, string])[], value: T, onChange: (v: T) => void): HTMLSelectElement {
  const sel = h('select');
  for (const [v, l] of options) {
    const o = text('option', l);
    o.value = v;
    sel.append(o);
  }
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value as T));
  return sel;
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
