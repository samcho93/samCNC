/** 가상 컨트롤러 조작 메시지·알람 (자체 코드 체계, 제조사 알람 번호가 아님) */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

export const ControllerCode = {
  NotHomed: 'E-CTL-001',
  NoProgram: 'E-CTL-002',
  ProgramHasErrors: 'E-CTL-003',
  EmergencyStop: 'E-CTL-004',
  WrongMode: 'W-CTL-005',
  SoftLimit: 'E-CTL-006',
  AlarmActive: 'W-CTL-007',
  MdiEmpty: 'W-CTL-008',
  ProgramStop: 'W-CTL-009',
  DoorOpen: 'W-CTL-010',
  DoorOpenedHold: 'W-CTL-011',
  ChuckUnclamped: 'W-CTL-012',
  ChuckWhileSpinning: 'W-CTL-013',
} as const;

export type ControllerCodeValue = (typeof ControllerCode)[keyof typeof ControllerCode];

const CONTROLLER_MESSAGES: Record<ControllerCodeValue, MessageDef> = {
  [ControllerCode.NotHomed]: {
    severity: 'error',
    message: '원점 복귀가 되지 않은 축이 있습니다 ({axes}).',
    hint: '전원을 켠 뒤에는 REF(원점 복귀) 모드에서 Z축부터 원점 복귀를 하세요.',
  },
  [ControllerCode.NoProgram]: {
    severity: 'error',
    message: '실행할 프로그램이 없습니다.',
    hint: 'NC 에디터에서 프로그램을 작성하세요.',
  },
  [ControllerCode.ProgramHasErrors]: {
    severity: 'error',
    message: '프로그램에 오류가 있어 실행할 수 없습니다: {line}줄 {code} {message}',
    hint: 'NC 에디터에서 오류를 고친 뒤 다시 실행하세요.',
  },
  [ControllerCode.EmergencyStop]: {
    severity: 'error',
    message: '비상 정지 중입니다.',
    hint: '비상 정지 버튼을 해제한 뒤 리셋을 누르세요.',
  },
  [ControllerCode.WrongMode]: {
    severity: 'warning',
    message: '{action}은(는) {modes} 모드에서만 할 수 있습니다.',
  },
  [ControllerCode.SoftLimit]: {
    severity: 'error',
    message: '{axis} 방향 이송 한계에 닿아 멈췄습니다.',
    hint: '리셋한 뒤 반대 방향으로 이동하세요.',
  },
  [ControllerCode.AlarmActive]: {
    severity: 'warning',
    message: '알람 상태입니다.',
    hint: '알람 원인을 확인하고 리셋을 누르세요.',
  },
  [ControllerCode.MdiEmpty]: {
    severity: 'warning',
    message: 'MDI 로 실행할 블록이 없습니다.',
    hint: '예: G91 G00 Z10. 처럼 블록을 입력하고 사이클 스타트를 누르세요.',
  },
  [ControllerCode.DoorOpen]: {
    severity: 'warning',
    message: '문이 열려 있어 {action}을(를) 할 수 없습니다.',
    hint: '문을 닫은 뒤 다시 하세요 (도어 인터록).',
  },
  [ControllerCode.DoorOpenedHold]: {
    severity: 'warning',
    message: '운전 중에 문을 열어 일시 정지했습니다.',
    hint: '문을 닫고 사이클 스타트를 누르면 계속합니다.',
  },
  [ControllerCode.ChuckUnclamped]: {
    severity: 'warning',
    message: '척이 풀려 있어 {action}을(를) 할 수 없습니다.',
    hint: '척 클램프 버튼으로 소재를 물린 뒤 다시 하세요.',
  },
  [ControllerCode.ChuckWhileSpinning]: {
    severity: 'warning',
    message: '주축이 도는 중에는 척을 풀 수 없습니다.',
    hint: '주축을 정지한 뒤 하세요.',
  },
  [ControllerCode.ProgramStop]: {
    severity: 'warning',
    message: '{reason}',
    hint: '사이클 스타트를 누르면 계속합니다.',
  },
};

export function controllerMessage(code: ControllerCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(CONTROLLER_MESSAGES[code], params);
}
