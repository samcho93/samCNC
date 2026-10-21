/**
 * 머시닝센터 공구 형상. 공구 끝(가장 낮은 점)을 원점으로, 반경 r 위치의 공구 바닥 높이를 돌려준다.
 */

export type ToolKind = 'flat' | 'ball' | 'bull' | 'drill' | 'chamfer' | 'tap' | 'reamer' | 'face';

export interface ToolDef {
  kind: ToolKind;
  /** 지름 [mm] */
  diameter: number;
  /** 불노즈 코너 반경 [mm] (bull 만) */
  cornerRadius?: number;
  /** 선단각 [deg] (drill 기본 118°, chamfer 기본 90° = 45° 모따기) */
  pointAngleDeg?: number;
  /** 모따기 공구 끝 지름 [mm] (chamfer 만, 기본 0) */
  tipDiameter?: number;
  /** 탭 피치 [mm] (tap 만). 탭의 diameter 는 호칭 지름 (M6 = 6) */
  pitch?: number;
  /** 실제 공구 길이: 주축 게이지 라인 ~ 공구 끝 [mm] */
  length: number;
  /** 날 길이 [mm]. 이보다 깊이 들어가면 생크가 소재에 닿는다 */
  fluteLength: number;
  /** 날 수 (절삭 조건 계산용, 없으면 엔드밀 4날·볼 2날·드릴 2날) */
  flutes?: number;
  /** 홀더 지름·길이 [mm] (없으면 범용 기본값). 홀더 아래면 = 주축 게이지 라인 */
  holderDiameter?: number;
  holderLength?: number;
  /** 화면 표시용 이름 */
  name?: string;
}

/** 공구 번호 T → 공구 */
export type ToolTable = Record<number, ToolDef>;

const DEFAULT_DRILL_POINT_ANGLE_DEG = 118;
export const DEFAULT_CHAMFER_ANGLE_DEG = 90;
/** 탭 끝 모따기: 반경으로 피치의 이 배수 (보통 2~3 산 모따기) */
const TAP_CHAMFER_PITCHES = 0.65;
const REAMER_CHAMFER_MM = 0.2;
export const FACE_MILL_CORNER_MM = 0.8;

/** 구멍 공구 (옆으로 깎지 못한다) */
export function isHoleTool(kind: ToolKind): boolean {
  return kind === 'drill' || kind === 'tap' || kind === 'reamer';
}

/** 범용 홀더 형상 [mm] (특정 제조사 형상이 아님) */
export const DEFAULT_HOLDER_DIAMETER_MM = 40;
export const DEFAULT_HOLDER_LENGTH_MM = 45;

export function holderOf(tool: ToolDef): { diameter: number; length: number } {
  return {
    diameter: tool.holderDiameter ?? DEFAULT_HOLDER_DIAMETER_MM,
    length: tool.holderLength ?? DEFAULT_HOLDER_LENGTH_MM,
  };
}
const DEG_TO_RAD = Math.PI / 180;

/** 공구 바닥 높이 함수: 반경 r [mm] → 공구 끝 기준 높이 [mm]. r 이 공구 밖이면 undefined */
export type ToolProfile = (r: number) => number | undefined;

export function toolProfile(tool: ToolDef): ToolProfile {
  const R = tool.diameter / 2;
  switch (tool.kind) {
    case 'flat':
      return (r) => (r <= R ? 0 : undefined);
    case 'ball':
      return (r) => (r <= R ? R - Math.sqrt(Math.max(0, R * R - r * r)) : undefined);
    case 'bull': {
      const rc = Math.min(Math.max(tool.cornerRadius ?? 0, 0), R);
      const flatR = R - rc;
      return (r) => {
        if (r > R) return undefined;
        if (r <= flatR) return 0;
        const d = r - flatR;
        return rc - Math.sqrt(Math.max(0, rc * rc - d * d));
      };
    }
    case 'drill': {
      const half = ((tool.pointAngleDeg ?? DEFAULT_DRILL_POINT_ANGLE_DEG) / 2) * DEG_TO_RAD;
      const k = 1 / Math.tan(half);
      return (r) => (r <= R ? r * k : undefined);
    }
    case 'chamfer': {
      const tip = Math.min(Math.max((tool.tipDiameter ?? 0) / 2, 0), R);
      const k = 1 / Math.tan(((tool.pointAngleDeg ?? DEFAULT_CHAMFER_ANGLE_DEG) / 2) * DEG_TO_RAD);
      return (r) => (r > R ? undefined : r <= tip ? 0 : (r - tip) * k);
    }
    case 'tap':
    case 'reamer': {
      // 끝 모따기 45°: 탭은 골 지름(호칭 − 1.3 × 피치) 부근부터, 리머는 바깥 0.2 mm
      const inner = tool.kind === 'tap' ? Math.max(0, R - TAP_CHAMFER_PITCHES * (tool.pitch ?? 1)) : Math.max(0, R - REAMER_CHAMFER_MM);
      return (r) => (r > R ? undefined : r <= inner ? 0 : r - inner);
    }
    case 'face': {
      // 정면 밀링 커터: 인서트 코너 R
      const rc = Math.min(Math.max(tool.cornerRadius ?? FACE_MILL_CORNER_MM, 0), R);
      const flatR = R - rc;
      return (r) => {
        if (r > R) return undefined;
        if (r <= flatR) return 0;
        const d = r - flatR;
        return rc - Math.sqrt(Math.max(0, rc * rc - d * d));
      };
    }
  }
}
