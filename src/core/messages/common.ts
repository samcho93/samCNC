import type { Severity } from '../types';

export interface MessageDef {
  severity: Severity;
  message: string;
  hint?: string;
}

export type MessageParams = Record<string, string | number>;

function fill(template: string, params: MessageParams): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? `{${key}}`));
}

/** 메시지 템플릿의 {name} 자리에 값을 채운다. */
export function resolveMessage(def: MessageDef, params: MessageParams): MessageDef {
  const out: MessageDef = { severity: def.severity, message: fill(def.message, params) };
  if (def.hint !== undefined) out.hint = fill(def.hint, params);
  return out;
}
