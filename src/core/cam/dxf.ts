/**
 * DXF 가져오기 (ASCII DXF 의 ENTITIES 구역만): LINE, ARC, CIRCLE, POINT, LWPOLYLINE(볼록 bulge 포함), POLYLINE/VERTEX.
 * 단위는 mm 로 본다 ($INSUNITS 가 인치(1)면 25.4 배). 지원하지 않는 형상은 건너뛰고 개수를 알려 준다.
 * 블록(INSERT)·스플라인·타원·문자는 읽지 않는다.
 */

import { newId, type Entity, type P } from './geometry';

export interface DxfResult {
  entities: Entity[];
  /** 건너뛴 형상 종류별 개수 */
  skipped: Record<string, number>;
  /** 파일을 읽지 못한 이유 (없으면 성공) */
  error?: 'format';
}

const MM_PER_INCH = 25.4;
const DEG = Math.PI / 180;

interface Pair {
  code: number;
  value: string;
}

function pairs(text: string): Pair[] {
  const lines = text.split(/\r?\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number((lines[i] ?? '').trim());
    if (!Number.isFinite(code)) return [];
    out.push({ code, value: (lines[i + 1] ?? '').trim() });
  }
  return out;
}

export function parseDxf(text: string): DxfResult {
  const ps = pairs(text);
  if (ps.length === 0 || !ps.some((p) => p.code === 0 && p.value === 'SECTION')) return { entities: [], skipped: {}, error: 'format' };

  // 단위
  let scale = 1;
  const unitsAt = ps.findIndex((p) => p.code === 9 && p.value === '$INSUNITS');
  if (unitsAt >= 0 && ps[unitsAt + 1]?.code === 70 && ps[unitsAt + 1]?.value === '1') scale = MM_PER_INCH;

  // ENTITIES 구역
  let i = ps.findIndex((p, k) => p.code === 2 && p.value === 'ENTITIES' && ps[k - 1]?.value === 'SECTION');
  if (i < 0) return { entities: [], skipped: {}, error: 'format' };
  i++;
  const entities: Entity[] = [];
  const skipped: Record<string, number> = {};
  const num = (g: Pair[], code: number, def = 0): number => {
    const v = g.find((p) => p.code === code);
    return v ? Number(v.value) * (code === 50 || code === 51 || code === 42 || code === 70 ? 1 : scale) : def;
  };

  while (i < ps.length) {
    const head = ps[i];
    if (!head || (head.code === 0 && head.value === 'ENDSEC')) break;
    if (head.code !== 0) {
      i++;
      continue;
    }
    const type = head.value;
    let j = i + 1;
    while (j < ps.length && ps[j]?.code !== 0) j++;
    const g = ps.slice(i + 1, j);
    switch (type) {
      case 'LINE':
        entities.push({ id: newId(), kind: 'line', a: { x: num(g, 10), y: num(g, 20) }, b: { x: num(g, 11), y: num(g, 21) } });
        break;
      case 'ARC':
        entities.push({ id: newId(), kind: 'arc', c: { x: num(g, 10), y: num(g, 20) }, r: num(g, 40), start: num(g, 50) * DEG, end: num(g, 51) * DEG });
        break;
      case 'CIRCLE':
        entities.push({ id: newId(), kind: 'circle', c: { x: num(g, 10), y: num(g, 20) }, r: num(g, 40) });
        break;
      case 'POINT':
        entities.push({ id: newId(), kind: 'point', p: { x: num(g, 10), y: num(g, 20) } });
        break;
      case 'LWPOLYLINE':
        entities.push(...lwpolyline(g, scale));
        break;
      case 'POLYLINE': {
        // VERTEX 들을 SEQEND 까지 모은다
        const verts: { p: P; bulge: number }[] = [];
        const closed = (num(g, 70) & 1) === 1;
        let k = j;
        while (k < ps.length && !(ps[k]?.code === 0 && ps[k]?.value === 'SEQEND')) {
          if (ps[k]?.code === 0 && ps[k]?.value === 'VERTEX') {
            let e = k + 1;
            while (e < ps.length && ps[e]?.code !== 0) e++;
            const vg = ps.slice(k + 1, e);
            verts.push({ p: { x: num(vg, 10), y: num(vg, 20) }, bulge: num(vg, 42) });
            k = e;
          } else k++;
        }
        entities.push(...polyEntities(verts, closed));
        j = k + 1;
        break;
      }
      case 'SEQEND':
      case 'VERTEX':
        break;
      default:
        skipped[type] = (skipped[type] ?? 0) + 1;
    }
    i = j;
  }
  return { entities, skipped };
}

