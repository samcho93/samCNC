/** 3D 뷰 색상 (자체 디자인) */
export const THEME = {
  background: 0x1b1f24,
  grid: 0x2c333b,
  gridMajor: 0x46505b,
  /** 급속 이동 (점선) */
  rapid: 0xe0a33a,
  /** 절삭 이동 (실선) */
  cut: 0x52b7e8,
  /** 선택한 블록 */
  highlight: 0xff4f6d,
  /** 소재 원래 면 / 깎인 면 / 옆면 */
  stock: 0xb8c0c8,
  stockCut: 0x8fc1e3,
  stockSide: 0x8e979f,
  /** 공구 날부 / 생크 / 홀더 */
  toolFlute: 0xe8c45a,
  toolShank: 0xc9ced3,
  holder: 0x5b636b,
  /** 선반 척 */
  chuck: 0x6f7780,
  chuckJaw: 0x9aa3ab,
  /** 충돌 위치 표시 */
  collision: 0xff2a2a,
} as const;
