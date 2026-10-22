/**
 * 도면 → PDF (벡터). jsPDF 와 한글 글꼴은 저장할 때만 불러온다 (처음 화면을 무겁게 하지 않게).
 * 선 굵기·무늬는 미리보기 SVG 와 같은 값, 색은 출력용 검정.
 */

import { LINE_STYLE } from '../../core/drawing/svg';
import type { Layer, Sheet } from '../../core/drawing/types';

const FONT_FILE = 'samCNCSansKR-Regular.ttf';
const FONT_NAME = 'samCNCSansKR';
/** CAD 글자 높이(대문자 높이) → 글꼴 크기 [pt]: 높이 / 0.72 (글꼴 대비) / 0.3528 (mm/pt) */
const PT_PER_TEXT_MM = 1 / 0.72 / 0.3528;
/** 원호를 꺾은선으로 나누는 각도 [deg] */
const ARC_STEP_DEG = 4;

let fontData: Promise<string> | undefined;

export async function sheetToPdf(sheet: Sheet, title: string): Promise<Blob> {
  const [{ jsPDF }, font] = await Promise.all([import('jspdf'), loadFont()]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: sheet.paper === 'A3' ? 'a3' : 'a4', compress: true });
  doc.setProperties({ title, creator: '가상 CNC 트레이너' });
  doc.addFileToVFS(FONT_FILE, font);
  doc.addFont(FONT_FILE, FONT_NAME, 'normal', 'Identity-H');
  doc.setFont(FONT_NAME, 'normal');
  doc.setDrawColor('#000000');
  doc.setFillColor('#000000');
  doc.setTextColor('#000000');
  const H = sheet.height;
  let layer: Layer | undefined;
  const use = (l: Layer): void => {
    if (l === layer) return;
    layer = l;
    const s = LINE_STYLE[l];
    doc.setLineWidth(s.width);
    doc.setLineDashPattern(s.dash ?? [], 0);
  };
  for (const e of sheet.entities) {
    if (e.type === 'line') {
      use(e.layer);
      doc.line(e.a.x, H - e.a.y, e.b.x, H - e.b.y);
    } else if (e.type === 'circle') {
      use(e.layer);
      doc.circle(e.c.x, H - e.c.y, e.r, 'S');
    } else if (e.type === 'arc') {
      use(e.layer);
      const sweep = ((((e.a1 - e.a0) % 360) + 360) % 360) || 360;
      const n = Math.max(2, Math.ceil(sweep / ARC_STEP_DEG));
      const pt = (k: number): [number, number] => {
        const a = ((e.a0 + (sweep * k) / n) * Math.PI) / 180;
        return [e.c.x + e.r * Math.cos(a), H - (e.c.y + e.r * Math.sin(a))];
      };
      let [x0, y0] = pt(0);
      for (let k = 1; k <= n; k++) {
        const [x1, y1] = pt(k);
        doc.line(x0, y0, x1, y1);
        x0 = x1;
        y0 = y1;
      }
    } else if (e.type === 'solid') {
      const [a, b, c] = e.pts;
      doc.triangle(a.x, H - a.y, b.x, H - b.y, c.x, H - c.y, 'F');
    } else {
      doc.setFontSize(e.h * PT_PER_TEXT_MM);
      // 정렬은 직접 계산한다 (회전한 글자도 같은 방식으로)
      const w = doc.getTextWidth(e.text);
      const k = e.align === 'left' ? 0 : e.align === 'center' ? 0.5 : 1;
      const rot = ((e.rot ?? 0) * Math.PI) / 180;
      const x = e.p.x - w * k * Math.cos(rot);
      const y = e.p.y - w * k * Math.sin(rot);
      doc.text(e.text, x, H - y, { angle: e.rot ?? 0, baseline: e.valign === 'middle' ? 'middle' : 'alphabetic' });
    }
  }
  return doc.output('blob');
}

/** 글꼴 파일 → base64 (jsPDF 가상 파일) */
function loadFont(): Promise<string> {
  fontData ??= fetch(`${import.meta.env.BASE_URL}fonts/${FONT_FILE}`)
    .then((r) => {
      if (!r.ok) throw new Error(`font ${r.status}`);
      return r.arrayBuffer();
    })
    .then((buf) => {
      const bytes = new Uint8Array(buf);
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
      return btoa(bin);
    });
  fontData.catch(() => (fontData = undefined));
  return fontData;
}
