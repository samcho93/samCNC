/**
 * 2D 스케치 편집기 (SVG, 작업 좌표계 XY, Y 위쪽): 선·사각형·원·3점 원호·점 그리기, 고르기, 지우기.
 * - 스냅: 끝점·중심(가까우면 우선) → 격자. 좌표 직접 입력: "x,y" (절대), "@dx,dy" (마지막 점 기준), 원은 반지름 숫자.
 * - 보기: 휠 = 확대/축소 (커서 기준), 오른쪽·가운데 끌기 = 이동, [맞춤] = 소재 전체.
 * - 소재 윤곽(점선), 원점 축, 생성한 공구 경로(급속 점선·절삭 실선)를 겹쳐 그린다.
 */

import { arcThrough, dist, entitySeg, newId, normAngle, POINT_TOL, polar, segPoints, TAU, type Entity, type P } from '../../core/cam/geometry';
import { h } from '../dom';

export type SketchTool = 'select' | 'line' | 'rect' | 'circle' | 'arc' | 'point';

export interface SketchHost {
  entities(): readonly Entity[];
  /** 형상 추가 (되돌리기 기록은 받는 쪽에서) */
  addEntities(es: Entity[]): void;
  removeEntities(ids: readonly string[]): void;
  /** 고른 형상이 바뀜 */
  selectionChanged(ids: readonly string[]): void;
  /** 좌표·안내 표시 */
  status(text: string): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SNAP_PX = 10;
const HIT_PX = 7;
const ZOOM_STEP = 1.15;
const MIN_SCALE = 0.5;
const MAX_SCALE = 80;
const FIT_MARGIN = 1.15;
const DIGITS = 3;

const COLORS = {
  grid: '#2a333c',
  gridMajor: '#3b4752',
  axisX: '#e2564b',
  axisY: '#5bbf6a',
  stock: '#8a96a2',
  entity: '#e8eef3',
  selected: '#ffb547',
  preview: '#7fd0ff',
  snap: '#ffd84a',
  rapid: '#e0a33a',
  cut: '#52b7e8',
} as const;

/** 축 이름과 세로축 표시 배율 (선반: 가로 = Z, 세로 = 반경을 직경 X 로 보여 주고 입력받는다) */
export interface SketchAxes {
  x: string;
  y: string;
  yScale: number;
}

const PLANE_AXES: SketchAxes = { x: 'X', y: 'Y', yScale: 1 };

/** 스케치 아래에 까는 그림 (3D 모델 높이 그림), 스케치 좌표 범위 */
export interface SketchBackdrop {
  min: P;
  max: P;
  url: string;
}

export interface PathOverlay {
  rapid: P[][];
  cut: P[][];
}

export class SketchEditor {
  readonly element = h('div', 'cam-sketch');
  private readonly svg = document.createElementNS(SVG_NS, 'svg');
  private tool: SketchTool = 'select';
  private selected = new Set<string>();
  private picks: P[] = [];
  private cursor: P | undefined;
  private snapped: P | undefined;
  private center: P = { x: 40, y: 30 };
  private scale = 5;
  private gridStep = 1;
  private overlay: PathOverlay = { rapid: [], cut: [] };
  private stock: { min: P; max: P } | undefined;
  private backdrop: SketchBackdrop | undefined;
  private showPaths = true;
  private pan: { x: number; y: number; c: P } | undefined;

  constructor(
    private readonly host: SketchHost,
    private readonly axes: SketchAxes = PLANE_AXES,
  ) {
    this.svg.classList.add('cam-svg');
    this.element.append(this.svg);
    this.svg.addEventListener('pointerdown', (e) => this.onDown(e));
    this.svg.addEventListener('pointermove', (e) => this.onMove(e));
    this.svg.addEventListener('pointerup', () => (this.pan = undefined));
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    new ResizeObserver(() => this.render()).observe(this.element);
  }

  setTool(t: SketchTool): void {
    this.tool = t;
    this.picks = [];
    this.host.status(TOOL_HINT[t]);
    this.render();
  }

  get currentTool(): SketchTool {
    return this.tool;
  }

  setGrid(step: number): void {
    this.gridStep = step;
    this.render();
  }

  setStock(b: { min: P; max: P } | undefined): void {
    this.stock = b;
  }

  setBackdrop(b: SketchBackdrop | undefined): void {
    this.backdrop = b;
    this.render();
  }

  setPathsVisible(v: boolean): void {
    this.showPaths = v;
    this.render();
  }

  setOverlay(o: PathOverlay): void {
    this.overlay = o;
    this.render();
  }

  select(ids: readonly string[]): void {
    this.selected = new Set(ids);
    this.render();
  }

  get selection(): string[] {
    return [...this.selected];
  }

