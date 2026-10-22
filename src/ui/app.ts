/**
 * 앱 셸: NC 에디터 화면(에디터 + 검사 결과 + 공구 경로·모의 가공), 가상 컨트롤러 화면, CAM 화면(머시닝센터).
 * 블록 ↔ 경로 양방향 연결: 에디터 줄 선택 → 경로 강조, 경로 클릭 → 에디터 줄 선택.
 */

import type { CheckResult } from '../core/check';
import { isMotion } from '../core/interp';
import { mergeStaticDiagnostics } from '../core/pipeline';
import { collisionDiagnostic, collisionDiagnostics } from '../core/sim/collision/report';
import { checkTravel } from '../core/sim/collision/travel';
import type { Diagnostic } from '../core/types';
import { PathViewer, type ViewDirection } from '../render/PathViewer';
import { ConfigStore } from './config';
import type { MotionSink } from '../core/controller/types';
import { latheCamMachine } from './cam/latheSpec';
import { millCamMachine } from './cam/millSpec';
import { CamScreen } from './cam/screen';
import { ControllerScreen } from './controller/screen';
import { latheSpec, millSpec, type ControllerSpec } from './controller/spec';
import { LatheConfigStore } from './latheConfig';
import { NcEditor } from './editor';
import { SimPlayer } from './player';
import { SimClient } from './simClient';
import { SAMPLE_CATEGORIES, SAMPLES, sampleById, samplesFor, type Sample, type SampleCategory } from '../assets/samples';
import { DEFAULT_MATERIAL, isMaterialKey, MATERIAL_KEYS, MATERIALS } from '../core/materials';
import { MaterialStore } from './materialStore';
import { latheProfile, loadMachineKind, MACHINE_KINDS, millProfile, saveMachineKind, type MachineProfile } from './machines';
import { CAM, DRAW, STRINGS } from './strings';
import { DrawingDialog } from './drawing/dialog';
import type { TitleInfo } from '../core/drawing/types';

/** 입력이 멈춘 뒤 다시 검사할 때까지 기다리는 시간 [ms] */
const RECHECK_DELAY_MS = 400;
/** 재생 중 실행 블록 표시 간격 [ms] */
const BLOCK_SHOW_INTERVAL_MS = 100;

