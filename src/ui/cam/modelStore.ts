/** CAM 3D 모델 메시 저장소 (작업 파일과 따로: 되돌리기 기록에 큰 메시를 넣지 않는다) */

import { meshFromBase64, meshToBase64, type Mesh } from '../../core/cam/surface/mesh';

const STORAGE_KEY = 'vcnc.cam.model';

export class ModelStore {
  private current: Mesh | undefined;
  /** 메시가 바뀔 때마다 늘어난다 (그림 캐시 확인용) */
  version = 0;

  constructor() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) this.current = meshFromBase64(raw);
    } catch {
      this.current = undefined;
    }
  }

  get mesh(): Mesh | undefined {
    return this.current;
  }

  /** 저장할 수 없으면 (브라우저 저장 공간 부족) false — 이번 세션에서는 그대로 쓴다 */
  set(mesh: Mesh | undefined): boolean {
    this.current = mesh;
    this.version++;
    try {
      if (mesh) localStorage.setItem(STORAGE_KEY, meshToBase64(mesh));
      else localStorage.removeItem(STORAGE_KEY);
      return true;
    } catch {
      return false;
    }
  }
}