  /** 소재(없으면 형상) 전체가 보이게 */
  fit(): void {
    const b = this.stock;
    const { width, height } = this.size();
    if (!b || width === 0) return;
    this.center = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
    this.scale = Math.min(width / ((b.max.x - b.min.x) * FIT_MARGIN), height / ((b.max.y - b.min.y) * FIT_MARGIN));
    this.render();
  }

  /** 지우기 (Delete 키) */
  deleteSelection(): void {
    if (this.selected.size === 0) return;
    this.host.removeEntities([...this.selected]);
    this.selected.clear();
    this.host.selectionChanged([]);
    this.render();
  }

  /** 그리기 중 취소 (Esc) */
  cancel(): void {
    this.picks = [];
    this.render();
  }

  /** 좌표 직접 입력: "x,y" / "@dx,dy" / 반지름 숫자 (원 두 번째 입력) */
  typed(text: string): string {
    const t = text.trim();
    const last = this.picks.at(-1);
    if (this.tool === 'circle' && last && /^[+-]?\d*\.?\d+$/.test(t)) {
      const r = Number(t);
      if (!(r > 0)) return '반지름은 0 보다 커야 합니다.';
      this.place({ x: last.x + r, y: last.y });
      return '';
    }
    const m = /^(@)?\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)$/.exec(t);
    if (!m) return `형식: ${this.axes.x.toLowerCase()},${this.axes.y.toLowerCase()} 또는 @d${this.axes.x.toLowerCase()},d${this.axes.y.toLowerCase()}`;
    const x = Number(m[2]);
    const y = Number(m[3]) / this.axes.yScale;
    if (m[1] && !last) return '상대 좌표(@)는 첫 점 다음부터 쓸 수 있습니다.';
    this.place(m[1] && last ? { x: last.x + x, y: last.y + y } : { x, y });
    return '';
  }

  // ───────────── 입력 ─────────────

