/**
 * 선반 CAM: XZ 반단면 스케치(가로 Z, 세로 반경 — 화면·입력은 직경 X), 작업 종류·속성 칸·공구 표,
 * G 코드 만들기, 실제 공구 끝 경로를 소재 좌표(끝면 Z0, 중심선 0)로 겹쳐 그리기.
 */

import { newId, type Entity, type P } from '../../core/cam/geometry';
import { recommendLathe } from '../../core/cam/lathe/feeds';
import { latheProfileFromMesh, longestAxis, type MeshAxis } from '../../core/cam/lathe/fromMesh';
import { generateLatheProgram } from '../../core/cam/lathe/generate';
import { parseStl } from '../../core/cam/surface/mesh';
import { emptyLatheJob, isLatheCamJob, newLatheOp, type LatheCamJob, type LatheOp, type LatheOpKind, type LatheProfileMode } from '../../core/cam/lathe/job';
import { isMotion } from '../../core/interp';
import { checkLatheProgram } from '../../core/lathe/check';
import { interpretLathe } from '../../core/lathe/interp';
import type { LatheSetup, LatheSimSetup, LatheToolDef } from '../../core/lathe/types';
import { motionPolyline } from '../../render/pathData';
import { latheDisplayMotions } from '../machines';
import type { MaterialStore } from '../materialStore';
import { CAM, CTRL } from '../strings';
import type { CamMachine } from './machine';
import type { CamPanelSpec, FieldKit } from './panel';
import type { PathOverlay } from './sketch';

const ADD_BUTTONS: readonly [LatheOpKind, string][] = [
  ['face', CAM.latheAddFace],
  ['profile', CAM.latheAddProfile],
  ['groove', CAM.latheAddGroove],
  ['thread', CAM.latheAddThread],
  ['drill', CAM.latheAddDrill],
];

const OP_NAMES: Record<LatheOpKind, string> = {
  face: CAM.latheFaceName,
  profile: CAM.latheProfileName,
  groove: CAM.latheGrooveName,
  thread: CAM.latheThreadName,
  drill: CAM.latheDrillName,
};

const MODES: readonly [LatheProfileMode, string][] = [
  ['rough-finish', CAM.modeRoughFinish],
  ['rough', CAM.modeRough],
  ['finish', CAM.modeFinish],
];

const NEED: Record<LatheOpKind, LatheToolDef['kind']> = { face: 'turning', profile: 'turning', groove: 'grooving', thread: 'threading', drill: 'drill' };

export function latheCamMachine(config: { setup: LatheSetup; sim: LatheSimSetup }, material: MaterialStore): CamMachine<LatheCamJob> {
  const { setup, sim } = config;
  return {
    storageKey: 'vcnc.cam.lathe.job',
    emptyJob: emptyLatheJob,
    isJob: isLatheCamJob,
    sketchTitle: CAM.latheSketchTitle,
    typedPlaceholder: CAM.latheTypedPlaceholder,
    axes: { x: 'Z', y: 'X', yScale: 2 },
    stock: () => ({ min: { x: -sim.stock.stickOut, y: 0 }, max: { x: sim.stock.faceAllowance, y: sim.stock.diameter / 2 } }),
    panelSpec: () => lathePanelSpec(sim, material),
    generate: (job) => generateLatheProgram(job, { tools: sim.tools, material: material.get(), stock: sim.stock }),
    analyze: (source) => {
      const check = checkLatheProgram(source);
      const run = interpretLathe(check.parse, setup);
      // 실제 공구 끝 (기계 좌표, x 반경) → 소재 좌표 (스케치 x = Z, y = 반경)
      const o = sim.stockOrigin;
      const overlay: PathOverlay = { rapid: [], cut: [] };
      for (const m of latheDisplayMotions(sim, run.timeline.filter(isMotion))) {
        const pts: P[] = motionPolyline(m).map((p) => ({ x: p.z - o.z, y: p.x - o.x }));
        (m.kind === 'rapid' ? overlay.rapid : overlay.cut).push(pts);
      }
      return { diagnostics: [...check.diagnostics, ...run.diagnostics], overlay };
    },
  };
}

