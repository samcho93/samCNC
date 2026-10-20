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
    'NC 프로그램을 작성하고, 문법 검사·공구 경로·모의 가공으로 결과를 확인하는 수업용 도구입니다.',
    '실제 컨트롤러와 다르게 단순화한 부분이 있습니다. 자세한 내용은 저장소의 docs/LIMITATIONS.md 를 참고하세요.',
    '공구 경로는 프로그램한 공구 끝 위치(기계 좌표 − 공구 길이 보정값)로 그립니다.',
    '모의 가공은 공구 목록의 실제 공구 길이로 깎습니다. 보정값이 실제와 다르면 과삭·미삭이 생깁니다.',
    '예상 가공 시간은 가감속을 넣지 않은 단순 계산입니다.',
  ],
  close: '닫기',
  playerRewind: '처음부터',
  playerStart: '시작',
  playerPause: '일시정지',
  playerToEnd: '끝까지',
  playerSpeed: '배속',
  playerQuality: '격자',
  cellSize: (mm: number): string => `${mm}mm`,
  playerSingleBlock: '싱글 블록',
  playerOptionalStop: '옵셔널 스톱 (M01)',
  playerShowPath: '경로 표시',
  playerProgress: '진행',
  playerTime: (t: number, total: number): string => `${formatDuration(t)} / ${formatDuration(total)}`,
  pauseReason: {
    singleBlock: '싱글 블록: 블록 하나를 실행했습니다. 시작을 누르면 다음 블록을 실행합니다.',
    programStop: 'M00 프로그램 정지: 시작을 누르면 계속합니다.',
    optionalStop: 'M01 옵셔널 스톱: 시작을 누르면 계속합니다.',
    end: '프로그램이 끝났습니다.',
    alarm: '충돌 알람으로 멈췄습니다.',
  },
  alarmPause: (where: string, message: string): string =>
    `충돌 알람 · ${where}: ${message} (시작을 누르면 계속 진행합니다)`,
  collisionCount: (n: number): string => (n > 0 ? `충돌 ${n}건` : '충돌 없음'),
  analyzing: '충돌 검사 중…',
  removedVolume: (mm3: number): string => `제거 부피 ${Math.round(mm3).toLocaleString('ko-KR')} mm³`,
  missingTools: (tools: readonly number[]): string =>
    `공구 목록에 없는 공구: ${tools.map((t) => `T${String(t).padStart(2, '0')}`).join(', ')} (깎지 않음)`,
  rapidContacts: (n: number): string => `급속 이동 중 소재 접촉 ${n}건`,
  simTitle: '모의 가공',
  webglUnavailable: '이 PC에서는 3D 화면(WebGL)을 사용할 수 없습니다. 문법 검사는 계속 사용할 수 있습니다.',
} as const;

function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}분 ${s % 60}초` : `${seconds.toFixed(1)}초`;
}
