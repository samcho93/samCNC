/** 3D 기계 모델 공통 형식 (머시닝센터 / 선반) */

import type * as THREE from 'three';
import type { Vec3 } from '../../core/types';

export type MachineRunState = 'idle' | 'running' | 'hold' | 'alarm';

export interface MachineModel {
  /** 움직이지 않는 부분 (화면 좌표, PathViewer.addWorld) */
  readonly world: THREE.Group;
  /** 소재와 함께 기계 좌표에 놓는 부분 (PathViewer.add): 머시닝센터 테이블, 선반 베드·캐리지 */
  readonly content: THREE.Group;
  /** 외장 커버(문·유리창 포함) 보이기 */
  setCover(on: boolean): void;
  /** 매 프레임: 기계 좌표 (머시닝센터 = 주축 게이지 라인, 선반 = 공구대 기준점) */
  update(machine: Vec3): void;
  /** 내용(소재·경로·공구) 이동량: 머시닝센터는 테이블이 X·Y 로 움직이므로 (−x, −y, 0), 선반은 0 */
  contentOffset(machine: Vec3): Vec3;
  setRunState(state: MachineRunState): void;
  /** 앞문 열림 (미닫이) */
  setDoor(open: boolean): void;
  setWorkLight(on: boolean): void;
  dispose(): void;
}