export function mountApp(root: HTMLElement): void {
  const store = new ConfigStore();
  const kind = loadMachineKind();
  const latheStore = kind === 'lathe' ? new LatheConfigStore() : undefined;
  const material = new MaterialStore(kind);
  const profile: MachineProfile = latheStore ? latheProfile(latheStore, material) : millProfile(store, material);
  const makeSpec = (sink: MotionSink): ControllerSpec =>
    latheStore ? latheSpec(latheStore, sink, material) : millSpec(store, sink, material);
  root.innerHTML = '';
  root.className = 'app';

  // 머리글
  const header = h('header', 'app-header');
  const title = h('div', 'app-title');
  title.append(text('h1', STRINGS.appTitle), text('span', STRINGS.appSubtitle, 'app-subtitle'));
  const infoBtn = button(STRINGS.infoButton, () => dialog.showModal());
  const tabs = h('nav', 'screen-tabs');
  const editorTab = button(STRINGS.screenEditor, () => showScreen('editor'));
  const controllerTab = button(STRINGS.screenController, () => showScreen('controller'));
  const camTab = button(CAM.tab, () => showScreen('cam'));
  tabs.append(editorTab, controllerTab, camTab);
  // 기계 선택: 바꾸면 화면 전체를 그 기계용으로 다시 연다 (워커·3D 화면 정리)
  const machines = h('nav', 'screen-tabs machine-tabs');
  for (const k of MACHINE_KINDS) {
    const b = button(STRINGS.machineKinds[k], () => {
      if (k === kind) return;
      saveMachineKind(k);
      window.location.reload();
    });
    b.classList.toggle('active', k === kind);
    machines.append(b);
  }
  // 화면 캡처가 든 사용법·튜토리얼 (새 탭)
  const guideLink = h('a', 'btn');
  guideLink.href = './guide/';
  guideLink.target = '_blank';
  guideLink.rel = 'noopener';
  guideLink.textContent = STRINGS.guideButton;
  header.append(title, machines, tabs, guideLink, infoBtn);

  // 왼쪽: 에디터 + 검사 결과
  const left = h('section', 'panel panel-left');
  const editorHost = h('div', 'editor-host');
  const diagList = h('ul', 'diag-list');
  const summary = h('div', 'summary');
  const samplePicker = buildSamplePicker(
    kind,
    (sample) => {
      // 예제의 소재로 바꾸고 (소재 색·절삭 조건), 프로그램을 불러온다
      material.set(sample.material ?? DEFAULT_MATERIAL[kind]);
      materialSelect.value = material.get().key;
      editor.value = sample.source;
      saveProgram(profile, sample.source);
      runProgram();
    },
    () => editor.value,
    loadProgram(profile),
  );
  const materialSelect = buildMaterialSelect(material);
  material.onChange(() => runProgram());
  left.append(text('h2', STRINGS.editorTitle), samplePicker, materialSelect.parentElement ?? materialSelect, editorHost, text('h2', STRINGS.diagnosticsTitle), summary, diagList);

  // 오른쪽: 경로 뷰어
  const right = h('section', 'panel panel-right');
  const toolbar = h('div', 'toolbar');
  const viewHost = h('div', 'view-host');
  const status = h('div', 'status');
  const legend = h('div', 'legend');
  legend.append(
    legendItem('legend-rapid', STRINGS.legendRapid),
    legendItem('legend-cut', STRINGS.legendCut),
    legendItem('legend-highlight', STRINGS.legendHighlight),
  );
  const playerHost = h('div', 'player-host');
  right.append(
    text('h2', `${STRINGS.viewTitle} · ${STRINGS.simTitle}`),
    toolbar,
    viewHost,
    legend,
    playerHost,
    status,
    text('p', STRINGS.pathHint, 'hint'),
  );

  const main = h('main', 'app-main');
  main.append(left, right);

  const dialog = buildInfoDialog();
  const controllerHost = h('main', 'app-main controller-host');
  controllerHost.hidden = true;
  const camHost = h('main', 'app-main cam-host');
  camHost.hidden = true;
  root.append(header, main, controllerHost, camHost, dialog);

  // 화면 전환: NC 에디터(작성·검증) ↔ 가상 컨트롤러(조작 훈련) ↔ CAM(형상 → NC 프로그램)
  let controllerScreen: ControllerScreen | undefined;
  let camScreen: { show(): void; hide(): void } | undefined;
  const openCam = (send: (source: string) => void): { show(): void; hide(): void } => {
    const onMaterial = (fn: () => void): void => material.onChange(fn);
    return latheStore
      ? new CamScreen(camHost, latheCamMachine(latheStore.config, material), onMaterial, send)
      : new CamScreen(camHost, millCamMachine(store.config.setup, store.config.sim, material), onMaterial, send);
  };
  const showScreen = (which: 'editor' | 'controller' | 'cam'): void => {
    const toController = which === 'controller';
    main.hidden = which !== 'editor';
    controllerHost.hidden = !toController;
    camHost.hidden = which !== 'cam';
    editorTab.classList.toggle('active', which === 'editor');
    controllerTab.classList.toggle('active', toController);
    camTab.classList.toggle('active', which === 'cam');
    if (which === 'cam') {
      camScreen ??= openCam((source) => {
        // 만든 프로그램을 NC 에디터로 → 검사·모의 가공
        editor.value = source;
        saveProgram(profile, source);
        runProgram();
        showScreen('editor');
      });
      camScreen.show();
    } else {
      camScreen?.hide();
    }
    if (toController) {
      // WebGL 화면은 처음 열 때 만든다
      controllerScreen ??= new ControllerScreen(controllerHost, makeSpec, (source) => {
        // 컨트롤러 EDIT 모드에서 고친 프로그램을 NC 에디터에도
        editor.value = source;
        saveProgram(profile, source);
        runProgram();
      });
      controllerScreen.setProgram(editor.value);
      controllerScreen.show();
    } else {
      controllerScreen?.hide();
    }
  };
  editorTab.classList.add('active');

  // 부품 연결
  const editor = new NcEditor(editorHost);
  editor.value = loadProgram(profile);

  let viewer: PathViewer | undefined;
  try {
    viewer = new PathViewer(viewHost);
    viewer.setLatheMode(kind === 'lathe');
    const w = profile.workOrigin;
    viewer.setWorkOrigin(w.x, w.y, w.z);
  } catch {
    viewHost.append(text('p', STRINGS.webglUnavailable, 'hint'));
  }

  const views: [ViewDirection, string][] =
    kind === 'lathe'
      ? [
          ['front', STRINGS.viewLatheFront],
          ['iso', STRINGS.viewIso],
          ['top', STRINGS.viewTop],
        ]
      : [
          ['iso', STRINGS.viewIso],
          ['top', STRINGS.viewTop],
          ['front', STRINGS.viewFront],
          ['right', STRINGS.viewRight],
        ];
  for (const [dir, label] of views) toolbar.append(button(label, () => viewer?.setView(dir)));
  toolbar.append(button(STRINGS.viewFit, () => viewer?.fit()));
  if (kind === 'lathe') {
    // 단면 보기: 앞쪽 절반을 잘라 안쪽(구멍)을 보인다
    let section = false;
    const sectionBtn = button(STRINGS.viewSection, () => {
      section = !section;
      sectionBtn.classList.toggle('active', section);
      viewer?.setSection(section);
    });
    toolbar.append(sectionBtn);
  }

  let player: SimPlayer | undefined;
  // 재생 중 실행 블록 표시는 초당 몇 번이면 충분하다 (3D 프로그램은 프레임마다 블록이 바뀐다)
  let blockShown = 0;
  let blockTimer: ReturnType<typeof setTimeout> | undefined;
  let blockPending: number | undefined;
  const showBlock = (blockIndex: number | undefined): void => {
    blockShown = performance.now();
    const block = blockIndex === undefined ? undefined : result?.parse.blocks[blockIndex];
    viewer?.highlightBlock(blockIndex);
    if (block) {
      editor.markLine(block.line);
      status.textContent = STRINGS.selectedBlock(block.line, block.text);
    }
  };
  if (viewer) {
    player = new SimPlayer({
      viewer,
      visuals: profile.visuals,
      cellSize: profile.cellSize,
      cellSizes: profile.cellSizes,
      startPosition: profile.startPosition,
      onBlock: (blockIndex) => {
        blockPending = blockIndex;
        const wait = BLOCK_SHOW_INTERVAL_MS - (performance.now() - blockShown);
        if (wait <= 0) {
          if (blockTimer !== undefined) clearTimeout(blockTimer);
          blockTimer = undefined;
          showBlock(blockIndex);
        } else {
          // 마지막 블록은 꼭 보여 준다 (멈춘 곳)
          blockTimer ??= setTimeout(() => {
            blockTimer = undefined;
            showBlock(blockPending);
          }, wait);
        }
      },
    });
    playerHost.append(player.element);
  }

  // 2D 도면: 지금까지 모의 가공한 모양으로 3면도 한 장
  const drawing = new DrawingDialog({
    source: () => player?.drawingSource(),
    title: () => drawingTitle(editor.value, kind, material),
  });
  const drawingBtn = button(DRAW.button, () => drawing.open());
  drawingBtn.title = DRAW.buttonHint;
  toolbar.append(drawingBtn);
  root.append(drawing.element);

  let result: CheckResult | undefined;
  let firstRun = true;

  const selectLine = (line: number): void => {
    const blockIndex = result?.parse.blocks.findIndex((b) => b.line === line) ?? -1;
    viewer?.highlightBlock(blockIndex >= 0 ? blockIndex : undefined);
    const block = result?.parse.blocks[blockIndex];
    status.textContent = block ? STRINGS.selectedBlock(block.line, block.text) : STRINGS.noSelection;
  };

  // 충돌 검사용 워커 (재생용과 별개로 프로그램 전체를 끝까지 깎아 본다)
  const analysis = new SimClient();
  let baseDiags: Diagnostic[] = [];
  let collisionDiags: Diagnostic[] = [];
  let analyzing = false;
  let summaryBase = '';

  const showDiagnostics = (): void => {
    const diags = [...baseDiags, ...collisionDiags].sort((a, b) => a.line - b.line);
    editor.setDiagnostics(diags);
    renderDiagnostics(diagList, diags, (line) => {
      editor.selectLine(line);
      selectLine(line);
    });
    const errors = diags.filter((d) => d.severity === 'error').length;
    const warnings = diags.filter((d) => d.severity === 'warning').length;
    const collisions = analyzing
      ? STRINGS.analyzing
      : STRINGS.collisionCount(collisionDiags.filter((d) => d.severity === 'error').length);
    summary.textContent = `${STRINGS.parseSummary(result?.parse.blocks.length ?? 0, errors, warnings)} · ${summaryBase} · ${collisions}`;
  };

  const runProgram = (): void => {
    result = profile.check(editor.value);
    const run = profile.interpret(result.parse);
    const motions = run.timeline.filter(isMotion);
    baseDiags = [...mergeStaticDiagnostics(result, run), ...profile.conditions(motions)];
    summaryBase = STRINGS.interpSummary(motions.length, run.totalTimeSec);

    // 이송 한계는 바로 계산, 소재 충돌은 워커에서
    const travel = checkTravel(motions, profile.travel);
    const tools = profile.reportTools;
    collisionDiags = travel.map((c) => collisionDiagnostic(c, tools, profile.report));
    analyzing = true;
    analysis.onDone = (_cursor, simSummary) => {
      analyzing = false;
      collisionDiags = collisionDiagnostics(simSummary, travel, motions, tools, profile.report);
      const all = [...simSummary.collisions, ...travel];
      player?.setCollisions(
        all.map((collision) => ({ collision, diagnostic: collisionDiagnostic(collision, tools, profile.report) })),
      );
      showDiagnostics();
    };
    analysis.init(motions, profile.visuals.config());
    analysis.runToEnd();

    showDiagnostics();
    viewer?.setMotions(profile.displayMotions(motions));
    player?.load(run.timeline);
    if (firstRun) viewer?.fit();
    firstRun = false;
    status.textContent = STRINGS.noSelection;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  // 컨트롤러에서 작업 좌표계·공구 보정을 바꾸면 에디터의 경로·모의 가공도 다시 계산한다
  store.onChange(() => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(runProgram, RECHECK_DELAY_MS);
  });
  editor.onChange = (value) => {
    saveProgram(profile, value);
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(runProgram, RECHECK_DELAY_MS);
  };
  editor.onLineSelect = selectLine;
  if (viewer) {
    viewer.onPick = (blockIndex) => {
      const block = result?.parse.blocks[blockIndex];
      if (!block) return;
      editor.selectLine(block.line);
      selectLine(block.line);
    };
  }

  runProgram();
}

