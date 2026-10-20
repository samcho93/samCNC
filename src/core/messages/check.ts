/** 문법 검사(check) 단계 진단 메시지 */

import { resolveMessage, type MessageDef, type MessageParams } from './common';

/**
 * 문법 검사 코드. 번호대: 1xx 코드·주소, 2xx 소수점, 3xx 원호, 4xx 고정 사이클, 5xx 이송·보정·프로그램.
 * 접두어 E- 는 오류, W- 는 경고.
 */
export const CheckCode = {
  UnsupportedGCode: 'E-CHK-101',
  UnsupportedMCode: 'E-CHK-102',
  UnsupportedAddress: 'E-CHK-103',
  SameGroupConflict: 'W-CHK-104',
  MultipleMCodes: 'W-CHK-105',

  MissingDecimalPoint: 'W-CHK-201',

  ArcCenterMissing: 'E-CHK-301',
  ArcBothRAndCenter: 'W-CHK-302',
  ArcCenterWrongPlane: 'W-CHK-303',
  ArcRadiusTooSmall: 'E-CHK-304',
  ArcRadiusMismatch: 'E-CHK-305',
  ArcFullCircleWithR: 'W-CHK-306',
  ArcRadiusZero: 'E-CHK-307',

  CycleDepthMissing: 'E-CHK-401',
  CycleRPointMissing: 'E-CHK-402',
  CyclePeckMissing: 'E-CHK-403',
  CycleDwellMissing: 'W-CHK-404',
  TapSpindleNotCw: 'W-CHK-405',
  CycleRBelowBottom: 'E-CHK-406',

  FeedMissing: 'E-CHK-501',
  DwellTimeMissing: 'E-CHK-502',
  LengthOffsetMissing: 'W-CHK-503',
  RadiusOffsetMissing: 'W-CHK-504',
  SubprogramNumberMissing: 'E-CHK-505',
  ProgramEndMissing: 'W-CHK-506',
  SpindleStoppedCutting: 'W-CHK-507',

  // 6xx: 선반
  LathePlannedCode: 'E-CHK-601',
  LatheUnsupportedAddress: 'E-CHK-602',
  LatheAbsIncSameAxis: 'E-CHK-603',
  LatheCssWithoutLimit: 'W-CHK-604',
  LatheNoToolSelected: 'W-CHK-605',
  LatheToolWithoutOffset: 'W-CHK-606',
  LatheWrongPlane: 'E-CHK-607',
  CycleShapeRangeMissing: 'E-CHK-608',
  CycleRoughDepthMissing: 'E-CHK-609',
  CycleShapeBlockMissing: 'E-CHK-610',
  CycleShapeFirstMotion: 'E-CHK-611',
  CycleValueMissing: 'E-CHK-612',
  ThreadWithCss: 'W-CHK-613',
  ThreadHeightOdd: 'W-CHK-614',
  PatternCountMissing: 'E-CHK-615',
} as const;

export type CheckCodeValue = (typeof CheckCode)[keyof typeof CheckCode];

