/**
 * 컨트롤러 표시·MDI 장치 (Fanuc 0i 계열과 같은 배치, 상표 없음):
 * 화면 머리줄(화면 이름 · O 번호 · N 번호) → 기능 화면 → 키 입력 버퍼 → 상태 줄(모드·운전·이동·알람·시각) → 소프트 키
 * → MDI 키패드(기능 키 POS·PROG·OFS/SET·SYSTEM·MESSAGE·GRAPH 포함).
 */

import { button, h, setText, text } from '../dom';
import { CTRL } from '../strings';
import { Keypad, type FunctionKey } from './keypad';
import { MessageScreen, SystemScreen } from './screens/infoScreens';
import { PosScreen, type PosOptions } from './screens/posScreen';
import { ProgScreen } from './screens/progScreen';
import { KeyBuffer, type EditKey, type FunctionScreen } from './screens/types';
import type { AnyController } from './spec';

export interface DisplayOptions extends PosOptions {
  offsets: FunctionScreen;
  /** SYSTEM 화면에 보일 기계 정보 */
  systemInfo: readonly [string, string][];
  /** EDIT 모드에서 프로그램을 고쳤을 때 */
  onProgramEdit(source: string): void;
  /** GRAPH 키: 3D 화면을 가공부 보기로 */
  onGraph(): void;
}

/** 상태 줄의 모드 표시 (실제 화면과 같은 약어) */
const MODE_TAG: Record<string, string> = { edit: 'EDIT', auto: 'MEM', mdi: 'MDI', jog: 'JOG', handle: 'HND', ref: 'REF' };
const RUN_TAG: Record<string, string> = { idle: '****', running: 'STRT', hold: 'HOLD', alarm: 'STOP' };

export class ControllerDisplay {
  readonly element = h('section', 'ctl-display');
  private readonly statusMode = text('span', '', 'ctl-chip');
  private readonly statusRun = text('span', '', 'ctl-chip');
  private readonly statusAlm = text('span', 'ALM', 'ctl-chip ctl-alm');
  private readonly statusProg = text('span', '', 'ctl-chip ctl-prog-no');
  private readonly message = h('div', 'ctl-message');
  private readonly homedBanner = text('div', CTRL.notHomedBanner, 'ctl-banner');
  private readonly blockLine = text('div', '', 'ctl-block');
  private readonly screenHost = h('div', 'ctl-pages');
  private readonly softBar = h('div', 'ctl-softkeys');
  private readonly bufferLine = h('div', 'ctl-buffer');
  private readonly bufferText = text('span', '', 'ctl-buffer-text');
  private readonly bufferMsg = text('span', '', 'ctl-buffer-msg');
  private readonly fnButtons: Map<FunctionKey, HTMLButtonElement>;
  private readonly header = text('div', '', 'ctl-head-title');
  private readonly headerNo = text('div', '', 'ctl-head-no');
  private readonly statusRow = text('div', '', 'ctl-status-row');
  private readonly buffer = new KeyBuffer();
  private readonly screens: Record<FunctionKey, FunctionScreen>;
  private readonly prog: ProgScreen;
  private readonly messages = new MessageScreen();
  private current: FunctionKey = 'pos';
  private programLines: string[] = [];
  private softKeySignature = '';
  readonly keypad: Keypad;

  constructor(
    private readonly c: AnyController,
    opts: DisplayOptions,
  ) {
    const status = h('div', 'ctl-status');
    status.append(this.statusMode, this.statusRun, this.statusAlm, this.statusProg);

    this.prog = new ProgScreen(c, opts.onProgramEdit);
    this.screens = {
      pos: new PosScreen(c, opts),
      prog: this.prog,
      offset: opts.offsets,
      system: new SystemScreen(opts.systemInfo),
      message: this.messages,
    };
    for (const s of Object.values(this.screens)) this.screenHost.append(s.element);

    this.bufferLine.append(text('span', '>', 'ctl-buffer-prompt'), this.bufferText, text('span', '_', 'ctl-buffer-caret'), this.bufferMsg);

    this.keypad = new Keypad({
      char: (s) => {
        this.buffer.add(s);
        this.renderBuffer('');
      },
      cancel: () => {
        this.buffer.cancel();
        this.renderBuffer('');
      },
      edit: (k) => this.editKey(k),
      reset: () => {
        this.c.reset();
        this.buffer.clear();
        this.renderBuffer('');
      },
      fn: (k) => this.showScreen(k),
      graph: () => opts.onGraph(),
      help: () => {
        this.renderBuffer(CTRL.keypadHelp);
      },
    });
    this.fnButtons = this.keypad.fnButtons;

    const head = h('div', 'ctl-head');
    head.append(this.header, this.headerNo);
    const screen = h('div', 'ctl-screen');
    screen.append(head, status, this.message, this.homedBanner, this.screenHost, this.blockLine, this.bufferLine, this.statusRow, this.softBar);
    this.element.append(screen, this.keypad.element);
    this.showScreen('pos');
  }