function renderDiagnostics(list: HTMLElement, diags: readonly Diagnostic[], onSelect: (line: number) => void): void {
  list.replaceChildren();
  if (diags.length === 0) {
    list.append(text('li', STRINGS.noDiagnostics, 'diag-empty'));
    return;
  }
  for (const d of diags) {
    const li = h('li', `diag diag-${d.severity}`);
    const head = h('div', 'diag-head');
    head.append(
      text('span', STRINGS.severity[d.severity], 'diag-sev'),
      text('span', STRINGS.diagnosticLine(d.line, d.blockNumber), 'diag-line'),
      text('code', d.code, 'diag-code'),
    );
    li.append(head, text('div', d.message, 'diag-msg'));
    if (d.hint) li.append(text('div', d.hint, 'diag-hint'));
    li.tabIndex = 0;
    li.addEventListener('click', () => onSelect(d.line));
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') onSelect(d.line);
    });
    list.append(li);
  }
}

function buildInfoDialog(): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'info-dialog';
  dialog.append(text('h2', STRINGS.infoTitle), text('p', STRINGS.safetyNotice, 'safety'));
  for (const p of STRINGS.infoBody) dialog.append(text('p', p));
  const close = button(STRINGS.close, () => dialog.close());
  dialog.append(close);
  return dialog;
}

