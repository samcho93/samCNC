/**
 * 한 장짜리 도면: 3각법 배치 (정면도 위에 평면도, 오른쪽에 우측면도), 테두리, 표제란, 치수.
 * 용지 크기·축척은 고르거나 자동 (3면도와 치수가 들어가는 가장 큰 표준 축척).
 */

import { fmt } from './millViews';
import type { DimSpec, Layer, P2, PaperSize, Sheet, SheetEntity, ThreeViews, TitleInfo, ViewGeom } from './types';

export const PAPERS: Record<PaperSize, { w: number; h: number }> = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 } };
/** 표준 축척 (큰 것부터) */
export const SCALES = [5, 2, 1, 0.5, 0.2, 0.1] as const;

const MARGIN = 10;
const TITLE_W = 140;
const TITLE_ROW = 8;
const TITLE_ROWS = 4;
const TITLE_H = TITLE_ROW * TITLE_ROWS;
const TITLE_COLS = [20, 50, 20, 50] as const;
/** 치수: 글자 높이, 화살표, 보조선 틈·넘침, 첫 줄·줄 간격 [용지 mm] */
const DIM_TEXT = 3.5;
const ARROW_L = 3;
const ARROW_HALF = 0.5;
const EXT_GAP = 1;
const EXT_OVER = 2;
const DIM_FIRST = 8;
const DIM_PITCH = 7;
/** 뷰 사이 최소 간격 */
const VIEW_GAP = 15;
/** 지시선 길이·어깨 */
const LEADER = 8;
const SHOULDER = 4;
/** 오른쪽 호칭 열: 뷰에서 떨어진 거리, 줄 간격, 글자 폭 비율 */
const NOTE_COL_GAP = 9;
const NOTE_SPACING = 5.5;
const CHAR_W = 0.85;

export function scaleLabel(s: number): string {
  return s >= 1 ? `${fmt(s)}:1` : `1:${fmt(1 / s)}`;
}

interface Margins {
  left: number;
  right: number;
  above: number;
  below: number;
}

/** 뷰 둘레에 치수가 차지하는 여백 [용지 mm] */
function margins(v: ViewGeom): Margins {
  const m: Margins = { left: 3, right: 3, above: 3, below: 3 };
  for (const d of v.dims) {
    if (d.kind === 'h') m[d.side] = Math.max(m[d.side], DIM_FIRST + d.tier * DIM_PITCH + DIM_TEXT + 2);
    if (d.kind === 'v') m[d.side] = Math.max(m[d.side], DIM_FIRST + d.tier * DIM_PITCH + DIM_TEXT + 2);
    if (d.kind === 'note' && d.column) m.right = Math.max(m.right, NOTE_COL_GAP + 2 + [...d.text].length * DIM_TEXT * CHAR_W);
  }
  return m;
}

const width = (v: ViewGeom): number => v.box.max.x - v.box.min.x;
const height = (v: ViewGeom): number => v.box.max.y - v.box.min.y;

/** 축척 s 에서 3면도 배치가 차지하는 크기 */
function layoutSize(views: ThreeViews, s: number): { w: number; h: number; mf: Margins; mt: Margins; mr: Margins; gx: number; gy: number } {
  const mf = margins(views.front);
  const mt = margins(views.top);
  const mr = margins(views.right);
  const gx = Math.max(VIEW_GAP, mf.right + mr.left);
  const gy = Math.max(VIEW_GAP, mf.above + mt.below);
  // 평면도 오른쪽(호칭 열) 은 우측면도 위 빈자리를 쓴다
  const w = Math.max(mf.left, mt.left) + Math.max(width(views.front), width(views.top)) * s + Math.max(gx + width(views.right) * s + mr.right, mt.right);
  const h = Math.max(mf.below, mr.below) + Math.max(height(views.front), height(views.right)) * s + gy + height(views.top) * s + mt.above;
  return { w, h, mf, mt, mr, gx, gy };
}

