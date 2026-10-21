/**
 * NC 에디터: textarea + 줄 번호 + 현재 줄 강조 + 진단 표시.
 * 단순함을 위해 문법 색칠은 하지 않는다 (저사양 PC 고려).
 * 줄 번호는 보이는 줄만 그린다: CAM 3D 프로그램은 수만 줄이고, 재생 중에는 매 프레임 현재 줄이 바뀐다.
 */

/** 보이는 줄 위아래로 더 그려 둘 줄 수 */
const GUTTER_OVERSCAN = 20;

import type { Diagnostic, Severity } from '../core/types';

export class NcEditor {
  /** 커서가 있는 줄이 바뀌면 호출 (1부터) */
  onLineSelect: (line: number) => void = () => undefined;
  onChange: (text: string) => void = () => undefined;

  readonly textarea: HTMLTextAreaElement;
  private readonly gutter: HTMLDivElement;
  private readonly gutterInner: HTMLDivElement;
  private readonly lineMark: HTMLDivElement;
  private markers = new Map<number, Severity>();
  private markersVersion = 0;
  private currentLine = 0;
  private lineCount = 1;
  private drawnKey = '';
  private cachedLineHeight = 0;

  constructor(container: HTMLElement) {
    container.classList.add('editor');
    this.gutter = el('div', 'editor-gutter');
    this.gutterInner = el('div', 'gutter-inner');
    this.gutter.append(this.gutterInner);
    const body = el('div', 'editor-body');
    this.lineMark = el('div', 'editor-line-mark');
    this.textarea = document.createElement('textarea');
    this.textarea.className = 'editor-text';
    this.textarea.spellcheck = false;
    this.textarea.wrap = 'off';
    this.textarea.setAttribute('autocapitalize', 'characters');
    body.append(this.lineMark, this.textarea);
    container.append(this.gutter, body);

    this.textarea.addEventListener('input', () => {
      this.countLines();
      this.renderGutter();
      this.onChange(this.textarea.value);
      this.updateCursorLine();
    });
    this.textarea.addEventListener('scroll', () => {
      this.renderGutter();
      this.positionLineMark();
    });
    new ResizeObserver(() => this.renderGutter()).observe(this.textarea);
    for (const ev of ['click', 'keyup', 'select'] as const) {
      this.textarea.addEventListener(ev, () => this.updateCursorLine());
    }
  }

  get value(): string {
    return this.textarea.value;
  }

  set value(text: string) {
    this.textarea.value = text;
    this.countLines();
    this.renderGutter();
  }

  /** 줄 번호 옆에 진단 표시 (줄마다 가장 심각한 것) */
  setDiagnostics(diags: readonly Diagnostic[]): void {
    const rank: Record<Severity, number> = { error: 3, warning: 2, info: 1 };
    this.markers = new Map();
    for (const d of diags) {
      const cur = this.markers.get(d.line);
      if (!cur || rank[d.severity] > rank[cur]) this.markers.set(d.line, d.severity);
    }
    this.markersVersion++;
    this.renderGutter();
  }

  /** 줄을 선택하고 보이게 스크롤한다 (경로 클릭 → 에디터) */
  selectLine(line: number): void {
    const lines = this.textarea.value.split('\n');
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += (lines[i]?.length ?? 0) + 1;
    const end = start + (lines[line - 1]?.length ?? 0);
    this.textarea.focus({ preventScroll: true });
    this.textarea.setSelectionRange(start, end);
    const lh = this.lineHeight();
    const top = (line - 1) * lh;
    const view = this.textarea.clientHeight;
    if (top < this.textarea.scrollTop || top + lh > this.textarea.scrollTop + view) {
      this.textarea.scrollTop = Math.max(0, top - view / 3);
    }
    this.setCurrentLine(line, false);
  }

  /** 줄을 표시만 하고 커서·포커스는 건드리지 않는다 (재생 중 실행 블록 표시) */
  markLine(line: number): void {
    const lh = this.lineHeight();
    const top = (line - 1) * lh;
    const view = this.textarea.clientHeight;
    if (top < this.textarea.scrollTop || top + lh > this.textarea.scrollTop + view) {
      this.textarea.scrollTop = Math.max(0, top - view / 3);
    }
    this.setCurrentLine(line, false);
  }

  private updateCursorLine(): void {
    const before = this.textarea.value.slice(0, this.textarea.selectionStart);
    this.setCurrentLine(before.split('\n').length, true);
  }

  private setCurrentLine(line: number, notify: boolean): void {
    const changed = line !== this.currentLine;
    this.currentLine = line;
    this.positionLineMark();
    this.renderGutter();
    if (changed && notify) this.onLineSelect(line);
  }

  private positionLineMark(): void {
    const lh = this.lineHeight();
    this.lineMark.style.height = `${lh}px`;
    this.lineMark.style.transform = `translateY(${(this.currentLine - 1) * lh - this.textarea.scrollTop}px)`;
    this.lineMark.style.display = this.currentLine > 0 ? 'block' : 'none';
  }

  private lineHeight(): number {
    if (this.cachedLineHeight <= 0) this.cachedLineHeight = parseFloat(getComputedStyle(this.textarea).lineHeight) || 0;
    return this.cachedLineHeight || 20;
  }

  private countLines(): void {
    const v = this.textarea.value;
    let n = 1;
    for (let i = v.indexOf('\n'); i >= 0; i = v.indexOf('\n', i + 1)) n++;
    this.lineCount = n;
  }

  /** 보이는 줄 번호만 (위치는 절대 좌표, 전체 높이는 안쪽 상자 높이로) */
  private renderGutter(): void {
    const lh = this.lineHeight();
    const top = this.textarea.scrollTop;
    const view = this.textarea.clientHeight || 600;
    const first = Math.max(1, Math.floor(top / lh) - GUTTER_OVERSCAN);
    const last = Math.min(this.lineCount, Math.ceil((top + view) / lh) + GUTTER_OVERSCAN);
    const key = `${first}:${last}:${this.lineCount}:${this.currentLine}:${this.markersVersion}:${lh}`;
    if (key !== this.drawnKey) {
      this.drawnKey = key;
      this.gutterInner.style.height = `${this.lineCount * lh}px`;
      const frag = document.createDocumentFragment();
      for (let i = first; i <= last; i++) {
        const row = el('div', 'gutter-row');
        const sev = this.markers.get(i);
        if (sev) row.classList.add(`gutter-${sev}`);
        if (i === this.currentLine) row.classList.add('gutter-current');
        row.style.top = `${(i - 1) * lh}px`;
        row.textContent = String(i);
        frag.append(row);
      }
      this.gutterInner.replaceChildren(frag);
    }
    this.gutter.scrollTop = top;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}