function defaultProgram(profile: MachineProfile): string {
  return sampleById(profile.defaultSampleId)?.source ?? '';
}

/** 예제 불러오기: 분류별 목록 + 설명. 고친 내용이 있으면 바꾸기 전에 확인한다 */
/** 소재 고르기 (표시 색·절삭 조건 확인에 쓴다) */
function buildMaterialSelect(material: MaterialStore): HTMLSelectElement {
  const box = h('label', 'material-picker');
  const select = h('select', 'sample-select');
  for (const k of MATERIAL_KEYS) {
    const o = text('option', MATERIALS[k].name);
    o.value = k;
    select.append(o);
  }
  select.value = material.get().key;
  select.addEventListener('change', () => {
    if (isMaterialKey(select.value)) material.set(select.value);
  });
  box.title = STRINGS.materialHint;
  box.append(text('span', STRINGS.materialLabel, 'material-label'), select);
  return select;
}

function buildSamplePicker(
  machine: MachineProfile['kind'],
  onLoad: (sample: Sample) => void,
  current: () => string,
  initial: string,
): HTMLElement {
  const list = samplesFor(machine);
  const box = h('div', 'sample-picker');
  const select = h('select', 'sample-select');
  select.setAttribute('aria-label', STRINGS.samplePick);
  const placeholder = text('option', STRINGS.samplePick);
  placeholder.value = '';
  select.append(placeholder);
  for (const [cat, label] of Object.entries(SAMPLE_CATEGORIES) as [SampleCategory, string][]) {
    const group = document.createElement('optgroup');
    group.label = label;
    const items = list.filter((x) => x.category === cat);
    if (items.length === 0) continue;
    for (const s of items) {
      const o = text('option', s.title);
      o.value = s.id;
      group.append(o);
    }
    select.append(group);
  }
  const desc = text('p', '', 'hint sample-desc');
  // 불러온 예제는 목록에 이름을 남긴다 (처음 열 때 프로그램이 예제 그대로면 그 예제)
  let shown = list.find((x) => x.source === initial)?.id ?? '';
  select.value = shown;
  select.addEventListener('change', () => {
    const s = sampleById(select.value);
    select.value = shown;
    if (!s) return;
    const isSample = SAMPLES.some((x) => x.source === current());
    if (!isSample && current().trim() !== '' && !window.confirm(STRINGS.sampleReplaceConfirm)) return;
    onLoad(s);
    shown = s.id;
    select.value = shown;
    const mat = MATERIALS[s.material ?? DEFAULT_MATERIAL[machine]];
    desc.textContent = `${s.title} (${STRINGS.materialLabel}: ${mat.name}): ${s.description}`;
  });
  box.append(select, desc);
  return box;
}

