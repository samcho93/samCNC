/**
 * 예제의 소재별 절삭 조건 회귀 검사: 정상 예제는 그 소재의 권장 범위 안, 연습 예제는 의도한 경고.
 */

import { describe, expect, it } from 'vitest';
import { SAMPLES, sampleById, type Sample } from '../src/assets/samples';
import { checkCuttingConditions, latheToolInfo, millToolInfo } from '../src/core/conditions';
import { demoMachineSetup, demoSimSetup } from '../src/core/demo';
import { parseProgram } from '../src/core/gcode/parser';
import { interpret, isMotion } from '../src/core/interp';
import { demoLatheSetup, demoLatheSimSetup } from '../src/core/lathe/demo';
import { interpretLathe } from '../src/core/lathe/interp';
import { DEFAULT_MATERIAL, MATERIALS } from '../src/core/materials';
import { ConditionCode } from '../src/core/messages';

function conditionCodes(s: Sample): string[] {
  const parse = parseProgram(s.source);
  const material = MATERIALS[s.material ?? DEFAULT_MATERIAL[s.machine]];
  if (s.machine === 'mill') {
    const motions = interpret(parse, demoMachineSetup()).timeline.filter(isMotion);
    return checkCuttingConditions(motions, material, millToolInfo(demoSimSetup().tools)).map((d) => d.code);
  }
  const motions = interpretLathe(parse, demoLatheSetup()).timeline.filter(isMotion);
  return checkCuttingConditions(motions, material, latheToolInfo(demoLatheSimSetup().tools)).map((d) => d.code);
}

describe('정상 예제는 소재의 권장 절삭 조건 안이다', () => {
  const normal = SAMPLES.filter((s) => s.category === 'normal');
  it.each(normal.map((s) => [s.id, s]))('%s', (_id, s) => {
    expect(conditionCodes(s)).toEqual([]);
  });
});

describe('소재 연습 예제', () => {
  it.each([['14-material-conditions'], ['L23-material-conditions']])('%s: 절삭 속도·이송 모두 경고', (id) => {
    const s = sampleById(id);
    expect(s && conditionCodes(s)).toEqual([ConditionCode.SpeedTooHigh, ConditionCode.FeedTooHigh]);
  });

  it('같은 알루미늄 고속 예제도 소재를 스테인리스로 바꾸면 경고한다', () => {
    const s = sampleById('07-aluminum-highspeed');
    expect(s && conditionCodes({ ...s, material: 'SUS304' })).toContain(ConditionCode.SpeedTooHigh);
  });
});
