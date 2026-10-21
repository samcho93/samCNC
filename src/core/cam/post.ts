/**
 * 포스트프로세서 (머시닝센터, 이 시뮬레이터의 컨트롤러 문법 = Fanuc 0i 계열 호환):
 * 블록 번호 N10 부터 10 씩, 좌표는 소수점을 꼭 붙인다 (X10. / X10.5), 같은 이송 F 는 다시 쓰지 않는다.
 */

/** 좌표 자릿수 */
const DIGITS = 3;
const N_START = 10;
const N_STEP = 10;
const MAX_N = 99999;

/** 10 → "10.", 10.5 → "10.5", −0.25 → "-0.25" (소수점 없는 값은 0.001mm 로 읽히므로 꼭 붙인다) */
export function fmt(v: number): string {
  const r = Math.round(v * 10 ** DIGITS) / 10 ** DIGITS + 0;
  return r.toFixed(DIGITS).replace(/0+$/, '');
}

export class GcodeWriter {
  private readonly lines: string[] = [];
  private n = N_START;
  private lastFeed: number | undefined;

  /** 블록 번호 없이 (%, O 번호, 주석만 있는 줄) */
  raw(text: string): void {
    this.lines.push(text);
  }

  comment(text: string): void {
    this.lines.push(`(${text.toUpperCase().replace(/[()]/g, '')})`);
  }

  /** 블록 하나 (빈 워드는 뺀다) */
  block(...words: (string | undefined | false)[]): void {
    const w = words.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (w.length === 0) return;
    // 블록 번호는 N99999 까지 (긴 3D 프로그램은 그 뒤로 번호 없이 — 번호는 꼭 있어야 하는 것이 아니다)
    this.lines.push(this.n <= MAX_N ? `N${this.n} ${w.join(' ')}` : w.join(' '));
    this.n += N_STEP;
  }

  /** 이송 워드 (바뀔 때만) */
  feed(f: number): string | undefined {
    if (this.lastFeed === f) return undefined;
    this.lastFeed = f;
    return `F${Math.round(f)}`;
  }

  /** 다음 블록 번호 (+k 블록 뒤). G71·G70 의 P·Q 처럼 앞으로 쓸 블록을 가리킬 때 */
  peekN(k = 0): number {
    return this.n + k * N_STEP;
  }

  /** 이송 워드 (회전당 이송 mm/rev 처럼 소수, 바뀔 때만) */
  feedRev(f: number): string | undefined {
    if (this.lastFeed === f) return undefined;
    this.lastFeed = f;
    return `F${fmt(f)}`;
  }

  resetFeed(): void {
    this.lastFeed = undefined;
  }

  text(): string {
    return this.lines.join('\n') + '\n';
  }
}

export const X = (v: number): string => `X${fmt(v)}`;
export const Y = (v: number): string => `Y${fmt(v)}`;
export const Z = (v: number): string => `Z${fmt(v)}`;
export const I = (v: number): string => `I${fmt(v)}`;
export const J = (v: number): string => `J${fmt(v)}`;
export const two = (n: number): string => String(n).padStart(2, '0');
