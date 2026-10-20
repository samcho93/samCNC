/**
 * MDI 키패드 (Fanuc 0i 계열 소형 MDI 와 같은 배치, 상표 없음):
 *   O N G 7 8 9 / X Y Z 4 5 6 / M S T 1 2 3 / F H EOB − 0 .
 *   POS PROG OFS/SET SHIFT CAN INPUT / SYSTEM MESSAGE GRAPH ALTER INSERT DELETE
 *   PAGE↑ PAGE↓ ↑ ↓ ← → / HELP RESET
 * 주소 키는 SHIFT 로 두 번째 글자. PC 키보드로도 같은 입력을 할 수 있다 (attachKeyboard).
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
  /** GRAPH: 3D 화면을 가공부 보기로 */
  graph(): void;
  /** HELP: 조작 안내 */
  help(): void;
}

type Key =
  | { t: 'addr'; main: string; sub: string }
  | { t: 'num'; k: string }
  | { t: 'fn'; k: FunctionKey; label: string }
  | { t: 'edit'; k: EditKey; label: string }
  | { t: 'shift' }
  | { t: 'can' }
  | { t: 'reset' }
  | { t: 'graph' }
  | { t: 'help' };

const addr = (main: string, sub: string): Key => ({ t: 'addr', main, sub });
const num = (k: string): Key => ({ t: 'num', k });

const LAYOUT: readonly (readonly Key[])[] = [
  [addr('O', 'P'), addr('N', 'Q'), addr('G', 'R'), num('7'), num('8'), num('9')],
  [addr('X', 'U'), addr('Y', 'V'), addr('Z', 'W'), num('4'), num('5'), num('6')],
  [addr('M', 'I'), addr('S', 'J'), addr('T', 'K'), num('1'), num('2'), num('3')],
  [addr('F', 'L'), addr('H', 'D'), addr('EOB', 'E'), num('-'), num('0'), num('.')],
  [
    { t: 'fn', k: 'pos', label: 'POS' },
    { t: 'fn', k: 'prog', label: 'PROG' },
    { t: 'fn', k: 'offset', label: 'OFS/SET' },
    { t: 'shift' },
    { t: 'can' },
    { t: 'edit', k: 'input', label: 'INPUT' },
  ],
  [
    { t: 'fn', k: 'system', label: 'SYSTEM' },
    { t: 'fn', k: 'message', label: 'MESSAGE' },
    { t: 'graph' },
    { t: 'edit', k: 'alter', label: 'ALTER' },
    { t: 'edit', k: 'insert', label: 'INSERT' },
    { t: 'edit', k: 'delete', label: 'DELETE' },
  ],
  [
    { t: 'edit', k: 'pageUp', label: 'PAGE ▲' },
    { t: 'edit', k: 'up', label: '▲' },
    { t: 'help' },
    { t: 'edit', k: 'left', label: '◀' },
    { t: 'edit', k: 'down', label: '▼' },
    { t: 'edit', k: 'right', label: '▶' },
  ],
  [{ t: 'edit', k: 'pageDown', label: 'PAGE ▼' }, { t: 'reset' }],
];

export const FUNCTION_KEYS: readonly [FunctionKey, string][] = [
  ['pos', 'POS'],
  ['prog', 'PROG'],
  ['offset', 'OFS/SET'],
  ['system', 'SYSTEM'],
  ['message', 'MESSAGE'],
];

export class Keypad {
  readonly element = h('div', 'mdi-keypad');
  /** 기능 키 버튼 (지금 화면 표시용) */
  readonly fnButtons = new Map<FunctionKey, HTMLButtonElement>();
  private shift = false;
  private shiftBtn: HTMLButtonElement | undefined;
  private readonly addressButtons: { b: HTMLButtonElement; main: string; sub: string }[] = [];

  constructor(private readonly on: KeypadHandlers) {
    for (const row of LAYOUT) {
      const r = h('div', 'mdi-row');
      for (const key of row) r.append(this.makeKey(key));
      this.element.append(r);
    }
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

  private makeKey(key: Key): HTMLButtonElement {
    switch (key.t) {
      case 'addr': {
        const b = button('', () => this.address(key.main, key.sub), 'mdi-key mdi-addr');
        this.addressButtons.push({ b, main: key.main, sub: key.sub });
        return b;
      }
      case 'num':
        return button(key.k, () => this.on.char(key.k), 'mdi-key mdi-num');
      case 'fn': {
        const b = button(key.label, () => this.on.fn(key.k), 'mdi-key mdi-fn');
        this.fnButtons.set(key.k, b);
        return b;
      }
      case 'edit':
        return button(key.label, () => this.on.edit(key.k), `mdi-key mdi-editkey${key.k === 'input' ? ' mdi-input' : ''}`);
      case 'shift':
        this.shiftBtn = button('SHIFT', () => this.toggleShift(), 'mdi-key mdi-shift');
        return this.shiftBtn;
      case 'can':
        return button('CAN', () => this.on.cancel(), 'mdi-key mdi-editkey');
      case 'reset':
        return button('RESET', () => this.on.reset(), 'mdi-key mdi-reset');
      case 'graph':
        return button('GRAPH', () => this.on.graph(), 'mdi-key mdi-fn');
      case 'help':
        return button('HELP', () => this.on.help(), 'mdi-key mdi-editkey');
    }
  }

  private address(main: string, sub: string): void {
    const k = this.shift ? sub : main;
    this.on.char(k === 'EOB' ? ';' : k);
    if (this.shift) this.toggleShift();
  }

  private toggleShift(): void {
    this.shift = !this.shift;
    this.renderShift();
  }

  private renderShift(): void {
    this.shiftBtn?.classList.toggle('on', this.shift);
    for (const { b, main, sub } of this.addressButtons) {
      b.replaceChildren();
      const m = h('span', this.shift ? 'mdi-key-dim' : 'mdi-key-main');
      m.textContent = main;
      const s = h('span', this.shift ? 'mdi-key-main' : 'mdi-key-dim');
      s.textContent = sub;
      b.append(m, s);
    }
  }
}
