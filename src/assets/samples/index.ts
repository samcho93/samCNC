/**
 * 학습용 샘플 NC 프로그램 목록 (자체 작성, ASSETS.md 참고).
 * 시연용 기계 설정(src/core/demo.ts: 소재 X-5~85 Y-5~65 Z-20~0, T1 플랫 D10, T2 드릴 D6)에 맞춰 작성했다.
 * 각 샘플의 기대 결과는 tests/samples.test.ts 의 회귀 검사로 확인한다.
 */

import faceMilling from './01-face-milling.nc?raw';
import contour from './02-contour.nc?raw';
import rectPocket from './03-rect-pocket.nc?raw';
import drilling from './04-drilling.nc?raw';
import rotation from './05-rotation-subprogram.nc?raw';
import circlePocket from './06-circle-pocket.nc?raw';
import syntaxErrors from './11-syntax-errors.nc?raw';
import arcErrors from './12-arc-errors.nc?raw';
import cycleErrors from './13-cycle-errors.nc?raw';
import rapidCrash from './21-rapid-crash.nc?raw';
import rapidSideways from './22-rapid-sideways.nc?raw';
import missingG43 from './23-missing-g43.nc?raw';
import travelLimit from './24-travel-limit.nc?raw';
import latheStepShaft from './lathe/L01-step-shaft.nc?raw';
import latheTaperArc from './lathe/L02-taper-arc.nc?raw';
import latheCenterDrill from './lathe/L03-center-drill.nc?raw';
import latheG71Two from './lathe/L04-g71-two-block.nc?raw';
import latheG71One from './lathe/L05-g71-one-block.nc?raw';
import latheG71Errors from './lathe/L12-g71-errors.nc?raw';
import latheG71Concave from './lathe/L13-g71-concave.nc?raw';
import latheThreadTwo from './lathe/L06-thread-two-block.nc?raw';
import latheThreadOne from './lathe/L07-thread-one-block.nc?raw';
import latheThreadErrors from './lathe/L14-thread-errors.nc?raw';
import latheG72Facing from './lathe/L08-g72-facing.nc?raw';
import latheG32Thread from './lathe/L09-g32-thread.nc?raw';
import latheG72G32Errors from './lathe/L15-g72-g32-errors.nc?raw';
import latheG73Pattern from './lathe/L10-g73-pattern.nc?raw';
import latheG73Errors from './lathe/L16-g73-errors.nc?raw';
import latheErrors from './lathe/L11-lathe-errors.nc?raw';
import latheChuckCrash from './lathe/L21-chuck-crash.nc?raw';
import latheRapidCrash from './lathe/L22-rapid-crash.nc?raw';

export type SampleCategory = 'normal' | 'error' | 'crash';
export type SampleMachine = 'mill' | 'lathe';

export interface Sample {
  id: string;
  machine: SampleMachine;
  category: SampleCategory;
  /** 목록에 보이는 이름 */
  title: string;
  /** 무엇을 연습하는지 (정답을 미리 알려 주지 않는 정도로) */
  description: string;
  source: string;
}

export const SAMPLE_CATEGORIES: Record<SampleCategory, string> = {
  normal: '정상 예제',
  error: '오류 찾기 연습',
  crash: '충돌·알람 연습',
};

