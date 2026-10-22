/**
 * 도면 → SVG (미리보기). 용지 mm 그대로, y 를 뒤집어 그린다.
 * 선 굵기·무늬는 PDF 와 같은 값 (LINE_STYLE).
 */

import type { Layer, Sheet } from './types';

/** 레이어별 선 굵기 [mm] 와 파선 무늬 [mm] */
export const LINE_STYLE: Record<Layer, { width: number; dash?: number[] }> = {
  outline: { width: 0.5 },
  hidden: { width: 0.35, dash: [3, 1.5] },
  center: { width: 0.25, dash: [10, 2, 2, 2] },
  thin: { width: 0.25 },
  dim: { width: 0.25 },
  border: { width: 0.7 },
  title: { width: 0.35 },
};

export function sheetToSvg(sheet: Sheet, colors: { paper: string; ink: string; dim: string; hidden: string; center: string }): string {
  const H = sheet.height;
  const f = (v: number): string => (Math.round(v * 1000) / 1000).toString();
  const color = (l: Layer): string => (l === 'dim' ? colors.dim : l === 'hidden' ? colors.hidden : l === 'center' ? colors.center : colors.ink);
  const stroke = (l: Layer): string => {
    const s = LINE_STYLE[l];
    return `stroke="${color(l)}" stroke-width="${s.width}"${s.dash ? ` stroke-dasharray="${s.dash.join(' ')}"` : ''} fill="none"`;
  };
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(sheet.width)} ${f(H)}" width="${f(sheet.width)}mm" height="${f(H)}mm">`,
    `<rect width="100%" height="100%" fill="${colors.paper}"/>`,
  ];
  for (const e of sheet.entities) {
    if (e.type === 'line') parts.push(`<line x1="${f(e.a.x)}" y1="${f(H - e.a.y)}" x2="${f(e.b.x)}" y2="${f(H - e.b.y)}" ${stroke(e.layer)} stroke-linecap="round"/>`);
    else if (e.type === 'circle') parts.push(`<circle cx="${f(e.c.x)}" cy="${f(H - e.c.y)}" r="${f(e.r)}" ${stroke(e.layer)}/>`);
    else if (e.type === 'arc') {
      const a0 = (e.a0 * Math.PI) / 180;
      const a1 = (e.a1 * Math.PI) / 180;
      const sweep = (((e.a1 - e.a0) % 360) + 360) % 360;
      const x0 = e.c.x + e.r * Math.cos(a0);
      const y0 = e.c.y + e.r * Math.sin(a0);
      const x1 = e.c.x + e.r * Math.cos(a1);
      const y1 = e.c.y + e.r * Math.sin(a1);
      // 화면은 y 가 뒤집혀 반시계가 시계 방향 (sweep-flag 0)
      parts.push(`<path d="M ${f(x0)} ${f(H - y0)} A ${f(e.r)} ${f(e.r)} 0 ${sweep > 180 ? 1 : 0} 0 ${f(x1)} ${f(H - y1)}" ${stroke(e.layer)}/>`);
    } else if (e.type === 'solid') {
      parts.push(`<polygon points="${e.pts.map((p) => `${f(p.x)},${f(H - p.y)}`).join(' ')}" fill="${color(e.layer)}"/>`);
    } else {
      const anchor = e.align === 'left' ? 'start' : e.align === 'center' ? 'middle' : 'end';
      const base = e.valign === 'middle' ? 'central' : 'alphabetic';
      const rot = e.rot ? ` transform="rotate(${f(-e.rot)} ${f(e.p.x)} ${f(H - e.p.y)})"` : '';
      // CAD 글자 높이 = 대문자 높이 ≈ 글꼴 크기 × 0.72
      parts.push(
        `<text x="${f(e.p.x)}" y="${f(H - e.p.y)}" font-size="${f(e.h / 0.72)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${color(e.layer)}" font-family="'Noto Sans KR', 'Malgun Gothic', sans-serif"${rot}>${escapeXml(e.text)}</text>`,
      );
    }
  }
  parts.push('</svg>');
  return parts.join('\n');
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
