/** 작은 DOM 도우미 (프레임워크 없이) */

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}

export function text<K extends keyof HTMLElementTagNameMap>(tag: K, content: string, className = ''): HTMLElementTagNameMap[K] {
  const e = h(tag, className);
  e.textContent = content;
  return e;
}

export function button(label: string, onClick: () => void, className = 'btn'): HTMLButtonElement {
  const b = text('button', label, className);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** 표시 값이 바뀔 때만 DOM 을 고친다 (매 프레임 갱신해도 가볍게) */
export function setText(el: HTMLElement, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

/** 좌표 표시: 부호 + 소수 3자리 고정 폭 */
export function formatCoord(v: number): string {
  const r = Math.round(v * 1000) / 1000 + 0;
  return (r >= 0 ? '+' : '') + r.toFixed(3);
}
