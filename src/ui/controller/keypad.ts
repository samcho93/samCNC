/**
 * MDI 키패드 (자체 디자인 배치): 주소·숫자 키, 편집 키, 커서·페이지 키, 기능 키.
 * 키 이름은 Fanuc 계열 컨트롤러에서 널리 쓰는 일반 명칭(INPUT, INSERT, ALTER, DELETE, CAN, RESET, EOB)을 쓴다.
 * PC 키보드로도 같은 입력을 할 수 있다 (attachKeyboard).
 */

import { button, h } from '../dom';
import type { EditKey } from './screens/types';

export type FunctionKey = 'pos' | 'prog' | 'offset' | 'system' | 'message';

export interface KeypadHandlers {
  char(s: string): void;
  edit(k: EditKey): void;
  cancel(): void;
  reset(): void;
  fn(k: FunctionKey): void;
}

/** 주소 키 (Shift 로 두 번째 글자) */
const ADDRESS_KEYS: readonly [string, string][] = [
  ['O', 'P'],
  ['N', 'Q'],
  ['G', 'R'],
  ['X', 'U'],
  ['Y', 'V'],
  ['Z', 'W'],
  ['M', 'I'],
  ['S', 'J'],
  ['T', 'K'],
  ['F', 'L'],
  ['H', 'D'],
  ['EOB', 'E'],
];
const NUMBER_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '-', '0', '.'];
export const FUNCTION_KEYS: readonly [FunctionKey, string][] = [
  ['pos', 'POS'],
  ['prog', 'PROG'],
  ['offset', 'OFS/SET'],
  ['system', 'SYSTEM'],
  ['message', 'MESSAGE'],
];

export class Keypad {
  readonly element = h('div', 'mdi-keypad');
  private shift = false;
  private readonly shiftBtn: HTMLButtonElement;
  private readonly addressButtons: { b: HTMLButtonElement; keys: [string, string] }[] = [];

  constructor(private readonly on: KeypadHandlers) {
    const addr = h('div', 'mdi-grid mdi-address');
    for (const keys of ADDRESS_KEYS) {
      const b = button('', () => this.address(keys), 'mdi-key');
      this.addressButtons.push({ b, keys });
      addr.append(b);
    }
    const num = h('div', 'mdi-grid mdi-numbers');
    for (const k of NUMBER_KEYS) num.append(button(k, () => this.on.char(k), 'mdi-key mdi-num'));

    const edit = h('div', 'mdi-grid mdi-edit');
    this.shiftBtn = button('SHIFT', () => this.toggleShift(), 'mdi-key mdi-shift');
    edit.append(
      this.shiftBtn,
      button('CAN', () => this.on.cancel(), 'mdi-key'),
      button('INPUT', () => this.on.edit('input'), 'mdi-key mdi-input'),
      button('ALTER', () => this.on.edit('alter'), 'mdi-key'),
      button('INSERT', () => this.on.edit('insert'), 'mdi-key'),
      button('DELETE', () => this.on.edit('delete'), 'mdi-key'),
    );

    const cursor = h('div', 'mdi-grid mdi-cursor');
    cursor.append(
      button('PAGE ▲', () => this.on.edit('pageUp'), 'mdi-key mdi-small'),
      button('▲', () => this.on.edit('up'), 'mdi-key'),
      button('RESET', () => this.on.reset(), 'mdi-key mdi-reset'),
      button('◀', () => this.on.edit('left'), 'mdi-key'),
      button('▼', () => this.on.edit('down'), 'mdi-key'),
      button('▶', () => this.on.edit('right'), 'mdi-key'),
      button('PAGE ▼', () => this.on.edit('pageDown'), 'mdi-key mdi-small'),
    );
    this.element.append(addr, num, edit, cursor);
    this.renderShift();
  }

  /** PC 키보드: 글자·숫자 → 버퍼, Enter = INPUT, Backspace = CAN, 화살표·PageUp/Down, Insert/Delete */
  attachKeyboard(target: HTMLElement, isActive: () => boolean): void {
    target.ownerDocument.addEventListener('keydown', (e) => {
      if (!isActive()) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const map: Record<string, EditKey> = {
        Enter: 'input',
        Insert: 'insert',
        Delete: 'delete',
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
        PageUp: 'pageUp',
        PageDown: 'pageDown',
      };
      const k = map[e.key];
      if (k) this.on.edit(k);
      else if (e.key === 'Backspace') this.on.cancel();
      else if (e.key === ';') this.on.char(';');
      else if (/^[a-zA-Z0-9.\-+()/# ]$/.test(e.key)) this.on.char(e.key.toUpperCase());
      else return;
      e.preventDefault();
    });
  }

  private address(keys: [string, string]): void {
    const k = this.shift ? keys[1] : keys[0];
    this.on.char(k === 'EOB' ? ';' : k);
    if (this.shift) this.toggleShift();
  }

  private toggleShift(): void {
    this.shift = !this.shift;
    this.renderShift();
  }

  private renderShift(): void {
    this.shiftBtn.classList.toggle('on', this.shift);
    for (const { b, keys } of this.addressButtons) {
      const [main, sub] = keys;
      b.replaceChildren();
      const m = h('span', this.shift ? 'mdi-key-dim' : 'mdi-key-main');
      m.textContent = main;
      const s = h('span', this.shift ? 'mdi-key-main' : 'mdi-key-dim');
      s.textContent = sub;
      b.append(m, s);
    }
  }
}
