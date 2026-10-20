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

export type SampleCategory = 'normal' | 'error' | 'crash';

export interface Sample {
  id: string;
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
    id: '01-face-milling',
    category: 'normal',
    title: '면 가공 (서브프로그램 반복)',
    description: '소재 윗면을 1mm 깎습니다. 증분 지령 서브프로그램을 M98 L 로 반복 호출합니다.',
    source: faceMilling,
  },
  {
    id: '02-contour',
    category: 'normal',
    title: '윤곽 가공 + 드릴',
    description: '공구 반경 보정(G41)으로 외곽을 깎고, G83 으로 구멍 4개를 뚫습니다.',
    source: contour,
  },
  {
    id: '03-rect-pocket',
    category: 'normal',
    title: '사각 포켓 30×20 깊이 5',
    description: '두 층(2.5mm씩)으로 나누어 포켓을 깎습니다. 같은 층 가공을 서브프로그램으로 씁니다.',
    source: rectPocket,
  },
  {
    id: '04-drilling',
    category: 'normal',
    title: '고정 사이클 (G81 · G73 · G83)',
    description: '얕은 구멍은 G81, 중간은 고속 펙 G73, 깊은 구멍은 심공 펙 G83 으로 뚫습니다. G98/G99 복귀점을 비교해 보세요.',
    source: drilling,
  },
  {
    id: '05-rotation-subprogram',
    category: 'normal',
    title: '좌표 회전으로 십자 홈',
    description: '홈 하나를 서브프로그램으로 만들고 G68 로 90°씩 돌려 네 번 가공합니다.',
    source: rotation,
  },
  {
    id: '06-circle-pocket',
    category: 'normal',
    title: '원형 포켓 (나선 진입)',
    description: '지름 30 원형 포켓을 나선 보간(G03 + Z)으로 내려가며 깎습니다.',
    source: circlePocket,
  },
  {
    id: '11-syntax-errors',
    category: 'error',
    title: '문법 오류 찾기',
    description: '괄호, 소수점, 중복 주소, 지원하지 않는 코드 등 문법 오류가 숨어 있습니다.',
    source: syntaxErrors,
  },
  {
    id: '12-arc-errors',
    category: 'error',
    title: '원호 오류 찾기',
    description: '원호 블록 세 개에 각각 다른 실수가 있습니다. 시작점과 끝점, 중심을 직접 계산해 보세요.',
    source: arcErrors,
  },
  {
    id: '13-cycle-errors',
    category: 'error',
    title: '고정 사이클·이송 오류 찾기',
    description: '드릴 사이클에 빠진 값과, 절삭 전에 빠뜨린 지령이 있습니다.',
    source: cycleErrors,
  },
  {
    id: '21-rapid-crash',
    category: 'crash',
    title: '급속 이송 충돌 (1)',
    description: '문법은 맞지만 실행하면 충돌합니다. 어느 블록에서, 왜 부딪히는지 찾아보세요.',
    source: rapidCrash,
  },
  {
    id: '22-rapid-sideways',
    category: 'crash',
    title: '급속 이송 충돌 (2)',
    description: '절삭 뒤 다음 위치로 이동하는 방법에 문제가 있습니다.',
    source: rapidSideways,
  },
  {
    id: '23-missing-g43',
    category: 'crash',
    title: '공구 길이 보정 누락',
    description: '모의 가공 화면에서 공구가 어디까지 내려가는지 보세요. 무엇이 빠졌을까요?',
    source: missingG43,
  },
  {
    id: '24-travel-limit',
    category: 'crash',
    title: '이송 한계 초과',
    description: '기계가 움직일 수 있는 범위를 넘는 지령이 있습니다. 기계 좌표로 계산해 보세요.',
    source: travelLimit,
  },
];

/** 처음 열었을 때 보여줄 예제 */
export const DEFAULT_SAMPLE_ID = '02-contour';

export function sampleById(id: string): Sample | undefined {
  return SAMPLES.find((s) => s.id === id);
}
