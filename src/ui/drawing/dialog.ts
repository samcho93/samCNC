/**
 * 도면 생성 창: 모의 가공 결과로 3면도를 뽑아 미리 보여 주고, 표제란·용지·척도를 고른 뒤 DXF·PDF 로 저장한다.
 * DWG 는 공개 규격이 없어 DXF 로 저장하고 안내한다.
 */

import { sheetToDxf } from '../../core/drawing/dxf';
import { latheViews } from '../../core/drawing/latheViews';
import { millViews } from '../../core/drawing/millViews';
import { autoPaper, autoScale, buildSheet, scaleLabel, SCALES } from '../../core/drawing/sheet';
import { sheetToSvg } from '../../core/drawing/svg';
import type { DrawingSource, PaperSize, Sheet, ThreeViews, TitleInfo } from '../../core/drawing/types';
import { button, h, text } from '../dom';
import { DRAW, STRINGS } from '../strings';
import { sheetToPdf } from './pdf';

type Format = 'dxf' | 'pdf' | 'dwg';

const AUTHOR_KEY = 'vcnc.drawing.author';
const FORMAT_KEY = 'vcnc.drawing.format';
/** 미리보기 색 (용지는 흰색, 선은 출력처럼) */
const PREVIEW = { paper: '#ffffff', ink: '#111111', dim: '#0a7d55', hidden: '#444444', center: '#c0392b' };

export interface DrawingDialogDeps {
  /** 지금 깎인 모양 (없으면 모의 가공 전) */
  source(): DrawingSource | undefined;
  /** 표제란 기본값 (작성자 제외) */
  title(): Omit<TitleInfo, 'author'>;
}

export class DrawingDialog {
  readonly element: HTMLDialogElement;
  private readonly preview = h('div', 'drawing-preview');
  private readonly info = h('p', 'hint drawing-info');
  private readonly status = h('p', 'drawing-status');
  private readonly dwgNote = text('p', DRAW.dwgNote, 'hint drawing-dwg-note');
  private readonly nameInput = input();
  private readonly numberInput = input();
  private readonly authorInput = input();
  private readonly paperSelect = h('select');
  private readonly scaleSelect = h('select');
  private readonly formatRadios: Record<Format, HTMLInputElement>;
  private readonly saveBtn: HTMLButtonElement;
  private views: ThreeViews | undefined;
  private base: Omit<TitleInfo, 'author'> | undefined;
  private sheet: Sheet | undefined;

  constructor(private readonly deps: DrawingDialogDeps) {
    this.element = h('dialog', 'drawing-dialog');
    const form = h('div', 'drawing-form');
    for (const [v, label] of [['auto', DRAW.auto], ['A4', 'A4'], ['A3', 'A3']] as const) this.paperSelect.append(option(v, label));
    this.scaleSelect.append(option('auto', DRAW.auto));
    for (const s of SCALES) this.scaleSelect.append(option(String(s), scaleLabel(s)));
    this.authorInput.value = read(AUTHOR_KEY) ?? '';
    const radios = h('div', 'drawing-formats');
    const saved = read(FORMAT_KEY);
    this.formatRadios = {} as Record<Format, HTMLInputElement>;
    for (const f of ['dxf', 'pdf', 'dwg'] as const) {
      const label = h('label', 'drawing-format');
      const r = h('input');
      r.type = 'radio';
      r.name = 'drawing-format';
      r.value = f;
      r.checked = (saved ?? 'dxf') === f;
      r.addEventListener('change', () => this.syncFormat());
      label.append(r, document.createTextNode(DRAW.formats[f]));
      radios.append(label);
      this.formatRadios[f] = r;
    }
    this.saveBtn = button(DRAW.save, () => void this.save(), 'btn btn-primary');
    form.append(
      field(DRAW.name, this.nameInput),
      field(DRAW.number, this.numberInput),
      field(DRAW.author, this.authorInput),
      field(DRAW.paper, this.paperSelect),
      field(DRAW.scale, this.scaleSelect),
      text('span', DRAW.format, 'drawing-label'),
      radios,
      this.dwgNote,
      this.info,
      h('div', 'drawing-actions'),
    );
    form.lastElementChild?.append(this.saveBtn, button(STRINGS.close, () => this.element.close()));
    form.append(this.status);
    const body = h('div', 'drawing-body');
    body.append(this.preview, form);
    this.element.append(text('h2', DRAW.title), text('p', DRAW.intro, 'hint'), body);
    for (const el of [this.nameInput, this.numberInput, this.authorInput]) el.addEventListener('input', () => this.render());
    for (const el of [this.paperSelect, this.scaleSelect]) el.addEventListener('change', () => this.render());
    this.syncFormat();
  }