/** 표제란 기본값: 예제 이름 또는 프로그램 번호 줄의 주석, O 번호, 소재, 기계, 오늘 날짜 */
function drawingTitle(source: string, machine: MachineProfile['kind'], material: MaterialStore): Omit<TitleInfo, 'author'> {
  const sample = SAMPLES.find((s) => s.source === source);
  const m = /^\s*O(\d{1,5})\s*(?:\(([^)]*)\))?/m.exec(source);
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    name: sample?.title ?? m?.[2]?.trim() ?? '',
    number: m?.[1] ? `O${m[1].padStart(4, '0')}` : '',
    material: MATERIALS[material.get().key].name,
    date,
    machine: STRINGS.machineKinds[machine],
  };
}

function loadProgram(profile: MachineProfile): string {
  try {
    return localStorage.getItem(profile.programKey) ?? defaultProgram(profile);
  } catch {
    return defaultProgram(profile);
  }
}

function saveProgram(profile: MachineProfile, value: string): void {
  try {
    localStorage.setItem(profile.programKey, value);
  } catch {
    // 저장소를 쓸 수 없어도 동작에는 문제 없다
  }
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

function text<K extends keyof HTMLElementTagNameMap>(tag: K, content: string, className = ''): HTMLElementTagNameMap[K] {
  const e = h(tag, className);
  e.textContent = content;
  return e;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = text('button', label, 'btn');
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function legendItem(swatchClass: string, label: string): HTMLElement {
  const item = h('span', 'legend-item');
  item.append(h('span', `legend-swatch ${swatchClass}`), document.createTextNode(label));
  return item;
}
