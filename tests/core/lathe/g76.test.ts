import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../../src/core/gcode/parser';
import { isMotion, type Motion } from '../../../src/core/interp';
import { demoLatheSetup } from '../../../src/core/lathe/demo';
import { interpretLathe } from '../../../src/core/lathe/interp';
import { threadDepths } from '../../../src/core/lathe/threadCycles';
import { InterpCode } from '../../../src/core/messages';

const run = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup());
const tip = (m: Motion) => {
  const o = m.ctx.tipOffset ?? { x: 0, y: 0, z: 0 };
  return { r: Math.round((m.end.x - o.x) * 1000) / 1000, z: Math.round((m.end.z - o.z) * 1000) / 1000 };
};
const threads = (src: string): Motion[] => run(src).timeline.filter(isMotion).filter((m) => m.thread);

/** M30×1.5: 골 지름 27.96 (나사산 높이 0.92) */
const THREAD_PRE = 'G21 G18 G40 G99\nT0909\nG97 S800 M03\nG00 X32. Z5.\n';
const TWO = `${THREAD_PRE}G76 P020060 Q50 R0.05\nG76 X27.96 Z-20. P920 Q350 F1.5\nG00 X100. Z100.\nM30`;
const ONE = `${THREAD_PRE}G76 X27.96 Z-20. K920 D350 F1.5 A60\nG00 X100. Z100.\nM30`;

describe('G76 복합 나사 절삭 (두 줄 형식)', () => {
  it('패스 수 = 절입 깊이 목록 (정삭 m=2 포함), 마지막 패스는 골 지름', () => {
    const r = run(TWO);
    expect(r.diagnostics).toEqual([]);
    const ts = threads(TWO);
    expect(ts).toHaveLength(threadDepths(0.92, 0.35, 0.05, 0.05, 2).length);
    expect(tip(ts.at(-1) as Motion).r).toBeCloseTo(13.98, 3);
    // 첫 패스: 산 꼭대기(14.9)에서 0.35 들어간 곳
    expect(tip(ts[0] as Motion).r).toBeCloseTo(13.98 + 0.92 - 0.35, 3);
  });

  it('나사 절삭 이송 = 리드 × 회전수, 리드 정보가 붙는다', () => {
    const ts = threads(TWO);
    expect(ts.every((m) => m.thread?.lead === 1.5)).toBe(true);
    expect(ts[0]?.feed).toBeCloseTo(1.5 * 800);
  });

  it('끝나면 시작점(X32 Z5)으로 돌아온다', () => {
    const ms = run(TWO).timeline.filter(isMotion);
    const g76 = ms.filter((m) => m.source.line === 6);
    expect(tip(g76.at(-1) as Motion)).toEqual({ r: 16, z: 5 });
  });

  it('P020060 의 가운데 두 자리 = 모따기 (r × 0.1 × 리드): P021060 → 1.5mm 45° 빠짐', () => {
    const src = TWO.replace('P020060', 'P021060');
    const ts = threads(src);
    // 패스마다 나사 절삭 2개 (평행부 + 45° 빠짐)
    expect(ts).toHaveLength(2 * threadDepths(0.92, 0.35, 0.05, 0.05, 2).length);
    const last = ts.at(-1) as Motion;
    const prev = ts.at(-2) as Motion;
    expect(tip(last).r - tip(prev).r).toBeCloseTo(1.5, 3);
  });
});

describe('G76 (한 줄 형식)', () => {
  it('K = 나사산 높이, D = 첫 절입량, A = 날 각도, 정삭 1회(기본값)', () => {
    const r = run(ONE);
    expect(r.diagnostics).toEqual([]);
    const ts = threads(ONE);
    expect(ts).toHaveLength(threadDepths(0.92, 0.35, 0.05, 0, 1).length);
    expect(tip(ts.at(-1) as Motion).r).toBeCloseTo(13.98, 3);
  });
});

describe('G76 오류', () => {
  it(`${InterpCode.ThreadValueMissing}: 리드 F 없음`, () => {
    expect(run(TWO.replace(' F1.5', '')).diagnostics.map((d) => d.code)).toContain(InterpCode.ThreadValueMissing);
  });

  it(`${InterpCode.ThreadGrooveInner}: 시작점이 나사산보다 안쪽`, () => {
    expect(run(TWO.replace('G00 X32. Z5.', 'G00 X20. Z5.')).diagnostics.map((d) => d.code)).toContain(
      InterpCode.ThreadGrooveInner,
    );
  });
});

describe('G75 홈 가공', () => {
  const PRE = 'G21 G18 G40 G99\nT0707\nG97 S600 M03\nG00 X32. Z-23.\n';
  const expected = [
    [15, -23], [15.5, -23], [14, -23], [14.5, -23], [13, -23], [16, -23],
    [16, -25], [15, -25], [15.5, -25], [14, -25], [14.5, -25], [13, -25], [16, -25],
    [16, -23],
  ];

  it('두 줄 형식: G75 R(e) / G75 X Z P(Δi) Q(Δk) F', () => {
    const src = `${PRE}G75 R0.5\nG75 X26. Z-25. P1000 Q2000 F0.05\nM30`;
    const r = run(src);
    expect(r.diagnostics).toEqual([]);
    const ms = r.timeline.filter(isMotion).filter((m) => m.source.line === 6);
    expect(ms.map((m) => [tip(m).r, tip(m).z])).toEqual(expected);
    // 쪼아 들어가는 이동은 절삭 이송 F0.05 × 600rpm
    expect(ms[0]?.feed).toBeCloseTo(30);
  });

  it('한 줄 형식: G75 X Z I(Δi) K(Δk) F — 같은 경로', () => {
    const src = `${PRE}G75 X26. Z-25. I1000 K2000 F0.05\nM30`;
    const ms = run(src).timeline.filter(isMotion).filter((m) => m.source.line === 5);
    expect(ms.map((m) => [tip(m).r, tip(m).z])).toEqual(expected);
  });
});