  /** 지금 깎인 모양으로 다시 뽑아 연다 */
  open(): void {
    const src = this.deps.source();
    this.base = this.deps.title();
    this.nameInput.value = this.base.name;
    this.numberInput.value = this.base.number;
    this.status.textContent = '';
    this.views = undefined;
    if (src) {
      try {
        this.views = src.kind === 'mill' ? millViews(src) : latheViews(src);
      } catch (e) {
        this.status.textContent = DRAW.failed(e instanceof Error ? e.message : String(e));
      }
    } else this.status.textContent = DRAW.noStock;
    this.saveBtn.disabled = !this.views;
    this.render();
    if (!this.element.open) this.element.showModal();
  }

  private title(): TitleInfo {
    const b = this.base ?? { name: '', number: '', material: '', date: '', machine: '' };
    return { ...b, name: this.nameInput.value.trim() || DRAW.defaultName, number: this.numberInput.value.trim(), author: this.authorInput.value.trim() };
  }

  private render(): void {
    const v = this.views;
    if (!v) {
      this.preview.innerHTML = '';
      this.info.textContent = '';
      this.sheet = undefined;
      return;
    }
    const paper: PaperSize = this.paperSelect.value === 'A4' || this.paperSelect.value === 'A3' ? this.paperSelect.value : autoPaper(v);
    const scale = this.scaleSelect.value === 'auto' ? autoScale(v, paper) : Number(this.scaleSelect.value);
    this.sheet = buildSheet(v, this.title(), paper, scale);
    this.preview.innerHTML = sheetToSvg(this.sheet, PREVIEW);
    this.info.textContent = DRAW.info(paper, scaleLabel(scale));
  }

  private format(): Format {
    return (Object.keys(this.formatRadios) as Format[]).find((f) => this.formatRadios[f].checked) ?? 'dxf';
  }

  private syncFormat(): void {
    this.dwgNote.hidden = this.format() !== 'dwg';
  }

  private async save(): Promise<void> {
    const sheet = this.sheet;
    if (!sheet) return;
    const f = this.format();
    write(FORMAT_KEY, f);
    write(AUTHOR_KEY, this.authorInput.value.trim());
    const t = this.title();
    const base = fileBase(t);
    this.saveBtn.disabled = true;
    this.status.textContent = DRAW.saving;
    try {
      // DWG 를 고르면 DXF 로 저장 (안내 문구가 보인다)
      const file = f === 'pdf' ? `${base}.pdf` : `${base}.dxf`;
      const blob = f === 'pdf' ? await sheetToPdf(sheet, t.name) : new Blob([sheetToDxf(sheet)], { type: 'application/dxf' });
      download(blob, file);
      this.status.textContent = DRAW.saved(file);
    } catch (e) {
      this.status.textContent = DRAW.failed(e instanceof Error ? e.message : String(e));
    } finally {
      this.saveBtn.disabled = false;
    }
  }
}

function input(): HTMLInputElement {
  const i = h('input');
  i.type = 'text';
  return i;
}

function option(value: string, label: string): HTMLOptionElement {
  const o = text('option', label);
  o.value = value;
  return o;
}

function field(label: string, control: HTMLElement): HTMLElement {
  const l = h('label', 'drawing-field');
  l.append(text('span', label, 'drawing-label'), control);
  return l;
}

/** 파일 이름: 도번_도명 (파일 이름에 못 쓰는 글자는 _) */
function fileBase(t: TitleInfo): string {
  const raw = [t.number, t.name].filter((s) => s !== '').join('_') || 'drawing';
  return raw.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function read(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 저장할 수 없어도 동작에는 문제 없다
  }
}
