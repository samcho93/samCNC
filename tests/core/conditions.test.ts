import { describe, expect, it } from 'vitest';
import { checkCuttingConditions, latheToolInfo, millToolInfo } from '../../src/core/conditions';
import { parseProgram } from '../../src/core/gcode/parser';
import { interpret, isMotion } from '../../src/core/interp';
import { demoLatheSetup, demoLatheSimSetup } from '../../src/core/lathe/demo';
import { interpretLathe } from '../../src/core/lathe/interp';
import { MATERIALS } from '../../src/core/materials';
import { ConditionCode } from '../../src/core/messages';
import { demoMachineSetup, demoSimSetup } from '../../src/core/demo';

const millMotions = (src: string) => interpret(parseProgram(src), demoMachineSetup()).timeline.filter(isMotion);
const latheMotions = (src: string) => interpretLathe(parseProgram(src), demoLatheSetup()).timeline.filter(isMotion);
const millTools = millToolInfo(demoSimSetup().tools);
const latheTools = latheToolInfo(demoLatheSimSetup().tools);

/** T1 플랫 D10 (4날) */
const mill = (s: number, f: number): string =>
  `G21 G17 G40 G49 G80 G90\nT1 M06\nG54 G00 X0. Y0. S${s} M03\nG43 H1 Z5.\nG01 Z-1. F${f}\nX40.\nG00 Z50.\nM30`;

describe('엔드밀 절삭 조건 (Vc = πDS/1000, fz = F/(S·날 수))', () => {
  it('알루미늄 고속 조건 (S8000 F2400: Vc 251, fz 0.075) 은 알루미늄에 맞고 스테인리스에는 빠르다', () => {
    expect(checkCuttingConditions(millMotions(mill(8000, 2400)), MATERIALS.AL6061, millTools)).toEqual([]);
    const d = checkCuttingConditions(millMotions(mill(8000, 2400)), MATERIALS.SUS304, millTools);
    expect(d.map((x) => x.code)).toEqual([ConditionCode.SpeedTooHigh]);
    expect(d[0]?.message).toContain('251');
    expect(d[0]?.hint).toContain('3819'); // 120 m/min 의 회전수
  });

  it('날당 이송이 크면 W-CND-002, 같은 공구는 한 번만', () => {
    const d = checkCuttingConditions(millMotions(mill(3000, 1500)), MATERIALS.S45C, millTools);
    expect(d.map((x) => x.code)).toEqual([ConditionCode.FeedTooHigh]);
    expect(d[0]?.message).toContain('0.125');
  });
});

describe('선삭 절삭 조건 (D = 지름, f = F/S)', () => {
  const lathe = (s: number, f: number): string =>
    `G21 G18 G40 G99\nG50 S3000\nT0101\nG96 S${s} M03\nG00 X54. Z2.\nX46.\nG01 Z-20. F${f}\nG00 X100. Z100.\nM30`;

  it('G96 S280 F0.35 는 탄소강에 맞고, 스테인리스에는 속도·이송 모두 크다', () => {
    expect(checkCuttingConditions(latheMotions(lathe(280, 0.35)), MATERIALS.S45C, latheTools)).toEqual([]);
    const d = checkCuttingConditions(latheMotions(lathe(280, 0.35)), MATERIALS.SUS304, latheTools);
    expect(d.map((x) => x.code)).toEqual([ConditionCode.SpeedTooHigh, ConditionCode.FeedTooHigh]);
  });

  it('나사 절삭(G32·G76) 은 보지 않는다', () => {
    const src = 'G21 G99\nT0909\nG97 S2500 M03\nG00 X32. Z5.\nX29.\nG32 Z-20. F1.5\nG00 X40.\nM30';
    expect(checkCuttingConditions(latheMotions(src), MATERIALS.SUS304, latheTools)).toEqual([]);
  });
});
