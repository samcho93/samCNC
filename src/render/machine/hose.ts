/**
 * 마디형 절삭유 호스 (구슬을 이어 붙인 굽힘 호스) + 주황 노즐 + 절삭유 줄기.
 * 곡선(Catmull-Rom)을 따라 일정 간격으로 마디를 놓고, 끝에 노즐을 붙인다. 절삭유가 켜지면 노즐 끝에서 목표점까지 물줄기를 보인다.
 */

import * as THREE from 'three';

const BEAD_PITCH_MM = 7;
const BEAD_RADIUS_MM = 5.5;
const NOZZLE_LENGTH_MM = 22;
const STREAM_RADIUS_MM = 1.6;
const HOSE_COLOR = 0x3a6ccf;
const NOZZLE_COLOR = 0xf07a1e;
const COOLANT_COLOR = 0x9fd8ff;

export class CoolantHose {
  readonly object = new THREE.Group();
  private readonly beadGeom = new THREE.SphereGeometry(BEAD_RADIUS_MM, 10, 8);
  private readonly beadMat = new THREE.MeshStandardMaterial({ color: HOSE_COLOR, roughness: 0.35, metalness: 0.05 });
  private readonly nozzleMat = new THREE.MeshStandardMaterial({ color: NOZZLE_COLOR, roughness: 0.4 });
  private readonly streamMat = new THREE.MeshStandardMaterial({
    color: COOLANT_COLOR,
    transparent: true,
    opacity: 0.55,
    roughness: 0.1,
    emissive: 0x1d4a66,
    emissiveIntensity: 0.4,
    depthWrite: false,
  });
  private beads: THREE.InstancedMesh | undefined;
  private nozzle: THREE.Mesh | undefined;
  private stream: THREE.Mesh | undefined;
  private coolant = false;

  /**
   * @param path 호스 밑동 → 노즐 직전까지 지나는 점들
   * @param target 절삭유가 닿을 곳 (공구 끝)
   */
  setPath(path: readonly THREE.Vector3[], target: THREE.Vector3): void {
    this.clear();
    if (path.length < 2) return;
    const curve = new THREE.CatmullRomCurve3([...path]);
    const n = Math.max(2, Math.ceil(curve.getLength() / BEAD_PITCH_MM));
    const beads = new THREE.InstancedMesh(this.beadGeom, this.beadMat, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) beads.setMatrixAt(i, m.makeTranslation(curve.getPoint(i / (n - 1))));
    beads.instanceMatrix.needsUpdate = true;
    beads.castShadow = true;

    // 노즐: 호스 끝에서 목표 쪽으로 가늘어지는 원뿔
    const end = curve.getPoint(1);
    const dir = target.clone().sub(end).normalize();
    const nozzleGeom = new THREE.CylinderGeometry(1.8, 4.5, NOZZLE_LENGTH_MM, 14);
    nozzleGeom.translate(0, NOZZLE_LENGTH_MM / 2, 0);
    const nozzle = new THREE.Mesh(nozzleGeom, this.nozzleMat);
    nozzle.position.copy(end);
    nozzle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    // 물줄기: 노즐 끝 → 목표
    const tip = end.clone().addScaledVector(dir, NOZZLE_LENGTH_MM);
    const len = Math.max(1, tip.distanceTo(target));
    const streamGeom = new THREE.CylinderGeometry(STREAM_RADIUS_MM, STREAM_RADIUS_MM * 1.8, len, 10, 1, true);
    streamGeom.translate(0, len / 2, 0);
    const stream = new THREE.Mesh(streamGeom, this.streamMat);
    stream.position.copy(tip);
    stream.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    stream.visible = this.coolant;
    stream.renderOrder = 11;

    this.beads = beads;
    this.nozzle = nozzle;
    this.stream = stream;
    this.object.add(beads, nozzle, stream);
  }

  setCoolant(on: boolean): void {
    this.coolant = on;
    if (this.stream) this.stream.visible = on;
  }

  dispose(): void {
    this.clear();
    this.beadGeom.dispose();
    this.beadMat.dispose();
    this.nozzleMat.dispose();
    this.streamMat.dispose();
  }

  private clear(): void {
    if (this.beads) this.beads.dispose();
    this.nozzle?.geometry.dispose();
    this.stream?.geometry.dispose();
    this.object.clear();
    this.beads = undefined;
    this.nozzle = undefined;
    this.stream = undefined;
  }
}
