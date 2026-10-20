/** 충돌 기록 → 학생에게 보여줄 진단 */

import type { Motion } from '../../interp/types';
import {
  CollisionCode,
  collisionMessage,
  RAPID_HINT_DESCENDING,
  RAPID_HINT_LATERAL,
  RAPID_HINT_LATHE_INWARD,
  RAPID_HINT_LATHE_LATERAL,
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
  chuck: CollisionCode.ChuckContact,
};

/** 표시용 반올림 자릿수 */
const DISPLAY_DIGITS = 3;
const fmt = (v: number | undefined): string => (v ?? 0).toFixed(DISPLAY_DIGITS);
const toolLabel = (n: number): string => String(n).padStart(2, '0');

/** 기계 종류에 따른 표시 차이 */
export interface ReportOptions {
  /** 선반이면 급속 힌트를 선반용으로, X 값을 직경으로 보여 준다 */
  lathe?: boolean;
  /** 메시지 템플릿에 넣을 추가 값 (예: 선반 척 면 위치 face) */
  params?: MessageParams;
}

export function collisionDiagnostic(c: Collision, tools: ToolTable, opts: ReportOptions = {}): Diagnostic {
  const params: MessageParams = { ...(opts.params ?? {}) };
  if (c.kind === 'rapid') {
    params.hint = opts.lathe
      ? c.descending
        ? RAPID_HINT_LATHE_INWARD
        : RAPID_HINT_LATHE_LATERAL
      : c.descending
        ? RAPID_HINT_DESCENDING
        : RAPID_HINT_LATERAL;
  }
  if (c.kind === 'shank') params.flute = tools[c.tool]?.fluteLength ?? 0;
  if (c.kind === 'travel') {
    // 선반의 X 기계 좌표는 직경으로 표시한다
    const k = opts.lathe && c.axis?.startsWith('X') ? 2 : 1;
    params.axis = c.axis ?? '';
    params.value = fmt((c.value ?? 0) * k);
    params.limit = fmt((c.limit ?? 0) * k);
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
  opts: ReportOptions = {},
): Diagnostic[] {
  const out = [...summary.collisions, ...travel].map((c) => collisionDiagnostic(c, tools, opts));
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