function lathePanelSpec(sim: LatheSimSetup, material: MaterialStore): CamPanelSpec<LatheCamJob> {
  const all = Object.entries(sim.tools).map(([n, t]) => ({ n: Number(n), t }));
  const firstOf = (kind: LatheToolDef['kind'], pred: (t: LatheToolDef) => boolean = () => true): number | undefined => all.find((x) => x.t.kind === kind && pred(x.t))?.n;
  // 황삭 = 인선 R 이 가장 큰 외경 바이트, 정삭 = 가장 작은 (부절삭날 여유가 없는 쪽 먼저)
  const turning = all.filter((x) => x.t.kind === 'turning').sort((a, b) => b.t.noseRadius - a.t.noseRadius || (a.t.endClearanceDeg ?? 0) - (b.t.endClearanceDeg ?? 0));
  const roughTool = turning[0]?.n ?? 1;
  const finishTool = turning.find((x) => x.n !== roughTool && !x.t.endClearanceDeg)?.n ?? turning.at(-1)?.n ?? roughTool;
  const defaultTool = (kind: LatheOpKind): number => (kind === 'face' || kind === 'profile' ? roughTool : (firstOf(NEED[kind]) ?? roughTool));
  const isKind = (k: string): k is LatheOpKind => k in OP_NAMES;
  /** 마지막으로 본 작업 파일의 최고 회전수 (자동 조건) */
  let maxRpm = 2000;
  /** STL 의 주축 방향 (이 화면을 여는 동안만) */
  let stlAxis: 'auto' | MeshAxis = 'auto';
  const recFor = (op: LatheOp): ReturnType<typeof recommendLathe> => {
    const drill = sim.tools[op.tool]?.diameter ?? 5;
    const groove = op.kind === 'groove' ? op.topDia : sim.stock.diameter;
    const thread = op.kind === 'thread' ? op.majorDia : sim.stock.diameter;
    return recommendLathe(material.get(), maxRpm, { groove, thread, drill });
  };

  return {
    addButtons: ADD_BUTTONS,
    opsHint: CAM.latheOpsHint,
    newOp: (kind, ids, index, selected, job) => {
      if (!isKind(kind)) return undefined;
      const tool = defaultTool(kind);
      const op = newLatheOp(kind, newId('op'), `${OP_NAMES[kind]} ${index}`, ids, tool, recommendLathe(material.get(), job.maxRpm, { groove: 40, thread: 20, drill: sim.tools[tool]?.diameter ?? 5 }), { finishTool });
      // 홈·나사는 고른 형상에서 값을 가져오고, 형상 id 는 쓰지 않는다
      if (op.kind === 'groove' || op.kind === 'thread') {
        fromSelection(op, selected, sim);
        op.entityIds = [];
      }
      maxRpm = job.maxRpm;
      applyRec(op, recFor(op));
      return op;
    },
    jobFields: (j, f) => {
      maxRpm = j.maxRpm;
      return [
        f.num(CAM.programNumber, j.programNumber, 1, (v) => (j.programNumber = Math.round(v))),
        f.text(CAM.programName, j.programName, (v) => (j.programName = v)),
        f.num(CAM.latheMaxRpm, j.maxRpm, 100, (v) => (j.maxRpm = Math.max(100, Math.round(v)))),
        f.num(CAM.latheToolChangeX, j.toolChangeX, 10, (v) => (j.toolChangeX = v)),
        f.num(CAM.latheToolChangeZ, j.toolChangeZ, 10, (v) => (j.toolChangeZ = v)),
        f.num(CAM.latheApproachZ, j.approachZ, 0.5, (v) => (j.approachZ = Math.max(0.5, v))),
        f.note(`${CAM.materialNow}: ${material.get().name} · ${CAM.latheStockNote(sim.stock.diameter, sim.stock.faceAllowance, sim.stock.stickOut)}`),
        f.choice(CAM.latheStlAxis, STL_AXES, stlAxis, (v) => (stlAxis = v)),
        f.action(CAM.latheImportStl, () => importTurnStl(j, f, sim, stlAxis), CAM.latheImportStlHint),
      ];
    },
    opFields: (op, f, ctx) => opFields(op, f, ctx.selected, sim, turning.map((x) => [String(x.n), `T${String(x.n).padStart(2, '0')} ${x.t.name ?? ''}`] as const)),
    tools: () =>
      all.map(({ n, t }) => ({
        n,
        label: t.name ?? CTRL.latheToolKinds[t.kind],
        detail: [CTRL.latheToolKinds[t.kind], t.kind === 'grooving' ? `${CAM.latheWidth} ${t.width ?? 0}` : t.kind === 'drill' ? `Ø${t.diameter ?? 0}` : `R${t.noseRadius}`],
      })),
    toolsNote: CAM.latheToolsNote,
    autoConditions: (op) => applyRec(op, recFor(op)),
  };
}