/** 표제란을 피해 쓸 수 있는 두 영역 (표제란 위, 표제란 왼쪽) */
function areas(paper: PaperSize): { x: number; y: number; w: number; h: number }[] {
  const { w, h } = PAPERS[paper];
  const iw = w - 2 * MARGIN;
  const ih = h - 2 * MARGIN;
  return [
    { x: MARGIN, y: MARGIN + TITLE_H + 4, w: iw, h: ih - TITLE_H - 4 },
    { x: MARGIN, y: MARGIN, w: iw - TITLE_W - 4, h: ih },
  ];
}

/** 들어가는 가장 큰 표준 축척 (없으면 가장 작은 것) */
export function autoScale(views: ThreeViews, paper: PaperSize): number {
  for (const s of SCALES) {
    const sz = layoutSize(views, s);
    if (areas(paper).some((a) => sz.w <= a.w && sz.h <= a.h)) return s;
  }
  return SCALES[SCALES.length - 1] ?? 1;
}

/** 자동 용지: A4 에서 1:1 이상이 되면 A4, 아니면 A3 (A3 에서도 줄여야 하면 A4 로 줄인다) */
export function autoPaper(views: ThreeViews): PaperSize {
  if (autoScale(views, 'A4') >= 1) return 'A4';
  if (autoScale(views, 'A3') >= 1) return 'A3';
  return 'A4';
}

export function buildSheet(views: ThreeViews, title: TitleInfo, paper: PaperSize, scale: number): Sheet {
  const { w: PW, h: PH } = PAPERS[paper];
  const out: SheetEntity[] = [];
  const sz = layoutSize(views, scale);
  const area = areas(paper).find((a) => sz.w <= a.w && sz.h <= a.h) ?? areas(paper)[0];
  if (!area) throw new Error('no drawing area');
  // 배치: 영역 가운데
  const x0 = area.x + Math.max(0, (area.w - sz.w) / 2) + Math.max(sz.mf.left, sz.mt.left);
  const y0 = area.y + Math.max(0, (area.h - sz.h) / 2) + Math.max(sz.mf.below, sz.mr.below);
  const fw = Math.max(width(views.front), width(views.top)) * scale;
  const fh = Math.max(height(views.front), height(views.right)) * scale;
  // 정면도 (x0, y0), 평면도는 위 (X 맞춤), 우측면도는 오른쪽 (Z 맞춤)
  place(out, views.front, x0 - views.front.box.min.x * scale, y0 - views.front.box.min.y * scale, scale);
  place(out, views.top, x0 - views.top.box.min.x * scale, y0 + fh + sz.gy - views.top.box.min.y * scale, scale);
  // 우측면도의 세로 좌표는 정면도와 같은 높이(Z·반경) 이므로 같은 원점을 쓴다
  place(out, views.right, x0 + fw + sz.gx - views.right.box.min.x * scale, y0 - views.front.box.min.y * scale, scale);
  border(out, PW, PH);
  titleBlock(out, PW, title, scaleLabel(scale));
  return { paper, width: PW, height: PH, scale, entities: out };
}

const LAYER_OF: Record<string, Layer> = { visible: 'outline', hidden: 'hidden', center: 'center', thin: 'thin' };

/** 뷰를 용지 좌표 (ox + x·s, oy + y·s) 로 옮겨 그리고 치수를 붙인다 */
function place(out: SheetEntity[], v: ViewGeom, ox: number, oy: number, s: number): void {
  const T = (p: P2): P2 => ({ x: ox + p.x * s, y: oy + p.y * s });
  for (const g of v.segs) {
    const a = T(g.a);
    const b = T(g.b);
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.05) continue;
    out.push({ type: 'line', layer: LAYER_OF[g.kind] ?? 'outline', a, b });
  }
  for (const c of v.circles) {
    const layer = LAYER_OF[c.kind] ?? 'outline';
    if (c.a0 === undefined || c.a1 === undefined) out.push({ type: 'circle', layer, c: T(c.c), r: c.r * s });
    else out.push({ type: 'arc', layer, c: T(c.c), r: c.r * s, a0: c.a0, a1: c.a1 });
  }
  const box = { min: T(v.box.min), max: T(v.box.max) };
  const column: Extract<DimSpec, { kind: 'note' }>[] = [];
  for (const d of v.dims) {
    if (d.kind === 'note' && d.column) column.push(d);
    else dim(out, d, T, box);
  }
  noteColumn(out, column, T, box);
}

