/**
 * 2D 도면: 모의 가공 결과(높이맵·회전 프로파일)에서 뽑은 3면도와, 한 장짜리 도면(테두리·표제란·치수).
 * 좌표는 mm, y 는 위쪽. 뷰 좌표는 부품 실제 치수, 도면(시트) 좌표는 용지 위 mm.
 */

import type { GridInfo } from '../sim/protocol';

export interface P2 {
  x: number;
  y: number;
}

/** 선 종류 (KS·ISO 도면 관례): 외형선(굵은 실선), 숨은선(파선), 중심선(1점 쇄선), 가는 실선 */
export type LineKind = 'visible' | 'hidden' | 'center' | 'thin';

/** 한 투상도 (부품 좌표, mm) */
export interface ViewGeom {
  segs: { a: P2; b: P2; kind: LineKind }[];
  /** 원·원호 (a0~a1 [deg] 반시계, 없으면 전체 원) */
  circles: { c: P2; r: number; kind: LineKind; a0?: number; a1?: number }[];
  /** 부품 외형 범위 (중심선 제외) */
  box: { min: P2; max: P2 };
  dims: DimSpec[];
}

/**
 * 치수 지정 (뷰 좌표). 시트가 축척을 곱해 용지 위에 그린다.
 * - h·v: 두 점 사이 가로·세로 치수. 치수선은 뷰 외형 범위 바깥 side 쪽 tier 번째 줄.
 *   치수 보조선은 (x1, o1)·(x2, o2) 에서 시작한다 (o1·o2 가 없으면 y, v 는 x 와 같은 방식)
 * - dia: 지름 치수 (선반 정면도, 부품을 가로지르는 세로 치수선, 문자 앞에 Ø)
 * - note: 지시선 + 문자 (구멍·나사 호칭). at 은 가리키는 점, dir 은 문자 쪽 단위 방향
 */
export type DimSpec =
  | { kind: 'h'; x1: number; x2: number; y: number; o1?: number; o2?: number; side: 'above' | 'below'; tier: number; text?: string }
  | { kind: 'v'; y1: number; y2: number; x: number; o1?: number; o2?: number; side: 'left' | 'right'; tier: number; text?: string }
  | { kind: 'dia'; x: number; r: number; text?: string }
  /** column: 문자를 뷰 오른쪽 바깥에 한 줄로 모아 쓴다 (구멍이 많을 때 겹치지 않게) */
  | { kind: 'note'; at: P2; dir: P2; text: string; column?: boolean };

/** 3면도 (3각법: 정면도 위에 평면도, 오른쪽에 우측면도) */
export interface ThreeViews {
  front: ViewGeom;
  top: ViewGeom;
  right: ViewGeom;
}

/** 모의 가공 결과 (화면의 소재 메시가 내준다) */
export type DrawingSource =
  | {
      kind: 'mill';
      grid: GridInfo;
      heights: Float32Array;
      /** 다 깎은 탭 구멍 (기계 좌표) */
      taps: { x: number; y: number; bottom: number; diameter: number; pitch: number }[];
    }
  | {
      kind: 'lathe';
      grid: GridInfo;
      /** 0 행 = 바깥 반경, 1 행 = 안쪽 반경 (소재 좌표 Z = originX + (i + 0.5) × cell) */
      heights: Float32Array;
      /** 나사 절삭 구간 (골·산 반경) */
      threads: { z0: number; z1: number; lead: number; root: number; crest: number }[];
    };

/** 도면 요소 (용지 mm). layer 는 DXF 레이어·선 굵기·선 종류를 정한다 */
export type Layer = 'outline' | 'hidden' | 'center' | 'thin' | 'dim' | 'border' | 'title';

export type SheetEntity =
  | { type: 'line'; layer: Layer; a: P2; b: P2 }
  | { type: 'circle'; layer: Layer; c: P2; r: number }
  | { type: 'arc'; layer: Layer; c: P2; r: number; a0: number; a1: number }
  /** 치수 화살표 (칠한 삼각형) */
  | { type: 'solid'; layer: Layer; pts: [P2, P2, P2] }
  | {
      type: 'text';
      layer: Layer;
      p: P2;
      /** 글자 높이 [mm] */
      h: number;
      text: string;
      align: 'left' | 'center' | 'right';
      /** 기준점 세로 위치 */
      valign: 'bottom' | 'middle';
      /** 회전 [deg] 반시계 */
      rot?: number;
    };

export type PaperSize = 'A4' | 'A3';

export interface Sheet {
  paper: PaperSize;
  width: number;
  height: number;
  /** 축척 (용지 mm / 실제 mm). 2 = 2:1, 0.5 = 1:2 */
  scale: number;
  entities: SheetEntity[];
}

/** 표제란 내용 */
export interface TitleInfo {
  /** 도명 (부품 이름) */
  name: string;
  /** 도번 (프로그램 번호 등) */
  number: string;
  material: string;
  author: string;
  date: string;
  /** 기계 (머시닝센터 / CNC 선반) */
  machine: string;
}