const STL_AXES: readonly ['auto' | MeshAxis, string][] = [
  ['auto', CAM.latheStlAxisAuto],
  ['x', 'X'],
  ['y', 'Y'],
  ['z', 'Z'],
];

/** STL 회전체를 잘라 반단면 외경 형상(선)으로 스케치에 넣는다 */
function importTurnStl(j: LatheCamJob, f: FieldKit, sim: LatheSimSetup, axis: 'auto' | MeshAxis): void {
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
      const prof = latheProfileFromMesh(mesh, axis === 'auto' ? longestAxis(mesh) : axis);
      if (!prof || prof.entities.length === 0) {
        window.alert(CAM.stlEmpty);
        return;
      }
      f.later(() => j.entities.push(...prof.entities));
      const warn = prof.maxDiameter > sim.stock.diameter + 1e-6 ? `\n${CAM.latheStlTooBig(sim.stock.diameter)}` : prof.length > sim.stock.stickOut ? `\n${CAM.latheStlTooLong(sim.stock.stickOut)}` : '';
      window.alert(CAM.latheStlImported(prof.entities.length, prof.maxDiameter, prof.length) + warn);
    });
  });
  input.click();
}

function applyRec(op: LatheOp, rec: ReturnType<typeof recommendLathe>): void {
  switch (op.kind) {
    case 'face':
      op.vc = rec.vc;
      op.feed = rec.feed;
      return;
    case 'profile':
      op.vc = rec.vc;
      op.feed = rec.feed;
      op.finishVc = rec.finishVc;
      op.finishFeed = rec.finishFeed;
      return;
    case 'groove':
      op.rpm = rec.grooveRpm;
      op.feed = rec.grooveFeed;
      return;
    case 'thread':
      op.rpm = rec.threadRpm;
      return;
    case 'drill':
      op.rpm = rec.drillRpm;
      op.feed = rec.drillFeed;
      return;
  }
}

/** 고른 형상에서 홈·나사 값 가져오기: 가로선(같은 반경) = 홈 바닥 / 나사 바깥지름, 나머지 형상의 가장 큰 반경 = 홈 위 */
function fromSelection(op: LatheOp, selected: readonly Entity[], sim: LatheSimSetup): boolean {
  const lines = selected.filter((e): e is Extract<Entity, { kind: 'line' }> => e.kind === 'line');
  const flat = lines.filter((l) => Math.abs(l.a.y - l.b.y) < 1e-6).sort((a, b) => a.a.y - b.a.y)[0];
  if (op.kind === 'groove') {
    if (!flat) {
      op.topDia = sim.stock.diameter;
      return false;
    }
    op.zLeft = Math.min(flat.a.x, flat.b.x);
    op.width = Math.abs(flat.b.x - flat.a.x);
    op.bottomDia = 2 * flat.a.y;
    const others = lines.filter((l) => l !== flat).flatMap((l) => [l.a.y, l.b.y]);
    op.topDia = others.length > 0 ? 2 * Math.max(...others) : sim.stock.diameter;
    return true;
  }
  if (op.kind === 'thread') {
    const top = lines.filter((l) => Math.abs(l.a.y - l.b.y) < 1e-6).sort((a, b) => b.a.y - a.a.y)[0];
    if (!top) return false;
    op.majorDia = 2 * top.a.y;
    // 끝은 한 피치 남긴다 (어깨에 나사 바이트 옆날이 닿지 않게 — 보통 그 자리에 홈을 판다)
    op.zEnd = Math.min(top.a.x, top.b.x) + op.pitch;
    op.zStart = Math.max(top.a.x, top.b.x) + Math.max(3, 2 * op.pitch);
    return true;
  }
  return false;
}