/** 호칭을 뷰 오른쪽에 위에서부터 겹치지 않게 늘어놓고, 각 구멍에서 지시선을 긋는다 */
function noteColumn(out: SheetEntity[], notes: Extract<DimSpec, { kind: 'note' }>[], T: (p: P2) => P2, box: { min: P2; max: P2 }): void {
  let prev = Infinity;
  for (const n of [...notes].sort((a, b) => b.at.y - a.at.y)) {
    const a = T(n.at);
    const y = Math.min(a.y + 3, prev - NOTE_SPACING);
    prev = y;
    const b = { x: box.max.x + NOTE_COL_GAP - SHOULDER, y };
    const c = { x: box.max.x + NOTE_COL_GAP, y };
    line(out, 'dim', a, b);
    line(out, 'dim', b, c);
    arrow(out, a, b);
    text(out, { x: c.x + 1, y }, n.text, 'left', 'middle');
  }
}

function dim(out: SheetEntity[], d: DimSpec, T: (p: P2) => P2, box: { min: P2; max: P2 }): void {
  if (d.kind === 'h') {
    const p1 = T({ x: d.x1, y: d.o1 ?? d.y });
    const p2 = T({ x: d.x2, y: d.o2 ?? d.y });
    const sign = d.side === 'above' ? 1 : -1;
    const yd = d.side === 'above' ? box.max.y + DIM_FIRST + d.tier * DIM_PITCH : box.min.y - DIM_FIRST - d.tier * DIM_PITCH;
    for (const p of [p1, p2]) line(out, 'dim', { x: p.x, y: p.y + sign * EXT_GAP }, { x: p.x, y: yd + sign * EXT_OVER });
    dimLine(out, { x: p1.x, y: yd }, { x: p2.x, y: yd });
    const label = d.text ?? fmt(Math.abs(d.x2 - d.x1));
    // 짧은 치수는 글자를 보조선 바깥(오른쪽) 에
    if (Math.abs(p2.x - p1.x) < textWidth(label) + 2) text(out, { x: Math.max(p1.x, p2.x) + ARROW_L + 2, y: yd + 0.8 }, label, 'left', 'bottom');
    else text(out, { x: (p1.x + p2.x) / 2, y: yd + 0.8 }, label, 'center', 'bottom');
    return;
  }
  if (d.kind === 'v') {
    const p1 = T({ x: d.o1 ?? d.x, y: d.y1 });
    const p2 = T({ x: d.o2 ?? d.x, y: d.y2 });
    const sign = d.side === 'right' ? 1 : -1;
    const xd = d.side === 'right' ? box.max.x + DIM_FIRST + d.tier * DIM_PITCH : box.min.x - DIM_FIRST - d.tier * DIM_PITCH;
    for (const p of [p1, p2]) line(out, 'dim', { x: p.x + sign * EXT_GAP, y: p.y }, { x: xd + sign * EXT_OVER, y: p.y });
    dimLine(out, { x: xd, y: p1.y }, { x: xd, y: p2.y });
    const label = d.text ?? fmt(Math.abs(d.y2 - d.y1));
    // 짧은 치수는 글자를 보조선 바깥(위) 에
    if (Math.abs(p2.y - p1.y) < textWidth(label) + 2) text(out, { x: xd - 0.8, y: Math.max(p1.y, p2.y) + ARROW_L + 2 }, label, 'left', 'bottom', 90);
    else text(out, { x: xd - 0.8, y: (p1.y + p2.y) / 2 }, label, 'center', 'bottom', 90);
    return;
  }
  if (d.kind === 'dia') {
    const a = T({ x: d.x, y: -d.r });
    const b = T({ x: d.x, y: d.r });
    dimLine(out, a, b);
    text(out, { x: a.x - 0.8, y: (a.y + b.y) / 2 + (b.y - a.y) / 4 }, d.text ?? `Ø${fmt(2 * d.r)}`, 'center', 'bottom', 90);
    return;
  }
  // 지시선: 화살표 → 꺾은 점 → 어깨 → 문자
  const a = T(d.at);
  const b = { x: a.x + d.dir.x * LEADER, y: a.y + d.dir.y * LEADER };
  const sx = d.dir.x >= 0 ? 1 : -1;
  const c = { x: b.x + sx * SHOULDER, y: b.y };
  line(out, 'dim', a, b);
  line(out, 'dim', b, c);
  arrow(out, a, b);
  text(out, { x: c.x + sx * 1, y: c.y }, d.text, sx > 0 ? 'left' : 'right', 'middle');
}

