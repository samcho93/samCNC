/**
 * 코어 진단 메시지 카탈로그 (한국어).
 * 사용자에게 보이는 진단 문구는 이 파일 한 곳에서 관리한다.
 * (core는 ui/에 의존할 수 없으므로 진단 문구는 core 안에 둔다. UI 문구는 ui/strings.ts)
 */

import type { Severity } from './types';

export interface MessageDef {
  severity: Severity;
  message: string;
  hint?: string;
}

/** 파서(구문) 단계 진단 코드 */
export const SyntaxCode = {
  UnclosedComment: 'E-SYN-001',
  UnmatchedCloseParen: 'E-SYN-002',
  InvalidCharacter: 'E-SYN-003',
  MissingValue: 'E-SYN-004',
  InvalidNumber: 'E-SYN-005',
  DuplicateAddress: 'E-SYN-006',
  NumberWithoutAddress: 'E-SYN-007',
  BlockNumberNotFirst: 'W-SYN-008',
  MacroNotSupported: 'E-SYN-009',
  BlockNumberOutOfRange: 'E-SYN-010',
  ProgramNumberOutOfRange: 'E-SYN-011',
  ProgramNumberNotFirst: 'W-SYN-012',
  NonIntegerNumber: 'E-SYN-013',
} as const;

export type SyntaxCodeValue = (typeof SyntaxCode)[keyof typeof SyntaxCode];

type Params = Record<string, string | number>;

function fill(template: string, params: Params): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? `{${key}}`));
}

const SYNTAX_MESSAGES: Record<SyntaxCodeValue, MessageDef> = {
  [SyntaxCode.UnclosedComment]: {
    severity: 'error',
    message: "주석을 여는 괄호 '('가 같은 줄에서 닫히지 않았습니다.",
    hint: "주석 끝에 ')'를 넣으세요. 주석은 한 줄을 넘어갈 수 없습니다.",
  },
  [SyntaxCode.UnmatchedCloseParen]: {
    severity: 'error',
    message: "여는 괄호 없이 닫는 괄호 ')'가 나왔습니다.",
    hint: "주석은 '(' 로 시작해 ')' 로 끝나야 합니다.",
  },
  [SyntaxCode.InvalidCharacter]: {
    severity: 'error',
    message: "NC 프로그램에 쓸 수 없는 문자 '{ch}'가 있습니다.",
    hint: '주소(영문자)와 숫자만 쓰고, 설명은 ( ) 주석 안에 넣으세요.',
  },
  [SyntaxCode.MissingValue]: {
    severity: 'error',
    message: "주소 '{letter}' 뒤에 숫자가 없습니다.",
    hint: '예: X10.0 처럼 주소 바로 뒤에 값을 쓰세요.',
  },
  [SyntaxCode.InvalidNumber]: {
    severity: 'error',
    message: "'{raw}'는 올바른 숫자 형식이 아닙니다.",
    hint: '소수점은 한 번만 쓸 수 있습니다. 예: X12.5',
  },
  [SyntaxCode.DuplicateAddress]: {
    severity: 'error',
    message: "한 블록에 주소 '{letter}'가 두 번 이상 나왔습니다.",
    hint: '같은 주소는 한 블록에 한 번만 쓰세요. 필요하면 블록을 나누세요.',
  },
  [SyntaxCode.NumberWithoutAddress]: {
    severity: 'error',
    message: "주소 없이 숫자 '{raw}'가 나왔습니다.",
    hint: '숫자 앞에 주소(X, Y, Z, F 등)를 붙이세요.',
  },
  [SyntaxCode.BlockNumberNotFirst]: {
    severity: 'warning',
    message: '블록 번호 N은 블록의 맨 앞에 써야 합니다.',
    hint: '예: N100 G01 X10. 처럼 N을 가장 먼저 쓰세요.',
  },
  [SyntaxCode.MacroNotSupported]: {
    severity: 'error',
    message: "사용자 매크로 문법('{ch}')은 이 시뮬레이터에서 지원하지 않습니다.",
    hint: '변수(#)나 연산식([ ]) 대신 숫자 값을 직접 쓰세요.',
  },
  [SyntaxCode.BlockNumberOutOfRange]: {
    severity: 'error',
    message: '블록 번호 N{raw}이(가) 허용 범위(1~{max})를 벗어났습니다.',
  },
  [SyntaxCode.ProgramNumberOutOfRange]: {
    severity: 'error',
    message: '프로그램 번호 O{raw}이(가) 허용 범위(1~{max})를 벗어났습니다.',
  },
  [SyntaxCode.ProgramNumberNotFirst]: {
    severity: 'warning',
    message: '프로그램 번호 O는 블록의 맨 앞에 단독으로 써야 합니다.',
    hint: '예: 첫 줄에 O1234 만 쓰세요.',
  },
  [SyntaxCode.NonIntegerNumber]: {
    severity: 'error',
    message: "'{letter}{raw}': {letter} 주소에는 정수만 쓸 수 있습니다.",
  },
};

export function syntaxMessage(code: SyntaxCodeValue, params: Params = {}): MessageDef {
  const def = SYNTAX_MESSAGES[code];
  const out: MessageDef = { severity: def.severity, message: fill(def.message, params) };
  if (def.hint !== undefined) out.hint = fill(def.hint, params);
  return out;
}
