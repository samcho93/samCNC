/** G-code 파서 결과(AST) 타입 */

import type { Diagnostic } from '../types';

/** 워드: 주소 문자 + 값 (예: X-12.5) */
export interface Word {
  /** 대문자 주소 (G, M, X, Y, ...) */
  letter: string;
  value: number;
  /** 원문 숫자 부분 (부호 포함, 예: "-12.5", "100") */
  raw: string;
  /** 소수점이 있었는지. 소수점 누락 검사(문법 검사 단계)에 쓴다. */
  hasDecimalPoint: boolean;
  /** 1부터 시작하는 열 번호 (주소 문자의 위치) */
  column: number;
}

export interface Block {
  /** 1부터 시작하는 줄 번호. 에디터 ↔ 공구 경로 연결의 기준이 된다. */
  line: number;
  /** 블록 번호 N (없으면 undefined) */
  blockNumber?: number;
  /** 프로그램 번호 O (이 블록이 O 블록일 때) */
  programNumber?: number;
  /** 옵셔널 블록 스킵 '/' 로 시작했는지 */
  blockDelete: boolean;
  /** '%' 테이프 시작/끝 표시 블록인지 */
  isTapeMarker: boolean;
  /** N, O 를 제외한 워드들 (원문 순서 유지) */
  words: Word[];
  /** 주석 내용들 (괄호 제외) */
  comments: string[];
  /** 블록 원문 (EOB ';' 제외) */
  text: string;
}

export interface ParseResult {
  blocks: Block[];
  diagnostics: Diagnostic[];
}
