/**
 * CAM 화면 (머시닝센터): 왼쪽 작업 패널 · 가운데 스케치(형상 + 공구 경로) · 오른쪽 G 코드 미리보기·진단.
 * 형상·작업이 바뀔 때마다 G 코드를 다시 만들고, 문법 검사·인터프리터로 확인한 경로를 스케치에 겹쳐 그린다.
 * [NC 에디터로 보내기] 로 에디터에 넣으면 모의 가공·충돌 검사·가상 컨트롤러로 이어진다.
 */

import { parseDxf, writeDxf } from '../../core/cam/dxf';
import { generateProgram } from '../../core/cam/generate';
import type { P } from '../../core/cam/geometry';
import { checkProgram } from '../../core/check';
import { interpret, isMotion, type MachineSetup } from '../../core/interp';
import type { SimSetup } from '../../core/sim/mill/simulator';
import type { Diagnostic } from '../../core/types';
import { motionPolyline } from '../../render/pathData';
import { button, h, setText, text } from '../dom';
import type { MaterialStore } from '../materialStore';
import { CAM, STRINGS } from '../strings';
import { CamPanel } from './panel';
import { SketchEditor, type PathOverlay, type SketchTool } from './sketch';
import { CamStore } from './store';

const TOOLS: readonly [SketchTool, string][] = [
  ['select', CAM.toolSelect],
  ['line', CAM.toolLine],
  ['rect', CAM.toolRect],
  ['circle', CAM.toolCircle],
  ['arc', CAM.toolArc],
  ['point', CAM.toolPoint],
];
const GRIDS = [0, 0.5, 1, 5, 10] as const;
const MAX_DIAGS = 30;

export class CamScreen {
  private readonly store = new CamStore();
  private readonly sketch: SketchEditor;
  private readonly panel: CamPanel;
  private readonly code = h('pre', 'cam-code');
  private readonly diags = h('ul', 'diag-list cam-diags');
  private readonly status = text('div', '', 'cam-status');
  private readonly typed = h('input', 'cam-typed');
  private readonly typedMsg = text('span', '', 'cam-typed-msg');
  private readonly toolButtons = new Map<SketchTool, HTMLButtonElement>();
  private source = '';
  private visible = false;
  private fitted = false;

