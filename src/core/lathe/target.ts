/** 선반 블록의 목표점 계산 (X·U 직경, Z·W). 인터프리터와 사이클 처리 공용 */

import { lengthToMm, type Units } from '../gcode/units';
import type { BlockView } from '../gcode/view';
import type { Vec3 } from '../types';

/** 블록의 X/U/Z/W 로 목표점 (x 반경). 지령이 없는 축은 지금 위치 그대로 */
export function targetOf(s: { programmed: Vec3; units: Units }, v: BlockView): Vec3 {
  const t = { ...s.programmed };
  const x = v.get('X');
  const u = v.get('U');
  const z = v.get('Z');
  const w = v.get('W');
  if (x) t.x = lengthToMm(x, s.units) / 2;
  else if (u) t.x += lengthToMm(u, s.units) / 2;
  if (z) t.z = lengthToMm(z, s.units);
  else if (w) t.z += lengthToMm(w, s.units);
  return t;
}
