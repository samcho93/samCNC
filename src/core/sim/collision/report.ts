/** 충돌 기록 → 학생에게 보여줄 진단 */

import type { Motion } from '../../interp/types';
import {
  CollisionCode,
  collisionMessage,
  RAPID_HINT_DESCENDING,
  RAPID_HINT_LATERAL,
  type CollisionCodeValue,
  type MessageParams,
} from '../../messages';
import type { Diagnostic } from '../../types';
import type { SimSummary } from '../mill/simulator';
import type { ToolTable } from '../mill/tool';
import type { Collision, CollisionKind } from './types';

const CODE_OF: Record<CollisionKind, CollisionCodeValue> = {
  rapid: CollisionCode.RapidIntoStock,
  shank: CollisionCode.ShankContact,
  holder: CollisionCode.HolderContact,
  spindleOff: CollisionCode.SpindleOffCut,
  travel: CollisionCode.TravelLimit,
};

/** 표시용 반올림 자릿수 */
const DISPLAY_DIGITS = 3;
const fmt = (v: number | undefined): string => (v ?? 0).toFixed(DISPLAY_DIGITS);
const toolLabel = (n: number): string => String(n).padStart(2, '0');

export function collisionDiagnostic(c: Collision, tools: ToolTable): Diagnostic {
  const params: MessageParams = {};
  if (c.kind === 'rapid') params.hint = c.descending ? RAPID_HINT_DESCENDING : RAPID_HINT_LATERAL;
  if (c.kind === 'shank') params.flute = tools[c.tool]?.fluteLength ?? 0;
  if (c.kind === 'travel') {
    params.axis = c.axis ?? '';
    params.value = fmt(c.value);
    params.limit = fmt(c.limit);
  }
  const code = CODE_OF[c.kind];
  const d: Diagnostic = { code, line: c.line, ...collisionMessage(code, params) };
  if (c.blockNumber !== undefined) d.blockNumber = c.blockNumber;
  return d;
}

/** 소재 충돌 + 이송 한계 + 미등록 공구 진단 (줄 순서) */
export function collisionDiagnostics(
  summary: SimSummary,
  travel: readonly Collision[],
  motions: readonly Motion[],
  tools: ToolTable,
): Diagnostic[] {
  const out = [...summary.collisions, ...travel].map((c) => collisionDiagnostic(c, tools));
  for (const tool of summary.missingTools) {
    const m = motions[summary.missingToolMotions[tool] ?? -1];
    const d: Diagnostic = {
      code: CollisionCode.ToolNotInTable,
      line: m?.source.line ?? 1,
      ...collisionMessage(CollisionCode.ToolNotInTable, { tool: toolLabel(tool) }),
    };
    if (m?.source.blockNumber !== undefined) d.blockNumber = m.source.blockNumber;
    out.push(d);
  }
  return out.sort((a, b) => a.line - b.line);
}
