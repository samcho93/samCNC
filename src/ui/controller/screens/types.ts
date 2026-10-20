/**
 * 컨트롤러 표시 화면 공통 형식 (Fanuc 계열 조작 방식, 화면 디자인은 자체):
 * 기능 키(POS·PROG·OFFSET…)로 화면을 고르고, 화면 아래 소프트 키로 하위 화면·동작을 고른다.
 * MDI 키패드로 친 글자는 키 입력 버퍼에 쌓이고, [INPUT]·[INSERT]·[ALTER] 나 소프트 키가 버퍼를 쓴다.
 */

/** 편집·커서 키 */
export type EditKey = 'input' | 'insert' | 'alter' | 'delete' | 'up' | 'down' | 'left' | 'right' | 'pageUp' | 'pageDown';

export interface SoftKey {
  label: string;
  /**
   * 키 입력 버퍼를 쓰는 동작이면 결과 문구(문자열)를 돌려준다: '' = 성공 → 버퍼를 비운다, 문구 = 오류.
   * 화면 전환처럼 버퍼를 쓰지 않으면 아무것도 돌려주지 않는다.
   */
  run(buffer: KeyBuffer): unknown;
  /** 선택된 하위 화면이면 true (강조) */
  active?: boolean;
}

/** 키 입력 버퍼 (화면 맨 아래 줄) */
export class KeyBuffer {
  private value = '';
  /** 버퍼 최대 길이 (실제 기계와 비슷하게 한 줄) */
  static readonly MAX = 64;

  get text(): string {
    return this.value;
  }

  add(s: string): void {
    this.value = (this.value + s).slice(0, KeyBuffer.MAX);
  }

  /** [CAN]: 마지막 글자 지우기 */
  cancel(): void {
    this.value = this.value.slice(0, -1);
  }

  clear(): void {
    this.value = '';
  }
}

export interface FunctionScreen {
  readonly element: HTMLElement;
  softKeys(): SoftKey[];
  update(): void;
  /** 편집·커서 키. 처리했으면 오류 문구('' = 성공), 처리하지 않으면 undefined */
  key(k: EditKey, buffer: KeyBuffer): string | undefined;
  /** 화면에 들어올 때 */
  enter?(): void;
}
