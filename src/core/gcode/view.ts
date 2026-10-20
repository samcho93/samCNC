/** 블록을 읽기 쉽게 정리한 보기 (문법 검사·인터프리터 공용) */

import type { Block, Word } from './ast';

export interface BlockView {
  block: Block;
  gWords: Word[];
  mWords: Word[];
  /** G, M 이외 주소의 첫 워드 (파서가 중복을 걸러 주므로 하나뿐) */
  get(letter: string): Word | undefined;
  hasG(code: number): boolean;
  hasM(code: number): boolean;
}

export function viewBlock(block: Block): BlockView {
  const gWords = block.words.filter((w) => w.letter === 'G');
  const mWords = block.words.filter((w) => w.letter === 'M');
  return {
    block,
    gWords,
    mWords,
    get: (letter) => block.words.find((w) => w.letter === letter),
    hasG: (code) => gWords.some((w) => w.value === code),
    hasM: (code) => mWords.some((w) => w.value === code),
  };
}
