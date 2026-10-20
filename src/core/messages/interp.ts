/** 인터프리터(실행) 단계 진단 메시지 */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

/** 인터프리터 코드. 접두어 E- 는 오류, W- 는 경고. */
export const InterpCode = {
  SubprogramNotFound: 'E-INT-001',
  SubprogramNestingTooDeep: 'E-INT-002',
  ReturnInMainProgram: 'W-INT-003',
  ReturnSequenceNotFound: 'E-INT-004',
  ProgramEndNotReached: 'W-INT-005',
  ExecutionLimit: 'E-INT-006',
  PlaneNotSupported: 'E-INT-007',
  ArcWithUnequalScaling: 'E-INT-008',
  PolarArcNeedsR: 'E-INT-009',
  CompOnArcBlock: 'E-INT-010',
  CompInterference: 'E-INT-011',
  CycleInCompMode: 'E-INT-012',
  OffsetNumberUndefined: 'W-INT-013',
  ToolChangeWithoutT: 'W-INT-014',
  ReferenceReturnInComp: 'W-INT-015',
  SetPositionWithTransform: 'E-INT-016',
  CycleBlockNotFound: 'E-INT-017',
  CycleTypeIINotSupported: 'E-INT-018',
  CycleNotMonotone: 'E-INT-019',
  CycleInnerNotSupported: 'E-INT-020',
  CycleShapeEmpty: 'E-INT-021',
  CycleDepthMissing: 'E-INT-022',
  ThreadGrooveInner: 'E-INT-023',
  ThreadValueMissing: 'E-INT-024',
  PatternCountMissing: 'E-INT-025',
} as const;

export type InterpCodeValue = (typeof InterpCode)[keyof typeof InterpCode];