  constructor(
    host: HTMLElement,
    private readonly setup: MachineSetup,
    private readonly sim: SimSetup,
    private readonly material: MaterialStore,
    private readonly sendToEditor: (source: string) => void,
  ) {
    this.sketch = new SketchEditor({
      entities: () => this.store.job.entities,
      addEntities: (es) => this.editEntities(() => this.store.job.entities.push(...es)),
      removeEntities: (ids) => this.editEntities(() => (this.store.job.entities = this.store.job.entities.filter((e) => !ids.includes(e.id)))),
      selectionChanged: () => undefined,
      status: (t) => setText(this.status, t),
    });
    this.sketch.setStock(this.stockXY());
    this.panel = new CamPanel(this.store, sim.tools, material, {
      selection: () => this.sketch.selection,
      highlight: (ids) => this.sketch.select(ids),
      importDxf: (t) => this.importDxf(t),
      exportDxf: () => writeDxf(this.store.job.entities),
    });

    // 가운데: 도구 막대 + 스케치 + 좌표 입력
    const center = h('section', 'panel cam-center');
    const bar = h('div', 'toolbar');
    for (const [t, label] of TOOLS) {
      const b = button(label, () => this.pickTool(t));
      this.toolButtons.set(t, b);
      bar.append(b);
    }
    const grid = h('select');
    for (const g of GRIDS) {
      const o = text('option', g === 0 ? CAM.gridOff : `${CAM.grid} ${g}`);
      o.value = String(g);
      grid.append(o);
    }
    grid.value = '1';
    grid.addEventListener('change', () => this.sketch.setGrid(Number(grid.value)));
    bar.append(grid, button(CAM.fit, () => this.sketch.fit()), button(CAM.undo, () => this.store.undo()), button(CAM.deleteSel, () => this.sketch.deleteSelection()));
    this.typed.placeholder = CAM.typedPlaceholder;
    this.typed.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      setText(this.typedMsg, this.sketch.typed(this.typed.value));
      this.typed.value = '';
    });
    const typedRow = h('div', 'cam-typed-row');
    typedRow.append(this.typed, this.typedMsg);
    center.append(text('h2', CAM.sketchTitle), bar, this.sketch.element, typedRow, this.status);

    // 오른쪽: G 코드 + 진단 + 보내기
    const right = h('section', 'panel cam-right');
    right.append(
      text('h2', CAM.codeTitle),
      button(CAM.send, () => this.sendToEditor(this.source), 'btn btn-primary'),
      text('p', CAM.sendHint, 'op-hint'),
      this.diags,
      this.code,
    );
    host.append(this.panel.element, center, right);

    document.addEventListener('keydown', (e) => this.onKey(e));
    this.store.onChange(() => this.regenerate());
    material.onChange(() => this.regenerate());
    this.pickTool('select');
    this.regenerate();
  }

  show(): void {
    this.visible = true;
    if (!this.fitted) {
      // 화면이 보인 뒤에야 크기를 알 수 있다
      requestAnimationFrame(() => {
        this.sketch.fit();
        this.fitted = true;
      });
    }
  }

  hide(): void {
    this.visible = false;
  }

  private pickTool(t: SketchTool): void {
    this.sketch.setTool(t);
    for (const [k, b] of this.toolButtons) b.classList.toggle('active', k === t);
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.visible) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
    if (e.key === 'Escape') this.sketch.cancel();
    else if (e.key === 'Delete' || e.key === 'Backspace') this.sketch.deleteSelection();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') this.store.undo();
    else return;
    e.preventDefault();
  }

  private editEntities(fn: () => void): void {
    this.store.checkpoint();
    fn();
    this.store.changed();
  }

  private importDxf(t: string): string {
    const r = parseDxf(t);
    if (r.error) return CAM.dxfFormatError;
    this.editEntities(() => this.store.job.entities.push(...r.entities));
    this.sketch.fit();
    const skipped = Object.entries(r.skipped)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
    return CAM.dxfImported(r.entities.length, skipped);
  }

  /** 작업 → G 코드 → 문법 검사·인터프리터 → 진단·경로 표시 */
  private regenerate(): void {
    const res = generateProgram(this.store.job, { tools: this.sim.tools, material: this.material.get() });
    this.source = res.source;
    setText(this.code, res.source);
    const check = checkProgram(res.source);
    const run = interpret(check.parse, this.setup);
    const diags: Diagnostic[] = [...res.diagnostics, ...check.diagnostics, ...run.diagnostics];
    this.renderDiags(diags);
    this.sketch.setOverlay(this.overlay(run.timeline.filter(isMotion)));
  }

  private renderDiags(diags: readonly Diagnostic[]): void {
    if (diags.length === 0) {
      this.diags.replaceChildren(text('li', CAM.noProblems, 'diag-empty'));
      return;
    }
    this.diags.replaceChildren(
      ...diags.slice(0, MAX_DIAGS).map((d) => {
        const li = h('li', `diag diag-${d.severity}`);
        const head = h('div', 'diag-head');
        head.append(text('span', STRINGS.severity[d.severity], 'diag-sev'), ...(d.line > 0 ? [text('span', STRINGS.diagnosticLine(d.line, d.blockNumber), 'diag-line')] : []), text('span', d.code, 'diag-code'));
        li.append(head, text('div', d.message, 'diag-msg'), ...(d.hint ? [text('div', d.hint, 'diag-hint')] : []));
        return li;
      }),
    );
  }

  /** 기계 좌표 이동 → 작업 좌표 XY 꺾은선 */
  private overlay(motions: ReturnType<typeof interpret>['timeline']): PathOverlay {
    const o = this.setup.workOffsets.G54;
    const out: PathOverlay = { rapid: [], cut: [] };
    for (const m of motions) {
      if (!isMotion(m)) continue;
      const pts: P[] = motionPolyline(m).map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
      (m.kind === 'rapid' ? out.rapid : out.cut).push(pts);
    }
    return out;
  }

  /** 소재 윤곽 (작업 좌표 XY) */
  private stockXY(): { min: P; max: P } {
    const origin = this.sim.stockOrigin ?? this.setup.workOffsets[this.sim.stockWorkOffset];
    const g54 = this.setup.workOffsets.G54;
    const dx = origin.x - g54.x;
    const dy = origin.y - g54.y;
    return {
      min: { x: this.sim.stock.min.x + dx, y: this.sim.stock.min.y + dy },
      max: { x: this.sim.stock.max.x + dx, y: this.sim.stock.max.y + dy },
    };
  }
}
