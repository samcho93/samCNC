import { checkProgram } from './core/check';
import { interpret, isMotion } from './core/interp';
import { STRINGS } from './ui/strings';

// 1단계 초기 화면: 파서/문법 검사/인터프리터 결과만 확인하는 임시 화면. 에디터/뷰어는 이후 단계에서 교체한다.
const SAMPLE = `%
O0001 (SAMPLE)
N10 G21 G90 G17 G40 G80
N20 G54 G00 X0. Y0.
N30 M30
%`;

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  const result = checkProgram(SAMPLE);
  const errors = result.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = result.diagnostics.filter((d) => d.severity === 'warning').length;

  const h1 = document.createElement('h1');
  h1.textContent = STRINGS.appTitle;
  const sub = document.createElement('p');
  sub.textContent = STRINGS.appSubtitle;
  const notice = document.createElement('p');
  notice.textContent = STRINGS.safetyNotice;
  notice.style.fontWeight = 'bold';
  const summary = document.createElement('p');
  summary.textContent = STRINGS.parseSummary(result.parse.blocks.length, errors, warnings);

  const run = interpret(result.parse);
  const interp = document.createElement('p');
  interp.textContent = STRINGS.interpSummary(run.timeline.filter(isMotion).length, run.totalTimeSec);

  app.append(h1, sub, notice, summary, interp);
}
