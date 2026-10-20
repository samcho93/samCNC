/** 충돌 확인 단계 진단 메시지 */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

export const CollisionCode = {
  RapidIntoStock: 'E-COL-001',
  ShankContact: 'E-COL-002',
  HolderContact: 'E-COL-003',
  SpindleOffCut: 'E-COL-004',
  TravelLimit: 'E-COL-005',
  ToolNotInTable: 'W-COL-006',
  ChuckContact: 'E-COL-007',
} as const;

export type CollisionCodeValue = (typeof CollisionCode)[keyof typeof CollisionCode];

/** 급속 충돌 힌트는 이동 방향에 따라 다르게 준다 */
export const RAPID_HINT_DESCENDING =
  '급속 이동은 소재 위 안전 높이(R점 등)까지만 하고, 소재 안으로는 G01 절삭 이송으로 들어가세요.';
export const RAPID_HINT_LATERAL = 'XY로 이동하기 전에 Z축을 먼저 소재 위로 올리세요.';
/** 선반: 중심 쪽(−X)으로 들어가는 급속 / 그 밖의 급속 */
export const RAPID_HINT_LATHE_INWARD =
  '급속 이동은 소재 바깥의 안전 위치까지만 하고, 소재 안으로는 G01 절삭 이송으로 들어가세요.';
export const RAPID_HINT_LATHE_LATERAL = 'Z 방향으로 이동하기 전에 X축을 먼저 소재 바깥으로 빼세요.';

const COLLISION_MESSAGES: Record<CollisionCodeValue, MessageDef> = {
  [CollisionCode.RapidIntoStock]: {
    severity: 'error',
    message: '급속 이송(G00) 중 공구가 소재와 충돌했습니다.',
    hint: '{hint}',
  },
  [CollisionCode.ShankContact]: {
    severity: 'error',
    message: '공구 날 길이({flute}mm)보다 깊이 들어가 생크가 소재에 닿았습니다.',
    hint: '날 길이가 긴 공구를 쓰거나 한 번에 깎는 깊이를 줄이세요.',
  },
  [CollisionCode.HolderContact]: {
    severity: 'error',
    message: '공구 홀더가 소재와 충돌했습니다.',
    hint: '공구 길이 보정(G43 H)과 실제 공구 길이를 확인하세요. 공구가 홀더에서 나온 길이보다 깊이 내려갈 수 없습니다.',
  },
  [CollisionCode.SpindleOffCut]: {
    severity: 'error',
    message: '주축이 정지한 상태에서 공구가 소재를 깎았습니다.',
    hint: '절삭 전에 S와 M03(또는 M04)으로 주축을 회전시키세요.',
  },
  [CollisionCode.TravelLimit]: {
    severity: 'error',
    message: '{axis} 방향 이송 한계를 넘었습니다 (기계 좌표 {value}mm, 한계 {limit}mm).',
    hint: '작업 좌표계(G54~G59) 원점, 공구 길이 보정, 이동 지령 값을 확인하세요.',
  },
  [CollisionCode.ChuckContact]: {
    severity: 'error',
    message: '공구가 척과 충돌했습니다.',
    hint: 'Z 방향 이동이 소재 돌출 길이(척 면 Z{face})를 넘지 않는지 확인하세요.',
  },
  [CollisionCode.ToolNotInTable]: {
    severity: 'warning',
    message: '공구 T{tool}이(가) 공구 목록에 없어 모의 가공에서 깎지 않았습니다.',
    hint: '공구 목록에 T{tool}을 등록하거나 공구 번호를 확인하세요.',
  },
};

export function collisionMessage(code: CollisionCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(COLLISION_MESSAGES[code], params);
}
