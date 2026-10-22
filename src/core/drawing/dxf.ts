/**
 * 도면 → DXF (R12, ASCII). 거의 모든 CAD 가 읽는 가장 단순한 판.
 * - 레이어마다 색·선 종류 (외형선 실선, 숨은선 HIDDEN, 중심선 CENTER)
 * - 글자: 영문·숫자 밖의 글자는 \U+XXXX 로 (R12 는 유니코드가 없다), Ø 는 %%c, ° 는 %%d
 * 좌표는 용지 mm (도면 그대로, 축척은 표제란에 적는다).
 */

import type { Layer, Sheet } from './types';

/** 레이어: DXF 이름, 색 번호(ACI), 선 종류 */
const LAYERS: Record<Layer, { name: string; color: number; ltype: string }> = {
  outline: { name: 'OUTLINE', color: 7, ltype: 'CONTINUOUS' },
  hidden: { name: 'HIDDEN', color: 2, ltype: 'HIDDEN' },
  center: { name: 'CENTER', color: 1, ltype: 'CENTER' },
  thin: { name: 'THIN', color: 4, ltype: 'CONTINUOUS' },
  dim: { name: 'DIM', color: 3, ltype: 'CONTINUOUS' },
  border: { name: 'BORDER', color: 7, ltype: 'CONTINUOUS' },
  title: { name: 'TITLE', color: 7, ltype: 'CONTINUOUS' },
};

/** 선 종류 무늬 [용지 mm] (+ 선, − 틈) */
const LTYPES: { name: string; text: string; pattern: number[] }[] = [
  { name: 'CONTINUOUS', text: 'Solid line', pattern: [] },
  { name: 'HIDDEN', text: '__ __ __ __', pattern: [3, -1.5] },
  { name: 'CENTER', text: '____ _ ____ _', pattern: [10, -2, 2, -2] },
];

/** 한글 글꼴 (CAD 에 없으면 그 CAD 의 대체 글꼴) */
const TEXT_FONT = 'malgun.ttf';

export function sheetToDxf(sheet: Sheet): string {
  const o: string[] = [];
  const g = (code: number, v: string | number): void => {
    o.push(String(code), typeof v === 'number' ? num(v) : v);
  };
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$DWGCODEPAGE');
  g(3, 'ANSI_1252');
  g(9, '$EXTMIN');
  g(10, 0);
  g(20, 0);
  g(9, '$EXTMAX');
  g(10, sheet.width);
  g(20, sheet.height);
  g(9, '$LIMMIN');
  g(10, 0);
  g(20, 0);
  g(9, '$LIMMAX');
  g(10, sheet.width);
  g(20, sheet.height);
  g(9, '$LTSCALE');
  g(40, 1);
  g(0, 'ENDSEC');

  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, LTYPES.length);
  for (const t of LTYPES) {
    g(0, 'LTYPE');
    g(2, t.name);
    g(70, 0);
    g(3, t.text);
    g(72, 65);
    g(73, t.pattern.length);
    g(40, t.pattern.reduce((s, v) => s + Math.abs(v), 0));
    for (const v of t.pattern) g(49, v);
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, Object.keys(LAYERS).length);
  for (const l of Object.values(LAYERS)) {
    g(0, 'LAYER');
    g(2, l.name);
    g(70, 0);
    g(62, l.color);
    g(6, l.ltype);
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'STYLE');
  g(70, 1);
  g(0, 'STYLE');
  g(2, 'STANDARD');
  g(70, 0);
  g(40, 0);
  g(41, 1);
  g(50, 0);
  g(71, 0);
  g(42, 3.5);
  g(3, TEXT_FONT);
  g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION');
  g(2, 'ENTITIES');
  for (const e of sheet.entities) {
    const layer = LAYERS[e.layer].name;
    if (e.type === 'line') {
      g(0, 'LINE');
      g(8, layer);
      g(10, e.a.x);
      g(20, e.a.y);
      g(30, 0);
      g(11, e.b.x);
      g(21, e.b.y);
      g(31, 0);
    } else if (e.type === 'circle') {
      g(0, 'CIRCLE');
      g(8, layer);
      g(10, e.c.x);
      g(20, e.c.y);
      g(30, 0);
      g(40, e.r);
    } else if (e.type === 'arc') {
      g(0, 'ARC');
      g(8, layer);
      g(10, e.c.x);
      g(20, e.c.y);
      g(30, 0);
      g(40, e.r);
      g(50, e.a0);
      g(51, e.a1);
    } else if (e.type === 'solid') {
      // SOLID 꼭짓점 순서: 1, 2, 4, 3 (삼각형은 3·4 를 같게)
      const [a, b, c] = e.pts;
      g(0, 'SOLID');
      g(8, layer);
      g(10, a.x);
      g(20, a.y);
      g(30, 0);
      g(11, b.x);
      g(21, b.y);
      g(31, 0);
      g(12, c.x);
      g(22, c.y);
      g(32, 0);
      g(13, c.x);
      g(23, c.y);
      g(33, 0);
    } else {
      const h = e.align === 'left' ? 0 : e.align === 'center' ? 1 : 2;
      const v = e.valign === 'bottom' ? 1 : 2;
      g(0, 'TEXT');
      g(8, layer);
      g(10, e.p.x);
      g(20, e.p.y);
      g(30, 0);
      g(40, e.h);
      g(1, encodeText(e.text));
      if (e.rot) g(50, e.rot);
      g(7, 'STANDARD');
      g(72, h);
      g(11, e.p.x);
      g(21, e.p.y);
      g(31, 0);
      g(73, v);
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return o.join('\r\n') + '\r\n';
}

/** R12 글자: Ø → %%c, ° → %%d, ± → %%p, 그 밖의 ASCII 밖 글자는 \U+XXXX */
export function encodeText(s: string): string {
  let out = '';
  for (const ch of s) {
    if (ch === 'Ø' || ch === '⌀' || ch === '∅') out += '%%c';
    else if (ch === '°') out += '%%d';
    else if (ch === '±') out += '%%p';
    else {
      const cp = ch.codePointAt(0) ?? 63;
      out += cp >= 0x20 && cp < 0x7f ? ch : `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return out;
}

function num(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
}
