/** 머시닝센터 CAM: 작업 종류·속성 칸·공구 표·G 코드 만들기·경로 표시 */

import { recommend } from '../../core/cam/feeds';
import { generateProgram } from '../../core/cam/generate';
import { newId, type P } from '../../core/cam/geometry';
import { emptyJob, isCamJob, newChamferOp, newContourOp, newDrillOp, newFaceOp, newPocketOp, newSurfaceFinishOp, newSurfaceRoughOp, type CamJob, type CamOp, type CamOpKind, type ContourSide } from '../../core/cam/job';
import { heightGrid } from '../../core/cam/surface/dropCutter';
import { meshBounds, parseStl, placeMesh, sampleMoldMesh, type Mesh, type ModelPlacement } from '../../core/cam/surface/mesh';
import { stockWorkXY } from '../../core/cam/stock';
import { checkProgram } from '../../core/check';
import { interpret, isMotion, type MachineSetup } from '../../core/interp';
import type { SimSetup } from '../../core/sim/mill/simulator';
import type { ToolTable } from '../../core/sim/mill/tool';
import { motionPolyline } from '../../render/pathData';
import type { MaterialStore } from '../materialStore';
import { CAM } from '../strings';
import type { CamMachine } from './machine';
import type { CamPanelSpec, FieldKit } from './panel';
import { ModelStore } from './modelStore';
import type { PathOverlay, SketchBackdrop } from './sketch';

const SIDES: readonly [ContourSide, string][] = [
  ['outside', CAM.sideOutside],
  ['inside', CAM.sideInside],
  ['on', CAM.sideOn],
  ['left', CAM.sideLeft],
  ['right', CAM.sideRight],
];

const CHAMFER_SIDES: readonly ['outside' | 'inside', string][] = [
  ['outside', CAM.sideOutside],
  ['inside', CAM.sideInside],
];

const ADD_BUTTONS: readonly [CamOpKind, string][] = [
  ['face', CAM.addFace],
  ['contour', CAM.addContour],
  ['pocket', CAM.addPocket],
  ['chamfer', CAM.addChamfer],
  ['drill', CAM.addDrill],
  ['surface-rough', CAM.addSurfaceRough],
  ['surface-finish', CAM.addSurfaceFinish],
];

const DIRECTIONS: readonly ['x' | 'y', string][] = [
  ['x', CAM.dirX],
  ['y', CAM.dirY],
];

/** 모델 그림 격자 [mm] */
const BACKDROP_CELL_MM = 0.5;

const OP_NAMES: Record<CamOpKind, string> = {
  contour: CAM.contourName,
  drill: CAM.drillName,
  pocket: CAM.pocketName,
  face: CAM.faceName,
  chamfer: CAM.chamferName,
  'surface-rough': CAM.surfaceRoughName,
  'surface-finish': CAM.surfaceFinishName,
};

export function millCamMachine(setup: MachineSetup, sim: SimSetup, material: MaterialStore): CamMachine<CamJob> {
  const stock = (): { min: P; max: P } => stockWorkXY(setup, sim);
  const models = new ModelStore();
  let cached: { key: string; image: SketchBackdrop | undefined } | undefined;
  return {
    storageKey: 'vcnc.cam.job',
    emptyJob,
    isJob: isCamJob,
    sketchTitle: CAM.sketchTitle,
    typedPlaceholder: CAM.typedPlaceholder,
    stock,
    panelSpec: () => millPanelSpec(sim.tools, material, models, stock),
    generate: (job) => generateProgram(job, { tools: sim.tools, material: material.get(), stock: stock(), mesh: models.mesh }),
    backdrop: (job) => {
      const mesh = models.mesh;
      if (!job.model || !mesh) return undefined;
      const key = `${models.version}:${JSON.stringify(job.model)}`;
      if (cached?.key !== key) cached = { key, image: modelImage(placeMesh(mesh, job.model)) };
      return cached.image;
    },
    analyze: (source) => {
      const check = checkProgram(source);
      const run = interpret(check.parse, setup);
      // 기계 좌표 → 작업 좌표 XY
      const o = setup.workOffsets.G54;
      const overlay: PathOverlay = { rapid: [], cut: [] };
      // 이어지는 같은 종류 이동은 꺾은선 하나로 (3D 경로는 이동이 수만 개)
      let lastKind: string | undefined;
      for (const m of run.timeline) {
        if (!isMotion(m)) continue;
        const pts = motionPolyline(m).map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
        const kind = m.kind === 'rapid' ? 'rapid' : 'cut';
        const list = kind === 'rapid' ? overlay.rapid : overlay.cut;
        const tail = list.at(-1);
        if (lastKind === kind && tail) tail.push(...pts.slice(1));
        else list.push(pts);
        lastKind = kind;
      }
      return { diagnostics: [...check.diagnostics, ...run.diagnostics], overlay };
    },
  };
}

