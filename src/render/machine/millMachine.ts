/**
 * 수직형 머시닝센터 3D 모델 (자체 디자인, C 프레임 3축):
 * 베이스 위 새들(Y 이송) 위 테이블(X 이송), 뒤쪽 컬럼에 Z 축 주축 머리, 컬럼 옆 공구 매거진(ATC), 판금 커버.
 *
 * 실제 기계처럼 주축은 X·Y 로 움직이지 않고 테이블이 움직인다: 화면 좌표에서 주축 중심은 늘 (0, 0),
 * 소재·경로·공구가 든 내용 그룹을 (−x, −y) 만큼 옮긴다 (PathViewer.setContentOffset).
 * 치수는 이송 범위 X600·Y450·Z500 급 소형 기계 수준의 일반값이다.
 */

import * as THREE from 'three';
import type { Vec3 } from '../../core/types';
import { disposeObject } from '../materials';
import { bolt, decal, gasket, grille, machineMaterial, pendant, rod, SignalTower, slab } from './parts';
import { nameplateTexture, warningTexture } from './textures';
import type { MachineModel, MachineRunState } from './types';

export interface MillMachineOptions {
  /** 이송 범위 (기계 좌표) */
  travel: { min: Vec3; max: Vec3 };
  /** 테이블 윗면 Z (기계 좌표) = 소재 바닥 */
  tableTopZ: number;
}

const TABLE_THICKNESS = 70;
const SADDLE_THICKNESS = 130;
const BASE_HEIGHT = 420;
const TABLE_LENGTH_MARGIN = 300;
const TABLE_WIDTH = 420;
const T_SLOTS = 3;
/** 주축 중심 ~ 컬럼 앞면 [mm] */
const THROAT = 330;
const COLUMN_WIDTH = 560;
const COLUMN_DEPTH = 520;

export class MillMachine implements MachineModel {
  readonly world = new THREE.Group();
  readonly content = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly saddle = new THREE.Group();
  private readonly cover = new THREE.Group();
  private readonly tower: SignalTower;
  private readonly tableCenter: { x: number; y: number };
  /** 미닫이 앞문 두 짝 (열면 양쪽으로 비켜 난다) */
  private readonly doors: { group: THREE.Group; open: number }[] = [];
  private readonly lamp: THREE.Mesh;

