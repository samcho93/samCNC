/**
 * 소재 표 (교육용 일반값): 표시 색과 초경 공구 기준 절삭 조건 범위.
 * 값은 여러 공구 회사 자료에 공통으로 나오는 대략적인 범위를 수업용으로 단순화한 것이며,
 * 특정 회사 카탈로그 값을 옮긴 것이 아니다. 실제 가공 조건은 공구·기계·고정 방법에 따라 다르다.
 *
 * - 엔드밀: 절삭 속도 Vc [m/min], 날당 이송 fz [mm/날]
 * - 드릴: Vc, 회전당 이송 f = 지름 × 비율 [mm/rev]
 * - 외경 선삭·홈 가공: Vc, 회전당 이송 f [mm/rev]
 */

export type MaterialKey = 'AL6061' | 'S45C' | 'SUS304' | 'FC250' | 'C3604' | 'POM';

export type Range = readonly [min: number, max: number];

export interface CuttingRange {
  vc: Range;
  feed: Range;
}

export interface MaterialDef {
  key: MaterialKey;
  /** 화면 이름 (한국어) */
  name: string;
  /** 소재 겉면 색 / 깎인 면 색 */
  color: number;
  cutColor: number;
  endmill: CuttingRange;
  /** feed = 지름에 대한 회전당 이송 비율 */
  drill: CuttingRange;
  turn: CuttingRange;
  groove: CuttingRange;
}

export const MATERIALS: Record<MaterialKey, MaterialDef> = {
  AL6061: {
    key: 'AL6061',
    name: '알루미늄 (AL6061)',
    // 아주 밝으면 조명에 하얗게 떠서 깎인 모양이 안 보인다: 한 단계 어둡게
    color: 0xaab2b9,
    cutColor: 0xb6bec6,
    endmill: { vc: [150, 600], feed: [0.03, 0.15] },
    drill: { vc: [50, 150], feed: [0.01, 0.04] },
    turn: { vc: [200, 800], feed: [0.05, 0.4] },
    groove: { vc: [150, 500], feed: [0.03, 0.15] },
  },
  S45C: {
    key: 'S45C',
    name: '기계구조용 탄소강 (S45C)',
    color: 0x8f969c,
    cutColor: 0xc7cdd2,
    endmill: { vc: [60, 200], feed: [0.02, 0.1] },
    drill: { vc: [20, 80], feed: [0.01, 0.04] },
    turn: { vc: [100, 300], feed: [0.05, 0.4] },
    groove: { vc: [80, 200], feed: [0.03, 0.12] },
  },
  SUS304: {
    key: 'SUS304',
    name: '스테인리스강 (SUS304)',
    color: 0xb8bfc6,
    cutColor: 0xdfe6ec,
    endmill: { vc: [40, 120], feed: [0.02, 0.08] },
    drill: { vc: [10, 40], feed: [0.01, 0.03] },
    turn: { vc: [80, 200], feed: [0.05, 0.3] },
    groove: { vc: [60, 150], feed: [0.02, 0.1] },
  },
  FC250: {
    key: 'FC250',
    name: '회주철 (FC250)',
    color: 0x5f6468,
    cutColor: 0x9aa0a4,
    endmill: { vc: [70, 200], feed: [0.03, 0.12] },
    drill: { vc: [25, 80], feed: [0.01, 0.04] },
    turn: { vc: [100, 300], feed: [0.05, 0.4] },
    groove: { vc: [80, 200], feed: [0.03, 0.12] },
  },
  C3604: {
    key: 'C3604',
    name: '쾌삭 황동 (C3604)',
    color: 0xc9a54a,
    cutColor: 0xf0d27a,
    endmill: { vc: [100, 400], feed: [0.03, 0.15] },
    drill: { vc: [40, 120], feed: [0.01, 0.04] },
    turn: { vc: [150, 500], feed: [0.05, 0.35] },
    groove: { vc: [120, 400], feed: [0.03, 0.15] },
  },
  POM: {
    key: 'POM',
    name: '엔지니어링 플라스틱 (POM)',
    color: 0xeeeadc,
    cutColor: 0xfbf9f1,
    endmill: { vc: [100, 500], feed: [0.05, 0.25] },
    drill: { vc: [40, 150], feed: [0.02, 0.06] },
    turn: { vc: [100, 500], feed: [0.05, 0.3] },
    groove: { vc: [100, 400], feed: [0.03, 0.15] },
  },
};

export const MATERIAL_KEYS = Object.keys(MATERIALS) as MaterialKey[];

/** 기계별 기본 소재 (기존 예제의 조건이 이 소재에 맞춰져 있다) */
export const DEFAULT_MATERIAL: Record<'mill' | 'lathe', MaterialKey> = { mill: 'AL6061', lathe: 'S45C' };

export function isMaterialKey(v: string): v is MaterialKey {
  return v in MATERIALS;
}