/** 모델 높이 그림 (위에서 본 명암): 높을수록 밝고, 기울기로 그늘 */
function modelImage(mesh: Mesh): SketchBackdrop | undefined {
  const g = heightGrid(mesh, BACKDROP_CELL_MM);
  if (!g || typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = g.nx;
  canvas.height = g.ny;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const img = ctx.createImageData(g.nx, g.ny);
  const span = Math.max(1e-6, g.top - g.floor);
  const at = (i: number, j: number): number => g.h[Math.min(g.ny - 1, Math.max(0, j)) * g.nx + Math.min(g.nx - 1, Math.max(0, i))] ?? g.floor;
  for (let j = 0; j < g.ny; j++) {
    for (let i = 0; i < g.nx; i++) {
      const z = at(i, j);
      const shade = Math.max(-1, Math.min(1, ((at(i - 1, j) - at(i + 1, j) + at(i, j - 1) - at(i, j + 1)) / (2 * g.cell)) * 0.6));
      const v = 60 + 140 * ((z - g.floor) / span) + 40 * shade;
      const k = ((g.ny - 1 - j) * g.nx + i) * 4;
      img.data[k] = v * 0.85;
      img.data[k + 1] = v * 0.95;
      img.data[k + 2] = v;
      img.data[k + 3] = z > g.floor + 1e-6 ? 255 : 90;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { min: { x: g.x0, y: g.y0 }, max: { x: g.x0 + g.nx * g.cell, y: g.y0 + g.ny * g.cell }, url: canvas.toDataURL() };
}

/** 소재 가운데에 윗면 Z0 으로, 배율 1 */
function defaultPlacement(name: string, mesh: Mesh, stock: { min: P; max: P }): ModelPlacement {
  return { name, triangles: mesh.positions.length / 9, scale: 1, cx: (stock.min.x + stock.max.x) / 2, cy: (stock.min.y + stock.max.y) / 2, topZ: 0 };
}

function modelFields(j: CamJob, f: FieldKit, models: ModelStore, stock: () => { min: P; max: P }): HTMLElement[] {
  const load = (name: string, mesh: Mesh): void => {
    const saved = models.set(mesh);
    j.model = defaultPlacement(name, mesh, stock());
    if (!saved) window.alert(CAM.modelNotSaved);
  };
  const importStl = (): void => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.stl';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.arrayBuffer().then((buf) => {
        const r = parseStl(buf);
        if (!r.mesh) {
          window.alert(r.error === 'empty' ? CAM.stlEmpty : CAM.stlFormat);
          return;
        }
        const mesh = r.mesh;
        f.later(() => load(file.name.replace(/\.stl$/i, ''), mesh));
      });
    });
    input.click();
  };
  const rows: HTMLElement[] = [
    f.action(CAM.importStl, importStl, CAM.importStlHint),
    f.action(CAM.sampleModel, () => load(CAM.sampleModelName, sampleMoldMesh()), CAM.sampleModelHint),
  ];
  const m = j.model;
  const mesh = models.mesh;
  if (!m || !mesh) return [f.note(CAM.noModel), ...rows];
  const b = meshBounds(mesh.positions);
  const size = b ? `${((b.max.x - b.min.x) * m.scale).toFixed(1)} × ${((b.max.y - b.min.y) * m.scale).toFixed(1)} × ${((b.max.z - b.min.z) * m.scale).toFixed(1)}` : '';
  return [
    f.note(CAM.modelInfo(m.name, m.triangles, size)),
    f.num(CAM.modelScale, m.scale, 0.1, (v) => (m.scale = Math.max(0.01, v))),
    f.num(CAM.modelCx, m.cx, 1, (v) => (m.cx = v)),
    f.num(CAM.modelCy, m.cy, 1, (v) => (m.cy = v)),
    f.num(CAM.modelTop, m.topZ, 0.5, (v) => (m.topZ = v)),
    f.action(
      CAM.fitModel,
      () => {
        if (!b) return;
        const s = stock();
        m.scale = Math.floor(Math.min((s.max.x - s.min.x) / (b.max.x - b.min.x), (s.max.y - s.min.y) / (b.max.y - b.min.y)) * 0.95 * 100) / 100;
        m.cx = (s.min.x + s.max.x) / 2;
        m.cy = (s.min.y + s.max.y) / 2;
      },
      CAM.fitModelHint,
    ),
    ...rows,
    f.action(CAM.clearModel, () => {
      delete j.model;
      models.set(undefined);
    }),
  ];
}

