/** 머시닝센터 CAM: 작업 종류·속성 칸·공구 표·G 코드 만들기·경로 표시 */

import { recommend } from '../../core/cam/feeds';
import { generateProgram } from '../../core/cam/generate';
import { newId, type P } from '../../core/cam/geometry';
import { emptyJob, isCamJob, newChamferOp, newContourOp, newDrillOp, newFaceOp, newPocketOp, type CamJob, type CamOp, type CamOpKind, type ContourSide } from '../../core/cam/job';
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
import type { PathOverlay } from './sketch';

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
];

const OP_NAMES: Record<CamOpKind, string> = {
  contour: CAM.contourName,
  drill: CAM.drillName,
  pocket: CAM.pocketName,
  face: CAM.faceName,
  chamfer: CAM.chamferName,
};

export function millCamMachine(setup: MachineSetup, sim: SimSetup, material: MaterialStore): CamMachine<CamJob> {
  const stock = (): { min: P; max: P } => stockWorkXY(setup, sim);
  return {
    storageKey: 'vcnc.cam.job',
    emptyJob,
    isJob: isCamJob,
    sketchTitle: CAM.sketchTitle,
    typedPlaceholder: CAM.typedPlaceholder,
    stock,
    panelSpec: () => millPanelSpec(sim.tools, material),
    generate: (job) => generateProgram(job, { tools: sim.tools, material: material.get(), stock: stock() }),
    analyze: (source) => {
      const check = checkProgram(source);
      const run = interpret(check.parse, setup);
      // 기계 좌표 → 작업 좌표 XY
      const o = setup.workOffsets.G54;
      const overlay: PathOverlay = { rapid: [], cut: [] };
      for (const m of run.timeline) {
        if (!isMotion(m)) continue;
        const pts = motionPolyline(m).map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
        (m.kind === 'rapid' ? overlay.rapid : overlay.cut).push(pts);
      }
      return { diagnostics: [...check.diagnostics, ...run.diagnostics], overlay };
    },
  };
}

function millPanelSpec(tools: ToolTable, material: MaterialStore): CamPanelSpec<CamJob> {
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
        return pick((t) => t.kind === 'drill');
      case 'chamfer':
        return pick((t) => t.kind === 'chamfer');
      case 'face':
        return pick((t) => t.kind === 'flat', (a, b) => b - a);
      case 'pocket':
        return pick((t) => t.kind === 'flat', (a, b) => a - b);
      case 'contour':
        return pick((t) => t.kind === 'flat' || t.kind === 'bull');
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
      }
    },
    jobFields: (j, f) => [
      f.num(CAM.programNumber, j.programNumber, 1, (v) => (j.programNumber = Math.round(v))),
      f.text(CAM.programName, j.programName, (v) => (j.programName = v)),
      f.num(CAM.safeZ, j.safeZ, 1, (v) => (j.safeZ = v)),
      f.num(CAM.clearance, j.clearance, 0.5, (v) => (j.clearance = v)),
      f.note(`${CAM.materialNow}: ${material.get().name}`),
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
      if (op.kind === 'contour' || op.kind === 'pocket' || op.kind === 'chamfer') op.plungeFeed = rec.plungeFeed;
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
  }
}

function feedFields(op: CamOp, f: FieldKit): HTMLElement[] {
  const rows = [f.num(CAM.rpm, op.rpm, 10, (v) => (op.rpm = Math.max(1, Math.round(v)))), f.num(CAM.feed, op.feed, 5, (v) => (op.feed = Math.max(1, Math.round(v))))];
  if (op.kind === 'contour' || op.kind === 'pocket' || op.kind === 'chamfer') {
    rows.push(f.num(CAM.plunge, op.plungeFeed, 5, (v) => (op.plungeFeed = Math.max(1, Math.round(v)))));
  }
  return rows;
}
