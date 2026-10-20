import { parseProgram } from '../../../src/core/gcode/parser';
import { defaultSetup, interpret, isMotion, type InterpResult, type MachineSetup, type Motion } from '../../../src/core/interp';
import type { Vec3 } from '../../../src/core/types';

export function run(src: string, patch: Partial<MachineSetup> = {}): InterpResult {
  return interpret(parseProgram(src), { ...defaultSetup(), ...patch });
}

export const motions = (r: InterpResult): Motion[] => r.timeline.filter(isMotion);

const round = (v: number): number => Math.round(v * 1000) / 1000 + 0; // +0: -0 → 0

export const pt = (v: Vec3): [number, number, number] => [round(v.x), round(v.y), round(v.z)];
export const xyOf = (v: Vec3): [number, number] => [round(v.x), round(v.y)];

export const ends = (r: InterpResult): [number, number, number][] => motions(r).map((m) => pt(m.end));
export const codes = (r: InterpResult): string[] => r.diagnostics.map((d) => d.code);

/** 모든 이동의 시작점이 직전 이동의 끝점과 같은지 */
export function expectContinuous(r: InterpResult): boolean {
  const ms = motions(r);
  return ms.every((m, i) => {
    const prev = ms[i - 1];
    return !prev || pt(prev.end).every((v, k) => v === pt(m.start)[k]);
  });
}