const INTERP_MESSAGES: Record<InterpCodeValue, MessageDef> = {
  [InterpCode.SubprogramNotFound]: {
    severity: 'error',
    message: '호출한 서브프로그램 O{program}을(를) 찾을 수 없습니다.',
    hint: '같은 파일 안에 O{program} 프로그램을 만들고 M99로 끝내세요.',
  },
  [InterpCode.SubprogramNestingTooDeep]: {
    severity: 'error',
    message: '서브프로그램 호출이 {max}단계를 넘었습니다.',
    hint: '서브프로그램 안에서 다시 호출하는 단계를 줄이세요. 자기 자신을 호출하고 있지 않은지 확인하세요.',
  },
  [InterpCode.ReturnInMainProgram]: {
    severity: 'warning',
    message: '메인 프로그램의 M99는 처음부터 끝없이 반복합니다. 시뮬레이터는 여기서 실행을 멈춥니다.',
    hint: '메인 프로그램은 M30으로 끝내세요.',
  },
  [InterpCode.ReturnSequenceNotFound]: {
    severity: 'error',
    message: 'M99 P{sequence}: 돌아갈 블록 N{sequence}을(를) 호출한 프로그램에서 찾을 수 없습니다.',
  },
  [InterpCode.ProgramEndNotReached]: {
    severity: 'warning',
    message: 'M30(또는 M02) 없이 프로그램이 끝났습니다.',
    hint: '메인 프로그램 마지막에 M30을 쓰세요.',
  },
  [InterpCode.ExecutionLimit]: {
    severity: 'error',
    message: '실행 블록 수가 {max}개를 넘어 실행을 멈췄습니다. 끝없이 반복되는 부분이 있는지 확인하세요.',
  },
  [InterpCode.PlaneNotSupported]: {
    severity: 'error',
    message: '{feature}은(는) 이 시뮬레이터에서 G17(XY) 평면만 지원합니다.',
    hint: '{feature} 전에 G17을 지정하세요.',
  },
  [InterpCode.ArcWithUnequalScaling]: {
    severity: 'error',
    message: '축마다 배율이 다른 스케일링(G51) 중에는 원호를 그릴 수 없습니다.',
    hint: '원호를 가공할 때는 모든 축에 같은 배율(P)을 쓰세요.',
  },
  [InterpCode.PolarArcNeedsR]: {
    severity: 'error',
    message: '극좌표(G16) 모드의 원호는 반경 R로만 지정할 수 있습니다.',
    hint: 'I, J, K 대신 R을 쓰세요.',
  },
  [InterpCode.CompOnArcBlock]: {
    severity: 'error',
    message: '공구 반경 보정의 시작/취소({code})는 원호 블록에서 할 수 없습니다.',
    hint: '{code}는 G00 또는 G01 직선 이동 블록에 쓰세요.',
  },
  [InterpCode.CompInterference]: {
    severity: 'error',
    message: '공구 반경({radius}mm)이 안쪽 원호나 모서리보다 커서 과삭(파고듦)이 생깁니다.',
    hint: '더 작은 공구를 쓰거나 형상의 반경을 공구 반경보다 크게 하세요.',
  },
  [InterpCode.CycleInCompMode]: {
    severity: 'error',
    message: '공구 반경 보정(G41/G42) 중에는 고정 사이클을 쓸 수 없습니다.',
    hint: '고정 사이클 전에 G40으로 반경 보정을 취소하세요.',
  },
  [InterpCode.OffsetNumberUndefined]: {
    severity: 'warning',
    message: '보정 번호 {letter}{number}에 값이 등록되어 있지 않아 0으로 계산합니다.',
    hint: '공구 보정 화면에서 {letter}{number} 값을 입력하세요.',
  },
  [InterpCode.ToolChangeWithoutT]: {
    severity: 'warning',
    message: 'M06(공구 교환) 전에 공구 번호 T가 지정되지 않았습니다.',
    hint: '예: T01 M06',
  },
  [InterpCode.ReferenceReturnInComp]: {
    severity: 'warning',
    message: '공구 반경 보정 중에 G28 원점 복귀를 합니다. 중간점 이동에 보정이 적용되지 않습니다.',
    hint: 'G28 전에 G40으로 반경 보정을 취소하세요.',
  },
  [InterpCode.CycleBlockNotFound]: {
    severity: 'error',
    message: '{code}: 형상 블록 N{n} 을(를) 찾을 수 없습니다.',
    hint: 'P(형상 시작)·Q(형상 끝)에 쓴 번호와 같은 N 번호 블록이 프로그램에 있어야 합니다.',
  },
  [InterpCode.CycleTypeIINotSupported]: {
    severity: 'error',
    message: '{code} 형상 첫 블록(N{n})에 {axis} 이동이 있어 Type II(오목 형상)가 됩니다. 이 시뮬레이터는 Type I 만 지원합니다.',
    hint: '형상 첫 블록은 {only} 만 지령하세요. 예: {example}',
  },
  [InterpCode.CycleNotMonotone]: {
    severity: 'error',
    message: '{code} 형상(N{ns}~N{nf})이 한 방향으로만 이어지지 않습니다. Type I 은 오목한 부분을 깎을 수 없습니다.',
    hint: '{shape} 오목한 부분은 별도로 가공하세요.',
  },
  [InterpCode.CycleInnerNotSupported]: {
    severity: 'error',
    message: '{code} 시작점이 형상보다 안쪽입니다. 내경 황삭은 보링 공구가 필요해 아직 지원하지 않습니다.',
    hint: '{inner}',
  },
  [InterpCode.CycleShapeEmpty]: {
    severity: 'error',
    message: '{code} 형상(N{ns}~N{nf})에 이동이 없습니다.',
  },
  [InterpCode.ThreadGrooveInner]: {
    severity: 'error',
    message: '{code}: 시작점이 가공 위치보다 안쪽(내경 가공)입니다. 내경 나사·홈은 아직 지원하지 않습니다.',
    hint: '외경 가공은 시작점 X 를 나사산·소재 지름보다 크게 하세요.',
  },
  [InterpCode.PatternCountMissing]: {
    severity: 'error',
    message: 'G73 반복 횟수가 없어(또는 1 보다 작아) 실행하지 않습니다.',
    hint: '두 줄 형식이면 앞 블록에 G73 U(X 도피량) W(Z 도피량) R(횟수), 한 줄 형식이면 D(횟수)를 쓰세요. 예: G73 U16. W0. R8',
  },
  [InterpCode.ThreadValueMissing]: {
    severity: 'error',
    message: '{code}: {what}이(가) 없어 실행하지 않습니다.',
    hint: '{code} 블록의 값을 확인하세요.',
  },
  [InterpCode.CycleDepthMissing]: {
    severity: 'error',
    message: '{code} 1회 절입량이 없습니다.',
    hint: '두 줄 형식이면 앞 블록에 {firstBlock}, 한 줄 형식이면 D 를 쓰세요.',
  },
  [InterpCode.SetPositionWithTransform]: {
    severity: 'error',
    message: '좌표 회전(G68)이나 스케일링(G51) 중에는 G92 좌표계 설정을 할 수 없습니다.',
    hint: 'G69, G50으로 취소한 뒤 G92를 쓰세요.',
  },
};

export function interpMessage(code: InterpCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(INTERP_MESSAGES[code], params);
}
