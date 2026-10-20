/**
 * PROG 화면 (Fanuc 계열 편집 방식):
 * - EDIT 모드: 메모리 프로그램을 워드 단위로 편집. 버퍼 + [INSERT] 커서 뒤에 넣기, [ALTER] 바꾸기, [DELETE] 지우기.
 *   주소+값을 치고 ▼ 를 누르면 그 워드를 찾는다. 고친 내용은 NC 에디터에도 반영한다.
 * - MDI 모드: MDI 프로그램을 같은 방법으로 입력 (사이클 스타트로 실행).
 * - MEM(자동) 모드: 실행 중인 블록을 강조한다 (편집 불가).
 */

import {
  alterWord,
  deleteWord,
  insertAfter,
  moveLine,
  moveWord,
  searchWord,
  toEditable,
  toText,
  type EditableProgram,
} from '../../../core/controller/programEdit';
import { h, setText, text } from '../../dom';
import { CTRL } from '../../strings';
import type { AnyController } from '../spec';
import type { EditKey, FunctionScreen, KeyBuffer, SoftKey } from './types';

/** PAGE 키 한 번에 움직이는 줄 수 */
const PAGE_LINES = 10;

export class ProgScreen implements FunctionScreen {
  readonly element = h('div', 'ctl-page');
  private readonly title = text('div', '', 'ctl-prog-title');
  private readonly list = h('ol', 'ctl-program');
  private main: EditableProgram = toEditable('');
  private mdi: EditableProgram = toEditable('');
  private rendered = '';
  private lastRunLine = -1;

  /** @param onEdit EDIT 모드에서 프로그램을 고쳤을 때 (새 프로그램 문자열) */
  constructor(
    private readonly c: AnyController,
    private readonly onEdit: (source: string) => void,
  ) {
    this.element.append(this.title, this.list);
  }

  /** NC 에디터에서 프로그램이 바뀌었을 때 (커서 줄은 되도록 유지) */
  setSource(source: string): void {
    const cursor = this.main.cursor;
    this.main = toEditable(source);
    this.main = moveLine({ ...this.main, cursor: { line: 0, word: 0 } }, 1, cursor.line);
    this.rendered = '';
  }

  softKeys(): SoftKey[] {
    const keys: SoftKey[] = [{ label: CTRL.softTop, run: () => this.setCurrent({ ...this.current(), cursor: { line: 0, word: 0 } }) }];
    if (this.c.mode === 'mdi') keys.push({ label: CTRL.softClearMdi, run: () => this.setCurrent(toEditable('')) });
    return keys;
  }

  key(k: EditKey, buffer: KeyBuffer): string | undefined {
    const p = this.current();
    const raw = buffer.text;
    switch (k) {
      case 'left':
      case 'right':
        this.setCurrent(moveWord(p, k === 'right' ? 1 : -1), false);
        return '';
      case 'up':
        this.setCurrent(moveLine(p, -1), false);
        return '';
      case 'down':
        if (raw) {
          // 워드 찾기 (예: N100 ▼)
          const found = searchWord(p, raw);
          if (!found) return CTRL.searchNotFound(raw);
          this.setCurrent(found, false);
          return '';
        }
        this.setCurrent(moveLine(p, 1), false);
        return '';
      case 'pageUp':
      case 'pageDown':
        this.setCurrent(moveLine(p, k === 'pageDown' ? 1 : -1, PAGE_LINES), false);
        return '';
      default:
        break;
    }
    const blocked = this.editBlocked();
    if (blocked) return blocked;
    if (k === 'delete') {
      this.setCurrent(deleteWord(p));
      return '';
    }
    if (!raw) return CTRL.bufferEmpty;
    this.setCurrent(k === 'alter' ? alterWord(p, raw) : insertAfter(p, raw));
    return '';
  }

  update(): void {
    const c = this.c;
    const mdi = c.mode === 'mdi';
    setText(this.title, mdi ? CTRL.progTitleMdi : c.mode === 'edit' ? CTRL.progTitleEdit : CTRL.progTitleMem);
    const p = this.current();
    const key = `${mdi}|${p.cursor.line},${p.cursor.word}|${toText(p)}|${c.mode}`;
    if (key !== this.rendered) {
      this.rendered = key;
      this.render(p, mdi || c.mode === 'edit');
    }
    // 자동 운전 중인 블록
    const cur = c.currentBlock;
    const line = !mdi && cur?.kind === 'auto' ? (c.program?.parse.blocks[cur.blockIndex]?.line ?? 0) - 1 : -1;
    if (line !== this.lastRunLine) {
      this.list.children[this.lastRunLine]?.classList.remove('current');
      const el = this.list.children[line];
      el?.classList.add('current');
      el?.scrollIntoView({ block: 'nearest' });
      this.lastRunLine = line;
    }
  }

  private current(): EditableProgram {
    return this.c.mode === 'mdi' ? this.mdi : this.main;
  }

  /** 편집 결과 반영. changed = 내용이 바뀜 (커서만 움직였으면 false) */
  private setCurrent(p: EditableProgram, changed = true): void {
    if (this.c.mode === 'mdi') {
      this.mdi = p;
      if (changed) this.c.mdiText = toText(p);
    } else {
      this.main = p;
      if (changed) this.onEdit(toText(p));
    }
    this.update();
  }

  private editBlocked(): string | undefined {
    const c = this.c;
    if (c.mode !== 'edit' && c.mode !== 'mdi') return CTRL.editWrongMode;
    if (c.mode === 'edit' && c.run !== 'idle' && c.run !== 'alarm') return CTRL.editWhileRunning;
    return undefined;
  }

  private render(p: EditableProgram, showCursor: boolean): void {
    this.lastRunLine = -1;
    const items = p.lines.map((words, li) => {
      const row = h('li', li % 2 ? 'odd' : '');
      words.forEach((w, wi) => {
        const span = text('span', w, 'ctl-word');
        if (showCursor && p.cursor.line === li && p.cursor.word === wi) span.classList.add('cursor');
        row.append(span);
      });
      const eob = text('span', ';', 'ctl-word ctl-eob');
      if (showCursor && p.cursor.line === li && p.cursor.word === words.length) eob.classList.add('cursor');
      row.append(eob);
      return row;
    });
    this.list.replaceChildren(...items);
    if (showCursor) this.list.children[p.cursor.line]?.scrollIntoView({ block: 'nearest' });
  }
}
