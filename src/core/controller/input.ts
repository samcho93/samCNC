/**
 * 보정 화면 입력 해석: "X10.", "z-3.5", "H100." 처럼 주소 + 값.
 * NC 프로그램과 같은 규칙으로, 소수점이 없으면 최소 입력 단위(0.001mm)로 해석한다 (Z5 → 0.005mm).
 */

import { LEAST_INPUT_INCREMENT_MM } from '../constants';

export type OffsetInput =
  | { ok: true; letter: string; value: number; hasDecimalPoint: boolean }
  | { ok: false; reason: 'empty' | 'format' | 'letter' };

const INPUT_PATTERN = /^\s*([A-Za-z])\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*$/;

export function parseOffsetInput(text: string, allowed: readonly string[]): OffsetInput {
  if (text.trim() === '') return { ok: false, reason: 'empty' };
  const m = INPUT_PATTERN.exec(text);
  if (!m) return { ok: false, reason: 'format' };
  const letter = (m[1] ?? '').toUpperCase();
  const raw = m[2] ?? '';
  if (!allowed.includes(letter)) return { ok: false, reason: 'letter' };
  const hasDecimalPoint = raw.includes('.');
  const v = Number(raw);
  return { ok: true, letter, value: hasDecimalPoint ? v : v * LEAST_INPUT_INCREMENT_MM, hasDecimalPoint };
}
