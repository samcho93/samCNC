/** 사용자에게 보이는 UI 문구. (진단 메시지는 src/core/messages/) */
export const STRINGS = {
  appTitle: '가상 CNC 트레이너',
  appSubtitle: '교육용 CNC 시뮬레이터 · 범용 CNC 컨트롤러 (Fanuc 0i 계열 호환 문법)',
  safetyNotice:
    '이 도구는 교육용이며, 실제 기계에 그대로 사용할 NC 프로그램의 최종 검증 도구가 아닙니다.',
  parseSummary: (blocks: number, errors: number, warnings: number): string =>
    `블록 ${blocks}개 · 오류 ${errors}개 · 경고 ${warnings}개`,
  interpSummary: (moves: number, seconds: number): string =>
    `이동 ${moves}개 · 예상 시간 ${formatDuration(seconds)} (가감속 미포함)`,

  editorTitle: 'NC 프로그램',
  diagnosticsTitle: '검사 결과',
  noDiagnostics: '오류나 경고가 없습니다.',
  diagnosticLine: (line: number, blockNumber: number | undefined): string =>
    blockNumber === undefined ? `${line}줄` : `${line}줄 (N${blockNumber})`,
  severity: { error: '오류', warning: '경고', info: '정보' },

  viewTitle: '공구 경로',
  viewIso: '등각',
  viewTop: '위',
  viewFront: '앞',
  viewRight: '오른쪽',
  viewFit: '맞춤',
  legendRapid: '급속 이동 (G00)',
  legendCut: '절삭 이동 (G01·G02·G03)',
  legendHighlight: '선택한 블록',
  pathHint: '경로를 클릭하면 해당 블록으로 이동합니다. 드래그: 회전 · 휠: 확대 · 오른쪽 드래그: 이동',
  selectedBlock: (line: number, text: string): string => `${line}줄: ${text}`,
  noSelection: '블록을 선택하세요.',

  infoButton: '정보',
  infoTitle: '이 프로그램에 대하여',
  infoBody: [
    'NC 프로그램을 작성하고, 문법 검사와 공구 경로로 결과를 확인하는 수업용 도구입니다.',
    '실제 컨트롤러와 다르게 단순화한 부분이 있습니다. 자세한 내용은 저장소의 docs/LIMITATIONS.md 를 참고하세요.',
    '공구 경로는 프로그램한 공구 끝 위치(기계 좌표 − 공구 길이 보정값)로 그립니다.',
  ],
  close: '닫기',
  webglUnavailable: '이 PC에서는 3D 화면(WebGL)을 사용할 수 없습니다. 문법 검사는 계속 사용할 수 있습니다.',
} as const;

function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}분 ${s % 60}초` : `${seconds.toFixed(1)}초`;
}
