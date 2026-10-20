/** 절삭 조건 안내 (소재별 권장 범위, 자체 코드 체계) */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

export const ConditionCode = {
  SpeedTooHigh: 'W-CND-001',
  FeedTooHigh: 'W-CND-002',
} as const;

export type ConditionCodeValue = (typeof ConditionCode)[keyof typeof ConditionCode];

const CONDITION_MESSAGES: Record<ConditionCodeValue, MessageDef> = {
  [ConditionCode.SpeedTooHigh]: {
    severity: 'warning',
    message: '{tool}: 절삭 속도 {vc} m/min 가 {material} 의 권장 범위({min}~{max} m/min)보다 빠릅니다.',
    hint: '공구가 빨리 닳거나 타 버릴 수 있습니다. 회전수 S 를 {rpm} rpm 이하로 낮추세요 (Vc = π × D × S / 1000).',
  },
  [ConditionCode.FeedTooHigh]: {
    severity: 'warning',
    message: '{tool}: {feedName} {feed} {unit} 가 {material} 의 권장 범위({min}~{max} {unit})보다 큽니다.',
    hint: '공구가 부러지거나 떨림이 생길 수 있습니다. 이송 F 를 {fmax} 이하로 낮추세요.',
  },
};

export function conditionMessage(code: ConditionCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(CONDITION_MESSAGES[code], params);
}
