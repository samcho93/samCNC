# ASSETS — 에셋 출처 및 라이선스

이 프로젝트에 포함되는 모든 3D 모델, 이미지, 아이콘, 폰트, 사운드의 출처와 라이선스를 기록합니다.
자체 제작물 또는 CC0 / MIT 등 허용 라이선스 에셋만 사용합니다. 상용 제품의 이미지·아이콘·UI 캡처는 사용하지 않습니다.

| 파일 | 종류 | 출처 / 제작자 | 라이선스 | 비고 |
|---|---|---|---|---|
| `src/render/ToolModel.ts`, `src/render/fluteGeometry.ts` (코드로 생성) | 머시닝센터 공구(나선 날 엔드밀·볼·코너 R·드릴·모따기·탭·리머·정면 밀링 커터)·매거진에 꽂힌 공구·콜릿 홀더·주축 머리 형상 | 자체 제작 (날 수·나선각만 일반값) | 프로젝트 자체 | 특정 제조사 형상이 아닌 범용 형상 |
| `src/render/StockMesh.ts` (코드로 생성) | 3D 소재 메시 | 자체 제작 (높이맵) | 프로젝트 자체 | |
| `src/core/cam/surface/mesh.ts` `sampleMoldMesh` (코드로 생성) | CAM 3D 예제 모델 (돔과 혹이 있는 금형 블록) | 자체 제작 (수식) | 프로젝트 자체 | 외부 STL 없음 |
| `src/assets/samples/**/*.nc` | 학습용 샘플 NC 프로그램 (머시닝센터 24개, 선반 28개) | 자체 작성 | 프로젝트 자체 | 목록·정답은 `docs/SAMPLES.md` |
| `src/render/machine/*.ts` (코드로 생성) | 수직형 머시닝센터·슬랜트 베드 선반 기계 외관·내부(베이스·컬럼·테이블·주축 머리·매거진·베드·캐리지·주축대·심압대·커버·조작반·경광등) | 직접 제작 (실제 기계 구조를 참고한 일반 형상) | 프로젝트 자체 | 상표·로고·제품명 없음, 다른 제품의 이미지·모델을 가져오지 않음 |
| `src/render/machine/textures.ts`, `src/render/studio.ts` (코드로 생성) | 절차적 질감(도장·주물·헤어라인·콘크리트), 명판(자체 모델명)·경고 표지 그림, 바닥·배경·조명 | 자체 제작 | 프로젝트 자체 | 외부 이미지·사진 없음, 제조사 이름·로고 없음 |
| `src/render/LatheStockMesh.ts`, `src/render/LatheToolModel.ts`, `src/render/latheTools.ts` (코드로 생성) | 선반 소재·척(조 3개)·12 스테이션 터렛·공구(80°/35° 마름모 인서트·클램프·생크, 홈·절단 바이트, 나사 바이트, 트위스트 드릴, 보링 바) 형상 | 자체 제작 | 프로젝트 자체 | 특정 제조사 형상이 아닌 범용 형상 |

- 금속 재질의 환경 조명은 Three.js 예제의 `RoomEnvironment`(three 패키지에 포함, MIT)를 코드에서 생성해 씁니다. 별도 이미지 파일은 없습니다.
- 조작반·MDI 키 배치는 Fanuc 0i 계열 컨트롤러와 일반적인 CNC 기계 조작반 배치를 따릅니다(프로젝트 규칙: 배치 재현 허용, 상표·로고 표시 금지). 화면 그림·글꼴·아이콘은 모두 이 프로젝트에서 만든 것입니다.
- CAM 의 영역·오프셋 계산은 **Clipper 6.4.2** (Angus Johnson, JavaScript 이식 `clipper-lib`, Boost Software License 1.0) 라이브러리를 씁니다. 라이선스 전문은 `node_modules/clipper-lib/clipper.js` 머리말에 있으며 빌드 결과물에 함께 들어갑니다.
- `public/guide/img/*.jpg`, `public/guide/brochure.pdf`: 이 프로그램 화면을 직접 캡처한 사용법·브로셔 이미지 (프로젝트 자체). 사용법·브로셔 글꼴은 Google Fonts 의 IBM Plex Sans KR · IBM Plex Mono · Black Han Sans (SIL Open Font License), 오프라인이면 시스템 글꼴로 보입니다.
- `public/guide/demo.mp4`: 이 프로그램 화면을 녹화한 소개 동영상 (프로젝트 자체). 배경 음악은 numpy 로 직접 합성한 자체 제작 곡(100 BPM, Am-F-C-G)이라 외부 음원·저작권이 없습니다.
