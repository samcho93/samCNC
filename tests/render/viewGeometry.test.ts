import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { latheBaseMatrix, latheFrontDirection, latheSectionNormal } from '../../src/render/viewGeometry';

describe('선반 슬랜트 평면', () => {
  const m = latheBaseMatrix();
  const img = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m);

  it('회전 행렬 (직교, 행렬식 +1): 길이를 그대로 둔다', () => {
    expect(m.determinant()).toBeCloseTo(1, 9);
    expect(img(3, 4, 0).length()).toBeCloseTo(5, 9);
  });

  it('선반 Z → 화면 X, 선반 X 는 위·뒤로 45°', () => {
    expect(img(0, 0, 1).toArray().map((v) => +v.toFixed(6))).toEqual([1, 0, 0]);
    const x = img(1, 0, 0);
    expect(x.y).toBeCloseTo(Math.SQRT1_2, 9);
    expect(x.z).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it('정면 보기 방향은 X-Z 평면에 수직, 단면 법선은 그 반대', () => {
    const d = latheFrontDirection();
    expect(d.dot(img(1, 0, 0))).toBeCloseTo(0, 9);
    expect(d.dot(img(0, 0, 1))).toBeCloseTo(0, 9);
    expect(latheSectionNormal().add(d).length()).toBeCloseTo(0, 9);
  });
});
