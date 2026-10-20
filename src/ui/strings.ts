/** 사용자에게 보이는 UI 문구. (진단 메시지는 src/core/messages.ts) */
export const STRINGS = {
  appTitle: '가상 CNC 트레이너',
  appSubtitle: '교육용 CNC 시뮬레이터 · 범용 CNC 컨트롤러 (Fanuc 0i 계열 호환 문법)',
  safetyNotice:
    '이 도구는 교육용이며, 실제 기계에 그대로 사용할 NC 프로그램의 최종 검증 도구가 아닙니다.',
  parseSummary: (blocks: number, errors: number, warnings: number): string =>
    `블록 ${blocks}개 · 오류 ${errors}개 · 경고 ${warnings}개`,
  interpSummary: (moves: number, seconds: number): string =>
    `이동 ${moves}개 · 예상 시간 ${seconds.toFixed(1)}초 (가감속 미포함)`,
} as const;