function millPanelSpec(tools: ToolTable, material: MaterialStore, models: ModelStore, stock: () => { min: P; max: P }): CamPanelSpec<CamJob> {
  const all = Object.entries(tools).map(([n, t]) => ({ n: Number(n), t }));
  /** 작업 종류에 맞는 첫 공구: 드릴 → 드릴, 모따기 → 모따기, 면삭 → 가장 큰 평엔드밀, 포켓 → 가장 작은 평엔드밀 */
  const defaultTool = (kind: CamOpKind): number => {
    const pick = (pred: (t: ToolTable[number]) => boolean, by?: (a: number, b: number) => number): number => {
      const hits = all.filter((x) => pred(x.t));
      if (by) hits.sort((a, b) => by(a.t.diameter, b.t.diameter));
      return hits[0]?.n ?? all.find((x) => x.t.kind !== 'drill')?.n ?? 1;
    };
    switch (kind) {
      case 'drill':
        return pick((t) => t.kind === 'drill' && (t.pointAngleDeg ?? 118) > 100);
      case 'chamfer':
        return pick((t) => t.kind === 'chamfer');
      case 'face':
        return all.some((x) => x.t.kind === 'face') ? pick((t) => t.kind === 'face', (a, b) => b - a) : pick((t) => t.kind === 'flat', (a, b) => b - a);
      case 'pocket':
        // 너무 가는 공구는 경로가 길어진다: Ø6 이상 중 가장 작은 것
        return pick((t) => t.kind === 'flat' && t.diameter >= 6, (a, b) => a - b);
      case 'contour':
        return pick((t) => t.kind === 'flat' || t.kind === 'bull');
      case 'surface-rough':
        return pick((t) => (t.kind === 'flat' || t.kind === 'bull') && t.diameter <= 16, (a, b) => b - a);
      case 'surface-finish':
        return pick((t) => t.kind === 'ball' && t.diameter <= 8, (a, b) => b - a);
    }
  };
  const isKind = (k: string): k is CamOpKind => k in OP_NAMES;

  return {
    addButtons: ADD_BUTTONS,
    opsHint: CAM.opsHint,
    newOp: (kind, ids, index) => {
      if (!isKind(kind)) return undefined;
      const toolNo = defaultTool(kind);
      const tool = tools[toolNo];
      if (!tool) return undefined;
      const rec = recommend(tool, material.get());
      const name = `${OP_NAMES[kind]} ${index}`;
      const id = newId('op');
      switch (kind) {
        case 'contour':
          return newContourOp(id, name, ids, toolNo, rec);
        case 'pocket':
          return newPocketOp(id, name, ids, toolNo, rec);
        case 'face':
          return newFaceOp(id, name, ids, toolNo, rec);
        case 'chamfer':
          return newChamferOp(id, name, ids, toolNo, rec);
        case 'drill':
          return newDrillOp(id, name, ids, toolNo, rec);
        case 'surface-rough':
          return newSurfaceRoughOp(id, name, toolNo, rec);
        case 'surface-finish':
          return newSurfaceFinishOp(id, name, toolNo, rec);
      }
    },
    jobFields: (j, f) => [
      f.num(CAM.programNumber, j.programNumber, 1, (v) => (j.programNumber = Math.round(v))),
      f.text(CAM.programName, j.programName, (v) => (j.programName = v)),
      f.num(CAM.safeZ, j.safeZ, 1, (v) => (j.safeZ = v)),
      f.num(CAM.clearance, j.clearance, 0.5, (v) => (j.clearance = v)),
      f.note(`${CAM.materialNow}: ${material.get().name}`),
      ...modelFields(j, f, models, stock),
    ],
    opFields: (op, f) => [...kindFields(op, f), ...feedFields(op, f)],
    tools: () => all.map(({ n, t }) => ({ n, label: t.name ?? t.kind, detail: [`Ø${t.diameter}`, `${CAM.flute} ${t.fluteLength}`] })),
    toolsNote: CAM.toolsNote,
    autoConditions: (op) => {
      const tool = tools[op.tool];
      if (!tool) return;
      const rec = recommend(tool, material.get());
      op.rpm = rec.rpm;
      op.feed = rec.feed;
      if (op.kind !== 'face' && op.kind !== 'drill') op.plungeFeed = rec.plungeFeed;
    },
  };
}