  setProgram(source: string): void {
    this.programLines = source.split(/\r?\n/);
    this.prog.setSource(source);
    this.update();
  }

  /** 지금 화면이 PC 키보드 입력을 받을 때 (가상 컨트롤러 화면이 보일 때) */
  attachKeyboard(isActive: () => boolean): void {
    this.keypad.attachKeyboard(this.element, isActive);
  }

  update(): void {
    const c = this.c;
    const [ko, en] = CTRL.modes[c.mode];
    setText(this.statusMode, `${en} ${ko}`);
    setText(this.statusRun, CTRL.runState[c.run]);
    this.statusRun.dataset.state = c.run;
    this.statusAlm.hidden = !c.alarm;
    setText(this.statusProg, programNumber(this.programLines));
    setText(this.header, CTRL.screenTitles[this.current]);
    const cur0 = c.currentBlock;
    const nNo = cur0?.kind === 'auto' ? c.program?.parse.blocks[cur0.blockIndex]?.blockNumber : undefined;
    setText(this.headerNo, `${programNumber(this.programLines)}  N${String(nNo ?? 0).padStart(5, '0')}`);
    const moving = c.run === 'running' ? 'MTN' : '***';
    const clock = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    setText(this.statusRow, `${MODE_TAG[c.mode] ?? ''}  ${RUN_TAG[c.run] ?? ''}  ${moving}  ${c.alarm ? 'ALM' : '   '}      ${clock}`);

    const shown = c.alarm ?? c.notice;
    this.messages.observe(shown, c.alarm !== undefined);
    this.message.hidden = !shown;
    if (shown) {
      const where = shown.line !== undefined && shown.line > 0 ? `${shown.line}줄${shown.blockNumber !== undefined ? ` (N${shown.blockNumber})` : ''} · ` : '';
      setText(this.message, `${shown.code} · ${where}${shown.message}${shown.hint ? ` — ${shown.hint}` : ''}`);
      this.message.dataset.kind = c.alarm ? 'alarm' : shown.code.startsWith('E') ? 'error' : 'notice';
    }
    this.homedBanner.hidden = c.allHomed;

    // 실행 중인 블록 (자동 운전만 프로그램 줄과 연결된다)
    const cur = c.currentBlock;
    const line = cur?.kind === 'auto' ? c.program?.parse.blocks[cur.blockIndex]?.line : undefined;
    setText(this.blockLine, line ? `${line}: ${this.programLines[line - 1] ?? ''}` : '');

    this.screens[this.current].update();
    this.renderSoftKeys();
  }

  private showScreen(k: FunctionKey): void {
    this.current = k;
    for (const [key, s] of Object.entries(this.screens)) s.element.hidden = key !== k;
    for (const [key, b] of this.fnButtons) b.classList.toggle('on', key === k);
    this.screens[k].enter?.();
    this.softKeySignature = '';
    this.update();
  }

  private editKey(k: EditKey): void {
    const r = this.screens[this.current].key(k, this.buffer);
    if (r === undefined) return;
    if (r === '' && !isCursorKey(k)) this.buffer.clear();
    // PROG 화면의 찾기(▼)에 쓴 버퍼도 비운다 (OFFSET 화면의 행 이동은 버퍼를 남긴다)
    if (r === '' && k === 'down' && this.current === 'prog') this.buffer.clear();
    this.renderBuffer(r);
    this.softKeySignature = '';
    this.update();
  }

  private renderBuffer(msg: string): void {
    setText(this.bufferText, this.buffer.text);
    setText(this.bufferMsg, msg);
  }

  /** 소프트 키는 내용이 바뀔 때만 다시 만든다 (매 프레임 DOM 을 바꾸지 않게) */
  private renderSoftKeys(): void {
    const keys = this.screens[this.current].softKeys();
    const sig = keys.map((k) => `${k.label}:${k.active ? 1 : 0}`).join('|');
    if (sig === this.softKeySignature) return;
    this.softKeySignature = sig;
    const buttons = keys.map((k) => {
      const b = button(k.label, () => {
        const r = k.run(this.buffer);
        if (typeof r === 'string') {
          if (r === '') this.buffer.clear();
          this.renderBuffer(r);
        }
        this.softKeySignature = '';
        this.update();
      }, 'ctl-softkey');
      b.classList.toggle('on', k.active === true);
      return b;
    });
    this.softBar.replaceChildren(...buttons);
  }
}

function isCursorKey(k: EditKey): boolean {
  return k === 'up' || k === 'down' || k === 'left' || k === 'right' || k === 'pageUp' || k === 'pageDown';
}

/** 프로그램 번호 표시 (O 번호가 없으면 O0000) */
function programNumber(lines: readonly string[]): string {
  for (const l of lines) {
    const m = /^\s*O(\d{1,4})/i.exec(l);
    if (m?.[1]) return `O${m[1].padStart(4, '0')}`;
  }
  return 'O0000';
}