function opFields(op: LatheOp, f: FieldKit, selected: () => Entity[], sim: LatheSimSetup, turning: readonly (readonly [string, string])[]): HTMLElement[] {
  const pick = (): void => void fromSelection(op, selected(), sim);
  switch (op.kind) {
    case 'face':
      return [
        f.num(CAM.latheVc, op.vc, 10, (v) => (op.vc = Math.max(1, Math.round(v)))),
        f.num(CAM.latheFeed, op.feed, 0.01, (v) => (op.feed = Math.max(0.01, v))),
        f.num(CAM.latheFaceStep, op.stepDown, 0.1, (v) => (op.stepDown = Math.max(0.05, v))),
        f.num(CAM.latheFinishZ, op.finishZ, 0.1, (v) => (op.finishZ = v)),
      ];
    case 'profile':
      return [
        f.choice(CAM.latheMode, MODES, op.mode, (v) => (op.mode = v)),
        f.choice(CAM.latheFinishTool, turning, String(op.finishTool), (v) => (op.finishTool = Number(v))),
        f.num(CAM.latheVc, op.vc, 10, (v) => (op.vc = Math.max(1, Math.round(v)))),
        f.num(CAM.latheFeed, op.feed, 0.01, (v) => (op.feed = Math.max(0.01, v))),
        f.num(CAM.latheFinishVc, op.finishVc, 10, (v) => (op.finishVc = Math.max(1, Math.round(v)))),
        f.num(CAM.latheFinishFeed, op.finishFeed, 0.01, (v) => (op.finishFeed = Math.max(0.01, v))),
        f.num(CAM.latheDepth, op.depth, 0.1, (v) => (op.depth = Math.max(0.05, v))),
        f.num(CAM.latheRetract, op.retract, 0.1, (v) => (op.retract = Math.max(0.05, v))),
        f.num(CAM.latheAllowX, op.allowX, 0.05, (v) => (op.allowX = Math.max(0, v))),
        f.num(CAM.latheAllowZ, op.allowZ, 0.05, (v) => (op.allowZ = Math.max(0, v))),
        f.note(CAM.latheProfileHint),
      ];
    case 'groove':
      return [
        f.num(CAM.latheZLeft, op.zLeft, 0.5, (v) => (op.zLeft = v)),
        f.num(CAM.latheWidth, op.width, 0.5, (v) => (op.width = Math.max(0.1, v))),
        f.num(CAM.latheBottomDia, op.bottomDia, 0.5, (v) => (op.bottomDia = Math.max(0, v))),
        f.num(CAM.latheTopDia, op.topDia, 0.5, (v) => (op.topDia = Math.max(0, v))),
        f.num(CAM.lathePeck, op.peck, 0.1, (v) => (op.peck = Math.max(0.05, v))),
        f.num(CAM.rpm, op.rpm, 10, (v) => (op.rpm = Math.max(1, Math.round(v)))),
        f.num(CAM.latheFeed, op.feed, 0.01, (v) => (op.feed = Math.max(0.005, v))),
        f.action(CAM.latheFromSelection, pick, CAM.latheGrooveFromHint),
      ];
    case 'thread':
      return [
        f.num(CAM.latheMajorDia, op.majorDia, 0.1, (v) => (op.majorDia = Math.max(1, v))),
        f.num(CAM.lathePitch, op.pitch, 0.25, (v) => (op.pitch = Math.max(0.2, v))),
        f.num(CAM.latheZStart, op.zStart, 0.5, (v) => (op.zStart = v)),
        f.num(CAM.latheZEnd, op.zEnd, 0.5, (v) => (op.zEnd = v)),
        f.num(CAM.latheFirstCut, op.firstCut, 0.05, (v) => (op.firstCut = Math.max(0.01, v))),
        f.num(CAM.latheMinCut, op.minCut, 0.01, (v) => (op.minCut = Math.max(0.01, v))),
        f.num(CAM.latheFinishAllow, op.finishAllow, 0.01, (v) => (op.finishAllow = Math.max(0, v))),
        f.num(CAM.latheFinishPasses, op.finishPasses, 1, (v) => (op.finishPasses = Math.max(1, Math.round(v)))),
        f.num(CAM.rpm, op.rpm, 10, (v) => (op.rpm = Math.max(1, Math.round(v)))),
        f.note(CAM.latheThreadNote(op.majorDia, op.pitch)),
        f.action(CAM.latheFromSelection, pick, CAM.latheThreadFromHint),
      ];
    case 'drill':
      return [
        f.num(CAM.drillDepth, op.depth, 0.5, (v) => (op.depth = Math.max(0, v))),
        f.num(CAM.peck, op.peck, 0.5, (v) => (op.peck = Math.max(0, v))),
        f.num(CAM.rpm, op.rpm, 10, (v) => (op.rpm = Math.max(1, Math.round(v)))),
        f.num(CAM.latheFeed, op.feed, 0.005, (v) => (op.feed = Math.max(0.005, v))),
      ];
  }
}
