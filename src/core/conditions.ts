/**
 * 소재별 절삭 조건 확인 (순수 함수): 절삭 이동마다 절삭 속도 Vc 와 날당·회전당 이송을 계산해
 * 소재의 권장 범위 **최댓값**을 넘으면 안내한다 (낮은 쪽은 수업용 저속 조건·끝면 중심부 때문에 보지 않는다).
 * 같은 공구·같은 종류의 안내는 처음 한 번만 낸다.
 *
 * - 엔드밀: Vc = π·D·S/1000, fz = F / (S × 날 수)
 * - 드릴: Vc 같음, f = F / S 를 지름 비율 범위와 비교
 * - 선삭·홈: D = 그 이동 끝의 지름(프로그램 X), f = F / S. 나사 절삭(리드 동기)은 보지 않는다.
 */

import type { Motion } from './interp/types';
import type { LatheToolDef } from './lathe/types';
import type { ToolTable } from './sim/mill/tool';
import type { CuttingRange, MaterialDef } from './materials';
import { ConditionCode, conditionMessage, type ConditionCodeValue, type MessageParams } from './messages';
import type { Diagnostic } from './types';

export type ToolCategory = 'endmill' | 'drill' | 'turn' | 'groove' | 'thread';

export interface ToolInfo {
  category: ToolCategory;
  /** 공구 지름 (엔드밀·드릴) */
  diameter?: number;
  /** 날 수 (엔드밀) */
  flutes?: number;
  /** 화면 이름 (예: T01) */
  label: string;
}

const MM_PER_M = 1000;
const ROUND_VC = 0;
const ROUND_FEED = 3;

export function checkCuttingConditions(
  motions: readonly Motion[],
  material: MaterialDef,
  toolInfo: (tool: number) => ToolInfo | undefined,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  const report = (code: ConditionCodeValue, m: Motion, params: MessageParams): void => {
    const key = `${code}:${m.ctx.tool}`;
    if (seen.has(key)) return;
    seen.add(key);
    const d: Diagnostic = { code, line: m.source.line, ...conditionMessage(code, params) };
    if (m.source.blockNumber !== undefined) d.blockNumber = m.source.blockNumber;
    out.push(d);
  };

  for (const m of motions) {
    if (m.kind === 'rapid' || m.thread !== undefined || m.source.line <= 0) continue;
    const rpm = m.ctx.spindleRpm;
    if (!(rpm > 0) || !(m.feed > 0)) continue;
    const info = toolInfo(m.ctx.tool);
    if (!info || info.category === 'thread') continue;
    const range = rangeOf(material, info.category);
    const diameter = info.category === 'turn' || info.category === 'groove' ? 2 * Math.abs(m.programEnd.x) : (info.diameter ?? 0);
    if (!(diameter > 0)) continue;

    const vc = (Math.PI * diameter * rpm) / MM_PER_M;
    if (vc > range.vc[1]) {
      report(ConditionCode.SpeedTooHigh, m, {
        tool: info.label,
        vc: vc.toFixed(ROUND_VC),
        material: material.name,
        min: range.vc[0],
        max: range.vc[1],
        rpm: Math.floor((range.vc[1] * MM_PER_M) / (Math.PI * diameter)),
      });
    }

    const perRev = m.feed / rpm;
    const f = feedCheck(info, perRev, diameter, range, rpm);
    if (f.value > f.max) {
      report(ConditionCode.FeedTooHigh, m, {
        tool: info.label,
        feedName: f.name,
        feed: f.value.toFixed(ROUND_FEED),
        unit: f.unit,
        material: material.name,
        min: +f.min.toFixed(ROUND_FEED),
        max: +f.max.toFixed(ROUND_FEED),
        fmax: f.fmax,
      });
    }
  }
  return out;
}

function rangeOf(mat: MaterialDef, c: Exclude<ToolCategory, 'thread'>): CuttingRange {
  return c === 'endmill' ? mat.endmill : c === 'drill' ? mat.drill : c === 'turn' ? mat.turn : mat.groove;
}

/** 공구 종류별 이송 값과 한계 (fmax = 지금 회전수에서 F 상한, 문구용) */
function feedCheck(
  info: ToolInfo,
  perRev: number,
  diameter: number,
  range: CuttingRange,
  rpm: number,
): { name: string; value: number; min: number; max: number; unit: string; fmax: string } {
  if (info.category === 'endmill') {
    const z = Math.max(1, info.flutes ?? 1);
    const max = range.feed[1];
    return { name: '날당 이송', value: perRev / z, min: range.feed[0], max, unit: 'mm/날', fmax: `F${Math.floor(max * z * rpm)}` };
  }
  if (info.category === 'drill') {
    const max = range.feed[1] * diameter;
    return { name: '회전당 이송', value: perRev, min: range.feed[0] * diameter, max, unit: 'mm/rev', fmax: `F${Math.floor(max * rpm)}` };
  }
  const max = range.feed[1];
  return { name: '회전당 이송', value: perRev, min: range.feed[0], max, unit: 'mm/rev', fmax: `F${max} (G99)` };
}

/** 머시닝센터 공구 → 절삭 조건 정보 */
export function millToolInfo(tools: ToolTable): (n: number) => ToolInfo | undefined {
  return (n) => {
    const t = tools[n];
    if (!t) return undefined;
    const flutes = t.flutes ?? (t.kind === 'ball' || t.kind === 'drill' ? 2 : t.kind === 'face' ? 5 : 4);
    // 탭은 이송 = 피치 × 회전수 로 정해지므로 나사처럼 조건 확인에서 뺀다. 리머는 드릴 범위로 본다
    const category: ToolCategory = t.kind === 'tap' ? 'thread' : t.kind === 'drill' || t.kind === 'reamer' ? 'drill' : 'endmill';
    return { category, diameter: t.diameter, flutes, label: toolLabel(n) };
  };
}

/** 선반 공구 → 절삭 조건 정보 */
export function latheToolInfo(tools: Readonly<Record<number, LatheToolDef>>): (n: number) => ToolInfo | undefined {
  return (n) => {
    const t = tools[n];
    if (!t) return undefined;
    const category: ToolCategory = t.kind === 'drill' ? 'drill' : t.kind === 'grooving' ? 'groove' : t.kind === 'threading' ? 'thread' : 'turn';
    const info: ToolInfo = { category, label: toolLabel(n) };
    if (t.diameter !== undefined) info.diameter = t.diameter;
    return info;
  };
}

function toolLabel(n: number): string {
  return `T${String(n).padStart(2, '0')}`;
}

