/** 충돌 기록 (채점·결과 JSON 내보내기에 그대로 쓸 수 있는 구조) */

import type { Vec3 } from '../../types';

export type CollisionKind =
  /** 급속 이송 중 공구가 소재를 깎음 */
  | 'rapid'
  /** 날 길이 위 생크가 소재에 닿음 */
  | 'shank'
  /** 홀더가 소재에 닿음 */
  | 'holder'
  /** 주축 정지 상태에서 소재를 깎음 */
  | 'spindleOff'
  /** 축 이송 한계 초과 */
  | 'travel'
  /** (선반) 공구가 척에 닿음 */
  | 'chuck';

export type TravelAxis = 'X+' | 'X-' | 'Y+' | 'Y-' | 'Z+' | 'Z-';

export interface Collision {
  kind: CollisionKind;
  motionIndex: number;
  blockIndex: number;
  line: number;
  blockNumber?: number;
  /** 이동 안에서 처음 충돌한 위치의 비율 (0~1) */
  fraction: number;
  /** 충돌 위치: 공구 끝(소재 충돌) 또는 게이지 라인(이송 한계)의 기계 좌표 */
  point: Vec3;
  tool: number;
  /** 이송 한계 초과일 때 */
  axis?: TravelAxis;
  limit?: number;
  value?: number;
  /** 급속 충돌일 때: 이동이 아래로 내려가는 중이었는지 (힌트 선택용) */
  descending?: boolean;
}
