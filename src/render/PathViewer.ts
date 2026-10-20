/**
 * 공구 경로 3D 뷰어 (Three.js). Z 축이 위쪽인 기계 좌표계로 그린다.
 * - 급속 이동: 점선, 절삭 이동: 실선
 * - 선택한 블록의 이동은 강조 색으로 겹쳐 그린다
 * - 경로를 클릭하면 onPick(블록 인덱스) 을 부른다
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Motion } from '../core/interp/types';
import { buildPathData, motionPolyline, motionsOfBlock, type PathData } from './pathData';
import { THEME } from './theme';

/** 클릭 판정 거리 [화면 px] */
const PICK_RADIUS_PX = 6;
/** 클릭과 드래그(화면 회전)를 구분하는 이동 거리 [px] */
const CLICK_MOVE_TOLERANCE_PX = 4;
/** 점선 길이 [mm] */
const DASH_MM = 2;
const GAP_MM = 1.5;
/** 보는 곳에서 카메라까지 거리 (보이는 범위 배율): 맞춘 범위 밖의 앞쪽 물체는 잘린다 */
const CAMERA_DISTANCE_FACTOR = 1.6;
/** 화면 맞춤 여유 배율 */
const FIT_MARGIN = 1.3;
/** 환경 조명 흐림 정도 (금속 반사를 부드럽게) */
const ENVIRONMENT_BLUR = 0.04;
/** 선반 베드 경사각 [deg]: X 축(공구대 이동 방향)이 수직에서 뒤쪽으로 이만큼 기운다 (슬랜트 베드) */
export const LATHE_SLANT_DEG = 45;
/** 경로가 없을 때 기본으로 보여줄 크기 [mm] */
const DEFAULT_VIEW_SIZE_MM = 100;

export type ViewDirection = 'iso' | 'top' | 'front' | 'right';