/** 양쪽 화살표 치수선 (짧으면 화살표를 바깥으로) */
function dimLine(out: SheetEntity[], a: P2, b: P2): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  if (len >= 2 * ARROW_L + 1) {
    line(out, 'dim', a, b);
    arrow(out, a, { x: a.x + u.x, y: a.y + u.y });
    arrow(out, b, { x: b.x - u.x, y: b.y - u.y });
  } else {
    const ea = { x: a.x - u.x * (ARROW_L + 2), y: a.y - u.y * (ARROW_L + 2) };
    const eb = { x: b.x + u.x * (ARROW_L + 2), y: b.y + u.y * (ARROW_L + 2) };
    line(out, 'dim', ea, eb);
    arrow(out, a, ea);
    arrow(out, b, eb);
  }
}

/** 끝이 tip, from 쪽에서 오는 화살표 */
function arrow(out: SheetEntity[], tip: P2, from: P2): void {
  const len = Math.hypot(from.x - tip.x, from.y - tip.y) || 1;
  const u = { x: (from.x - tip.x) / len, y: (from.y - tip.y) / len };
  const base = { x: tip.x + u.x * ARROW_L, y: tip.y + u.y * ARROW_L };
  out.push({
    type: 'solid',
    layer: 'dim',
    pts: [tip, { x: base.x - u.y * ARROW_HALF, y: base.y + u.x * ARROW_HALF }, { x: base.x + u.y * ARROW_HALF, y: base.y - u.x * ARROW_HALF }],
  });
}

function line(out: SheetEntity[], layer: Layer, a: P2, b: P2): void {
  out.push({ type: 'line', layer, a, b });
}

function text(out: SheetEntity[], p: P2, t: string, align: 'left' | 'center' | 'right', valign: 'bottom' | 'middle', rot?: number, h = DIM_TEXT, layer: Layer = 'dim'): void {
  const e: SheetEntity = { type: 'text', layer, p, h, text: t, align, valign };
  if (rot) e.rot = rot;
  out.push(e);
}

/** 테두리 (여백 10) + 네 변 가운데 중심 표시 */
function border(out: SheetEntity[], W: number, H: number): void {
  const p = [
    { x: MARGIN, y: MARGIN },
    { x: W - MARGIN, y: MARGIN },
    { x: W - MARGIN, y: H - MARGIN },
    { x: MARGIN, y: H - MARGIN },
  ];
  for (let k = 0; k < 4; k++) line(out, 'border', p[k] as P2, p[(k + 1) % 4] as P2);
  line(out, 'border', { x: W / 2, y: 0 }, { x: W / 2, y: MARGIN });
  line(out, 'border', { x: W / 2, y: H }, { x: W / 2, y: H - MARGIN });
  line(out, 'border', { x: 0, y: H / 2 }, { x: MARGIN, y: H / 2 });
  line(out, 'border', { x: W, y: H / 2 }, { x: W - MARGIN, y: H / 2 });
}

