import type { CheckCodeValue, MessageParams } from '../messages';
import type { BlockView, CheckState } from './state';

/** 규칙 하나가 블록 하나를 검사할 때 받는 정보 */
export interface RuleContext {
  view: BlockView;
  /** 블록 실행 전 상태 (시작 위치 포함) */
  prev: CheckState;
  /** 이 블록의 모달 코드를 적용한 상태. 위치는 아직 갱신 전. 경고 플래그는 규칙이 바꿔도 된다. */
  next: CheckState;
  report(code: CheckCodeValue, column: number | undefined, params?: MessageParams): void;
}

export type Rule = (ctx: RuleContext) => void;
