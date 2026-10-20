/**
 * 슬랜트 베드 CNC 선반 3D 모델 (자체 디자인): 45° 경사 베드 위 Z 캐리지·X 크로스 슬라이드·드럼 터렛,
 * 왼쪽 주축대(척은 소재 메시가 그린다), 오른쪽 심압대, 칩 컨베이어, 미닫이 앞문, 조작반.
 *
 * 베드·캐리지·크로스 슬라이드는 선반 좌표(x 반경, z 주축)에 두어 경사 평면을 따라 기운다 (내용 그룹).
 * 주축대·심압대·베이스·커버는 바닥에 똑바로 선 부분이라 화면 좌표에 둔다 (주축 중심선 위치를 기준으로).
 * 치수는 척 8인치 급 소형 선반 수준의 일반값이다.
 */

import * as THREE from 'three';
import type { Vec3 } from '../../core/types';
import { disposeObject } from '../materials';
import { bolt, decal, gasket, grille, machineMaterial, pendant, rod, SignalTower, slab } from './parts';
import { nameplateTexture, warningTexture } from './textures';
import type { MachineModel, MachineRunState } from './types';

export interface LatheMachineOptions {
  /** 주축 중심선의 X (선반 좌표, 반경) */
  axisX: number;
  /** 척 뒷면 Z (선반 좌표) */
  chuckBackZ: number;
  /** 선반 좌표 → 화면 좌표 (PathViewer.contentToWorld) */
  toWorld(p: Vec3): THREE.Vector3;
}

/** 베드 앞면 y (선반 좌표, 터렛 뒤) */
const BED_FRONT_Y = -200;
const BED_BACK_Y = -290;
const CARRIAGE_Y = -160;
const SLIDE_FRONT_Y = -76;
const BED_LENGTH = 1250;

export class LatheMachine implements MachineModel {
  readonly world = new THREE.Group();
  readonly content = new THREE.Group();
  private readonly carriage = new THREE.Group();
  private readonly slide = new THREE.Group();
  private readonly cover = new THREE.Group();
  private readonly tower: SignalTower;
  private readonly door = new THREE.Group();
  private readonly doorTravel: number;
  private readonly lamp: THREE.Mesh;

  constructor(opts: LatheMachineOptions) {
    const ax = opts.axisX;
    const zb = opts.chuckBackZ;

    // ── 경사 베드 (선반 좌표)
    const bedX0 = ax - 220;
    const bedX1 = ax + 620;
    const bedZ0 = zb - 120;
    const bedZ1 = zb + BED_LENGTH;
    this.content.add(slab('casting', bedX0, bedX1, BED_BACK_Y, BED_FRONT_Y, bedZ0, bedZ1));
    for (const x of [ax + 130, ax + 480]) this.content.add(slab('steel', x - 24, x + 24, BED_FRONT_Y, BED_FRONT_Y + 6, bedZ0 + 20, bedZ1 - 20));
    // 아래쪽 칩 받이 (베드 앞쪽 아래)
    this.content.add(slab('castingDark', bedX0 - 160, bedX0, BED_BACK_Y, BED_FRONT_Y + 160, bedZ0, bedZ1));

    // ── Z 캐리지 (z 만 따라감) · X 크로스 슬라이드 (x·z 따라감)
    this.carriage.add(slab('casting', ax + 60, ax + 560, BED_FRONT_Y, CARRIAGE_Y, -170, 130));
    this.carriage.add(slab('steel', ax + 60, ax + 560, CARRIAGE_Y, CARRIAGE_Y + 4, -150, -110));
    this.carriage.add(slab('steel', ax + 60, ax + 560, CARRIAGE_Y, CARRIAGE_Y + 4, 70, 110));
    this.slide.add(slab('casting', -40, 240, CARRIAGE_Y + 4, SLIDE_FRONT_Y, -125, 75));
    this.content.add(this.carriage, this.slide);

    // ── 화면 좌표 부분: 주축 중심선(척 뒷면) 기준
    const A = opts.toWorld({ x: ax, y: 0, z: zb });
    const corners = [bedX0 - 160, bedX1].flatMap((x) => [BED_BACK_Y, BED_FRONT_Y + 160].map((y) => opts.toWorld({ x, y, z: zb })));
    const floor = Math.min(...corners.map((p) => p.z)) - 380;
    const back = Math.max(...corners.map((p) => p.y)) + 120;
    const front = A.y - 700;
    // 베이스
    this.world.add(slab('casting', A.x - 650, A.x + BED_LENGTH + 200, front + 120, back, floor + 60, floor + 420));
    this.world.add(slab('castingDark', A.x - 690, A.x + BED_LENGTH + 240, front + 100, back + 20, floor, floor + 60));
    // 주축대 + 모터 덮개
    const hs = new THREE.Group();
    hs.add(slab('casting', A.x - 520, A.x, A.y - 260, A.y + 280, A.z - 340, A.z + 270));
    hs.add(slab('cover', A.x - 540, A.x - 20, A.y - 270, A.y + 300, A.z + 270, A.z + 330));
    hs.add(rod('castingDark', 'x', 125, A.x - 30, A.x + 2, A.y, A.z, 48));
    // 주축 앞 링 볼트
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      hs.add(bolt(A.x + 3, A.y + Math.cos(a) * 105, A.z + Math.sin(a) * 105, 'x', 8));
    }
    hs.add(slab('cover', A.x - 520, A.x - 300, A.y + 280, back, floor + 420, A.z + 330));
    this.world.add(hs);
    // 심압대 (오른쪽 끝, 물러나 있는 상태)
    const tsX = A.x + BED_LENGTH - 260;
    this.world.add(slab('casting', tsX, tsX + 230, A.y - 140, A.y + 220, A.z - 230, A.z + 140));
    this.world.add(rod('steel', 'x', 48, tsX - 160, tsX, A.y, A.z));
    const center = new THREE.Mesh(new THREE.ConeGeometry(30, 60, 24), machineMaterial('steel'));
    center.rotation.z = Math.PI / 2;
    center.position.set(tsX - 190, A.y, A.z);
    this.world.add(center);

