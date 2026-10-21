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
  NeedClosed: 'E-CAM-010',
  ToolTooBig: 'E-CAM-011',
  StepoverLarge: 'W-CAM-012',
  NotChamferTool: 'E-CAM-013',
  ChamferTooWide: 'E-CAM-014',
  NoFaceArea: 'E-CAM-015',
  MillWithDrill: 'W-CAM-016',
  LatheProfileClosed: 'E-CAM-017',
  BelowAxis: 'E-CAM-018',
  GrooveNarrow: 'E-CAM-019',
  WrongLatheTool: 'W-CAM-020',
  NothingToFace: 'W-CAM-021',
  ThreadZOrder: 'E-CAM-022',
  NoModel: 'E-CAM-023',
  FinishNotBall: 'W-CAM-024',
  ModelOutsideStock: 'W-CAM-025',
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
  [CamCode.NeedClosed]: {
    severity: 'error',
    message: '{op}: 닫힌 형상이 필요합니다.',
    hint: '포켓·모따기에는 시작점과 끝점이 만나는 형상(사각형·원·닫힌 선)을 고르세요.',
  },
  [CamCode.ToolTooBig]: {
    severity: 'error',
    message: '{op}: T{tool} (Ø{diameter}) 이(가) 들어갈 자리가 없습니다.',
    hint: '더 작은 공구를 고르거나 벽 여유를 줄이세요.',
  },
  [CamCode.StepoverLarge]: {
    severity: 'warning',
    message: '{op}: 옆 간격 {pct}% 는 공구 지름보다 커서 깎이지 않는 곳이 생깁니다. 90% 로 줄였습니다.',
    hint: '황삭은 보통 공구 지름의 40~60% 를 씁니다.',
  },
  [CamCode.NotChamferTool]: {
    severity: 'error',
    message: '{op}: T{tool} 은(는) 모따기 공구가 아닙니다.',
    hint: '공구 목록에서 모따기 공구를 고르세요.',
  },
  [CamCode.ChamferTooWide]: {
    severity: 'error',
    message: '{op}: 모따기 C{width} 는 T{tool} 로 깎을 수 있는 폭(최대 C{max})보다 큽니다.',
    hint: '모따기 폭이나 공구 끝 여유를 줄이거나 큰 모따기 공구를 쓰세요.',
  },
  [CamCode.NoFaceArea]: {
    severity: 'error',
    message: '{op}: 면삭할 영역이 없습니다.',
    hint: '닫힌 형상을 고르거나, 형상을 고르지 않으면 소재 윗면 전체를 깎습니다.',
  },
  [CamCode.MillWithDrill]: {
    severity: 'warning',
    message: '{op}: T{tool} 은(는) 드릴입니다. 드릴로 옆으로 깎을 수 없습니다.',
    hint: '엔드밀을 고르세요.',
  },
  [CamCode.LatheProfileClosed]: {
    severity: 'error',
    message: '{op}: 선반 형상은 열린 형상(반단면 윤곽)이어야 합니다.',
    hint: '중심선 위쪽 반만, 끝면 쪽에서 척 쪽으로 이어지는 선·원호로 그리세요.',
  },
  [CamCode.BelowAxis]: {
    severity: 'error',
    message: '{op}: 형상이 주축 중심선(반경 0) 아래로 내려갑니다.',
    hint: '스케치의 세로축은 반경입니다. 0 이상으로 그리세요.',
  },
  [CamCode.GrooveNarrow]: {
    severity: 'error',
    message: '{op}: 홈 폭 {width} mm 가 T{tool} 의 날 폭 {toolWidth} mm 보다 좁습니다.',
    hint: '홈 폭을 늘리거나 폭이 좁은 홈 바이트를 쓰세요.',
  },
  [CamCode.WrongLatheTool]: {
    severity: 'warning',
    message: '{op}: T{tool} ({kind}) 은(는) 이 작업에 맞지 않는 공구입니다.',
    hint: '{need} 공구를 고르세요.',
  },
  [CamCode.NothingToFace]: {
    severity: 'warning',
    message: '{op}: 깎을 끝면 여유가 없습니다 (소재 끝 Z{top} ≤ 마무리 Z{finish}).',
    hint: '소재 설정의 끝면 여유를 확인하세요.',
  },
  [CamCode.ThreadZOrder]: {
    severity: 'error',
    message: '{op}: 나사 시작 Z 가 끝 Z 보다 오른쪽(+)에 있어야 합니다.',
    hint: '시작 Z 는 소재 끝면 밖(예: Z5.), 끝 Z 는 나사가 끝나는 곳으로 정하세요.',
  },
  [CamCode.NoModel]: {
    severity: 'error',
    message: '{op}: 3D 모델이 없습니다.',
    hint: '[STL 가져오기] 로 모델을 불러오거나 [예제 모델] 을 쓰세요.',
  },
  [CamCode.FinishNotBall]: {
    severity: 'warning',
    message: '{op}: T{tool} 은(는) 볼·코너 R 엔드밀이 아닙니다. 곡면에 줄 자국(계단)이 크게 남습니다.',
    hint: '곡면 정삭에는 볼 엔드밀을 쓰세요.',
  },
  [CamCode.ModelOutsideStock]: {
    severity: 'warning',
    message: '{op}: 3D 모델이 소재 밖으로 나갑니다.',
    hint: '모델 배율·위치를 바꿔 소재 안에 들어오게 하세요. 소재 밖 부분은 깎이지 않습니다.',
  },
};

export function camMessage(code: CamCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(CAM_MESSAGES[code], params);
}
