/** 충돌 위치 표시: 빨간 공. 다른 물체에 가려지지 않게 맨 위에 그린다. */

import * as THREE from 'three';
import type { Vec3 } from '../core/types';
import { THEME } from './theme';

const MARKER_RADIUS_MM = 1.5;

export class CollisionMarkers {
  readonly object = new THREE.Group();
  private readonly geometry = new THREE.SphereGeometry(MARKER_RADIUS_MM, 16, 12);
  private readonly material = new THREE.MeshBasicMaterial({ color: THEME.collision, depthTest: false });

  constructor() {
    this.object.renderOrder = 2;
  }

  setPoints(points: readonly Vec3[]): void {
    this.object.clear();
    for (const p of points) {
      const m = new THREE.Mesh(this.geometry, this.material);
      m.position.set(p.x, p.y, p.z);
      m.renderOrder = 2;
      this.object.add(m);
    }
  }

  dispose(): void {
    this.object.clear();
    this.geometry.dispose();
    this.material.dispose();
  }
}
