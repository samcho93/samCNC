/**
 * SYSTEM 화면 (기계 정보) · MESSAGE 화면 (알람·안내 기록). 자체 디자인.
 */

import type { ControllerAlarm } from '../../../core/controller/types';
import { h, text } from '../../dom';
import { CTRL } from '../../strings';
import type { FunctionScreen, SoftKey } from './types';

/** 기록할 최대 개수 */
const HISTORY_MAX = 50;

export class SystemScreen implements FunctionScreen {
  readonly element = h('div', 'ctl-page');

  constructor(rows: readonly [string, string][]) {
    const table = h('table', 'ctl-table');
    for (const [k, v] of rows) {
      const tr = h('tr');
      tr.append(text('th', k), text('td', v));
      table.append(tr);
    }
    this.element.append(text('div', CTRL.systemTitle, 'ctl-prog-title'), table, text('p', CTRL.systemNote, 'op-hint'));
  }

  softKeys(): SoftKey[] {
    return [];
  }

  key(): string | undefined {
    return undefined;
  }

  update(): void {
    // 정적인 화면
  }
}

export class MessageScreen implements FunctionScreen {
  readonly element = h('div', 'ctl-page');
  private readonly list = h('ol', 'ctl-messages');
  private readonly history: { time: Date; alarm: ControllerAlarm; isAlarm: boolean }[] = [];
  private last: ControllerAlarm | undefined;

  constructor() {
    this.element.append(text('div', CTRL.messageTitle, 'ctl-prog-title'), this.list);
  }

  /** 지금 화면에 뜬 알람·안내 (바뀌었을 때만 기록) */
  observe(alarm: ControllerAlarm | undefined, isAlarm: boolean): void {
    if (!alarm || alarm === this.last) {
      this.last = alarm;
      return;
    }
    this.last = alarm;
    this.history.unshift({ time: new Date(), alarm, isAlarm });
    if (this.history.length > HISTORY_MAX) this.history.pop();
    this.render();
  }

  softKeys(): SoftKey[] {
    return [
      {
        label: CTRL.softClearHistory,
        run: () => {
          this.history.length = 0;
          this.render();
        },
      },
    ];
  }

  key(): string | undefined {
    return undefined;
  }

  update(): void {
    // observe 에서 그린다
  }

  private render(): void {
    if (this.history.length === 0) {
      this.list.replaceChildren(text('li', CTRL.messageNone, 'op-hint'));
      return;
    }
    this.list.replaceChildren(
      ...this.history.map(({ time, alarm, isAlarm }) => {
        const li = h('li', isAlarm ? 'alarm' : '');
        const where = alarm.line ? ` · ${alarm.line}줄` : '';
        li.append(text('span', time.toLocaleTimeString('ko-KR'), 'ctl-msg-time'), text('span', `${alarm.code}${where} · ${alarm.message}`));
        return li;
      }),
    );
  }
}
