/**
 * CAM 화면 (머시닝센터·선반 공용, 기계마다 다른 것은 CamMachine): 왼쪽 작업 패널 · 가운데 스케치(형상 + 공구 경로) · 오른쪽 G 코드 미리보기·진단.
 * 형상·작업이 바뀔 때마다 G 코드를 다시 만들고, 문법 검사·인터프리터로 확인한 경로를 스케치에 겹쳐 그린다.
 * [NC 에디터로 보내기] 로 에디터에 넣으면 모의 가공·충돌 검사·가상 컨트롤러로 이어진다.
 */

import { parseDxf, writeDxf } from '../../core/cam/dxf';
import type { Diagnostic } from '../../core/types';
import { button, h, setText, text } from '../dom';
import { CAM, STRINGS } from '../strings';
import type { CamMachine } from './machine';
import { CamPanel } from './panel';
import { SketchEditor, type SketchTool } from './sketch';
import { CamStore, type CamJobLike } from './store';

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
const REGENERATE_DELAY_MS = 150;

export class CamScreen<J extends CamJobLike> {
  private readonly store: CamStore<J>;
  private readonly sketch: SketchEditor;
  private readonly panel: CamPanel<J>;
  private readonly code = h('pre', 'cam-code');
  private readonly diags = h('ul', 'diag-list cam-diags');
  private readonly status = text('div', '', 'cam-status');
  private readonly typed = h('input', 'cam-typed');
  private readonly typedMsg = text('span', '', 'cam-typed-msg');
  private readonly toolButtons = new Map<SketchTool, HTMLButtonElement>();
  private source = '';
  private visible = false;
  private fitted = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stale = false;

  constructor(
    host: HTMLElement,
    private readonly machine: CamMachine<J>,
    onMaterialChange: (fn: () => void) => void,
    private readonly sendToEditor: (source: string) => void,
  ) {
    this.store = new CamStore(machine.storageKey, () => machine.emptyJob(), (v): v is J => machine.isJob(v));
    this.sketch = new SketchEditor(
      {
      entities: () => this.store.job.entities,
      addEntities: (es) => this.editEntities(() => this.store.job.entities.push(...es)),
      removeEntities: (ids) => this.editEntities(() => (this.store.job.entities = this.store.job.entities.filter((e) => !ids.includes(e.id)))),
      selectionChanged: () => undefined,
        status: (t) => setText(this.status, t),
      },
      machine.axes,
    );
    this.sketch.setStock(machine.stock());
    this.panel = new CamPanel(this.store, machine.panelSpec(), {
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
    const paths = h('label', 'cam-check');
    const pathsBox = h('input');
    pathsBox.type = 'checkbox';
    pathsBox.checked = true;
    pathsBox.addEventListener('change', () => this.sketch.setPathsVisible(pathsBox.checked));
    paths.append(pathsBox, text('span', CAM.showPaths));
    bar.append(grid, paths, button(CAM.fit, () => this.sketch.fit()), button(CAM.undo, () => this.store.undo()), button(CAM.deleteSel, () => this.sketch.deleteSelection()));
    this.typed.placeholder = machine.typedPlaceholder;
    this.typed.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      setText(this.typedMsg, this.sketch.typed(this.typed.value));
      this.typed.value = '';
    });
    const typedRow = h('div', 'cam-typed-row');
    typedRow.append(this.typed, this.typedMsg);
    center.append(text('h2', machine.sketchTitle), bar, this.sketch.element, typedRow, this.status);

    // 오른쪽: G 코드 + 진단 + 보내기
    const right = h('section', 'panel cam-right');
    right.append(
      text('h2', CAM.codeTitle),
      button(
        CAM.send,
        () => {
          // 기다리는 다시 만들기가 있으면 먼저
          if (this.timer !== undefined) {
            clearTimeout(this.timer);
            this.timer = undefined;
            this.regenerate();
          }
          this.sendToEditor(this.source);
        },
        'btn btn-primary',
      ),
      text('p', CAM.sendHint, 'op-hint'),
      this.diags,
      this.code,
    );
    host.append(this.panel.element, center, right);

    document.addEventListener('keydown', (e) => this.onKey(e));
    this.store.onChange(() => this.schedule());
    onMaterialChange(() => this.schedule());
    this.pickTool('select');
    this.regenerate();
  }

  show(): void {
    this.visible = true;
    if (this.stale) this.schedule();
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

  /** 연달아 바꿀 때는 마지막 한 번만 다시 만든다 (3D 경로는 수백 ms 걸린다) */
  private schedule(): void {
    // 보이지 않을 때는 미뤄 둔다 (에디터에서 소재를 바꿀 때 큰 3D 프로그램을 다시 만들지 않게)
    if (!this.visible) {
      this.stale = true;
      return;
    }
    this.stale = false;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.regenerate();
    }, REGENERATE_DELAY_MS);
  }

  /** 작업 → G 코드 → 문법 검사·인터프리터 → 진단·경로 표시 */
  private regenerate(): void {
    this.sketch.setBackdrop(this.machine.backdrop?.(this.store.job));
    const res = this.machine.generate(this.store.job);
    this.source = res.source;
    setText(this.code, res.source);
    const run = this.machine.analyze(res.source);
    const diags: Diagnostic[] = [...res.diagnostics, ...run.diagnostics];
    this.renderDiags(diags);
    this.sketch.setOverlay(run.overlay);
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
}