function lwpolyline(g: Pair[], scale: number): Entity[] {
  const closed = (Number(g.find((p) => p.code === 70)?.value ?? 0) & 1) === 1;
  const verts: { p: P; bulge: number }[] = [];
  for (const p of g) {
    if (p.code === 10) verts.push({ p: { x: Number(p.value) * scale, y: 0 }, bulge: 0 });
    else if (p.code === 20) {
      const v = verts.at(-1);
      if (v) v.p.y = Number(p.value) * scale;
    } else if (p.code === 42) {
      const v = verts.at(-1);
      if (v) v.bulge = Number(p.value);
    }
  }
  return polyEntities(verts, closed);
}

/** 꼭짓점 + bulge(= tan(사잇각/4), + 는 반시계) → 선·원호 */
function polyEntities(verts: { p: P; bulge: number }[], closed: boolean): Entity[] {
  const out: Entity[] = [];
  const n = verts.length;
  const count = closed ? n : n - 1;
  for (let k = 0; k < count; k++) {
    const v0 = verts[k];
    const v1 = verts[(k + 1) % n];
    if (!v0 || !v1) continue;
    const a = v0.p;
    const b = v1.p;
    if (Math.abs(v0.bulge) < 1e-9) {
      out.push({ id: newId(), kind: 'line', a: { ...a }, b: { ...b } });
      continue;
    }
    const theta = 4 * Math.atan(v0.bulge);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const r = Math.abs(chord / (2 * Math.sin(theta / 2)));
    // 현 중점에서 중심까지 (bulge 부호 쪽 왼편)
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const h = r * Math.cos(theta / 2) * Math.sign(theta);
    const ux = (b.x - a.x) / chord;
    const uy = (b.y - a.y) / chord;
    const c = { x: mx - uy * h, y: my + ux * h };
    const sa = Math.atan2(a.y - c.y, a.x - c.x);
    const ea = Math.atan2(b.y - c.y, b.x - c.x);
    out.push(theta > 0 ? { id: newId(), kind: 'arc', c, r, start: sa, end: ea } : { id: newId(), kind: 'arc', c, r, start: ea, end: sa });
  }
  return out;
}

/** 형상 → DXF (R12 에 가까운 단순 형식, 저장용) */
export function writeDxf(entities: readonly Entity[]): string {
  const out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const f = (v: number): string => (Math.round(v * 1e6) / 1e6).toString();
  for (const e of entities) {
    if (e.kind === 'line') out.push('0', 'LINE', '8', '0', '10', f(e.a.x), '20', f(e.a.y), '11', f(e.b.x), '21', f(e.b.y));
    else if (e.kind === 'circle') out.push('0', 'CIRCLE', '8', '0', '10', f(e.c.x), '20', f(e.c.y), '40', f(e.r));
    else if (e.kind === 'arc') out.push('0', 'ARC', '8', '0', '10', f(e.c.x), '20', f(e.c.y), '40', f(e.r), '50', f(e.start / DEG), '51', f(e.end / DEG));
    else out.push('0', 'POINT', '8', '0', '10', f(e.p.x), '20', f(e.p.y));
  }
  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n') + '\n';
}