  private onDown(e: PointerEvent): void {
    if (e.button === 1 || e.button === 2) {
      this.pan = { x: e.clientX, y: e.clientY, c: { ...this.center } };
      this.svg.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const w = this.toWorld(e);
    if (this.tool === 'select') {
      const hit = this.hitTest(w);
      if (!e.shiftKey) {
        // 그냥 클릭: 끝점으로 이어진 형상 전체 (체인)
        this.selected = new Set(hit ? this.connected(hit) : []);
      } else if (hit) {
        if (this.selected.has(hit)) this.selected.delete(hit);
        else this.selected.add(hit);
      }
      this.host.selectionChanged([...this.selected]);
      this.render();
      return;
    }
    this.place(this.snapped ?? w);
  }

  /** 끝점을 같이 쓰는 선·원호를 따라간 형상 id (원·점은 혼자) */
  private connected(id: string): string[] {
    const ends = new Map<string, P[]>();
    for (const e of this.host.entities()) {
      const s = entitySeg(e);
      if (s && (e.kind === 'line' || e.kind === 'arc')) ends.set(e.id, [s.a, s.b]);
    }
    const start = ends.get(id);
    if (!start) return [id];
    const out = new Set([id]);
    const open: P[] = [...start];
    for (let p = open.pop(); p; p = open.pop()) {
      for (const [k, ps] of ends) {
        if (out.has(k) || !ps.some((q) => dist(p, q) <= POINT_TOL)) continue;
        out.add(k);
        open.push(...ps);
      }
    }
    return [...out];
  }

  private onMove(e: PointerEvent): void {
    if (this.pan) {
      this.center = { x: this.pan.c.x - (e.clientX - this.pan.x) / this.scale, y: this.pan.c.y + (e.clientY - this.pan.y) / this.scale };
      this.render();
      return;
    }
    const w = this.toWorld(e);
    this.snapped = this.tool === 'select' ? undefined : this.snap(w);
    this.cursor = this.snapped ?? w;
    const c = this.cursor;
    this.host.status(`${this.axes.x} ${c.x.toFixed(DIGITS)}  ${this.axes.y} ${(c.y * this.axes.yScale).toFixed(DIGITS)}   ${TOOL_HINT[this.tool]}`);
    this.render();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const before = this.toWorld(e);
    const k = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
    this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * k));
    const after = this.toWorld(e);
    this.center = { x: this.center.x + before.x - after.x, y: this.center.y + before.y - after.y };
    this.render();
  }

  /** 점 하나 찍기: 도구마다 필요한 점 수가 차면 형상을 만든다 */
  private place(p: P): void {
    this.picks.push(p);
    const [a, b, c] = this.picks;
    const out: Entity[] = [];
    switch (this.tool) {
      case 'point':
        out.push({ id: newId(), kind: 'point', p });
        this.picks = [];
        break;
      case 'line':
        if (a && b) {
          if (dist(a, b) > 1e-6) out.push({ id: newId(), kind: 'line', a, b });
          // 이어 그리기: 끝점이 다음 시작점
          this.picks = [b];
        }
        break;
      case 'rect':
        if (a && b) {
          const q = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
          for (let i = 0; i < 4; i++) {
            const s = q[i];
            const t = q[(i + 1) % 4];
            if (s && t && dist(s, t) > 1e-6) out.push({ id: newId(), kind: 'line', a: s, b: t });
          }
          this.picks = [];
        }
        break;
      case 'circle':
        if (a && b) {
          const r = dist(a, b);
          if (r > 1e-6) out.push({ id: newId(), kind: 'circle', c: a, r });
          this.picks = [];
        }
        break;
      case 'arc':
        if (a && b && c) {
          const arc = arcThrough(a, b, c);
          if (arc) out.push({ id: newId(), kind: 'arc', ...arc });
          this.picks = [];
        }
        break;
      case 'select':
        this.picks = [];
        break;
    }
    if (out.length > 0) this.host.addEntities(out);
    this.render();
  }

  // ───────────── 좌표·스냅·고르기 ─────────────

  private size(): { width: number; height: number } {
    const r = this.element.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }

  private toWorld(e: { clientX: number; clientY: number }): P {
    const r = this.svg.getBoundingClientRect();
    return {
      x: this.center.x + (e.clientX - r.left - r.width / 2) / this.scale,
      y: this.center.y - (e.clientY - r.top - r.height / 2) / this.scale,
    };
  }

  private px(p: P): { x: number; y: number } {
    const { width, height } = this.size();
    return { x: width / 2 + (p.x - this.center.x) * this.scale, y: height / 2 - (p.y - this.center.y) * this.scale };
  }

  /** 끝점·중심 스냅 (가까운 것), 없으면 격자 */
  private snap(w: P): P {
    const tol = SNAP_PX / this.scale;
    let best: P | undefined;
    let bestD = tol;
    for (const e of this.host.entities()) {
      for (const q of keyPoints(e)) {
        const d = dist(q, w);
        if (d < bestD) {
          best = q;
          bestD = d;
        }
      }
    }
    if (best) return best;
    const g = this.gridStep;
    return g > 0 ? { x: Math.round(w.x / g) * g, y: Math.round(w.y / g) * g } : w;
  }

  private hitTest(w: P): string | undefined {
    const tol = HIT_PX / this.scale;
    let best: string | undefined;
    let bestD = tol;
    for (const e of this.host.entities()) {
      const d = distanceTo(e, w);
      if (d < bestD) {
        best = e.id;
        bestD = d;
      }
    }
    return best;
  }

  // ───────────── 그리기 ─────────────

  private render(): void {
    const { width, height } = this.size();
    if (width === 0) return;
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const parts: string[] = [];
    // 격자
    const step = this.gridStep >= 1 ? this.gridStep : 1;
    const minor = step * this.scale >= 6 ? step : step * 10;
    const major = minor * 10;
    const w0 = { x: this.center.x - width / 2 / this.scale, y: this.center.y - height / 2 / this.scale };
    const w1 = { x: this.center.x + width / 2 / this.scale, y: this.center.y + height / 2 / this.scale };
    for (let x = Math.ceil(w0.x / minor) * minor; x <= w1.x; x += minor) {
      const p = this.px({ x, y: 0 }).x;
      parts.push(`<line x1="${p}" y1="0" x2="${p}" y2="${height}" stroke="${Math.abs(x % major) < 1e-6 ? COLORS.gridMajor : COLORS.grid}" />`);
    }
    for (let y = Math.ceil(w0.y / minor) * minor; y <= w1.y; y += minor) {
      const p = this.px({ x: 0, y }).y;
      parts.push(`<line x1="0" y1="${p}" x2="${width}" y2="${p}" stroke="${Math.abs(y % major) < 1e-6 ? COLORS.gridMajor : COLORS.grid}" />`);
    }
    // 소재
    if (this.stock) {
      const a = this.px(this.stock.min);
      const b = this.px(this.stock.max);
      parts.push(`<rect x="${a.x}" y="${b.y}" width="${b.x - a.x}" height="${a.y - b.y}" fill="rgba(138,150,162,0.08)" stroke="${COLORS.stock}" stroke-dasharray="6 4" />`);
    }
    if (this.backdrop) {
      const a = this.px(this.backdrop.min);
      const b = this.px(this.backdrop.max);
      parts.push(`<image href="${this.backdrop.url}" x="${a.x}" y="${b.y}" width="${b.x - a.x}" height="${a.y - b.y}" preserveAspectRatio="none" opacity="0.85" />`);
    }
    // 원점 축
    const o = this.px({ x: 0, y: 0 });
    parts.push(`<line x1="${o.x}" y1="${o.y}" x2="${o.x + 30}" y2="${o.y}" stroke="${COLORS.axisX}" stroke-width="2" />`);
    parts.push(`<line x1="${o.x}" y1="${o.y}" x2="${o.x}" y2="${o.y - 30}" stroke="${COLORS.axisY}" stroke-width="2" />`);
    // 공구 경로
    if (this.showPaths) {
      for (const poly of this.overlay.rapid) parts.push(this.polyline(poly, COLORS.rapid, 1, '4 3'));
      for (const poly of this.overlay.cut) parts.push(this.polyline(poly, COLORS.cut, 1.5));
    }
    // 형상
    for (const e of this.host.entities()) parts.push(this.entitySvg(e, this.selected.has(e.id) ? COLORS.selected : COLORS.entity, this.selected.has(e.id) ? 2.5 : 1.6));
    // 그리는 중
    const cur = this.cursor;
    if (cur && this.picks.length > 0) parts.push(...this.previewSvg(cur));
    if (this.snapped) {
      const s = this.px(this.snapped);
      parts.push(`<rect x="${s.x - 4}" y="${s.y - 4}" width="8" height="8" fill="none" stroke="${COLORS.snap}" />`);
    }
    this.svg.innerHTML = parts.join('');
  }

  private polyline(pts: readonly P[], color: string, w: number, dash?: string): string {
    const d = pts.map((p) => this.px(p)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    return `<polyline points="${d}" fill="none" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
  }

  private entitySvg(e: Entity, color: string, w: number): string {
    if (e.kind === 'point') {
      const p = this.px(e.p);
      return `<path d="M${p.x - 5} ${p.y}h10M${p.x} ${p.y - 5}v10" stroke="${color}" stroke-width="${w}" />`;
    }
    if (e.kind === 'circle') {
      const c = this.px(e.c);
      return `<circle cx="${c.x}" cy="${c.y}" r="${e.r * this.scale}" fill="none" stroke="${color}" stroke-width="${w}" />`;
    }
    const s = entitySeg(e);
    return s ? this.polyline(segPoints(s), color, w) : '';
  }

  private previewSvg(cur: P): string[] {
    const [a, b] = this.picks;
    if (!a) return [];
    const preview = (e: Entity): string => this.entitySvg(e, COLORS.preview, 1.2);
    switch (this.tool) {
      case 'line':
        return [preview({ id: '_', kind: 'line', a, b: cur })];
      case 'rect':
        return [
          { a, b: { x: cur.x, y: a.y } },
          { a: { x: cur.x, y: a.y }, b: cur },
          { a: cur, b: { x: a.x, y: cur.y } },
          { a: { x: a.x, y: cur.y }, b: a },
        ].map((l) => preview({ id: '_', kind: 'line', ...l }));
      case 'circle':
        return [preview({ id: '_', kind: 'circle', c: a, r: dist(a, cur) })];
      case 'arc': {
        if (!b) return [preview({ id: '_', kind: 'line', a, b: cur })];
        const arc = arcThrough(a, b, cur);
        return arc ? [preview({ id: '_', kind: 'arc', ...arc })] : [];
      }
      default:
        return [];
    }
  }
}

const TOOL_HINT: Record<SketchTool, string> = {
  select: '클릭: 이어진 형상 전체 고르기, Shift+클릭: 하나씩 더하기·빼기, Delete: 지우기',
  line: '선: 점을 차례로 찍으면 이어서 그립니다 (Esc: 끝)',
  rect: '사각형: 두 모서리',
  circle: '원: 중심 → 반지름 점 (또는 반지름 숫자 입력)',
  arc: '원호: 시작 → 지나는 점 → 끝',
  point: '점: 드릴 위치',
};

/** 스냅에 쓰는 점: 끝점·중심 */
function keyPoints(e: Entity): P[] {
  switch (e.kind) {
    case 'line':
      return [e.a, e.b];
    case 'circle':
      return [e.c];
    case 'arc':
      return [polar(e.c, e.r, e.start), polar(e.c, e.r, e.end), e.c];
    case 'point':
      return [e.p];
  }
}

/** 점에서 형상까지 거리 */
function distanceTo(e: Entity, w: P): number {
  switch (e.kind) {
    case 'point':
      return dist(e.p, w);
    case 'circle':
      return Math.abs(dist(e.c, w) - e.r);
    case 'line': {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((w.x - e.a.x) * dx + (w.y - e.a.y) * dy) / l2)) : 0;
      return dist(w, { x: e.a.x + dx * t, y: e.a.y + dy * t });
    }
    case 'arc': {
      const a = normAngle(Math.atan2(w.y - e.c.y, w.x - e.c.x) - e.start);
      const sweep = normAngle(e.end - e.start) || TAU;
      if (a <= sweep) return Math.abs(dist(e.c, w) - e.r);
      return Math.min(dist(w, polar(e.c, e.r, e.start)), dist(w, polar(e.c, e.r, e.end)));
    }
  }
}