/** 표제란 (오른쪽 아래): 도명·척도 / 도번·투상법 / 재질·날짜 / 작성·기계 */
function titleBlock(out: SheetEntity[], W: number, t: TitleInfo, scale: string): void {
  const x0 = W - MARGIN - TITLE_W;
  const y0 = MARGIN;
  const xs = [x0];
  for (const c of TITLE_COLS) xs.push((xs.at(-1) ?? x0) + c);
  // 바깥 테두리 (굵게), 안쪽 칸 (가늘게)
  line(out, 'border', { x: x0, y: y0 }, { x: x0, y: y0 + TITLE_H });
  line(out, 'border', { x: x0, y: y0 + TITLE_H }, { x: x0 + TITLE_W, y: y0 + TITLE_H });
  for (let r = 1; r < TITLE_ROWS; r++) line(out, 'thin', { x: x0, y: y0 + r * TITLE_ROW }, { x: x0 + TITLE_W, y: y0 + r * TITLE_ROW });
  for (let c = 1; c < xs.length - 1; c++) line(out, 'thin', { x: xs[c] ?? x0, y: y0 }, { x: xs[c] ?? x0, y: y0 + TITLE_H });
  const rows: [string, string, string, string][] = [
    ['도 명', t.name, '척 도', scale],
    ['도 번', t.number, '투상법', '3각법'],
    ['재 질', t.material, '날 짜', t.date],
    ['작 성', t.author, '기 계', t.machine],
  ];
  rows.forEach((row, r) => {
    const y = y0 + TITLE_H - (r + 0.5) * TITLE_ROW;
    row.forEach((s, c) => {
      const xa = xs[c] ?? x0;
      const xb = xs[c + 1] ?? x0;
      const label = c % 2 === 0;
      if (label) text(out, { x: (xa + xb) / 2, y }, s, 'center', 'middle', undefined, 3, 'title');
      else text(out, { x: xa + 2, y }, fitText(s, xb - xa - 4, 3.5), 'left', 'middle', undefined, 3.5, 'title');
    });
  });
  // 3각법 기호: 원뿔대 정면(사다리꼴) 오른쪽에 측면(동심원)
  const sx = (xs[3] ?? x0) + 28;
  const sy = y0 + TITLE_H - 1.5 * TITLE_ROW;
  const trap: P2[] = [
    { x: sx, y: sy - 1.2 },
    { x: sx + 6, y: sy - 2.4 },
    { x: sx + 6, y: sy + 2.4 },
    { x: sx, y: sy + 1.2 },
  ];
  for (let k = 0; k < 4; k++) line(out, 'thin', trap[k] as P2, trap[(k + 1) % 4] as P2);
  out.push({ type: 'circle', layer: 'thin', c: { x: sx + 12, y: sy }, r: 2.4 }, { type: 'circle', layer: 'thin', c: { x: sx + 12, y: sy }, r: 1.2 });
  text(out, { x: x0, y: y0 + TITLE_H + 1.5 }, '치수 단위: mm', 'left', 'bottom', undefined, 2.5, 'title');
}

/** 치수 글자 폭 어림 [용지 mm] (숫자는 높이의 0.6 배쯤) */
function textWidth(s: string): number {
  return [...s].length * DIM_TEXT * 0.62;
}

/** 칸 너비를 넘는 글은 줄인다 (글자 폭 ≈ 높이 × 0.9, 한글 기준) */
function fitText(s: string, w: number, h: number): string {
  const max = Math.floor(w / (h * 0.9));
  return [...s].length > max ? [...s].slice(0, Math.max(1, max - 1)).join('') + '..' : s;
}