function kindFields(op: CamOp, f: FieldKit): HTMLElement[] {
  switch (op.kind) {
    case 'contour':
      return [
        f.choice(CAM.side, SIDES, op.side, (v) => (op.side = v)),
        f.num(CAM.depth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
        f.num(CAM.stepDown, op.stepDown, 0.5, (v) => (op.stepDown = Math.max(0.05, v))),
        f.num(CAM.lead, op.lead, 1, (v) => (op.lead = Math.max(0, v))),
      ];
    case 'pocket':
      return [
        f.num(CAM.depth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
        f.num(CAM.stepDown, op.stepDown, 0.5, (v) => (op.stepDown = Math.max(0.05, v))),
        f.num(CAM.stepover, op.stepoverPct, 5, (v) => (op.stepoverPct = Math.max(5, v))),
        f.num(CAM.wallStock, op.wallStock, 0.1, (v) => (op.wallStock = Math.max(0, v))),
        f.num(CAM.rampDeg, op.rampDeg, 1, (v) => (op.rampDeg = Math.min(45, Math.max(0, v)))),
      ];
    case 'face':
      return [
        f.num(CAM.faceDepth, op.depth, 0.1, (v) => (op.depth = Math.max(0, v))),
        f.num(CAM.stepDown, op.stepDown, 0.1, (v) => (op.stepDown = Math.max(0.05, v))),
        f.num(CAM.stepover, op.stepoverPct, 5, (v) => (op.stepoverPct = Math.max(5, v))),
        f.note(CAM.faceHint),
      ];
    case 'chamfer':
      return [
        f.choice(CAM.side, CHAMFER_SIDES, op.side, (v) => (op.side = v)),
        f.num(CAM.chamferWidth, op.width, 0.1, (v) => (op.width = Math.max(0, v))),
        f.num(CAM.tipClearance, op.tipClearance, 0.1, (v) => (op.tipClearance = Math.max(0, v))),
        f.num(CAM.lead, op.lead, 1, (v) => (op.lead = Math.max(0, v))),
      ];
    case 'drill':
      return [
        f.num(CAM.drillDepth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
        f.num(CAM.peck, op.peck, 0.5, (v) => (op.peck = Math.max(0, v))),
        f.num(CAM.retract, op.retract, 0.5, (v) => (op.retract = Math.max(0.1, v))),
      ];
    case 'surface-rough':
      return [
        f.num(CAM.stepDown, op.stepDown, 0.5, (v) => (op.stepDown = Math.max(0.1, v))),
        f.num(CAM.stepover, op.stepoverPct, 5, (v) => (op.stepoverPct = Math.max(5, v))),
        f.num(CAM.modelAllowance, op.allowance, 0.1, (v) => (op.allowance = Math.max(0, v))),
        f.note(CAM.surfaceRoughHint),
      ];
    case 'surface-finish':
      return [
        f.num(CAM.stepoverMm, op.stepover, 0.1, (v) => (op.stepover = Math.max(0.05, v))),
        f.choice(CAM.direction, DIRECTIONS, op.direction, (v) => (op.direction = v)),
        f.num(CAM.modelAllowance, op.allowance, 0.05, (v) => (op.allowance = v)),
        f.note(CAM.surfaceFinishHint),
      ];
  }
}

function feedFields(op: CamOp, f: FieldKit): HTMLElement[] {
  const rows = [f.num(CAM.rpm, op.rpm, 10, (v) => (op.rpm = Math.max(1, Math.round(v)))), f.num(CAM.feed, op.feed, 5, (v) => (op.feed = Math.max(1, Math.round(v))))];
  if (op.kind !== 'face' && op.kind !== 'drill') {
    rows.push(f.num(CAM.plunge, op.plungeFeed, 5, (v) => (op.plungeFeed = Math.max(1, Math.round(v)))));
  }
  return rows;
}