const CHECK_MESSAGES: Record<CheckCodeValue, MessageDef> = {
  [CheckCode.LathePlannedCode]: {
    severity: 'error',
    message: '{code}는 선반 문법이지만 이 시뮬레이터에서는 아직 실행하지 않습니다 (다음 단계에서 지원 예정).',
    hint: '지금은 G00·G01·G02·G03 으로 형상을 직접 프로그래밍하세요.',
  },
  [CheckCode.LatheUnsupportedAddress]: {
    severity: 'error',
    message: "주소 '{letter}'는 2축 선반 모드에서 쓰지 않습니다.",
    hint: '선반은 X(직경)·Z 와 증분 U(직경)·W 를 씁니다.',
  },
  [CheckCode.LatheAbsIncSameAxis]: {
    severity: 'error',
    message: '한 블록에 {abs}(절대)와 {inc}(증분)를 함께 쓸 수 없습니다.',
    hint: '같은 축은 절대 {abs} 또는 증분 {inc} 중 하나만 쓰세요.',
  },
  [CheckCode.LatheCssWithoutLimit]: {
    severity: 'warning',
    message: 'G96(주속 일정 제어) 전에 G50 S 로 최고 회전수를 제한하지 않았습니다.',
    hint: '공구가 중심(X0)에 가까워지면 회전수가 급격히 올라갑니다. 예: G50 S2000 을 먼저 쓰세요.',
  },
  [CheckCode.LatheNoToolSelected]: {
    severity: 'warning',
    message: '공구(T)를 선택하지 않고 절삭 이송({code})을 합니다.',
    hint: '절삭 전에 T0101 처럼 공구 번호와 보정 번호를 지령하세요.',
  },
  [CheckCode.LatheToolWithoutOffset]: {
    severity: 'warning',
    message: 'T{raw}: 보정 번호 없이 공구를 선택했습니다. 공구 보정이 적용되지 않습니다.',
    hint: '공구 2자리 + 보정 2자리로 쓰세요. 예: T0101',
  },
  [CheckCode.CycleShapeRangeMissing]: {
    severity: 'error',
    message: '{code}에 형상 시작 P 와 형상 끝 Q 가 모두 필요합니다.',
    hint: '예: {code} P10 Q50 — N10 부터 N50 까지가 가공 형상입니다.',
  },
  [CheckCode.CycleRoughDepthMissing]: {
    severity: 'error',
    message: '{code} 1회 절입량이 없습니다.',
    hint: '두 줄 형식: 앞 블록에 {firstBlock} ({letter} = 절입량). 한 줄 형식: D2000 (소수점 없이 0.001mm 단위).',
  },
  [CheckCode.CycleShapeBlockMissing]: {
    severity: 'error',
    message: '{code} {letter}{n}: 형상 블록 N{n} 이 프로그램에 없습니다.',
    hint: '{letter} 에 쓴 번호와 같은 N 번호를 형상 블록 앞에 붙이세요.',
  },
  [CheckCode.CycleValueMissing]: {
    severity: 'error',
    message: '{code}에 {what}이(가) 없습니다.',
    hint: '{example}',
  },
  [CheckCode.PatternCountMissing]: {
    severity: 'error',
    message: 'G73 반복 횟수가 없습니다.',
    hint: '두 줄 형식: 앞 블록에 G73 U16. W0. R8 (U·W = 첫 회 도피량, R = 횟수, 소수점 없이). 한 줄 형식: D8.',
  },
  [CheckCode.ThreadWithCss]: {
    severity: 'warning',
    message: 'G96(주속 일정 제어) 상태에서 나사를 깎습니다. 지름에 따라 회전수가 바뀌면 나사가 망가질 수 있습니다.',
    hint: '나사 가공 전에 G97 S800 처럼 회전수를 고정하세요.',
  },
  [CheckCode.ThreadHeightOdd]: {
    severity: 'warning',
    message: '나사산 높이 {height}mm 가 리드 {lead}mm 의 60° 미터 나사 기준(약 {expected}mm)과 많이 다릅니다.',
    hint: '미터 나사의 나사산 높이(반경)는 약 0.6134 × 피치입니다. 단위(소수점 없이 0.001mm)도 확인하세요.',
  },
  [CheckCode.CycleShapeFirstMotion]: {
    severity: 'error',
    message: '형상 첫 블록 N{n} 에 G00 또는 G01 이 없습니다.',
    hint: '형상 첫 블록은 G00 또는 G01 로 시작하세요. 예: N10 G00 X20.',
  },
  [CheckCode.LatheWrongPlane]: {
    severity: 'error',
    message: '선반(2축)은 G18(ZX) 평면만 씁니다. {code}는 쓸 수 없습니다.',
  },
  [CheckCode.UnsupportedGCode]: {
    severity: 'error',
    message: '{code}는 이 시뮬레이터에서 지원하지 않는 G 코드입니다.',
    hint: '지원 코드 목록을 확인하세요. 오타라면 코드를 고치세요.',
  },
  [CheckCode.UnsupportedMCode]: {
    severity: 'error',
    message: '{code}는 이 시뮬레이터에서 지원하지 않는 M 코드입니다.',
    hint: '지원 코드 목록을 확인하세요. 오타라면 코드를 고치세요.',
  },
  [CheckCode.UnsupportedAddress]: {
    severity: 'error',
    message: "주소 '{letter}'는 3축 머시닝센터 모드에서 쓰지 않습니다.",
    hint: '사용하는 주소: X Y Z I J K R F S T H D P Q L',
  },
  [CheckCode.SameGroupConflict]: {
    severity: 'warning',
    message: '{first}와 {second}는 같은 그룹 코드라 함께 쓰면 뒤에 쓴 {second}만 적용됩니다.',
    hint: '같은 그룹의 G 코드는 한 블록에 하나만 쓰세요.',
  },
  [CheckCode.MultipleMCodes]: {
    severity: 'warning',
    message: '한 블록에 M 코드가 여러 개 있습니다.',
    hint: '기본 설정의 컨트롤러는 한 블록에 M 코드 하나만 받습니다. 블록을 나누세요.',
  },
  [CheckCode.MissingDecimalPoint]: {
    severity: 'warning',
    message: '{letter}{raw}: 소수점이 없어 {interpreted}(으)로 해석됩니다.',
    hint: '{intended}을(를) 의도했다면 {letter}{raw}. 처럼 소수점을 붙이세요.',
  },
  [CheckCode.ArcCenterMissing]: {
    severity: 'error',
    message: '원호 보간({code})에 반경 R 또는 중심 {centers}가 없습니다.',
    hint: '{plane} 평면에서는 R 또는 {centers}로 원호 중심을 지정하세요.',
  },
  [CheckCode.ArcBothRAndCenter]: {
    severity: 'warning',
    message: '원호에 R과 중심 {centers}를 함께 썼습니다. R이 우선 적용되고 중심 값은 무시됩니다.',
    hint: 'R 또는 중심 지정 중 한 가지만 쓰세요.',
  },
  [CheckCode.ArcCenterWrongPlane]: {
    severity: 'warning',
    message: "{plane} 평면 원호에서 '{letter}'는 쓰이지 않아 무시됩니다.",
    hint: '{plane} 평면의 원호 중심은 {centers}로 지정합니다. 평면 선택(G17/G18/G19)을 확인하세요.',
  },
  [CheckCode.ArcRadiusTooSmall]: {
    severity: 'error',
    message: '반경 R{radius}가 너무 작아 시작점과 끝점(거리 {chord}mm)을 잇는 원호를 만들 수 없습니다.',
    hint: 'R은 시작점-끝점 거리의 절반({half}mm) 이상이어야 합니다.',
  },
  [CheckCode.ArcRadiusMismatch]: {
    severity: 'error',
    message: '원호 시작점의 반경({startRadius}mm)과 끝점의 반경({endRadius}mm)이 다릅니다.',
    hint: '중심 {centers}는 시작점 기준의 증분 값입니다. 끝점 좌표나 중심 값을 다시 계산하세요.',
  },
  [CheckCode.ArcFullCircleWithR]: {
    severity: 'warning',
    message: '시작점과 끝점이 같아 R 지정으로는 원을 그리지 않습니다 (이동 없음).',
    hint: '완전한 원은 R 대신 중심 {centers}로 지정하세요.',
  },
  [CheckCode.ArcRadiusZero]: {
    severity: 'error',
    message: '원호의 반경이 0입니다.',
    hint: 'R 값이나 중심 {centers} 값을 확인하세요.',
  },
  [CheckCode.CycleDepthMissing]: {
    severity: 'error',
    message: '고정 사이클 {code}에 구멍 깊이 Z가 없습니다.',
    hint: '사이클을 시작하는 블록에 Z(구멍 바닥 위치)를 쓰세요.',
  },
  [CheckCode.CycleRPointMissing]: {
    severity: 'error',
    message: '고정 사이클 {code}에 R점(절삭 시작 높이)이 없습니다.',
    hint: '사이클을 시작하는 블록에 R을 쓰세요. 예: R2.',
  },
  [CheckCode.CyclePeckMissing]: {
    severity: 'error',
    message: '고정 사이클 {code}에 1회 절입량 Q가 없거나 0 이하입니다.',
    hint: '펙 드릴링은 Q에 양수 절입량을 쓰세요. 예: Q2.',
  },
  [CheckCode.CycleDwellMissing]: {
    severity: 'warning',
    message: '{code}에 구멍 바닥 정지 시간 P가 없어 정지 없이 동작합니다.',
    hint: '정지 시간은 P에 밀리초 단위 정수로 씁니다. 예: P500 (0.5초)',
  },
  [CheckCode.TapSpindleNotCw]: {
    severity: 'warning',
    message: '탭 사이클 G84 전에 주축 정회전(M03)이 지정되지 않았습니다.',
    hint: '오른나사 탭은 M03으로 주축을 정회전시킨 뒤 G84를 쓰세요.',
  },
  [CheckCode.CycleRBelowBottom]: {
    severity: 'error',
    message: 'R점(Z{r})이 구멍 바닥(Z{z})보다 낮습니다.',
    hint: 'R점은 소재 위쪽, 구멍 바닥보다 높은 위치여야 합니다.',
  },
  [CheckCode.FeedMissing]: {
    severity: 'error',
    message: '절삭 이송({code}) 전에 이송속도 F가 지정되지 않았습니다.',
    hint: '처음 절삭하는 블록이나 그 앞에 F를 쓰세요. 예: G01 Z-5. F100',
  },
  [CheckCode.DwellTimeMissing]: {
    severity: 'error',
    message: 'G04(일시 정지)에 정지 시간이 없습니다.',
    hint: 'G04 P1000 (1초) 또는 G04 X1. (1초) 처럼 쓰세요.',
  },
  [CheckCode.LengthOffsetMissing]: {
    severity: 'warning',
    message: 'G43(공구 길이 보정)에 보정 번호 H가 없어 보정량 0으로 동작합니다.',
    hint: '공구 번호에 맞는 H를 함께 쓰세요. 예: G43 Z50. H01',
  },
  [CheckCode.RadiusOffsetMissing]: {
    severity: 'warning',
    message: '{code}(공구 반경 보정)에 보정 번호 D가 없습니다.',
    hint: '예: G41 D01 처럼 보정 번호를 함께 쓰세요.',
  },
  [CheckCode.SubprogramNumberMissing]: {
    severity: 'error',
    message: 'M98(서브프로그램 호출)에 호출할 프로그램 번호 P가 없습니다.',
    hint: '예: M98 P1001',
  },
  [CheckCode.ProgramEndMissing]: {
    severity: 'warning',
    message: '프로그램 끝(M02 또는 M30)이 없습니다.',
    hint: '프로그램 마지막 블록에 M30을 쓰세요.',
  },
  [CheckCode.SpindleStoppedCutting]: {
    severity: 'warning',
    message: '주축이 정지한 상태에서 절삭 이송({code})을 합니다.',
    hint: '절삭 전에 S와 M03(또는 M04)으로 주축을 회전시키세요.',
  },
};

export function checkMessage(code: CheckCodeValue, params: MessageParams = {}): MessageDef {
  return resolveMessage(CHECK_MESSAGES[code], params);
}