export class PathViewer {
  onPick: (blockIndex: number) => void = () => undefined;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly controls: OrbitControls;
  private readonly pathGroup = new THREE.Group();
  private readonly highlightGroup = new THREE.Group();
  private readonly grid: THREE.GridHelper;
  private readonly raycaster = new THREE.Raycaster();
  private data: PathData | undefined;
  private motions: readonly Motion[] = [];
  private rapidLines: THREE.LineSegments | undefined;
  private cutLines: THREE.LineSegments | undefined;
  private frameRequested = false;
  private readonly resizeObserver: ResizeObserver;
  private pointerDown: { x: number; y: number } | undefined;
  private viewSize = DEFAULT_VIEW_SIZE_MM;
  private readonly workOrigin = new THREE.Group();
  /** 소재·공구 등 경로 외 물체 */
  private readonly extraGroup = new THREE.Group();
  private focusObject: THREE.Object3D | undefined;
  private extraFocus: THREE.Object3D[] = [];
  /**
   * 모든 내용(경로·소재·공구·격자)을 담는 그릇. 선반 모드에서는 선반 좌표(x 반경, z 축)를
   * 화면 좌표로 돌린다: 선반 Z → 화면 오른쪽, 선반 X → 화면 위.
   */
  private readonly content = new THREE.Group();
  /** 기계 좌표 → 화면 좌표 (선반이면 경사 평면으로 돌림) */
  private readonly baseMatrix = new THREE.Matrix4();
  /** 내용 전체를 옮기는 양 (머시닝센터 테이블 이송: 주축은 그대로, 테이블·소재가 움직인다) */
  private readonly contentOffset = new THREE.Vector3();
  /** 움직이지 않는 기계 부분 (베이스·컬럼·커버 등, 화면 좌표) */
  private readonly worldGroup = new THREE.Group();
  private lathe = false;
  /** 단면 보기: 화면 −y 쪽 절반을 잘라낸다 (userData.sectionable 인 물체만) */
  private readonly sectionPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)];
  private section = false;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(THEME.background);
    container.appendChild(this.renderer.domElement);

    // 가까운 면 = 카메라 위치: 카메라와 보는 곳 사이의 물체(기계 커버 앞판 등)는 잘려 안이 보인다
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 100000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.requestRender());

    this.grid = new THREE.GridHelper(DEFAULT_VIEW_SIZE_MM * 2, 20, THEME.gridMajor, THEME.grid);
    this.grid.rotation.x = Math.PI / 2; // XY 평면에 눕힌다
    this.workOrigin.add(this.grid, new THREE.AxesHelper(20));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(0.4, -0.6, 1);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9), sun);
    // 금속 재질(공구·홀더)용 환경 조명. 램버트 재질(소재)에는 영향이 없다
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), ENVIRONMENT_BLUR).texture;
    pmrem.dispose();
    this.content.add(this.workOrigin, this.extraGroup, this.pathGroup, this.highlightGroup);
    this.content.matrixAutoUpdate = false;
    this.scene.add(this.content, this.worldGroup);
    this.renderer.localClippingEnabled = true;

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => (this.pointerDown = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => this.handleClick(e));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.setView('iso');
  }

  /** 새 경로를 그린다. (프로그램을 다시 실행했을 때만 부른다. 매 프레임 재계산하지 않는다.) */
  setMotions(motions: readonly Motion[]): void {
    this.motions = motions;
    this.data = buildPathData(motions);
    disposeChildren(this.pathGroup);
    disposeChildren(this.highlightGroup);

    this.rapidLines = makeLines(this.data.rapid, true, THEME.rapid);
    this.cutLines = makeLines(this.data.cut, false, THEME.cut);
    this.pathGroup.add(this.rapidLines, this.cutLines);
    this.requestRender();
  }

  /**
   * 선반 모드: 선반 좌표 (x 반경, y, z 주축) → 화면 (x = z, y = −y, z = x). 정면(앞) 보기가 기본.
   * 머시닝센터 모드: 변환 없음, 격자는 XY 평면.
   */
  setLatheMode(on: boolean): void {
    if (on === this.lathe) return;
    this.lathe = on;
    if (on) {
      // 열 벡터 (슬랜트 각 θ): x_l → (0, sinθ, cosθ) 뒤로 기운 위쪽, y_l → (0, −cosθ, sinθ), z_l → 화면 x (행렬식 +1)
      const { s, c } = slant();
      this.baseMatrix.set(0, 0, 1, 0, s, -c, 0, 0, c, s, 0, 0, 0, 0, 0, 1);
      this.grid.rotation.x = 0; // 격자를 선반 XZ 평면에
    } else {
      this.baseMatrix.identity();
      this.grid.rotation.x = Math.PI / 2;
    }
    this.applyContentMatrix();
    this.updateSectionPlane();
    this.setView(on ? 'front' : 'iso');
  }

  /** 내용(경로·소재·공구) 전체를 옮긴다: 머시닝센터에서 테이블이 움직이는 모습 (화면 좌표) */
  setContentOffset(x: number, y: number, z: number): void {
    if (this.contentOffset.x === x && this.contentOffset.y === y && this.contentOffset.z === z) return;
    this.contentOffset.set(x, y, z);
    this.applyContentMatrix();
    this.requestRender();
  }

  /** 기계 좌표(선반이면 선반 좌표)의 점이 옮기기 전 화면 좌표에서 어디인지 (고정 기계 부분 배치용) */
  contentToWorld(p: { x: number; y: number; z: number }): THREE.Vector3 {
    return new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(this.baseMatrix);
  }

  /** 움직이지 않는 기계 부분 (화면 좌표) */
  addWorld(object: THREE.Object3D): void {
    this.worldGroup.add(object);
    this.requestRender();
  }

  removeWorld(object: THREE.Object3D): void {
    this.worldGroup.remove(object);
    this.requestRender();
  }

  /** 기계 전체가 보이도록 (화면 좌표의 물체) */
  fitObject(object: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;
    const dims = box.getSize(new THREE.Vector3());
    this.frame(box.getCenter(new THREE.Vector3()), Math.max(dims.x, dims.y, dims.z, 1));
  }

  private applyContentMatrix(): void {
    this.content.matrix.makeTranslation(this.contentOffset.x, this.contentOffset.y, this.contentOffset.z).multiply(this.baseMatrix);
    this.content.updateMatrixWorld(true);
  }

  /** 선반 단면: 주축 중심선을 지나고 선반 −y 쪽(뒤쪽 절반)을 남기는 평면 */
  private updateSectionPlane(): void {
    const plane = this.sectionPlanes[0];
    if (!plane) return;
    if (!this.lathe) {
      plane.set(new THREE.Vector3(0, 1, 0), 0);
      return;
    }
    const { s, c } = slant();
    const axis = this.contentToWorld(this.workOrigin.position);
    plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, c, -s), axis);
  }

  get isLathe(): boolean {
    return this.lathe;
  }

  /** 소재·공구 같은 물체를 장면에 넣는다 */
  add(object: THREE.Object3D): void {
    this.extraGroup.add(object);
    this.applySection(object);
    this.requestRender();
  }

  /** 단면 보기 켜기/끄기 (선반 소재·척 같은 sectionable 물체) */
  setSection(on: boolean): void {
    this.section = on;
    this.applySection(this.extraGroup);
    this.requestRender();
  }

  private applySection(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.sectionable !== true) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats as THREE.Material[]) {
        m.clippingPlanes = this.section ? this.sectionPlanes : [];
        m.needsUpdate = true;
      }
    });
  }

  remove(object: THREE.Object3D): void {
    this.extraGroup.remove(object);
    this.requestRender();
  }

  setPathVisible(visible: boolean): void {
    this.pathGroup.visible = visible;
    this.requestRender();
  }

  /** 격자 높이(기계 Z). 소재 윗면과 겹치면 깜박이므로 소재 바닥 아래로 내린다 */
  setGridZ(machineZ: number): void {
    this.grid.position.z = machineZ - this.workOrigin.position.z;
    this.requestRender();
  }

  /** 격자와 좌표축을 작업 좌표계 원점(기계 좌표)에 놓는다 */
  setWorkOrigin(x: number, y: number, z: number): void {
    this.workOrigin.position.set(x, y, z);
    this.updateSectionPlane();
    this.requestRender();
  }

  /** 블록의 이동을 강조한다. undefined 면 강조 해제. */
  highlightBlock(blockIndex: number | undefined): void {
    disposeChildren(this.highlightGroup);
    if (blockIndex !== undefined && this.data) {
      const pts: number[] = [];
      for (const i of motionsOfBlock(this.data, blockIndex)) {
        const m = this.motions[i];
        if (!m) continue;
        const poly = motionPolyline(m);
        for (let k = 0; k + 1 < poly.length; k++) {
          const p = poly[k];
          const q = poly[k + 1];
          if (p && q) pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
        }
      }
      if (pts.length > 0) {
        const lines = makeLines(new Float32Array(pts), false, THEME.highlight);
        const mat = lines.material as THREE.LineBasicMaterial;
        mat.depthTest = false; // 다른 경로에 가려지지 않게
        lines.renderOrder = 1;
        this.highlightGroup.add(lines);
      }
    }
    this.requestRender();
  }

  /** 화면 맞춤에 함께 넣을 물체 (소재). 없으면 undefined */
  setFocusObject(object: THREE.Object3D | undefined): void {
    this.focusObject = object;
  }

  /** 화면 맞춤에 소재와 함께 넣을 물체 (가상 컨트롤러의 공구: 원점 복귀 위치처럼 멀리 있어도 보이게) */
  setExtraFocus(objects: THREE.Object3D[]): void {
    this.extraFocus = objects;
  }

  /** 한 점(내용 좌표: 머시닝센터는 기계 좌표, 선반은 선반 좌표)을 가운데에 두고 size [mm] 범위를 보인다 */
  focusPoint(p: { x: number; y: number; z: number }, size: number): void {
    const center = new THREE.Vector3(p.x, p.y, p.z).applyMatrix4(this.content.matrixWorld);
    this.frame(center, size);
  }

  /** 가공 영역(절삭 이동 + 소재)이 보이도록 맞춘다. 절삭 이동이 없으면 경로 전체 */
  fit(): void {
    const box = new THREE.Box3();
    const b = this.data?.cutBounds ?? this.data?.bounds;
    if (b) {
      const local = new THREE.Box3(new THREE.Vector3(b.min.x, b.min.y, b.min.z), new THREE.Vector3(b.max.x, b.max.y, b.max.z));
      box.union(local.applyMatrix4(this.content.matrixWorld));
    }
    if (this.focusObject) box.union(new THREE.Box3().setFromObject(this.focusObject));
    for (const o of this.extraFocus) box.union(new THREE.Box3().setFromObject(o));
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const dims = box.isEmpty() ? undefined : box.getSize(new THREE.Vector3());
    this.frame(center, dims ? Math.max(dims.x, dims.y, dims.z, 1) : DEFAULT_VIEW_SIZE_MM);
  }

  private frame(center: THREE.Vector3, size: number): void {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, size * CAMERA_DISTANCE_FACTOR);
    this.camera.zoom = 1;
    this.viewSize = size * FIT_MARGIN;
    this.updateProjection();
    this.controls.update();
    this.requestRender();
  }

  setView(view: ViewDirection): void {
    const { s, c } = slant();
    const dirs: Record<ViewDirection, THREE.Vector3> = {
      iso: new THREE.Vector3(1, -1, 1),
      top: new THREE.Vector3(0, -0.0001, 1),
      // 선반 정면: 경사진 X-Z 평면에 수직으로 (X 가 화면 위, 치수가 그대로 보인다)
      front: this.lathe ? new THREE.Vector3(0, -c, s) : new THREE.Vector3(0, -1, 0),
      right: new THREE.Vector3(1, 0, 0),
    };
    this.camera.position.copy(this.controls.target).add(dirs[view].normalize());
    this.fit();
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    disposeChildren(this.pathGroup);
    disposeChildren(this.highlightGroup);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private updateProjection(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    const half = this.viewSize / 2;
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.updateProjectionMatrix();
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.updateProjection();
    this.requestRender();
  }

  /** 변화가 있을 때만 그린다 (저사양 PC 고려: 연속 렌더 루프 없음) */
  requestRender(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      this.renderer.render(this.scene, this.camera);
    });
  }

  private handleClick(e: PointerEvent): void {
    const down = this.pointerDown;
    this.pointerDown = undefined;
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_MOVE_TOLERANCE_PX) return;
    if (!this.data) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    // 화면 px → 월드 거리 (직교 카메라)
    const worldPerPx = (this.camera.top - this.camera.bottom) / this.camera.zoom / rect.height;
    this.raycaster.params.Line = { threshold: PICK_RADIUS_PX * worldPerPx };
    this.raycaster.setFromCamera(ndc, this.camera);

    if (!this.pathGroup.visible) return;
    const targets = [this.cutLines, this.rapidLines].filter((o): o is THREE.LineSegments => o !== undefined);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit || hit.index === undefined) return;
    const owners = hit.object === this.cutLines ? this.data.cutOwner : this.data.rapidOwner;
    const motionIndex = owners[Math.floor(hit.index / 2)];
    if (motionIndex === undefined) return;
    const blockIndex = this.data.motionBlock[motionIndex];
    if (blockIndex !== undefined) this.onPick(blockIndex);
  }
}

function makeLines(positions: Float32Array, dashed: boolean, color: number): THREE.LineSegments {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, dashSize: DASH_MM, gapSize: GAP_MM })
    : new THREE.LineBasicMaterial({ color });
  const lines = new THREE.LineSegments(geom, material);
  if (dashed) lines.computeLineDistances();
  return lines;
}

function disposeChildren(group: THREE.Group): void {
  for (const child of [...group.children]) {
    group.remove(child);
    if (child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
  }
}

function slant(): { s: number; c: number } {
  const t = (LATHE_SLANT_DEG * Math.PI) / 180;
  return { s: Math.sin(t), c: Math.cos(t) };
}