export const SAMPLES: readonly Sample[] = [
  {
    machine: 'mill',
    id: '01-face-milling',
    category: 'normal',
    title: '면 가공 (서브프로그램 반복)',
    description: '소재 윗면을 1mm 깎습니다. 증분 지령 서브프로그램을 M98 L 로 반복 호출합니다.',
    source: faceMilling,
  },
  {
    machine: 'mill',
    id: '02-contour',
    category: 'normal',
    title: '윤곽 가공 + 드릴',
    description: '공구 반경 보정(G41)으로 외곽을 깎고, G83 으로 구멍 4개를 뚫습니다.',
    source: contour,
  },
  {
    machine: 'mill',
    id: '03-rect-pocket',
    category: 'normal',
    title: '사각 포켓 30×20 깊이 5',
    description: '두 층(2.5mm씩)으로 나누어 포켓을 깎습니다. 같은 층 가공을 서브프로그램으로 씁니다.',
    source: rectPocket,
  },
  {
    machine: 'mill',
    id: '04-drilling',
    category: 'normal',
    title: '고정 사이클 (G81 · G73 · G83)',
    description: '얕은 구멍은 G81, 중간은 고속 펙 G73, 깊은 구멍은 심공 펙 G83 으로 뚫습니다. G98/G99 복귀점을 비교해 보세요.',
    source: drilling,
  },
  {
    machine: 'mill',
    id: '05-rotation-subprogram',
    category: 'normal',
    title: '좌표 회전으로 십자 홈',
    description: '홈 하나를 서브프로그램으로 만들고 G68 로 90°씩 돌려 네 번 가공합니다.',
    source: rotation,
  },
  {
    machine: 'mill',
    id: '06-circle-pocket',
    category: 'normal',
    title: '원형 포켓 (나선 진입)',
    description: '지름 30 원형 포켓을 나선 보간(G03 + Z)으로 내려가며 깎습니다.',
    source: circlePocket,
  },
  {
    machine: 'mill',
    id: '11-syntax-errors',
    category: 'error',
    title: '문법 오류 찾기',
    description: '괄호, 소수점, 중복 주소, 지원하지 않는 코드 등 문법 오류가 숨어 있습니다.',
    source: syntaxErrors,
  },
  {
    machine: 'mill',
    id: '12-arc-errors',
    category: 'error',
    title: '원호 오류 찾기',
    description: '원호 블록 세 개에 각각 다른 실수가 있습니다. 시작점과 끝점, 중심을 직접 계산해 보세요.',
    source: arcErrors,
  },
  {
    machine: 'mill',
    id: '13-cycle-errors',
    category: 'error',
    title: '고정 사이클·이송 오류 찾기',
    description: '드릴 사이클에 빠진 값과, 절삭 전에 빠뜨린 지령이 있습니다.',
    source: cycleErrors,
  },
  {
    machine: 'mill',
    id: '21-rapid-crash',
    category: 'crash',
    title: '급속 이송 충돌 (1)',
    description: '문법은 맞지만 실행하면 충돌합니다. 어느 블록에서, 왜 부딪히는지 찾아보세요.',
    source: rapidCrash,
  },
  {
    machine: 'mill',
    id: '22-rapid-sideways',
    category: 'crash',
    title: '급속 이송 충돌 (2)',
    description: '절삭 뒤 다음 위치로 이동하는 방법에 문제가 있습니다.',
    source: rapidSideways,
  },
  {
    machine: 'mill',
    id: '23-missing-g43',
    category: 'crash',
    title: '공구 길이 보정 누락',
    description: '모의 가공 화면에서 공구가 어디까지 내려가는지 보세요. 무엇이 빠졌을까요?',
    source: missingG43,
  },
  {
    machine: 'mill',
    id: '24-travel-limit',
    category: 'crash',
    title: '이송 한계 초과',
    description: '기계가 움직일 수 있는 범위를 넘는 지령이 있습니다. 기계 좌표로 계산해 보세요.',
    source: travelLimit,
  },
  {
    machine: 'lathe',
    id: 'L01-step-shaft',
    category: 'normal',
    title: '단차 축 (끝면 · 황삭 · 정삭)',
    description: '끝면을 깎고, 황삭 공구로 여러 번 나누어 깎은 뒤, 정삭 공구와 인선 R 보정(G42)으로 마무리합니다.',
    source: latheStepShaft,
  },
  {
    machine: 'lathe',
    id: 'L02-taper-arc',
    category: 'normal',
    title: '테이퍼 · 원호 정삭 (G42)',
    description: '테이퍼와 볼록 원호(R5)를 인선 R 보정으로 정삭합니다. G42 를 지우고 실행해 단면을 비교해 보세요.',
    source: latheTaperArc,
  },
  {
    machine: 'lathe',
    id: 'L03-center-drill',
    category: 'normal',
    title: '끝면 가공 + 센터 드릴',
    description: '끝면을 깎은 뒤 공구를 바꿔 중심에 센터 드릴 구멍을 냅니다. G96 과 G97 을 비교해 보세요.',
    source: latheCenterDrill,
  },
  {
    machine: 'lathe',
    id: 'L04-g71-two-block',
    category: 'normal',
    title: 'G71 황삭 + G70 정삭 (두 줄 형식)',
    description: '형상을 N10~N80 에 한 번만 쓰고, G71 로 황삭한 뒤 정삭 공구와 G42 로 G70 정삭합니다.',
    source: latheG71Two,
  },
  {
    machine: 'lathe',
    id: 'L05-g71-one-block',
    category: 'normal',
    title: 'G71 황삭 + G70 정삭 (한 줄 형식)',
    description: '같은 형상을 한 줄 형식 G71 P Q U W D F 로 황삭합니다. 두 줄 형식과 무엇이 다른지 비교해 보세요.',
    source: latheG71One,
  },
  {
    machine: 'lathe',
    id: 'L06-thread-two-block',
    category: 'normal',
    title: '나사 축: G71·G70 → G75 홈 → G76 나사 (두 줄 형식)',
    description: 'M30×1.5 나사 축입니다. 나사 끝에 릴리프 홈(G75)을 파고 G76 으로 나사를 깎습니다. 단면 보기로 나사산을 보세요.',
    source: latheThreadTwo,
  },
  {
    machine: 'lathe',
    id: 'L07-thread-one-block',
    category: 'normal',
    title: '나사 축 (한 줄 형식)',
    description: '같은 부품을 한 줄 형식 G71·G75·G76 으로 가공합니다. P·Q·D·I·K 는 소수점 없이 0.001mm 단위입니다.',
    source: latheThreadOne,
  },
  {
    machine: 'lathe',
    id: 'L08-g72-facing',
    category: 'normal',
    title: 'G72 단면 황삭 + G70 정삭',
    description: '지름보다 길이가 짧은 플랜지형 부품을 G72 로 Z 방향으로 나누어 깎습니다. 정삭은 G41 입니다. 왜 G42 가 아닐까요?',
    source: latheG72Facing,
  },
  {
    machine: 'lathe',
    id: 'L09-g32-thread',
    category: 'normal',
    title: 'G32 나사 절삭 (직접 절입)',
    description: 'M30×1.5 나사를 G32 로 다섯 번에 나누어 깎습니다. G76 한 블록이 하는 일을 블록마다 직접 써 봅니다.',
    source: latheG32Thread,
  },
  {
    machine: 'lathe',
    id: 'L10-g73-pattern',
    category: 'normal',
    title: 'G73 형상 반복 (오목 R13)',
    description: 'G71 로는 깎을 수 없는 오목한 형상을 G73 으로 8번 반복해 깎습니다. 봉재에서는 처음 몇 번이 허공을 깎는 것도 확인해 보세요.',
    source: latheG73Pattern,
  },
  {
    machine: 'lathe',
    id: 'L11-lathe-errors',
    category: 'error',
    title: '선반 오류 찾기',
    description: '공구 지령, 주속 일정 제어, 원호 중심에 실수가 있습니다.',
    source: latheErrors,
  },
  {
    machine: 'lathe',
    id: 'L12-g71-errors',
    category: 'error',
    title: 'G71 · G70 오류 찾기',
    description: '황삭 사이클에 빠진 값과, 정삭 사이클이 가리키는 형상 블록에 실수가 있습니다.',
    source: latheG71Errors,
  },
  {
    machine: 'lathe',
    id: 'L13-g71-concave',
    category: 'error',
    title: 'G71 이 멈추는 형상',
    description: '문법은 맞지만 G71 이 실행되지 않습니다. 형상을 따라가며 지름 변화를 살펴보세요.',
    source: latheG71Concave,
  },
  {
    machine: 'lathe',
    id: 'L14-thread-errors',
    category: 'error',
    title: '나사 가공 오류 찾기',
    description: '나사를 깎기 전 주축 지령, 나사산 높이, 빠진 값을 확인하세요.',
    source: latheThreadErrors,
  },
  {
    machine: 'lathe',
    id: 'L15-g72-g32-errors',
    category: 'error',
    title: 'G72 · G32 오류 찾기',
    description: '단면 황삭의 첫 블록과, 나사를 깎기 전 주축 지령을 확인하세요.',
    source: latheG72G32Errors,
  },
  {
    machine: 'lathe',
    id: 'L16-g73-errors',
    category: 'error',
    title: 'G73 오류 찾기',
    description: 'G73 이 실행되지 않습니다. 첫 블록에 무엇이 빠졌을까요?',
    source: latheG73Errors,
  },
  {
    machine: 'lathe',
    id: 'L21-chuck-crash',
    category: 'crash',
    title: '척 충돌',
    description: '소재가 척에서 얼마나 나와 있는지 확인하세요.',
    source: latheChuckCrash,
  },
  {
    machine: 'lathe',
    id: 'L22-rapid-crash',
    category: 'crash',
    title: '선반 급속 이송 충돌',
    description: '문법은 맞지만 실행하면 부딪힙니다. 어느 블록일까요?',
    source: latheRapidCrash,
  },
];

/** 처음 열었을 때 보여줄 예제 (기계별) */
export const DEFAULT_SAMPLE_ID = '02-contour';
export const DEFAULT_SAMPLE_IDS: Record<SampleMachine, string> = { mill: '02-contour', lathe: 'L01-step-shaft' };

export function samplesFor(machine: SampleMachine): Sample[] {
  return SAMPLES.filter((s) => s.machine === machine);
}

export function sampleById(id: string): Sample | undefined {
  return SAMPLES.find((s) => s.id === id);
}
