/**
 * 체인 만들기: 고른 선·원호(·원)를 끝점으로 이어 하나의 연속 경로로. 닫힘 여부와 방향(CCW/CW)을 판정한다.
 * 원 하나는 그 자체로 닫힌 체인이다. 갈라지거나(한 점에 셋 이상) 끊긴 곳이 있으면 오류.
 */

import { entitySeg, reverseSeg, same, segPoints, type Entity, type P, type Seg } from './geometry';

export interface Chain {
  segs: Seg[];
  closed: boolean;
}

export type ChainError = 'empty' | 'gap' | 'branch';

export function buildChain(entities: readonly Entity[]): { chain?: Chain; error?: ChainError } {
  const segs = entities.map(entitySeg).filter((s): s is Seg => s !== undefined);
  if (segs.length === 0) return { error: 'empty' };
  const first = segs[0];
  if (segs.length === 1 && first && same(first.a, first.b)) return { chain: { segs: [first], closed: true } };

  // 끝점 차수 확인 (갈래)
  const ends: P[] = segs.flatMap((s) => [s.a, s.b]);
  const degree = (p: P): number => ends.filter((q) => same(p, q)).length;
  if (ends.some((p) => degree(p) > 2)) return { error: 'branch' };

  // 열린 체인이면 차수 1 인 끝에서 시작
  const startIdx = segs.findIndex((s) => degree(s.a) === 1 || degree(s.b) === 1);
  const pool = [...segs];
  let cur: Seg;
  if (startIdx >= 0) {
    const s = pool.splice(startIdx, 1)[0] as Seg;
    cur = degree(s.a) === 1 ? s : reverseSeg(s);
  } else cur = pool.shift() as Seg;
  const out: Seg[] = [cur];
  while (pool.length > 0) {
    const tail = cur.b;
    const i = pool.findIndex((s) => same(s.a, tail) || same(s.b, tail));
    if (i < 0) return { error: 'gap' };
    const s = pool.splice(i, 1)[0] as Seg;
    cur = same(s.a, tail) ? s : reverseSeg(s);
    out.push(cur);
  }
  const head = out[0];
  const closed = head !== undefined && same(cur.b, head.a);
  return { chain: { segs: out, closed } };
}

/** 체인 넓이 부호 (CCW 이면 +). 열린 체인은 끝을 이어 계산한다 */
export function signedArea(chain: Chain): number {
  const pts = chain.segs.flatMap((s, i) => (i === 0 ? segPoints(s) : segPoints(s).slice(1)));
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    if (p && q) a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function reverseChain(chain: Chain): Chain {
  return { closed: chain.closed, segs: [...chain.segs].reverse().map(reverseSeg) };
}

/** 원하는 방향(CCW / CW)으로 */
export function orient(chain: Chain, ccw: boolean): Chain {
  return signedArea(chain) > 0 === ccw ? chain : reverseChain(chain);
}

/** 끝점으로 이어진 형상끼리 묶어 각각 체인으로 (포켓의 바깥 + 섬처럼 여러 윤곽) */
export function buildChains(entities: readonly Entity[]): { chains: Chain[]; error?: ChainError } {
  const segs = entities.map((e) => ({ e, s: entitySeg(e) })).filter((x): x is { e: Entity; s: Seg } => x.s !== undefined);
  if (segs.length === 0) return { chains: [], error: 'empty' };
  const left = [...segs];
  const chains: Chain[] = [];
  while (left.length > 0) {
    const group = left.splice(0, 1);
    for (let i = 0; i < group.length; i++) {
      const g = group[i];
      if (!g) continue;
      for (let j = left.length - 1; j >= 0; j--) {
        const o = left[j];
        if (o && [o.s.a, o.s.b].some((p) => same(p, g.s.a) || same(p, g.s.b))) group.push(...left.splice(j, 1));
      }
    }
    const r = buildChain(group.map((g) => g.e));
    if (!r.chain) return { chains, error: r.error ?? 'empty' };
    chains.push(r.chain);
  }
  return { chains };
}