  constructor(opts: MillMachineOptions) {
    const { min, max } = opts.travel;
    this.tableCenter = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
    const travelX = max.x - min.x;
    const travelY = max.y - min.y;
    const top = opts.tableTopZ;

    // ── 테이블 (내용 그룹: 기계 좌표, 소재와 함께 움직인다)
    const tc = this.tableCenter;
    const tl = travelX + TABLE_LENGTH_MARGIN;
    const table = new THREE.Group();
    table.add(slab('casting', tc.x - tl / 2, tc.x + tl / 2, tc.y - TABLE_WIDTH / 2, tc.y + TABLE_WIDTH / 2, top - TABLE_THICKNESS, top - 4));
    // T 홈: 윗면 띠 사이를 어둡게 (홈 3개)
    const pitch = TABLE_WIDTH / (T_SLOTS + 1);
    for (let i = 0; i <= T_SLOTS; i++) {
      const y0 = tc.y - TABLE_WIDTH / 2 + i * pitch + (i === 0 ? 0 : 9);
      const y1 = tc.y - TABLE_WIDTH / 2 + (i + 1) * pitch - (i === T_SLOTS ? 0 : 9);
      table.add(slab('steel', tc.x - tl / 2, tc.x + tl / 2, y0, y1, top - 4, top));
    }
    // 테이블 양 끝 칩 받이
    table.add(slab('castingDark', tc.x - tl / 2 - 40, tc.x - tl / 2, tc.y - TABLE_WIDTH / 2, tc.y + TABLE_WIDTH / 2, top - TABLE_THICKNESS, top - 20));
    table.add(slab('castingDark', tc.x + tl / 2, tc.x + tl / 2 + 40, tc.y - TABLE_WIDTH / 2, tc.y + TABLE_WIDTH / 2, top - TABLE_THICKNESS, top - 20));
    this.content.add(table);

    // ── 새들 (화면 좌표: X 고정, Y 로 움직인다)
    const saddleTop = top - TABLE_THICKNESS;
    const saddleBottom = saddleTop - SADDLE_THICKNESS;
    this.saddle.add(slab('casting', -380, 380, -TABLE_WIDTH / 2 - 60, TABLE_WIDTH / 2 + 60, saddleBottom, saddleTop));
    // X 축 안내면 (강철)
    for (const y of [-TABLE_WIDTH / 2 + 50, TABLE_WIDTH / 2 - 50]) this.saddle.add(slab('steel', -380, 380, y - 22, y + 22, saddleTop - 2, saddleTop));
    this.world.add(this.saddle);

    // ── 베이스·컬럼 (고정)
    const baseTop = saddleBottom;
    const floor = baseTop - BASE_HEIGHT;
    const yFront = -travelY / 2 - TABLE_WIDTH / 2 - 120;
    const yBack = THROAT + COLUMN_DEPTH;
    this.world.add(slab('casting', -560, 560, yFront, yBack, floor + 60, baseTop));
    this.world.add(slab('castingDark', -600, 600, yFront - 20, yBack + 20, floor, floor + 60));
    // Y 축 안내면 + 앞뒤 망원식 커버
    for (const x of [-300, 300]) this.world.add(slab('steel', x - 26, x + 26, yFront + 20, THROAT - 10, baseTop - 2, baseTop + 1));
    this.world.add(slab('steel', -420, 420, yFront + 10, -travelY / 2 - TABLE_WIDTH / 2 + 10, baseTop, baseTop + 40));
    const columnTop = max.z + 1050;
    this.world.add(slab('casting', -COLUMN_WIDTH / 2, COLUMN_WIDTH / 2, THROAT, yBack, baseTop, columnTop));
    // Z 축 안내면
    for (const x of [-170, 170]) this.world.add(slab('steel', x - 28, x + 28, THROAT - 6, THROAT, baseTop + 200, columnTop - 40));
    // 컬럼·베이스 볼트
    for (const x of [-COLUMN_WIDTH / 2 + 40, COLUMN_WIDTH / 2 - 40]) {
      for (const z of [baseTop + 60, columnTop - 60]) this.world.add(bolt(x, THROAT - 4, z, 'y', 12));
    }
    for (const x of [-520, 520]) for (const y of [yFront + 50, yBack - 50]) this.world.add(bolt(x, y, baseTop + 3, 'z', 14));

    // ── 주축 머리 (Z 로 움직인다, 공구 모델의 주축 원기둥 위)
    this.head.add(slab('casting', -190, 190, -130, THROAT - 6, 200, 640));
    this.head.add(slab('cover', -195, 195, -135, THROAT - 40, 640, 700));
    this.head.add(rod('castingDark', 'z', 92, 150, 210));
    this.head.add(rod('coverDark', 'z', 95, 700, 900, 0, 90));
    // 절삭유 노즐 3개 (주축 둘레)
    for (let k = 0; k < 3; k++) {
      const a = (k * 2 * Math.PI) / 3 + 0.4;
      const hose = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 150, 10), machineMaterial('coverDark'));
      hose.position.set(Math.cos(a) * 85, Math.sin(a) * 85, 110);
      hose.rotation.set(Math.sin(a) * 0.45, -Math.cos(a) * 0.45, 0, 'XYZ');
      hose.rotateX(Math.PI / 2);
      this.head.add(hose);
    }
    this.world.add(this.head);

    // ── 공구 매거진 (컬럼 왼쪽, 우산형: 장식용)
    const mag = new THREE.Group();
    const magX = -COLUMN_WIDTH / 2 - 150;
    const magY = THROAT + 120;
    const magZ = max.z + 420;
    mag.add(rod('cover', 'x', 260, magX - 40, magX + 40, magY, magZ, 48));
    const pockets = 20;
    for (let i = 0; i < pockets; i++) {
      const a = (i * 2 * Math.PI) / pockets;
      const holder = new THREE.Mesh(new THREE.ConeGeometry(28, 70, 16), machineMaterial('steel'));
      holder.rotation.z = Math.PI / 2;
      holder.position.set(magX - 75, magY + Math.cos(a) * 225, magZ + Math.sin(a) * 225);
      mag.add(holder);
    }
    mag.add(slab('coverDark', magX + 40, -COLUMN_WIDTH / 2, magY - 60, magY + 60, magZ - 60, magZ + 60));
    this.world.add(mag);

    // ── 판금 커버 (앞문·유리창, 지붕은 열어 둔다: 안이 보이게)
    const cx0 = -1100;
    const cx1 = 1100;
    const cy0 = yFront - 260;
    const cy1 = yBack + 120;
    const cz1 = columnTop + 60;
    const doorZ0 = top - 140;
    const doorZ1 = cz1 - 260;
    const c = this.cover;
    // 뒤·옆 벽
    c.add(slab('cover', cx0, cx1, cy1, cy1 + 30, floor, cz1));
    for (const [x0, x1] of [
      [cx0 - 30, cx0],
      [cx1, cx1 + 30],
    ] as const) {
      c.add(slab('cover', x0, x1, cy0, cy1, floor, doorZ0));
      c.add(slab('cover', x0, x1, cy0, cy1, doorZ1, cz1));
      c.add(slab('cover', x0, x1, cy0, cy0 + 260, doorZ0, doorZ1));
      c.add(slab('cover', x0, x1, cy1 - 260, cy1, doorZ0, doorZ1));
      c.add(slab('glass', x0, x1, cy0 + 260, cy1 - 260, doorZ0, doorZ1));
    }
    // 앞면: 아래 앞치마, 양쪽 기둥, 위 띠, 문 두 짝(유리창)
    c.add(slab('coverDark', cx0, cx1, cy0 - 30, cy0, floor, doorZ0));
    c.add(slab('accent', cx0, cx1, cy0 - 32, cy0 - 30, doorZ0 - 40, doorZ0 - 20));
    c.add(slab('cover', cx0, -720, cy0 - 30, cy0, doorZ0, cz1));
    c.add(slab('cover', 720, cx1, cy0 - 30, cy0, doorZ0, cz1));
    c.add(slab('cover', -720, 720, cy0 - 30, cy0, doorZ1, cz1));
    for (const [x0, x1, open] of [
      [-720, 0, -660],
      [0, 720, 660],
    ] as const) {
      const frame = 70;
      const d = new THREE.Group();
      d.add(slab('coverDark', x0, x1, cy0 - 60, cy0 - 30, doorZ0, doorZ0 + frame));
      d.add(slab('coverDark', x0, x1, cy0 - 60, cy0 - 30, doorZ1 - frame, doorZ1));
      d.add(slab('coverDark', x0, x0 + frame, cy0 - 60, cy0 - 30, doorZ0, doorZ1));
      d.add(slab('coverDark', x1 - frame, x1, cy0 - 60, cy0 - 30, doorZ0, doorZ1));
      d.add(slab('glass', x0 + frame, x1 - frame, cy0 - 48, cy0 - 42, doorZ0 + frame, doorZ1 - frame));
      d.add(gasket(x0 + frame, x1 - frame, cy0 - 64, cy0 - 56, doorZ0 + frame, doorZ1 - frame, 10));
      if (x0 < 0) d.add(decal(warningTexture('끼임 주의'), x0 + frame + 110, cy0 - 66, doorZ0 + frame + 120, 120, 120));
      // 손잡이
      const hx = x0 === 0 ? x0 + frame + 30 : x1 - frame - 30;
      d.add(slab('steel', hx - 10, hx + 10, cy0 - 95, cy0 - 60, (doorZ0 + doorZ1) / 2 - 150, (doorZ0 + doorZ1) / 2 + 150));
      c.add(d);
      this.doors.push({ group: d, open });
    }
    // 명판 (위 띠 가운데), 옆 아래판 환기구
    c.add(decal(nameplateTexture('VT-M600', 'VERTICAL MACHINING CENTER'), 0, cy0 - 32, (doorZ1 + cz1) / 2, 420, 130));
    c.add(grille(cx0 + 40, cx0 + 260, cy0 - 31, floor + 120, doorZ0 - 120, 10));
    c.add(grille(cx1 - 260, cx1 - 40, cy0 - 31, floor + 120, doorZ0 - 120, 10));
    // 안쪽 칩 받이 (경사판)
    c.add(slab('castingDark', cx0, cx1, cy0, cy1, floor + 60, floor + 90));
    // 작업등 (안쪽 뒤 위)
    this.lamp = slab('light', -500, 500, cy1 - 40, cy1 - 10, cz1 - 140, cz1 - 110);
    c.add(this.lamp);
    // 조작반 (오른쪽 앞, 팔에 달림)
    c.add(slab('coverDark', cx1 + 30, cx1 + 120, cy0 + 40, cy0 + 120, doorZ1 - 100, doorZ1 - 40));
    c.add(pendant(cx1 + 330, cy0 - 20, doorZ1 - 330));
    this.world.add(c);

    this.tower = new SignalTower(cx1 - 120, cy1 - 120, cz1);
    this.world.add(this.tower.object);
  }

  setCover(on: boolean): void {
    this.cover.visible = on;
    this.tower.object.visible = on;
  }

  update(machine: Vec3): void {
    this.head.position.z = machine.z;
    this.saddle.position.y = this.tableCenter.y - machine.y;
  }

  contentOffset(machine: Vec3): Vec3 {
    return { x: -machine.x, y: -machine.y, z: 0 };
  }

  setRunState(state: MachineRunState): void {
    this.tower.setState(state);
  }

  setDoor(open: boolean): void {
    for (const d of this.doors) d.group.position.x = open ? d.open : 0;
  }

  setWorkLight(on: boolean): void {
    (this.lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? 0.9 : 0;
  }

  dispose(): void {
    disposeObject(this.world);
    disposeObject(this.content);
  }
}
