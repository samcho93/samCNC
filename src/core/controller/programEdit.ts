/**
 * 컨트롤러 화면의 프로그램 편집 (Fanuc 계열 방식, 순수 함수): 커서는 워드 단위로 움직이고,
 * 키 입력 버퍼의 내용을 [INSERT] 커서 뒤에 끼워 넣기, [ALTER] 커서 워드 바꾸기, [DELETE] 커서 워드 지우기.
 * 버퍼의 ';'(EOB) 는 블록 끝 = 줄바꿈이다. 각 줄의 끝에는 EOB 자리가 있어 커서를 둘 수 있다.
 */

export interface ProgramCursor {
  line: number;
  /** 줄 안의 워드 번호. 워드 수와 같으면 그 줄의 EOB(;) 위 */
  word: number;
}

export interface EditableProgram {
  lines: string[][];
  cursor: ProgramCursor;
}

/** 한 줄을 워드로: 주석 (...) 은 한 워드, '/' 블록 스킵, '%', 주소+값 */
const WORD_PATTERN = /\([^)]*\)?|%|\/\d?|[A-Za-z][+-]?[\d.]*|[^\s]/g;

export function tokenizeLine(line: string): string[] {
  return line.match(WORD_PATTERN) ?? [];
}

export function toEditable(text: string): EditableProgram {
  const lines = text.split(/\r?\n/).map(tokenizeLine);
  // 끝의 빈 줄들은 하나만 남긴다
  while (lines.length > 1 && (lines.at(-1)?.length ?? 0) === 0 && (lines.at(-2)?.length ?? 0) === 0) lines.pop();
  return { lines, cursor: { line: 0, word: 0 } };
}

export function toText(p: EditableProgram): string {
  return p.lines.map((ws) => ws.join(' ')).join('\n');
}

function clampCursor(p: EditableProgram, c: ProgramCursor): ProgramCursor {
  const line = Math.min(Math.max(0, c.line), Math.max(0, p.lines.length - 1));
  const n = p.lines[line]?.length ?? 0;
  return { line, word: Math.min(Math.max(0, c.word), n) };
}

/** 커서를 워드 단위로 (EOB 포함) 앞뒤로 */
export function moveWord(p: EditableProgram, dir: 1 | -1): EditableProgram {
  let { line, word } = p.cursor;
  if (dir > 0) {
    const n = p.lines[line]?.length ?? 0;
    if (word < n) word++;
    else if (line + 1 < p.lines.length) {
      line++;
      word = 0;
    }
  } else if (word > 0) word--;
  else if (line > 0) {
    line--;
    word = p.lines[line]?.length ?? 0;
  }
  return { ...p, cursor: { line, word } };
}

/** 커서를 줄 단위로 (같은 워드 번호, 짧으면 그 줄 끝) */
export function moveLine(p: EditableProgram, dir: 1 | -1, count = 1): EditableProgram {
  return { ...p, cursor: clampCursor(p, { line: p.cursor.line + dir * count, word: p.cursor.word }) };
}

/** 버퍼 문자열 → 워드와 EOB 로 */
function parseBuffer(buffer: string): (string | ';')[] {
  const out: (string | ';')[] = [];
  buffer.split(';').forEach((part, i) => {
    if (i > 0) out.push(';');
    out.push(...tokenizeLine(part.toUpperCase()));
  });
  return out;
}

/**
 * [INSERT]: 커서 워드 뒤에 버퍼를 끼워 넣는다 (커서가 EOB 면 다음 줄 앞에가 아니라 그 줄 끝에).
 * 커서는 마지막으로 넣은 워드로 간다.
 */
export function insertAfter(p: EditableProgram, buffer: string): EditableProgram {
  const items = parseBuffer(buffer);
  if (items.length === 0) return p;
  const lines = p.lines.map((l) => [...l]);
  let { line, word } = clampCursor(p, p.cursor);
  const cur = lines[line] ?? [];
  // 넣는 자리: 커서 워드 다음 (EOB 위면 그 줄 끝)
  let at = word < cur.length ? word + 1 : cur.length;
  for (const it of items) {
    const l = lines[line] ?? [];
    if (it === ';') {
      const rest = l.splice(at);
      lines.splice(line + 1, 0, rest);
      lines[line] = l;
      word = l.length; // 커서 = 방금 넣은 EOB
      line += 1;
      at = 0;
      continue;
    }
    l.splice(at, 0, it);
    lines[line] = l;
    word = at;
    at++;
  }
  // 마지막이 EOB 였으면 커서를 그 EOB(앞줄 끝)에
  if (items.at(-1) === ';') {
    line -= 1;
    word = lines[line]?.length ?? 0;
  }
  return { lines, cursor: { line, word } };
}

/** [ALTER]: 커서 워드를 버퍼 내용으로 바꾼다 (EOB 위에서는 아무것도 안 함) */
export function alterWord(p: EditableProgram, buffer: string): EditableProgram {
  const { line, word } = clampCursor(p, p.cursor);
  const cur = p.lines[line] ?? [];
  if (word >= cur.length || parseBuffer(buffer).length === 0) return p;
  const removed = deleteWord(p);
  const before = word > 0 ? { line, word: word - 1 } : undefined;
  if (before) return insertAfter({ ...removed, cursor: before }, buffer);
  // 줄 맨 앞 워드: 앞에 끼워 넣기
  const items = parseBuffer(buffer);
  const lines = removed.lines.map((l) => [...l]);
  const words = items.filter((x): x is string => x !== ';');
  lines[line]?.splice(0, 0, ...words);
  return { lines, cursor: { line, word: Math.max(0, words.length - 1) } };
}

/** [DELETE]: 커서 워드를 지운다. EOB 위면 다음 줄을 이어 붙인다 */
export function deleteWord(p: EditableProgram): EditableProgram {
  const lines = p.lines.map((l) => [...l]);
  const { line, word } = clampCursor(p, p.cursor);
  const cur = lines[line] ?? [];
  if (word < cur.length) {
    cur.splice(word, 1);
    lines[line] = cur;
    return { lines, cursor: clampCursor({ lines, cursor: p.cursor }, { line, word }) };
  }
  if (line + 1 >= lines.length) return p;
  const next = lines[line + 1] ?? [];
  lines[line] = [...cur, ...next];
  lines.splice(line + 1, 1);
  return { lines, cursor: { line, word } };
}

/** 워드 찾기 (예: "N100", "G71"): 커서 뒤에서 처음 같은 워드로 */
export function searchWord(p: EditableProgram, target: string): EditableProgram | undefined {
  const t = target.trim().toUpperCase();
  if (!t) return undefined;
  const { line, word } = p.cursor;
  for (let l = line; l < p.lines.length; l++) {
    const ws = p.lines[l] ?? [];
    for (let w = l === line ? word + 1 : 0; w < ws.length; w++) {
      if ((ws[w] ?? '').toUpperCase() === t) return { ...p, cursor: { line: l, word: w } };
    }
  }
  return undefined;
}
