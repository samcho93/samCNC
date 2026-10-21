/** CAM 화면이 기계 종류(머시닝센터·선반)마다 다르게 쓰는 것 */

import type { P } from '../../core/cam/geometry';
import type { Diagnostic } from '../../core/types';
import type { CamPanelSpec } from './panel';
import type { PathOverlay, SketchAxes, SketchBackdrop } from './sketch';
import type { CamJobLike } from './store';

export interface CamMachine<J extends CamJobLike> {
  storageKey: string;
  emptyJob(): J;
  isJob(v: unknown): v is J;
  sketchTitle: string;
  /** 스케치 축 (없으면 X·Y) */
  axes?: SketchAxes;
  /** 좌표 입력 칸 안내 */
  typedPlaceholder: string;
  /** 소재 윤곽 (스케치 좌표) */
  stock(): { min: P; max: P };
  panelSpec(): CamPanelSpec<J>;
  generate(job: J): { source: string; diagnostics: Diagnostic[] };
  /** 스케치 아래 그림 (3D 모델) */
  backdrop?(job: J): SketchBackdrop | undefined;
  /** 만든 G 코드를 문법 검사·인터프리터로 확인하고 경로를 스케치 좌표로 */
  analyze(source: string): { diagnostics: Diagnostic[]; overlay: PathOverlay };
}
