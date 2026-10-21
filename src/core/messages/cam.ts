/** CAM 작업 안내 (자체 코드 체계) */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

export const CamCode = {
  NoGeometry: 'E-CAM-001',
  ChainGap: 'E-CAM-002',
  ChainBranch: 'E-CAM-003',
  ToolMissing: 'E-CAM-004',
  DepthOverFlute: 'W-CAM-005',
  NoDrillPoints: 'E-CAM-006',
  DrillNotDrillTool: 'W-CAM-007',
  ClosedSideOnOpen: 'W-CAM-008',
  NoOperations: 'W-CAM-009',
} as const;

export type CamCodeValue = (typeof CamCode)[keyof typeof CamCode];

const CAM_MESSAGES: Record<CamCodeValue, MessageDef> = {
  [CamCode.NoGeometry]: {
    severity: 'error',
    message: '{op}: 고른 형상이 없습니다.',
    hint: '스케치에서 형상을 고른 뒤 [선택한 형상 지정] 을 누르세요.',
  },
  [CamCode.ChainGap]: {
    severity: 'error',
    message: '{op}: 형상이 이어지지 않습니다 (끝점이 떨어져 있음).',
    hint: '끝점이 맞닿게 다시 그리거나, 끝점 스냅을 켜고 그리세요.',
  },
  [CamCode.ChainBranch]: {
    severity: 'error',
    message: '{op}: 한 점에서 형상이 세 갈래 이상으로 나뉩니다.',
    hint: '윤곽 하나에 쓸 형상만 고르세요.',
  },
  [CamCode.ToolMissing]: {
    severity: 'error',
    message: '{op}: 공구 T{tool} 이(가) 공구표에 없습니다.',
    hint: '공구 목록에 있는 공구를 고르세요.',
  },
  [CamCode.DepthOverFlute]: {
    severity: 'warning',
    message: '{op}: 깊이 {depth} mm 가 T{tool} 의 날 길이 {flute} mm 보다 깊습니다.',
    hint: '생크가 소재에 닿습니다. 날이 긴 공구를 쓰거나 깊이를 줄이세요.',
  },
  [CamCode.NoDrillPoints]: {
    severity: 'error',
    message: '{op}: 구멍 위치가 없습니다.',
    hint: '스케치에서 원이나 점을 골라 지정하세요 (원의 중심에 구멍을 뚫습니다).',
  },
  [CamCode.DrillNotDrillTool]: {
    severity: 'warning',
    message: '{op}: T{tool} 은(는) 드릴이 아닙니다.',
    hint: '드릴 작업에는 드릴 공구를 고르세요.',
  },
  [CamCode.ClosedSideOnOpen]: {
    severity: 'warning',
    message: '{op}: 열린 형상에는 바깥/안쪽을 정할 수 없어 진행 방향 왼쪽으로 깎습니다.',
    hint: '열린 형상은 [왼쪽]·[오른쪽]·[선 위] 중에서 고르세요.',
  },
  [CamCode.NoOperations]: {
    severity: 'warning',
    message: '켜져 있는 작업이 없습니다.',
    hint: '형상을 고르고 작업을 추가하세요.',
  },
};

export function camMessage(code: CamCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(CAM_MESSAGES[code], params);
}