    // ── 판금 커버 (미닫이 앞문·유리창, 지붕은 열어 둔다)
    const cx0 = A.x - 720;
    const cx1 = A.x + BED_LENGTH + 260;
    const cy0 = front;
    const cy1 = back + 40;
    const cz1 = A.z + 820;
    const winZ0 = A.z - 380;
    const winZ1 = A.z + 600;
    const c = this.cover;
    c.add(slab('cover', cx0, cx1, cy1, cy1 + 30, floor, cz1));
    for (const [x0, x1] of [
      [cx0 - 30, cx0],
      [cx1, cx1 + 30],
    ] as const) {
      c.add(slab('cover', x0, x1, cy0, cy1, floor, cz1));
    }
    c.add(slab('coverDark', cx0, cx1, cy0 - 30, cy0, floor, winZ0));
    c.add(slab('accent', cx0, cx1, cy0 - 32, cy0 - 30, winZ0 - 40, winZ0 - 20));
    c.add(slab('cover', cx0, cx1, cy0 - 30, cy0, winZ1, cz1));
    // 왼쪽 고정 판 (주축대 앞), 오른쪽 고정 판
    const doorX0 = A.x - 260;
    const doorX1 = A.x + 900;
    c.add(slab('cover', cx0, doorX0, cy0 - 30, cy0, winZ0, winZ1));
    c.add(slab('cover', doorX1, cx1, cy0 - 30, cy0, winZ0, winZ1));
    // 미닫이 문: 테두리 + 유리
    const f = 80;
    const d = this.door;
    d.add(slab('coverDark', doorX0, doorX1, cy0 - 70, cy0 - 40, winZ0, winZ0 + f));
    d.add(slab('coverDark', doorX0, doorX1, cy0 - 70, cy0 - 40, winZ1 - f, winZ1));
    d.add(slab('coverDark', doorX0, doorX0 + f, cy0 - 70, cy0 - 40, winZ0, winZ1));
    d.add(slab('coverDark', doorX1 - f, doorX1, cy0 - 70, cy0 - 40, winZ0, winZ1));
    d.add(slab('glass', doorX0 + f, doorX1 - f, cy0 - 58, cy0 - 52, winZ0 + f, winZ1 - f));
    d.add(gasket(doorX0 + f, doorX1 - f, cy0 - 74, cy0 - 66, winZ0 + f, winZ1 - f, 10));
    d.add(decal(warningTexture('회전체 주의'), doorX1 - f - 120, cy0 - 76, winZ0 + f + 120, 120, 120));
    d.add(slab('steel', doorX0 + f + 40, doorX0 + f + 60, cy0 - 105, cy0 - 70, (winZ0 + winZ1) / 2 - 180, (winZ0 + winZ1) / 2 + 180));
    c.add(d);
    this.doorTravel = (doorX1 - doorX0) * 0.85;
    // 명판·환기구
    c.add(decal(nameplateTexture('VT-L250', 'CNC TURNING CENTER'), (doorX0 + doorX1) / 2, cy0 - 32, (winZ1 + cz1) / 2, 420, 130));
    c.add(grille(doorX1 + 60, doorX1 + 300, cy0 - 31, floor + 120, winZ0 - 100, 9));
    // 작업등
    this.lamp = slab('light', A.x, A.x + 800, cy1 - 40, cy1 - 10, cz1 - 140, cz1 - 110);
    c.add(this.lamp);
    // 칩 컨베이어 (오른쪽 밖으로)
    c.add(slab('coverDark', cx1 + 30, cx1 + 520, cy0 + 300, cy0 + 620, floor, floor + 420));
    const lift = slab('coverDark', 0, 620, -160, 160, -60, 60);
    lift.position.set(cx1 + 280, cy0 + 460, floor + 520);
    lift.rotation.y = -0.6;
    c.add(lift);
    // 조작반 (오른쪽 앞)
    c.add(pendant(cx1 - 260, cy0 - 40, winZ1 - 280));
    this.world.add(c);

    this.tower = new SignalTower(cx1 - 120, cy1 - 120, cz1);
    this.world.add(this.tower.object);
  }

  setCover(on: boolean): void {
    this.cover.visible = on;
    this.tower.object.visible = on;
  }

  update(machine: Vec3): void {
    this.carriage.position.z = machine.z;
    this.slide.position.set(machine.x, 0, machine.z);
  }

  contentOffset(): Vec3 {
    return { x: 0, y: 0, z: 0 };
  }

  setRunState(state: MachineRunState): void {
    this.tower.setState(state);
  }

  /** 미닫이 문: 열면 오른쪽으로 */
  setDoor(open: boolean): void {
    this.door.position.x = open ? this.doorTravel : 0;
  }

  setWorkLight(on: boolean): void {
    (this.lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? 0.9 : 0;
  }

  dispose(): void {
    disposeObject(this.world);
    disposeObject(this.content);
  }
}
