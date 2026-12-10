# EduNote 앱 구조 및 메커니즘 설명서

작성 기준: 2026년 12월 9일
대상 버전: EduNote v1.36.1 (PC 버전·웹 버전)
목적: 다른 AI 또는 개발자가 EduNote의 구조, 기능, 동작 방식을 빠르게 이해하기 위한 기술 설명 자료

---

## 1. 앱 개요

EduNote는 교사의 학생기록 작성, 교무행정 문서 작성, 수업자료 제작, 공문 업무추출, 자료 관리 업무를 하나의 앱에서 처리하기 위해 만든 Electron (웹 기술로 만든 Windows 데스크톱 앱 프레임워크) 기반 애플리케이션이다. v1.31.0부터 같은 화면 코드(`src/renderer`)를 브라우저용으로도 빌드한 **웹 버전**(Vercel)을 함께 출시한다(13.1절).

앱은 React (화면을 구성하는 자바스크립트 라이브러리) 화면을 Electron 데스크톱 환경에서 실행하며, Gemini API (구글이 제공하는 AI 서비스)를 통해 학생기록, 공문서, 수업자료, 업무 메모 등을 생성한다. 생성 결과는 HTML, PDF, TXT, CSV, HWPX 형식 등으로 저장하거나 앱 내부에서 편집할 수 있다.

---

## 2. 앱 화면 구조

사이드바에 표시되는 메뉴 전체를 트리 형태로 나타낸다. 사용자는 이 메뉴를 클릭해 각 기능 화면으로 이동한다.

```
EduNote
├─ [즐겨찾기]                   ← 각 메뉴 항목의 ☆ 버튼으로 고정한 메뉴만 모아 상단에 표시 (localStorage, 이 PC 전용)
├─ 홈
├─ 사용 방법
├─ 도움말 / 정보
├─ 설정
│
├─ [교무행정AI]
│  ├─ 교무행정AI 챗봇
│  ├─ 공문요약·업무추출
│  ├─ 전년도 공문 현행화         ← 학년도·날짜 이동과 요일 재계산, HWPX 서식 유지 저장 (DocCheckScreen mode='refresh')
│  ├─ 공문·계획서 오류 검토       ← 규칙 검사(날짜·금액·표기) + AI 검토, 원문 하이라이트 (DocCheckScreen mode='review')
│  ├─ 공문 할일                ← 공문요약에서 저장한 업무의 마감일·완료 상태 관리
│  ├─ 문서작성기             ← 10종 문서 생성 (탭 전환)
│  ├─ 공문 보관함               ← 공문 캡처·첨부 저장·검색
│  ├─ 양식 인쇄                 ← 학교 양식 10종 직접 편집·PDF/HWPX 저장
│  ├─ 예산안작성                ← 제목 주제 분석 기반 예산안 생성·0원 맞추기
│  ├─ 간단 번역                 ← 안내문·문자·알림장 문구 다국어 번역
│  └─ 반편성                   ← 명단 xlsx/csv → 편성안 3개·수동 조정·엑셀 저장 (AI 호출 없음, 로컬 최적화)
│
├─ [수업자료AI]
│  ├─ 수업자료 생성             ← 슬라이드·워크시트·퀴즈·수업계획서
│  ├─ 수업 도구                ← 탭 전환 (ClassToolsPanel)
│  │  ├─ QR 메이커
│  │  ├─ 럭키드로우
│  │  └─ 채팅방                ← Firebase 기반 QR 참여방 개설·관리(ChatRoom, manage 모드). 방 시작 시 대화 전용 새 창(#chat)이 자동으로 열림
│  └─ 나만의 자료실
│
├─ [학생기록AI]
│  ├─ 학생기록AI 챗봇           ← 생활기록부 기재요령 질의응답
│  ├─ 생기부도우미              ← 트리 서브메뉴
│  │  ├─ 행발생성              ← 행동특성 및 종합의견
│  │  ├─ 교과 세특 생성
│  │  ├─ 학교스포츠클럽
│  │  └─ 창체 특기사항
│  ├─ 생기부 오류 점검           ← 생기부 PDF·종합일람표 기기 안 점검, 원문에서 오류 보기, 선택형 AI 정밀 점검 (RecordCheckScreen)
│  └─ 우리반기록               ← 트리 서브메뉴
│     ├─ 수업관찰기록
│     ├─ 상담일지
│     ├─ 학급경영일지
│     ├─ 학생 메모 보드
│     └─ 학생 카드                ← 학생별 이력·메모 통합 조회 (AI 호출 없음)
│
└─ [AI 스킬즈]                  ← 하위메뉴 드래그 정렬 지원
   ├─ 내 스킬                  ← 스킬 목록·실행·수정·공유, HTML 앱 만들기(HtmlAppCreator) (MY_AI_TOOLS)
   └─ 스킬마켓             ← 마켓에서 가져오기 (MY_AI_TOOLS_SHARED)

사이드바 하단: Demo (별도 창으로 열림, #demo)
화면 폭 1000px 미만(휴대폰·태블릿 세로): 상단 바(☰·앱 이름·다크 모드) + 같은 사이드바를 서랍 메뉴로 표시 (Tailwind `compact:` 변형)
```

생기부도우미 4개 생성기(행발생성·교과 세특·학교스포츠클럽·창체 특기사항)는 모두 관찰 내용 입력칸 옆에 "📷 학생 기록물 업로드(사진/스캔 자동 분석)" 버튼을 제공하며, 결과 카드에는 글자수·바이트수와 실제 생성에 사용된 AI 모델명 배지가 함께 표시된다(9.1·9.6절 참고).

---

## 3. 전체 기술 스택

| 영역 | 사용 기술 | 역할 |
| --- | --- | --- |
| 데스크톱 런타임 | Electron 43 | Windows 앱 창, 파일 저장, PDF 출력, 외부 브라우저 열기, 로컬 데이터 접근, safeStorage 암호화 |
| 프론트엔드 | React 19, TypeScript, TSX | 앱 화면 구성, 메뉴 전환, 생성 결과 표시, 입력 폼 처리 |
| 빌드 도구 | electron-vite, Vite | main, preload, renderer 빌드 |
| 테스트 | Vitest, jsdom | 순수 로직·화면 렌더링 단위 테스트 (2026-07 기준 약 190건) |
| 스타일 | Tailwind CSS, PostCSS | 화면 레이아웃, 다크모드, 버튼, 카드, 입력창 스타일 |
| AI SDK | @google/genai | Gemini API 호출, 텍스트·이미지·파일 입력 처리, 모델 폴백 체인 |
| 로컬 저장 | electron-store, JSON 파일 | 사용자 설정, 학생 명단, 자료실, 학생 메모, 백업 데이터 저장 |
| 시크릿 저장 | Electron safeStorage | Gemini·나라장터 API 키를 OS 자격 증명 저장소로 암호화 보관 |
| 문서 처리 | HTML, CSS, Electron printToPDF | 공문서, 수업자료, 워크시트, PDF 저장 |
| HWPX 저장 | JSZip, @xmldom/xmldom | HWPX 내부 XML 생성·분석, 줄 배치 정보(lineseg), 표(hp:tbl)·서식 변환, 골격 기반 재포장 |
| 마크다운 렌더링 | react-markdown, remark, remark-gfm, remark-rehype, rehype-stringify | 챗봇·생성 결과의 마크다운·HTML 렌더링 판별 및 변환 |
| 실시간 채팅 | firebase (Firestore, Auth) | 채팅방(수업 참여방) 메시지·참여자 실시간 동기화, 교사 계정 없이 익명 인증 |
| 아이콘 | lucide-react | 메뉴 및 버튼 아이콘 |
| QR 생성 | qrcode | QR 메이커, 채팅방 참여 QR 코드 |
| 배포 | electron-builder, GitHub Actions, GitHub Releases | Windows portable EXE 자동 빌드 및 배포 |

---

## 4. 디렉터리 트리

```text
edunote
├─ package.json
├─ package-lock.json
├─ electron.vite.config.ts
├─ electron-builder.yml
├─ RELEASE_NOTES.md
├─ THIRD-PARTY-NOTICES.md
├─ docs
│  ├─ EduNote_개발일지.md
│  ├─ EduNote_앱구조설명서.md
│  ├─ EduNote_사용자매뉴얼.md
│  └─ chat
│     └─ index.html          ← 학생용 채팅방 접속 페이지 (교사 앱과 별도로 정적 호스팅)
├─ build
│  ├─ icon.ico
│  ├─ icon.png
│  └─ icon.svg
├─ src
│  ├─ main
│  │  ├─ index.ts
│  │  ├─ ipcHandlers.ts
│  │  ├─ ipcValidation.ts
│  │  ├─ GeminiService.ts
│  │  ├─ modelChain.ts
│  │  ├─ groundingSources.ts
│  │  ├─ eduReferenceSearch.ts
│  │  ├─ requestPacer.ts
│  │  ├─ streamGuard.ts
│  │  ├─ HwpxGenerator.ts
│  │  ├─ hwpxSkeleton.ts
│  │  ├─ secretStore.ts
│  │  ├─ configValidation.ts
│  │  ├─ netGuard.ts
│  │  ├─ pathSafety.ts
│  │  ├─ versionCompare.ts
│  │  ├─ store.ts
│  │  └─ __tests__/           ← 위 모듈별 단위 테스트
│  ├─ preload
│  │  ├─ index.ts
│  │  └─ types.d.ts
│  └─ renderer
│     ├─ index.html
│     ├─ index.tsx
│     ├─ App.tsx
│     ├─ types.ts
│     ├─ constants.ts
│     ├─ GlobalStateContext.tsx
│     ├─ TourContext.tsx
│     ├─ assets.d.ts
│     ├─ index.css
│     ├─ assets
│     │  └─ icon.png
│     ├─ components
│     │  ├─ HomeScreen.tsx
│     │  ├─ UsageGuideScreen.tsx
│     │  ├─ AboutScreen.tsx
│     │  ├─ SettingsScreen.tsx
│     │  ├─ RecordChatbot.tsx
│     │  ├─ OpinionGenerator.tsx
│     │  ├─ SubjectGenerator.tsx
│     │  ├─ SportsClubGenerator.tsx
│     │  ├─ CreativeActivityGenerator.tsx
│     │  ├─ EducationAssistantQA.tsx
│     │  ├─ OfficialDocAnalyzer.tsx
│     │  ├─ SchoolDocPanel.tsx
│     │  ├─ DocArchivePanel.tsx
│     │  ├─ DocTodoPanel.tsx
│     │  ├─ PrintFormScreen.tsx
│     │  ├─ BudgetPlannerScreen.tsx
│     │  ├─ TranslatorScreen.tsx
│     │  ├─ ClassAssignment/ (ClassAssignmentScreen·ClassCard·TransitionMatrix)
│     │  ├─ LessonMaterialGenerator.tsx
│     │  ├─ ClassToolsPanel.tsx
│     │  ├─ TeacherRecordPanel.tsx
│     │  ├─ LessonObservationGenerator.tsx
│     │  ├─ CounselingLogGenerator.tsx
│     │  ├─ ClassManagementLogGenerator.tsx
│     │  ├─ StudentMemoBoard.tsx
│     │  ├─ QRMaker.tsx
│     │  ├─ LuckyDraw.tsx
│     │  ├─ ChatRoom.tsx
│     │  ├─ MyResourceLibrary.tsx
│     │  ├─ GeneratedDisplay.tsx
│     │  ├─ FileUpload.tsx
│     │  ├─ MyToolsScreen.tsx
│     │  ├─ MyToolEditor.tsx
│     │  ├─ MyToolRunner.tsx
│     │  ├─ MyToolChatCreator.tsx
│     │  ├─ HtmlAppCreator.tsx
│     │  ├─ DemoSamplesScreen.tsx
│     │  └─ TourOverlay.tsx
│     ├─ data
│     │  ├─ sampleTools.ts
│     │  └─ printForms.ts
│     ├─ constants
│     │  ├─ curriculum2022.ts
│     │  └─ curriculumStandards.ts
│     ├─ hooks
│     │  ├─ useGenerationTracker.ts
│     │  └─ useEscapeKey.ts
│     ├─ lib
│     │  ├─ generatedContent.ts
│     │  ├─ generationHistory.ts
│     │  ├─ generationErrors.ts
│     │  ├─ generationSafety.ts
│     │  ├─ guidelineCompliance.ts
│     │  ├─ security.ts
│     │  ├─ safeStorage.ts
│     │  ├─ textLength.ts
│     │  ├─ translation.ts
│     │  ├─ apiKeyGuide.ts
│     │  ├─ chatFirebaseGuide.ts
│     │  ├─ cancellation.ts
│     │  ├─ aiJson.ts
│     │  ├─ a4Check.ts
│     │  ├─ itemQuality.ts
│     │  ├─ toast.ts
│     │  ├─ tours.ts
│     │  ├─ hwpx-parser.ts
│     │  ├─ hwpx-template.ts
│     │  ├─ soundEffect.ts
│     │  └─ __tests__/        ← 위 모듈별 단위 테스트
│     └─ services
│        └─ geminiService.ts
└─ dist
   └─ edunote_버전_portable.exe
```

---

## 5. 주요 파일 역할

| 파일 | 역할 |
| --- | --- |
| `src/main/index.ts` | Electron 앱 창 생성, 앱 메뉴 구성, 앱 아이콘 설정, main process (앱의 핵심 기능을 실제로 실행하는 부분) 진입점 |
| `src/main/ipcHandlers.ts` | renderer (사용자가 보는 화면을 그리는 부분)에서 요청하는 파일 저장, PDF 저장, 설정 저장, 백업, 외부 열기, AI 호출 IPC (화면과 앱 본체 사이의 메시지 전달 통로) 처리 |
| `src/main/GeminiService.ts` | Gemini API 실제 호출, 무료·유료 API 등급별 모델 폴백 체인 실행, 429/일일한도 재시도, 이미지 생성. `generateContent`류 함수는 `{text, model}` 형태로 실제 사용된 모델명을 함께 반환하며, 웹 검색 그라운딩을 켠 요청에는 출처 정보(`grounding`)가 선택 필드로 더해진다 |
| `src/renderer/lib/itemQuality.ts` | 학생용 문항 형식 점검 순수 로직 — 객관식 정답 위치 쏠림·연속, OX 정답 쏠림, 정답만 긴 보기, "모두 옳다"·중복 보기, 강조 없는 부정 질문, 배점 누락·합계 불일치, 같은 시작 반복, 초등 학년별 문장 길이. 퀴즈 HTML의 문항 데이터(`var Q=`) 다시 읽기, 단답형 답 비교용 정규화. AI 독립 풀이 검증은 `geminiService.verifyLessonItems`(정답을 뺀 문항을 별도 요청으로 풀게 해 출제 정답과 비교), 화면은 `ItemQualityPanel.tsx` |
| `src/main/modelChain.ts` | 모델 선택 순수 로직 — 검증 목록, 무료 모드 최신 우선 선택과 새 모델 자동 탐색, 유료 모드 검증 목록 선택, 429 재시도 대기시간 파싱, 일일 한도·무료 미제공(limit: 0) 오류 판별 |
| `src/main/groundingSources.ts` | 웹 검색 그라운딩 응답에서 출처(URL 기준 중복 제거)·검색어·검색 제안 위젯 HTML을 추려내는 순수 로직. 스트리밍은 청크마다 부분 메타데이터가 와서 정보가 가장 많은 것을 남긴다 |
| `src/main/eduReferenceSearch.ts` | 연수자료 제작에 참고할 교육부·교육청 자료를 사람이 직접 찾도록, 교육 주제를 `site:go.kr`로 좁힌 검색 URL로 만드는 순수 로직. 결과는 전용 창이 아니라 기본 브라우저에서 연다(will-navigate 정책상 전용 창은 빈 창으로 남기 때문) |
| `src/main/requestPacer.ts` | 무료 키 분당 요청 한도(15회)에 맞춰 AI 호출 간 최소 간격을 자동으로 띄우는 로직 |
| `src/main/streamGuard.ts` | 스트리밍 생성이 빈 마크업만 무한 반복하거나 청크가 오래 끊기는 비정상 상황을 감지해 다음 모델로 폴백시키는 로직 |
| `src/main/secretStore.ts` | Gemini·나라장터 API 키를 safeStorage로 암호화 저장·복호화, 시크릿 키 목록(`SECRET_KEYS`)을 렌더러 노출 차단·백업 제외·설정 동기화 전 구간에서 공통 파생 |
| `src/main/configValidation.ts`, `src/main/ipcValidation.ts` | 설정 저장·백업 복원 값과 AI 생성 IPC 요청의 형식·크기를 main process에서 한 번 더 검증 |
| `src/main/netGuard.ts` | 나라장터 조회 등 외부 URL 요청에서 localhost·사설 IP(IPv4 매핑 IPv6 포함) 접근을 막는 SSRF 가드 |
| `src/main/pathSafety.ts` | 자동 저장 경로가 지정된 저장 폴더 밖으로 벗어나지 않도록 검증 |
| `src/main/versionCompare.ts` | `-beta` 등 접미사가 붙은 릴리즈 태그도 안전하게 비교하는 버전 비교 로직 |
| `src/main/hwpxSkeleton.ts` | 한글이 실제로 여는 빈 HWPX 문서 골격(Apache-2.0 픽스처)을 내장해 HWPX 생성 시 재사용 |
| `src/main/HwpxGenerator.ts` | HWPX 파일 생성 기능. 제목·본문·표 포맷과 줄 배치 정보(lineseg)를 골격 기반으로 구성한다 |
| `src/main/store.ts` | electron-store 인스턴스 관리 |
| `src/preload/index.ts` | preload (화면과 앱 본체를 안전하게 연결하는 중간 다리)가 renderer에 노출하는 `window.electronAPI` 정의 |
| `src/preload/types.d.ts` | `window.electronAPI` 타입 정의. `aiGenerate`/`aiGenerateMultipart`/`aiGenerateMultipartStream`은 `Promise<{text: string; model: string}>`을 반환한다 |
| `src/renderer/App.tsx` | 전체 화면 라우팅, 사이드바 메뉴, 메뉴 드래그 재정렬, 전역 상태, 다크모드, 생성 중단, 토스트 처리, 메인 사이드바 접기 |
| `src/renderer/types.ts` | AppMode, DocType, 학생 데이터, 생성 요청, 파일 데이터 등 핵심 타입 정의 |
| `src/renderer/constants.ts` | 공통 상수, 공문서 시스템 지침, 로딩 문구, 학생기록 예시 등 |
| `src/renderer/services/geminiService.ts` | renderer 쪽 AI 프롬프트 생성, 메뉴별 생성 함수, 결과 후처리. 저수준 `aiGenerate`류는 선택적 `onModel` 콜백으로 실제 생성 모델명을 상위에 전달하고, 상위 생성 함수 중 결과를 화면에 그대로 노출하는 함수들만 반환 타입을 `{text, model}`로 바꿔 그 모델명을 함께 반환한다 |
| `src/renderer/lib/generatedContent.ts` | 생성 결과가 마크다운인지 완성된 HTML 문서(`<!DOCTYPE html>` 포함)인지 판별해 알맞은 방식으로 HTML로 변환. HTML 문서를 마크다운으로 오판하면 remark가 원시 HTML 블록을 제거해 미리보기가 비거나 태그가 그대로 노출된다 |
| `src/renderer/lib/security.ts` | `sanitizeHtml`(script·on* 속성·iframe 등 제거, 전체 HTML 문서는 `<style>`+`<body>`만 추출), 가져온 도구(JSON) 유효성 검증, https 링크 검증 |
| `src/renderer/lib/safeStorage.ts` | main process의 safeStorage 암·복호화를 주입식으로 감싸 electron 의존 없이 단위 테스트 가능하게 분리 |
| `src/renderer/lib/textLength.ts` | `getByteLength` — 나이스(NEIS) 기준과 동일한 UTF-8 바이트 수 계산(TextEncoder 기반, 한글 1자=3바이트) |
| `src/renderer/lib/translation.ts` | 가정통신문·메시지·간단 번역이 공유하는 번역 대상 언어 목록과 번역 프롬프트 |
| `src/renderer/lib/generationErrors.ts` | API 키 없음·키 오류·사용량 초과·시간 초과·네트워크 오류를 구분해 사용자에게 안내하는 오류 분류 |
| `src/renderer/lib/generationSafety.ts` | 학생기록 결과에서 기재요령 주의 표현(교외 대회·수상, 공인어학시험 등)을 자동 감지해 경고하는 안전망 |
| `src/renderer/lib/guidelineCompliance.ts` | 생기부 기재요령 위반 여부를 판단하는 규칙 모음 |
| `src/renderer/lib/apiKeyGuide.ts` | Google AI Studio 발급 거부 등 상황별 API 키 발급 안내 문구 |
| `src/renderer/lib/chatFirebaseGuide.ts` | 채팅방 기능에 필요한 Firebase 프로젝트 설정 단계·Firestore 보안 규칙 안내 텍스트 |
| `src/renderer/lib/cancellation.ts` | 화면별로 분리된 생성 중단 신호 처리 |
| `src/renderer/lib/aiJson.ts` | Gemini JSON 응답 모드 결과를 안전하게 파싱하는 공용 유틸 |
| `src/renderer/lib/outlineFormat.ts` | 연수자료처럼 `1. → 가. → 1) → 가)` 말머리를 쓰는 문서에서 단계별 들여쓰기·글자 크기를 생성 결과 HTML에 직접 채워 넣는 서식 보정. AI가 인라인 style을 빠뜨려도 화면·인쇄·저장이 같은 모양이 되게 한다(표 안·이미 서식이 있는 제목·말머리 없는 문장은 건드리지 않음) |
| `src/renderer/lib/marketPriceSearch.ts` | 나라장터에 없는 시중 물품의 참고 단가를 AI 웹 검색으로 조사하는 프롬프트와 응답 해석. 이름·양수 단가가 없는 항목, 중복, http(s)가 아닌 출처, 비정상 금액을 걸러 낸다 |
| `src/renderer/lib/tours.ts` | 인터랙티브 튜토리얼(TourOverlay) 단계 정의 |
| `src/renderer/GlobalStateContext.tsx` | 생성 중에도 화면 상태를 유지하기 위한 전역 상태 컨텍스트 |
| `src/renderer/components/GeneratedDisplay.tsx` | 생성된 HTML 결과 표시, 편집, 복사, 저장, PDF 저장. 선택적 `model` prop을 헤더에 배지로만 표시하고 저장·복사·인쇄에 쓰이는 `content`와는 분리되어 있어 결과물에는 섞이지 않는다 |
| `src/renderer/components/ClassToolsPanel.tsx` | 수업 도구 탭 컨테이너 — QR 메이커·럭키드로우·채팅방(ChatRoom) 세 탭 전환 |
| `src/renderer/components/TeacherRecordPanel.tsx` | 우리반기록 탭 컨테이너 — 수업관찰기록·상담일지·학급경영일지 세 탭 전환 |
| `src/renderer/components/ChatRoom.tsx` | Firebase(Firestore+Auth) 기반 실시간 채팅방. `manage` 모드(본 창, 방 개설·QR/주소 관리)와 `conversation` 모드(별도 창 `#chat`, 대화만 표시) 두 가지로 동작 |
| `src/renderer/components/DocArchivePanel.tsx` | 공문 캡처 이미지·첨부 파일 저장 및 검색 |
| `src/renderer/components/DocTodoPanel.tsx` | 공문요약·업무추출에서 저장한 할일의 마감일·완료 상태 관리, D-day 배지 |
| `src/renderer/components/TranslatorScreen.tsx` | 한국어↔외국어 양방향 간단 번역 화면 |
| `src/renderer/components/ClassAssignment/ClassAssignmentScreen.tsx` | 반편성 화면 — 명단 업로드·점검, 기준 우선순위, 편성안 3개 비교, 드래그/이동·고정, 다시 다듬기, 개선 제안, 엑셀 저장, 로컬 자동 저장 |
| `src/renderer/lib/classAssignment/` | 반편성 로직 — `parse`(CSV·XLSX 명단, 진단), `relations`(분리·같은반·쌍생아 ID 해석), `metrics`(반별 통계·충족도), `engine`(벌점 함수 + 시드 고정 시뮬레이티드 어닐링, 개선 제안), `engine.worker`/`runner`(Web Worker 실행, 실패 시 같은 스레드), `xlsx`(jszip 기반 최소 읽기·쓰기), `export`, `storage` |
| `src/renderer/components/DocCheckScreen.tsx` | 전년도 공문 현행화(`refresh`)·공문·계획서 오류 검토(`review`) 공용 화면 — 문서 입력, 규칙 제안 + AI 제안 병합, 원문 하이라이트(`InlineChangeView`), 복사·HWPX 저장(서식 유지/문서작성기 방식), 오류 검토로 넘기기 |
| `src/renderer/lib/docSource.ts` | 현행화·오류 검토 입력(HWPX → 붙여넣은 글 → 이미지·PDF 순)을 검토용 텍스트 노드로 정리. HWPX는 `hp:t` 노드 단위로 다뤄 바뀐 노드만 다시 채움 |
| `src/renderer/lib/docRules.ts` | AI 없이 계산으로 확인하는 공문 규칙 — 날짜·요일, 없는 날짜, 단가×수량, 항목 번호, 날짜·시간·기간 표기, 붙임·끝 표시, 금액 한글 병기, 순화어, 남은 자리표시, 주민번호·휴대전화 검출·가리기 |
| `src/renderer/lib/hwpxLineseg.ts` | 서식 유지 HWPX 저장 시 글자 수가 달라진 문단의 줄 배치(`hp:linesegarray`)를 원본 줄 속성으로 다시 계산 |
| `src/renderer/components/AiReviewButton.tsx` | 문서작성기·학생기록 4종 결과 화면의 「AI 오류 검토」 버튼 — 규칙 검사(`recordRules.ts`) + AI 제안, 체크한 글자만 반영 |
| `src/renderer/components/RecordCheckScreen.tsx` | 생기부 오류 점검 화면 — 파일·붙여넣기 입력, 학교급별 점검, 고쳐야 함/확인 필요/참고 요약, 필터·검색, 고침 적용, 결과 복사·CSV(이름 가림 기본), AI 정밀 점검 동의 창 |
| `src/renderer/components/RecordSourcePreview.tsx` | 「원문에서 오류 보기」 — PDF는 pdf.js로 쪽 모양 그대로 그리고 글자 조각 위치에 오류 상자를 표시, 그 밖의 형식은 원문 글 위에 표시. 이전·다음·방향키 이동, 확대·축소 |
| `src/renderer/lib/recordFileReader.ts` · `recordParse.ts` | 생기부 PDF·xlsx·CSV·HWPX·TXT를 기기 안에서 읽어 "학생 × 영역" 항목으로 나눔. 인적사항·머리말·꼬리말 제외, 쪽 넘김 문장 잇기, 학년별 행 분리 |
| `src/renderer/lib/recordPdfLayout.ts` | 나이스 PDF 표 되살리기 — 글자 조각 좌표로 출결·수상·봉사·성적 표의 칸을 맞춰 빈칸·사유 누락을 찾고, 특기사항 표는 내용 칸 시작 위치로 행을 묶어 학년·영역 이름표를 행 첫 줄 앞에 둠(이름표와 내용은 탭으로 구분) |
| `src/renderer/lib/recordCheck.ts` · `recordRules.ts` | 생기부 규칙 점검 — 누락(빈 칸·빈 시간·표 빈 값·동아리 시간), 기재 금지 표현(사교육·상호명·외부 기관 주최 포함), 글자 수, 맞춤법·띄어쓰기, 문체, 영문·특수문자·물결표, 자리표시, 학생 이름·호칭, 학생 간 중복(파일 안에서만 빠진 영역 비교), 임원·날짜 표기 |
| `src/renderer/lib/recordSource.ts` | 항목 글 조각이 원문 몇째 줄·글자에서 왔는지 기억해 오류 위치를 원문에 표시. 원문은 메모리에만 둠 |
| `src/renderer/lib/recordAiPayload.ts` | AI 정밀 점검으로 보낼 내용 생성 — 영역이 확인된 본문만, 학생 이름은 '학생1', 학교명·담임은 '○○○', 주소·전화·생년월일·IP·전자우편 가림 |
| `src/renderer/lib/recordGuidelines.ts` | 2026학년도 학교생활기록부 기재요령(초·중·고)에서 앱이 쓰는 기준 — 기재 금지 사항, 나이스 입력 상한, 문자 입력 원칙. 챗봇·생성기 프롬프트와 생기부 점검이 함께 씀 |
| `src/renderer/lib/apiKeyFeatures.ts` | API 키 없이 쓸 수 있는 기능 / 키가 필요한 기능 목록(설정·사용 방법·온보딩 공용) |
| `src/web/` · `api/` | 웹 버전 — `webApi.ts`가 `window.electronAPI`와 같은 이름의 브라우저 구현을 제공, `api/*.ts`는 Vercel 서버 함수(URL 메타·나라장터·프록시, `_guard.ts`로 SSRF·출처 확인) |
| `src/renderer/components/DemoSamplesScreen.tsx` | Demo 별도 창(`#demo`)에서 보여주는 기능별 샘플 입력값 모음 |
| `src/renderer/components/TourOverlay.tsx` | 화면 요소를 단계별로 하이라이트하는 인터랙티브 튜토리얼 오버레이 |
| `src/renderer/components/FileUpload.tsx` | 공통 파일 업로드 컴포넌트, 이미지·PDF·HWPX 등 처리 |
| `src/renderer/components/MyToolsScreen.tsx` | 내 스킬 메인 화면 — 스킬 목록·카드·공유 모달, 마켓 탭·CSV 파싱 |
| `src/renderer/components/HtmlAppCreator.tsx` | HTML 앱 만들기 화면 — 앱 설명·기능 목록 입력, AI 생성, 미리보기, 내 스킬 저장 (어휘 플래시카드 예시는 단어/뜻 쌍이 미리 채워짐) |
| `src/renderer/components/PrintFormScreen.tsx` | 양식 인쇄 화면 — 양식 선택, A4 양식 직접 편집, 현재 화면 기준 PDF/HWPX 저장 |
| `src/renderer/data/printForms.ts` | 학교 양식 10종 정의 — 필드 구성과 A4 HTML 템플릿, 줄 단위 입력을 표로 만드는 `table` 필드 타입 |
| `src/renderer/components/BudgetPlannerScreen.tsx` | 예산안작성 화면 — 작성 방식 선택, 제목 주제 분석 기반 AI 품목 생성, 과목 트리 편집, 0원 맞추기, 나라장터 품목 검색·웹 검색 참고가 조사, CSV 입출력 |
| `src/renderer/components/MyToolEditor.tsx` | 도구 만들기 3단계 위저드 — 기본정보·입력필드·프롬프트 작성, AI 도움받기 |
| `src/renderer/components/MyToolRunner.tsx` | 도구 실행 화면 — 동적 폼, 파일 업로드, 배치 처리, 취소 버튼 |
| `src/renderer/components/MyToolChatCreator.tsx` | 대화형 도구 만들기 — AI 4단계 질문으로 도구 초안 자동 생성 |
| `src/renderer/data/sampleTools.ts` | 기본 제공 샘플 도구 2개 (과제 피드백 생성기, 이수증 연수번호 수집기). 이수증 수집기 promptTemplate은 성명 추출 우선순위 강화(성명을 첫 번째 열로 명시), 마크다운 표 구분선 추가, 오름차순 정렬 유지로 파싱 안정성을 개선함 |
| `src/renderer/hooks/useGenerationTracker.ts` | 메뉴별 생성 진행 상태를 전역 진행 상태와 연결 |

---

## 6. 앱 모드 구조

`AppMode`는 앱의 화면 단위를 정의한다. `App.tsx`가 현재 mode 상태를 보고 어떤 컴포넌트를 보여줄지 결정한다.

쉽게 말해, 사용자가 메뉴를 클릭하면 `mode` 값이 바뀌고, 그 값에 맞는 화면이 나타나는 방식이다.

| 섹션 | AppMode | 화면 컴포넌트 | 기능 |
| --- | --- | --- | --- |
| 기본 | `HOME` | `HomeScreen` | 홈 화면, 기능 요약, 업데이트 안내. 상단 1행 4열 카드로 API 키 상태·사용자 정보 입력 여부·학생 정보 입력 여부·마지막 백업 시간을 표시함 |
| 기본 | `USAGE_GUIDE` | `UsageGuideScreen` | 사용법 안내 |
| 기본 | `SETTINGS` | `SettingsScreen` | API 키, 학교급, 소속기관, 저장 위치, 백업 설정 |
| 기본 | `ABOUT` | `AboutScreen` | 앱 정보, 버전, 업데이트 확인 |
| 기본 | `DEMO_SAMPLES` | `DemoSamplesScreen` | 샘플 입력값 모음 (Demo 버튼 → 별도 창으로 열림, 공문요약 예시에 일정·마감일·참고 웹사이트 포함) |
| 교무행정AI | `EDUCATION_QA` | `EducationAssistantQA` | 교육 일반 질의응답 |
| 교무행정AI | `OFFICIAL_DOC_ANALYZER` | `OfficialDocAnalyzer` | 공문 업무추출, 일정화 |
| 교무행정AI | `SCHOOL_DOC` | `SchoolDocPanel` | 공문서, 계획서, 연수자료, 보고서 등 10종 문서 생성 |
| 교무행정AI | `DOC_ARCHIVE` | `DocArchivePanel` | 공문 캡처 이미지·첨부 저장 및 검색 |
| 교무행정AI | `DOC_TODO` | `DocTodoPanel` | 공문요약·업무추출에서 저장한 할일의 마감일·완료 상태 관리 |
| 교무행정AI | `PRINT_FORM` | `PrintFormScreen` | 학교 양식 10종 A4 출력·PDF 저장 |
| 교무행정AI | `BUDGET_PLANNER` | `BudgetPlannerScreen` | 과목별 비율 방식 또는 일반 작성 방식의 예산안 작성, 단가·수량 조합, 0원 맞추기, CSV 입출력 |
| 교무행정AI | `TRANSLATOR` | `TranslatorScreen` | 한국어↔외국어 양방향 간단 번역 |
| 교무행정AI | `DOC_REFRESH` | `DocCheckScreen` (mode='refresh') | 전년도 공문 현행화 |
| 교무행정AI | `DOC_REVIEW` | `DocCheckScreen` (mode='review') | 공문·계획서 오류 검토 |
| 교무행정AI | `CLASS_ASSIGNMENT` | `ClassAssignmentScreen` | 반편성 (AI 호출 없음) |
| 수업자료AI | `LESSON_MATERIAL` | `LessonMaterialGenerator` | 슬라이드, 워크시트, 퀴즈, 수업계획서 생성 |
| 수업자료AI | `CLASS_TOOLS` | `ClassToolsPanel` | 수업 도구 탭 컨테이너 (QR 메이커 / 럭키드로우 / 채팅방) |
| 수업자료AI | `MY_RESOURCES` | `MyResourceLibrary` | 자료 링크·파일 관리 |
| 학생기록AI | `RECORD_CHATBOT` | `RecordChatbot` | 생활기록부 기재 상담 챗봇 |
| 학생기록AI | `STUDENT_RECORD_GROUP` | (트리 토글) | 생기부도우미 서브메뉴 펼침/접기 |
| 학생기록AI | `GENERATOR` | `OpinionGenerator` | 행동특성 및 종합의견 생성 |
| 학생기록AI | `SUBJECT_GENERATOR` | `SubjectGenerator` | 교과세특 생성 |
| 학생기록AI | `SPORTS_CLUB_GENERATOR` | `SportsClubGenerator` | 학교스포츠클럽 특기사항 생성 |
| 학생기록AI | `CREATIVE_ACTIVITY_GENERATOR` | `CreativeActivityGenerator` | 창의적 체험활동 특기사항 생성 |
| 학생기록AI | `RECORD_CHECK` | `RecordCheckScreen` | 생기부 오류 점검 (기기 안 규칙 점검, 선택형 AI 정밀 점검) |
| 학생기록AI | `TEACHER_RECORD` | `TeacherRecordPanel` | 우리반기록 탭 컨테이너 (수업관찰·상담·학급경영) |
| 학생기록AI | `STUDENT_MEMO` | `StudentMemoBoard` | 학생 메모 등록·필터링 |
| 학생기록AI | `STUDENT_CARD` | `StudentCardScreen` | 학생별 생성 이력·메모 통합 조회 (AI 호출 없음) |
| 내 스킬 | `MY_AI_TOOLS` | `MyToolsScreen` (내 스킬 탭) | 스킬 목록, 실행, 수정, 공유 |
| 내 스킬 | `MY_AI_TOOLS_SHARED` | `MyToolsScreen` (스킬마켓 탭) | 마켓에서 도구 가져오기 |

`GUIDELINE_QA`, `QR_MAKER`, `LUCKY_DRAW`는 `AppMode`에 값만 남아 있고 `App.tsx`의 `renderMode`나 메뉴 배열 어디에서도 참조되지 않는 미사용 항목이다(QR 메이커·럭키드로우는 `CLASS_TOOLS` 탭 안의 컴포넌트로 흡수되었고, `GuidelineQA.tsx` 컴포넌트 자체는 삭제됨). 새 화면을 추가할 때 이 이름들을 재사용하지 않도록 주의한다.

---

## 7. 교무행정 문서 타입

`DocType`은 `SchoolDocPanel`에서 사용하는 문서 유형이다. 실제 생성 프롬프트는 `src/renderer/services/geminiService.ts`의 `generateDocument` 내부에서 분기된다.

| DocType | 문서명 | 주요 문체·구조 |
| --- | --- | --- |
| `GONGMUN` | 공문서 | 수신, 경유, 제목, 관련, 본문, 붙임, 끝. 합쇼체 |
| `PLAN` | 계획서 | 추진배경, 목적, 운영방침, 세부추진계획, 소요예산, 기대효과. 개조식 보고서체. 제목 크게/진하게/가운데 정렬 |
| `TRAINING_MATERIAL` | 연수자료 | 필수(연수목표·필요성·핵심내용·참고자료)에 선택 항목(연수 개요 표·사례와 판단기준·현장 실천사항·확인학습·한 장 요약)을 사용자가 체크한 것만 더해 구성. 대단원을 `Ⅰ.Ⅱ.Ⅲ.` 로마숫자로 써서 계획서(1.2.3.)와 구분되며 **예산 항목 없음**. 개조식 + 명사형 종결 |
| `REPORT` | 보고서 | 추진개요, 추진실적, 운영결과, 예산정산, 성과 및 제언. 완료형 보고서체. 주제·대상·예산 입력칸 제공 |
| `PUMUI` | 품의서 | 관련, 시행문, 세부내역, 산출내역. 합쇼체 |
| `MEETING_MINUTES` | 회의록 | 일시, 장소, 참석자, 안건, 발언 내용, 서명란 |
| `PROMOTION` | 홍보자료 | 보도자료와 SNS 홍보용 요약 |
| `NEWSLETTER` | 가정통신문 | 제목, 인사말, 안내 내용, 맺음말, 날짜, 학교장 |
| `MESSAGE` | 문자&소통메시지 | SMS/LMS 길이 제한 반영 |
| `GONGGO` | 공고문 | 공고번호, 제목, 공고일, 내용, 접수기간, 문의처 |

---

## 8. Gemini 모델 구성

고정된 모델 하나를 쓰지 않고, API 키로 실제 조회한 모델 목록(`ai.models.list()`, 키별 6시간 캐시)에서 요금제별 규칙으로 최대 3개(`MAX_CHAIN_LENGTH`)를 골라 폴백 체인으로 쓴다. 선택 로직은 `src/main/modelChain.ts`, 호출과 차단 관리는 `src/main/GeminiService.ts`가 맡는다.

- **검증 목록** `VERIFIED_GENERAL_MODELS`: 공식 모델·가격·사용 중단 문서로 무료·유료 제공 여부와 정식 상태를 확인한 모델. 확인 기준일은 `MODEL_POLICY_UPDATED_AT`이다.
- **무료 모드** `selectFreeModels(…, preference)`: 기능별로 순서를 나눈다. `modelPreferenceFor`가 호출 옵션을 보고 판단한다. 출력 상한이 8192 이하이고 JSON 형식·웹 검색이 아니면 `fast`(생기부 문구·일지·QA)로 보고 검증된 최신 Lite 두 개 → 최신 Flash 순서로 고른다. 그 밖은 `quality`(문서·수업자료·슬라이드·퀴즈·점검)로 보고 최신 Flash 두 개 → 최신 Lite 순서로 고른다. 모델 진단은 `chain`(quality)과 `fastChain`(fast)을 함께 돌려준다.
- **새 모델 자동 탐색(무료 모드만)** `discoverNewFamilyModels`: 검증 목록에 없지만 `gemini-<버전>-flash` 또는 `gemini-<버전>-flash-lite` 정식판 이름이고, 같은 계열의 검증된 최신 모델보다 버전이 높은 모델을 계열마다 최대 2개까지 해당 순서 맨 앞에 넣는다. 이름을 모르는 새 계열(argon 등)은 헛시도로 응답이 늦어지므로 넣지 않는다. 미리보기·실험판·음성·이미지·임베딩 모델은 뺀다. 무료 키는 결제가 연결되지 않아 시도만으로 과금되지 않는다. 무료 등급에서 제공하지 않는 모델(`limit: 0`, `isZeroQuotaError`)이거나 자동 탐색 모델이 접근을 거부하면 24시간(`NOT_FREE_BLOCK_MS`) 동안 뺀다.
- **유료 모드** `selectVerifiedModels`: 과금 위험 때문에 검증 목록만 쓰고, Pro → Flash → Lite 순서와 계열별 최신 순서를 따른다.
- 분당 한도는 같은 모델로 한 번 더 시도하고, 일일 한도는 10분, 접근 거부는 1시간 동안 그 모델을 빼고 다음 후보로 넘어간다. 목록 조회에 실패하면 같은 키·요금제로 24시간 안에 확인한 후보만 "최신 여부 미확인" 상태로 다시 쓴다.
- 설정의 모델 진단(`getModelDiagnostics`)은 후보, 현재 선택, 최근 실제 사용 모델, 새로 찾은 모델(`autoDiscovered`), 선택 이유를 보여 준다.

모델 폴백·오류 처리(`GeminiService.ts`):
- 분당 요청 한도(429)로 재시도 대기시간(`retryDelay`)이 응답에 포함된 경우, 그 시간만큼 기다린 뒤 **같은 모델로** 재시도해 문체 일관성을 유지한다.
- 일일 한도(PerDay) 소진이면 해당 모델을 10분간 차단하고 폴백 체인의 다음 모델로 넘어간다.
- 모델 목록 조회 자체가 실패하면 선호 순서의 첫 번째 모델 하나로만 동작한다(기존 방식과 동일하게 안전하게 저하).
- 모든 시도가 막히면 분당 제한/일일 한도를 구분해 안내한다.
- 무료 키는 분당 요청 한도(15회)에 맞춰 호출 간 최소 4초 간격을 자동 적용한다(`requestPacer.ts`).
- 스트리밍 생성이 빈 마크업만 반복하거나 45초 이상 응답이 없으면 다음 모델로 폴백한다(`streamGuard.ts`).

검색 도구를 지원하지 않는 모델은 400을 돌려주는데, 이때 모델 자체를 차단하면 최신 모델이 1시간 동안 배제되어 이후 다른 기능까지 구세대 모델로 생성된다. 그래서 도구가 거부되면 같은 모델로 도구 없이 한 번 더 시도한 뒤에야 다음 모델로 넘어간다.

웹 검색 그라운딩(`useSearchGrounding`)을 켠 요청은 `config.tools`에 `googleSearch`를 붙여 호출하고, 응답의 `groundingMetadata`에서 출처·검색어·검색 제안 위젯을 `groundingSources.ts`가 추려 `grounding` 필드로 함께 돌려준다. JSON 강제 출력(`responseJson`)과는 함께 쓸 수 없어 그때는 도구를 붙이지 않는다. 이 옵션은 연수자료에서 사용자가 켠 경우에만 전달되며 기본값은 꺼짐이다(검색 건수만큼 과금).

생성 결과에는 실제로 응답한 모델명이 함께 반환되며(`{text, model}`), 생기부 도우미·문서작성기·수업자료·AI스킬즈 등 사용자가 보는 결과 화면에는 이 모델명이 작은 배지로 표시된다(9.6절 참고). 배지는 화면 표시용이며 저장·복사·인쇄되는 실제 결과물 텍스트에는 포함되지 않는다.

---

## 9. 주요 기능별 설명

### 9.1 학생기록 AI

| 기능 | 입력 | 처리 | 출력 |
| --- | --- | --- | --- |
| 행동특성 및 종합의견 | 학교급, 학생명, 긍정·보완 태그, 추가 맥락, (선택) 학생 기록물 사진/스캔 파일 | 생활기록부 문체 지침과 예시를 반영해 생성 | 학생별 종합의견 문장 + 글자수/바이트수 + 생성 모델 배지 |
| 교과세특 | 학생명, 교과, 과제·수행평가, 성취수준, 관찰 내용, (선택) 학생 기록물 사진/스캔 파일 | 성취수준별 표현과 사고 과정 중심 프롬프트 적용 | 교과별 세특 문장 + 글자수/바이트수 + 생성 모델 배지 |
| 스포츠클럽 | 학생명, 종목, 관찰 내용, (선택) 학생 기록물 사진/스캔 파일 | 공동체역량, 역할, 협력 방식 중심 생성 | 스포츠클럽 특기사항 + 글자수/바이트수 + 생성 모델 배지 |
| 창의적 체험활동 | 활동 영역, 태그, 추가 맥락, (선택) 학생 기록물 사진/스캔 파일 | 활동-탐구-진로 연결 구조로 생성 | 창체 특기사항 + 글자수/바이트수 + 생성 모델 배지 |
| 상담일지 | 상담 관련 내용 | 학교 상담 양식 기반 생성, 학생 명단 기준 개인정보 보호 모드 적용 | 상담일지 + 생성 모델 배지 |
| 학급경영일지 | 학급 운영 내용 | 학급경영 기록 양식 생성, 학생 명단 기준 개인정보 보호 모드 적용 | 학급경영일지 + 생성 모델 배지 |
| 생활기록부 상담 | 질문, 학교급 | 2026학년도 학교급별 기재요령(`recordGuidelines.ts`) 컨텍스트 기반 응답 | 기재 방법 안내 |
| 생기부 오류 점검 | 학교생활기록부 PDF(권장)·나이스 종합일람표(xlsx·CSV)·HWPX·TXT·붙여넣기, 학교급 | 기기 안에서 학생×영역 분리 후 규칙 점검(네트워크 사용 안 함). 선택 시 이름·인적사항을 가린 본문만 AI 정밀 점검 | 고쳐야 함/확인 필요/참고 목록, 원문 위 오류 표시, 고침 적용 글, 결과 복사·CSV |

생기부 도우미 4개 화면(행동특성·교과세특·스포츠클럽·창의적 체험활동)은 결과 하단에 나이스(NEIS) 기준과 동일한 UTF-8 바이트 수를 "000자/000바이트" 형식으로 함께 표시한다(`getByteLength`, textLength.ts). 또한 관찰 내용을 직접 타이핑하는 대신, 학생의 활동지·수행평가 결과물·관찰일지 등을 스캔하거나 촬영한 파일(이미지·PDF, 여러 장 가능)을 업로드하면 `parseStudentObservationFromFiles`가 파일 속 글자를 옮기는 OCR이 아니라 학생이 수행한 활동 과정·완성도·태도까지 이미지 전체를 분석해 관찰 내용 입력칸을 자동으로 채운다. 분석 결과에는 학생 이름을 포함하지 않으며, 업로드한 파일은 분석에만 쓰이고 저장되지 않는다.

### 9.2 교무행정 AI

| 기능 | 입력 | 처리 | 출력 |
| --- | --- | --- | --- |
| 공문서 작성 | 문서 유형, 제목, 본문 요청, 첨부 파일 | 문서 유형별 구조와 문체 지침 적용 | HTML 문서 |
| 계획서 | 사업 내용, 학교 정보, 날짜 | 개조식, 표, 제목 서식 지침 적용 | 계획서 HTML |
| 연수자료 | 연수 주제, 연수 대상, 추가 사항, 참고 파일 | 계획서와 다른 연수 교재 양식으로, 목표·내용·사례·실천·확인학습 중심 구성. 개조식 + 명사형 종결 | 연수자료 HTML (+ 웹 검색을 켠 경우 출처 목록) |
| 보고서 | 주제, 대상, 예산/집행액, 운영 결과, 추가 사항, 참고 파일 | 완료형 보고서체, 표 중심 결과 정리 | 보고서 HTML |
| 품의서 | 품의 유형, 근거, 예산, 산출내역 | 산출내역 텍스트화, 합쇼체 적용 | 지출품의서 |
| 회의록 | 일시, 장소, 안건, 발언 내용 | 표 기반 회의록 구조 적용 | 회의록 HTML |
| 업무추출 | 공문 텍스트 또는 파일 | 마감, 일시, 장소, 링크, 제출 업무 추출 | 짧은 업무 메모, 캘린더 링크 |
| 전년도 공문 현행화 | 작년 문서(HWPX 권장·PDF·캡처·붙여넣기), 기준·목표 학년도, 올해 바뀐 내용, (선택) 법령·지침 웹 검색 | 학년도·날짜 이동과 요일 재계산을 규칙으로 먼저 처리, 주말이 된 날짜는 같은 요일 가까운 날로 조정, AI는 바뀐 내용 반영 위치만 노드 단위 JSON으로 제안 | 원문 하이라이트, 고친 글, HWPX(서식 유지/문서작성기 방식) |
| 공문·계획서 오류 검토 | 공문·계획서 파일·캡처·붙여넣기, 문서 종류 | `docRules.ts` 규칙 검사 결과를 AI 프롬프트에 함께 보내 중복 지적을 막고, AI는 오탈자·문체·모순·빠진 항목만 제안 | 원문 하이라이트(계산 오류는 미리 반영), 고친 글·HWPX |
| 반편성 | 명단 xlsx·csv, 반 수, 필수 조건, 균형 기준 우선순위, 재현 번호 | AI 없이 벌점 함수 + 시드 고정 시뮬레이티드 어닐링(Web Worker) | 편성안 3개, 이동표, 기준 충족 현황, 교환 제안, 엑셀 |
| 양식 인쇄 | 양식 선택(글쓰기·학급 활동·교무 행정), A4 양식 직접 편집 | 양식 HTML을 화면에서 직접 수정하고 현재 화면 HTML을 저장 경로로 전달 | 학교 양식 10종 PDF/HWPX |
| 예산안작성 | 예산 제목, 전체 예산, 작성 방식(과목별 비율 또는 일반 작성), 구입 물품 | `예산안 만들기` 버튼 하나로 예산안 틀 생성과 품목 자동 생성(AI/내장 후보)을 한 번에 수행, 예산 제목의 주제·목적을 먼저 분석해 어울리는 품목만 생성하고 무관한 일반 품목은 후보에서 제외, 과목별 비율 방식에서도 세 과목 모두 주제 연관 품목 배치, 일반 작성은 예산 과목 없이 품목 중심으로 표시, 단가는 만원 단위 중심으로 제시, `0원 맞추기`로 잔액 조정 | 예산안 표, CSV |

### 9.3 수업자료 AI

수업자료 생성 메뉴에서 만들 수 있는 자료 유형이다.

| 기능 | 입력 | 처리 | 출력 |
| --- | --- | --- | --- |
| 수업 슬라이드 | 학년, 교과, 단원, 주제, 성취기준 | 슬라이드 JSON 생성, 교사 메모, 이미지 프롬프트 생성 | 슬라이드 화면, PDF/TXT 저장 |
| 워크시트·평가지 | 학년, 교과, 주제, 문항 수 | A4 인쇄용 HTML 생성 | HTML, PDF |
| 퀴즈 앱 | 주제, 문항 수, 유형(객관식·주관식·OX) | AI가 JSON 데이터만 생성하고, 검증된 고정 HTML 템플릿에 주입. 미리보기는 `새 창에서 열기` 버튼으로 제공 | 퀴즈 HTML, PDF |
| 수업 계획서 | 수업 정보 | 수업 개요, 목표, 과정안, 평가계획을 표로 구성 | HTML 문서 |
| 수업관찰기록 | 수업 정보, 관찰 내용 | 관찰 기록 양식 생성 | HTML 문서 |

퀴즈 앱은 객관식·주관식·OX 세 가지 유형을 체크박스로 선택할 수 있다. AI는 문제 데이터(JSON)만 생성하고, 화면 구성은 미리 검증된 고정 HTML 템플릿이 담당한다. 이 방식은 AI 응답의 품질 편차와 상관없이 퀴즈가 항상 안정적으로 작동하도록 보장한다.

### 9.4 수업 운영 도구

수업 도구(CLASS_TOOLS)는 탭 컨테이너로, QR 메이커·럭키드로우·채팅방을 탭 방식으로 전환한다.

| 기능 | 역할 |
| --- | --- |
| QR 메이커 | 수업 링크나 자료 링크를 QR 코드로 변환 |
| 럭키드로우 | 발표, 칭찬 주인공 등 긍정 주제로 학생 추첨 |
| 채팅방 | Firebase(Firestore+Auth) 기반 QR 참여방 개설. 교사가 방을 시작하면 학생은 QR 코드나 주소로 입장해 익명 닉네임으로 대화하고, 교사는 대화 전용 새 창(`#chat`)에서 참여자·메시지·귓속말·핀 고정을 관리한다. 방을 열려면 사용자가 자신의 Firebase 프로젝트 설정값을 직접 입력해야 한다(chatFirebaseGuide.ts 안내) |
| 나만의 자료실 | URL, 유튜브, 파일 자료를 주제별로 저장·검색 |
| 학생 메모 보드 | 제목, 학생 여러 명, 내용을 기록하고 학생·키워드로 필터링 |
| 학생 카드 | 이름/번호/별명으로 검색해 4개 생기부 생성기 이력과 학생 메모를 모아 최신순으로 조회. AI 호출 없이 기존 저장 데이터만 재사용 |

### 9.5 설정·운영 기능

| 기능 | 역할 |
| --- | --- |
| API 키 설정 | Gemini 무료·유료 API 키 저장 및 사용 가능 여부 확인 |
| 학교 정보 | 학교급, 학년반, 소속기관, 학생 명단 저장 |
| 다크모드 | 앱 전체 테마 전환 |
| 생성 중단 | 진행 중인 생성 요청을 사용자 쪽에서 중단 |
| 생성 히스토리 | 이전 생성 결과 재활용 |
| 전체 자료 백업 | 설정과 자료 데이터를 JSON으로 내보내기 |
| 백업 불러오기 | 다른 PC에서 기존 자료 복원 |

### 9.6 생성 모델 표시(모델 배지)

모델 폴백 체인 도입 이후 실제로 어떤 Gemini 모델이 응답을 만들었는지 사용자가 알 수 없었던 문제를 해결한 기능이다. 생기부 도우미 4종, 문서작성기(9종 문서), 공문요약(업무추출), 상담일지·학급경영일지·수업관찰기록, 수업자료 4종(워크시트·퀴즈·수업계획서·슬라이드), AI스킬즈(HTML 앱 만들기, 도구 테스트·실행)까지 사용자가 결과를 저장·인쇄하는 거의 모든 화면에 적용되어 있다.

- 파일에서 값을 추출해 입력 폼을 채우는 중간 단계(NEIS 성적 파일 분석, 연간 지도 계획 분석, 학생 기록물 사진 분석 등)와, 대화형 챗봇(메시지 버블 목록 구조)에는 적용하지 않는다 — 최종 "결과물" 화면이 아니거나 카드 하나로 표현되는 구조가 아니기 때문이다.
- 배지는 공용 컴포넌트 `GeneratedDisplay`의 `model` prop 또는 각 화면 헤더에 작은 태그로만 표시되며, 복사·저장·PDF/HWPX 내보내기·인쇄에 쓰이는 실제 본문 텍스트(`content`)와는 완전히 분리되어 있다. 즉 화면에는 보이지만 저장·인쇄되는 문서에는 절대 섞이지 않는다.

---

## 10. 핵심 동작 메커니즘

### 10.1 화면 전환 메커니즘

사용자 입장에서는 단순히 메뉴를 클릭하는 동작이지만, 앱 내부에서는 다음 순서로 처리된다.

1. 사용자가 사이드바 메뉴를 클릭한다.
2. `App.tsx`의 `mode` 상태가 변경된다.
3. `mode` 값에 따라 해당 컴포넌트가 화면에 표시된다.
4. 한 번 열린 화면은 `mountedModes`에 기록되어, 생성 중 화면을 이동해도 상태가 유지된다.
5. 생성 중 다른 메뉴로 이동하면 동시 생성 안내가 표시될 수 있다.

### 10.2 메뉴 드래그 재정렬 메커니즘

사용자가 사이드바 메뉴 항목의 순서를 직접 바꿀 수 있다.

1. 사용자가 사이드바 메뉴 항목을 드래그한다.
2. `reorderMenuItem` 함수가 섹션별 메뉴 배열을 업데이트한다.
3. 변경된 순서는 `localStorage` (앱을 닫아도 유지되는 브라우저 내부 저장소)에 `edunote_menu_order_${section}_v1` 키로 저장된다.
4. 앱을 재시작해도 저장된 순서가 유지된다.

### 10.3 사이드 패널 접기 메커니즘

메인 사이드바와 각 기능 화면의 하위 사이드 패널은 같은 모양의 패널 토글 버튼을 사용한다. 패널을 접으면 얇은 바와 펼치기 버튼만 남고, 본문 또는 결과 영역이 더 넓게 보인다.

적용된 하위 패널:
- 예산안작성 입력 패널
- 공문 요약 / 업무 추출 입력 패널
- 문서작성기 입력 패널
- 양식 인쇄 A4 직접 편집 화면
- 수업자료 생성 입력 패널
- 내 도구 실행 입력 패널
- 행동발달, 스포츠클럽, 교과 세특, 창체 화면의 학생 목록 패널

### 10.4 AI 생성 메커니즘

AI 생성은 보안상의 이유로 renderer (화면)에서 Gemini API를 직접 호출하지 않는다. 대신 preload가 제공하는 안전한 통로를 통해 main process가 대신 호출한다.

```text
사용자 입력
  ↓
renderer 컴포넌트 (화면에서 입력값 수집)
  ↓
src/renderer/services/geminiService.ts (프롬프트 구성)
  ↓
window.electronAPI.aiGenerate 또는 aiGenerateMultipart(Stream) (안전한 호출 통로)
  ↓
preload/index.ts (중간 다리 역할)
  ↓
ipcHandlers.ts (요청 수신 및 전달)
  ↓
main/GeminiService.ts → modelChain.ts로 모델 폴백 체인 실행, 실제 Gemini API 호출
  ↓
Gemini API (구글 AI 서버)
  ↓
{ text, model } 형태로 반환 (실제 응답한 모델명 포함)
  ↓
geminiService.ts가 text만 꺼내 반환하거나(대부분), 결과 화면에 모델 배지가 필요한 함수는
{ text, model } 그대로 반환
  ↓
후처리 및 화면 표시 (모델명은 GeneratedDisplay 등의 배지로만 표시, 저장·인쇄용 본문과는 분리)
```

### 10.5 IPC (화면과 앱 본체 사이의 메시지 전달 통로) 메커니즘

IPC는 Electron 앱에서 화면(renderer)과 앱 본체(main process)가 서로 소통하는 방식이다. 직접 연결 대신 미리 정해진 통로만 사용함으로써 보안을 유지한다.

| 단계 | 설명 |
| --- | --- |
| renderer | React 컴포넌트에서 `window.electronAPI` 호출 |
| preload | `contextBridge.exposeInMainWorld`로 허용된 함수만 노출 |
| main | `ipcMain.handle`로 요청 수신 |
| 처리 | 파일 저장, 설정 읽기, AI 호출, PDF 저장, 외부 열기 수행 |
| 반환 | Promise 결과를 renderer로 반환 |

이 구조는 `nodeIntegration: false`, `contextIsolation: true` (화면이 직접 컴퓨터 파일에 접근하지 못하도록 격리) 환경에서 renderer의 직접 Node 접근을 막고, 필요한 기능만 제한적으로 제공하기 위한 구조이다.

### 10.6 네트워크 요청 메커니즘

앱 내부에서 인터넷 데이터를 가져올 때는 Node.js 기본 모듈 대신 `electron.net.fetch`를 사용한다. 이 방식은 Electron이 직접 관리하는 네트워크 스택을 경유하므로, 프록시 설정과 인증서 처리가 더 안정적으로 동작한다.

`electron.net.fetch`를 사용하는 기능:
- 업데이트 알림 (새 버전 확인)
- 나만의 자료실 썸네일 가져오기
- URL 메타정보(제목, 설명 등) 가져오기

### 10.7 로컬 데이터 저장 메커니즘

모든 데이터는 사용자 컴퓨터에만 저장된다. 외부 서버에는 전송하지 않는다.

| 데이터 | 저장 방식 | 관련 IPC |
| --- | --- | --- |
| API 키·시크릿 | safeStorage 암호화(secretStore.ts), 미지원 환경은 electron-store 평문 폴백 | `config:set-api-key`, `config:has-api-key` |
| 학교 정보 | electron-store | `config:get`, `config:set` |
| 학생 명단 | electron-store 및 JSON | `config:get`, `data:write-json` |
| 자료실 | JSON 파일 | `data:read-json`, `data:write-json` |
| 학생 메모 | JSON 파일 | `data:read-json`, `data:write-json` |
| 예산안 | JSON 파일 | `budget-plans`, `budget-planner-state` |
| 메뉴 순서 | localStorage | 키: `edunote_menu_order_${section}_v1` |
| 백업 파일 | JSON 내보내기 | `data:export-backup`, `data:import-backup` |

API 키는 백업 파일에 포함하지 않는 방향으로 설계되어 있다.

### 10.8 문서 생성 메커니즘

1. 사용자가 문서 유형과 요청 내용을 입력한다.
2. `SchoolDocPanel`이 입력값을 문서 유형별 context (맥락 정보)로 정리한다.
3. `generateDocument`가 `DocType`에 따라 지침을 선택한다.
4. 공문서·품의서는 합쇼체, 계획서·보고서는 보고서체, 연수자료는 개조식 명사형 종결, 가정통신문은 안내문체를 적용한다.
5. 연수자료에서 웹 검색 참조를 켠 경우, 근거 규칙을 "지어내지 않기"에서 "검색으로 확인한 내용만 출처와 함께 쓰기"로 교체해 프롬프트를 구성한다.
6. Gemini 응답을 HTML 형태로 받아 `GeneratedDisplay`에 표시한다. 출처 정보가 함께 왔다면 결과 위에 참고 자료 목록과 검색 제안 위젯을 표시하며, 이 영역은 인쇄물에서 제외된다(`.no-print`).
7. 사용자는 결과를 편집, 복사, PDF 저장, Word 저장, HWPX 저장 실험 기능으로 내보낼 수 있다.

### 10.9 PDF 저장 메커니즘

사용자가 보이지 않는 별도 창을 통해 PDF를 생성하는 방식이다.

1. renderer가 저장할 HTML 문자열을 main process로 보낸다.
2. main process가 보이지 않는 `BrowserWindow` (별도 창)를 생성한다.
3. HTML을 로드한 뒤 Electron `printToPDF`를 실행한다.
4. 사용자가 지정한 경로 또는 기본 저장 위치에 PDF를 저장한다.

### 10.10 공문 업무추출과 캘린더 연동 메커니즘

공문에서 업무와 일정을 자동으로 뽑아 구글 캘린더 등록까지 이어주는 기능이다.

1. 사용자가 공문 텍스트나 파일을 입력한다.
2. Gemini가 업무명, 마감, 일시, 장소, 링크, 제출 사항을 짧은 업무 메모로 정리한다.
3. 일정 정보가 있으면 Google Calendar URL 파라미터를 구성한다.
4. `openExternal`을 통해 브라우저의 Google Calendar 일정 작성 화면을 연다.

---

## 11. 프롬프트 설계 원칙

AI에게 보내는 지침(프롬프트)을 작성할 때 지키는 규칙이다.

| 영역 | 원칙 |
| --- | --- |
| 공통 | AI가 작성했다는 문구, 초안 문구, 불필요한 이모지, Markdown 강조 기호 금지 |
| 학생기록 | 교육적이고 공적인 언어, 관찰 근거 중심, 과장 표현 금지 |
| 공문서 | 엄밀한 공적 언어, 시행문은 합쇼체 |
| 품의서 | 시행문은 합쇼체, 산출내역은 표 대신 텍스트, 결재란(담당/부서장/원감/학교장 표) 출력 금지 |
| 계획서 | 추진배경, 목적, 기대효과를 `가. 나. 다.` 개조식으로 작성. 제목 크게/진하게/가운데 정렬 |
| 보고서 | 완료된 결과 중심, 추진실적과 예산정산은 표 활용 |
| 수업자료 | 학년 수준, 성취기준, 실제 수업 활용성 반영 |
| 퀴즈 앱 | AI는 JSON 데이터만 생성하고, HTML 구조는 고정 템플릿이 담당 |
| 학생 기록물 사진 분석 | 파일 속 글자를 옮기는 OCR이 아니라 활동 과정·완성도·태도까지 이미지 전체를 분석하도록 지시. 결과 텍스트에 학생 이름 포함 금지 |

---

## 12. 보안 및 개인정보 설계

| 항목 | 설계 방향 |
| --- | --- |
| API 키·시크릿 | Gemini·나라장터 키 모두 main process에서 OS safeStorage로 암호화 보관(secretStore.ts), 렌더러에는 값 자체를 노출하지 않고 저장 여부만 조회 가능. 금고를 못 쓰는 환경에서 평문으로 폴백되면 `writeSecret`이 `{ usedPlaintext: true }`를 반환해 렌더러가 사용자에게 알린다 |
| 백업 | API 키·시크릿은 백업 파일에서 제외. 단 학생 명단·메모·생성 이력은 암호화 없이 포함되므로 백업 화면에 경고 문구 표시. 자동 정기 백업 기본값은 꺼짐(v1.19.0부터) |
| 학생 데이터 삭제 | 설정 화면의 "학생 데이터 전체 삭제" 버튼. 실제 삭제 대상과 안내 문구는 `lib/studentDataCleanup.ts`(`clearAllStudentData`·`STUDENT_DATA_TARGET_LABELS`) 한 곳에서 관리하고 테스트로 고정한다 — 생성 이력(`clearAllHistory`)·문서 이력(`clearDocumentHistory`)·학생 메모(localStorage+JSON)·작업 초안(`clearWorkDraft`)·학생 번호-이름 명렬표(`clearStudentRoster`)·설정의 학생 명단 3종. 학생 개인정보 저장소가 흩어져 있어 새 저장소 추가 시 누락되기 쉬우므로 한곳에 모았다. 되돌릴 수 없어 2단계 확인을 거친다 |
| 작업 자동 저장 | 생기부 4개 생성기·학생기록 챗봇의 GlobalState를 상태 변경 1.5초 후 `work-draft.json`에 디바운스 저장(`lib/workDraft.ts`). 다음 실행에서 `hasMeaningfulWork`가 참일 때만 복원 여부를 묻고, 자동 복원은 하지 않는다. `parseWorkDraft`가 구버전·손상 파일을 초기값 위에 방어적으로 병합한다. 데모(`#demo`)·채팅(`#chat`) 전용 창은 같은 App을 렌더링하므로 저장·복원 대상에서 제외 |
| 학생 번호-이름 명렬표 | 생기부 4개 생성기의 이름 입력칸에 실명 대신 번호·별명 입력을 권장하는 안내 문구를 추가하고, 설정에서 등록한 번호↔이름 매칭(`lib/studentRoster.ts`, `student-roster.json`)을 번호 입력 시 화면에만(로컬) 힌트로 보여준다(`RosterNameHint.tsx`). AI 요청 프롬프트·`geminiService.ts`는 전혀 건드리지 않는 순수 표시 계층이라, 등록 여부와 무관하게 생성 파이프라인은 항상 입력된 문자열을 그대로 식별자로 쓴다 |
| 학생 카드 | `StudentCardScreen.tsx`(사이드바 `우리반기록` 하위). AI 호출 없이 기존 저장 구조만 재사용해 한 학생의 기록을 모은다 — `lib/studentCard.ts`의 `loadStudentCard`가 4개 생성기 이력(`getHistory('opinion'|'subject'|'sports'|'creative', id)`)과 학생 메모(`generationSafety.ts`의 `memoStudents`/`normalizeName` 재사용)를 날짜순으로 합친다. 상담일지 등 "문서 이력"은 제목 기준 키(`DOCUMENT_HISTORY_KEY_PREFIX`)라 학생별로 신뢰성 있게 묶을 수 없어 범위에서 제외했다 |
| 학생 명단 | 필요한 기능에서만 명시적으로 불러오기 |
| 개인정보 보호 모드 | AI 요청 시 학생 이름을 임시 토큰으로 치환 후 응답에서 복원. 이름 입력칸이 있는 화면은 해당 이름만, 자유 서술형인 수업관찰기록·학급경영일지는 설정에 저장된 우리 반 학생 명단 기준으로 본문에 등장하는 이름을 치환한다. `withStudentPrivacy`/`withStudentListPrivacy`가 실제 적용 여부(`applied`)를 반환해 결과 카드에 "🔒 이름 가림 / 이름 그대로 전송" 배지로 표시한다. 나이스 성적 자료·학생 기록물 사진 업로드·간단 번역은 이 모드가 적용되지 않으며 화면에 경고 문구를 표시한다 |
| 공문서 | 우리 반 학생 명단 자동 반영 금지 |
| 파일 업로드 | 로컬에서 base64 (파일을 텍스트 형태로 변환하는 방식) 변환 후 필요한 경우에만 Gemini로 전송, 15MB 크기 상한. 확장자(accept) 검사를 `FileUpload.tsx`의 `handleFileArray` 진입점에서 수행해 파일 선택 대화상자뿐 아니라 드래그앤드롭·붙여넣기 경로에도 동일하게 적용 |
| 외부 링크 | `openExternal`로 브라우저 열기(https만 허용) |
| 외부 URL 요청 | `url:fetch-meta`·`resource:fetch-image`·`resource:youtube-meta`는 `net.request` 기반 `fetchSafely` 헬퍼(ipcHandlers.ts)로 리다이렉트마다 `netGuard.ts`의 `assertSafeUrl`을 재검사한다(최초 URL만 검사하면 공인 도메인이 사설 IP로 302를 보내는 우회가 가능했음). `resource:screenshot`은 `will-redirect` 이벤트에서 검사. `data:fetch-url-json`은 기존부터 `net.request`+홉별 재검사 |
| 스킬마켓 HTML 앱 | 외부 origin을 참조하는 `<script src=...>`는 `security.ts`의 `DANGEROUS_HTML_PATTERNS`가 차단(자체 코드를 담은 인라인 script는 허용). 마켓에서 가져온 도구는 `CustomTool.importedFromMarket` 플래그로 표시되며, 실행(브라우저에서 열기) 전 출처 확인창을 띄운다 |
| webview 격리 | 자료실의 `<webview>`는 전용 파티션(`persist:resource-browser`)을 사용해 앱 기본 세션과 쿠키·스토리지를 공유하지 않는다 |
| 권한 요청 | 모든 webContents에 `session.setPermissionRequestHandler`/`setPermissionCheckHandler`로 카메라·마이크·위치·알림 등 권한 요청을 기본 거부(main/index.ts) |
| PDF 변환 | `file:save-pdf`가 여는 임시 창은 전용 세션(`partition: 'pdf-render'`)에 `onHeadersReceived`로 CSP(`script-src 'none'` 등)를 주입해, 렌더러 CSP가 적용되지 않는 `file://` 컨텍스트에서도 스크립트 실행을 차단 |
| 설정값 접근 | `config:get`은 거부 목록이 아닌 허용 목록(`ALLOWED_CONFIG_KEYS`) 방식으로 검사해, 새 시크릿 키 등록을 깜빡해도 노출되지 않게 함 |
| renderer 보안 | `contextIsolation: true`, `nodeIntegration: false`, 본 창·PDF 변환 창 모두 샌드박스 적용, 외부 오리진 이동(`will-navigate`) 차단. CSP에 `base-uri 'self'`·`form-action 'none'`·`object-src 'none'` 포함 |
| 생성 결과 HTML | `sanitizeHtml`로 script·on* 속성·iframe 등을 제거한 뒤 화면에 표시 |

---

## 13. 빌드와 릴리즈 흐름

PC 버전(EXE)과 웹 버전은 **같은 버전 번호로 함께 출시**한다. `main`에 병합하는 것만으로는 출시되지 않고, 릴리즈 워크플로를 실행해야 두 버전이 동시에 바뀐다.

```text
소스 수정 → package.json 버전 갱신 → RELEASE_NOTES.md 최신 섹션 작성 (--- 구분선으로 분리)
  ↓
PR → main 병합
  ├─ build-win.yml (CI): 타입체크 → 테스트 → EXE 빌드 → 웹 빌드 (검증만, 출시 안 함)
  └─ Vercel: main·PR은 "미리보기" 배포만 생성 (운영 웹사이트는 그대로)
  ↓
출시: Actions → "Release Windows EXE" → 버전 입력해 수동 실행 (또는 v* 태그 푸시)
  ├─ release 작업: 버전 검증 → 타입체크·테스트 → EXE 빌드 → 태그 v${version} → GitHub Release 생성
  │    (RELEASE_NOTES.md 최상단 섹션이 릴리즈 노트, 저장소 변수 WEB_APP_URL이 있으면 웹 주소 한 줄 추가)
  └─ publish-web 작업 (release 성공 시에만): web-production 브랜치를 같은 커밋으로 이동
       → Vercel이 web-production(운영 브랜치)을 감지해 웹 운영 사이트를 같은 버전으로 배포
```

- 중간 단계가 하나라도 실패하면 웹 운영 사이트도 이전 버전 그대로 남는다(두 버전이 어긋나지 않음).
- 웹만 다시 배포해야 할 때(예: Vercel 일시 장애): 같은 워크플로를 **이미 출시된 버전**과 `web_only` 체크로 실행한다. EXE는 만들지 않고 `web-production`만 그 릴리즈 태그로 다시 맞춘다.
- `web-production`은 배포 전용 브랜치다. 직접 커밋하거나 PR을 보내지 않는다.
- Vercel 프로젝트는 두 개다(같은 저장소를 각각 연결).
  - `ednote` — **랜딩페이지**. Root Directory `docs`, 운영 브랜치 `main`, 도메인 `edunote.songpro.app`. 설정은 `docs/vercel.json`(빌드 없이 docs 폴더 그대로 배포)이 우선 적용된다.
    - 누적 방문 횟수: `docs/api/visits.mjs`(Vercel 함수). 페이지를 열 때마다 `POST /api/visits`로 1회 더한다. 저장소는 Upstash Redis(이 프로젝트의 Storage 탭에서 연결 → `KV_REST_API_URL`·`KV_REST_API_TOKEN` 자동 등록). 허용한 사이트(랜딩·GitHub Pages 사본)의 브라우저 요청만 세고, 봇과 같은 IP의 분당 20회 초과분은 세지 않는다. 원본 IP는 저장하지 않는다(해시로 2분 보관). 연결 전이거나 실패하면 화면에 숫자를 숨긴다. 표시값은 집계 시작 전 방문 수 `BASE_COUNT`(5,320)에 저장값을 더한 것이다(첫 방문이 5,321회).
  - `edunoteweb` — **웹 앱**. Root Directory 저장소 최상위, 운영 브랜치 `web-production`(Settings → Environments → Production → Branch Tracking). 설정은 최상위 `vercel.json`.
- 최초 1회 설정: 위 웹 앱 프로젝트 생성, 저장소 변수 `WEB_APP_URL`(선택) 등록, 랜딩페이지(`docs/index.html`)의 `WEB_APP_URL` 상수에 웹 주소 입력(입력 전에는 「웹에서 바로 쓰기」 버튼이 숨겨짐).
- 판 구분: 버전 번호는 같고, 화면의 `PC`/`웹` 표시(`platform.ts`의 `EDITION_LABEL`)와 백업 파일의 `edition` 필드로 구분한다.

| 구분 | 주소 | 갱신 시점 |
| --- | --- | --- |
| 랜딩페이지 | Vercel `ednote` 프로젝트 (`edunote.songpro.app`, `docs/` 폴더). GitHub Pages(`codersongpro.github.io/edunote/`)에도 같은 파일 | main 병합 시 |
| PC 버전(EXE) | GitHub Releases | 릴리즈 실행 시 |
| 웹 버전 | Vercel `edunoteweb` 프로젝트 운영 주소 | 릴리즈 성공 시 함께 |

### 13.1 웹 버전 (Vercel)

데스크톱판과 **같은 화면 코드(`src/renderer`)**를 브라우저용으로도 빌드해 Vercel에 배포한다. 화면을 고치거나 기능을 추가하면 웹판에도 자동으로 반영된다.

```text
src/renderer   ← 공통 화면 (데스크톱·웹 공유)
src/preload    ← 데스크톱: window.electronAPI를 IPC로 제공
src/web        ← 웹: window.electronAPI를 브라우저 기능으로 제공 (webApi.ts)
  ├─ storage.ts   IndexedDB 저장소 (설정·데이터·API 키 — 서버 전송 없음)
  ├─ files.ts     다운로드 / 다른 이름으로 저장 창 / 파일 열기
  ├─ windows.ts   데모·채팅 팝업, HTML 앱 격리 실행(sandbox.html), 인쇄(PDF)
  └─ public/sandbox.html  AI가 만든 HTML 앱을 고유 출처 없이(CSP sandbox) 실행
api/           ← Vercel 서버 함수 (CORS 때문에 브라우저가 직접 못 하는 외부 조회만 중계)
  ├─ url-meta.ts     링크·유튜브 미리보기
  ├─ fetch-proxy.ts  이미지 썸네일·공유 마켓(구글 시트·드라이브 JSON, 허용 호스트만)
  ├─ naramarket.ts   나라장터 검색 (교사 본인 키를 요청마다 전달, 저장 안 함)
  └─ _guard.ts       공개 서버용 SSRF 차단(IPv6 안의 IPv4 포함)·웹판 전용 헤더(X-EduNote-Web)와 같은 사이트 요청 확인·속도 제한
src/main/*         ← 순수 로직은 두 판이 공유: GeminiService, hwpxDocument, backupFormat,
                     configRules, configDefaults, naramarketClient 등
```

- 명령: `npm run dev:web`(개발), `npm run build:web`(빌드 → `dist-web`), `npm run preview:web`(빌드 결과 확인)
- 배포: Vercel 운영 브랜치는 `web-production`이며 릴리즈 워크플로만 이 브랜치를 옮긴다(13절). `main`·PR은 미리보기 URL만 생성 (`vercel.json`)
- 품질 게이트: CI(`build-win.yml`)가 `npm run typecheck`(웹 구현 누락 검사 포함)와 `npm run build:web`을 함께 실행한다.
- **휴대폰·태블릿 세로(폭 1000px 미만) 화면**: Tailwind `compact:` 변형(tailwind.config.js)과 `src/renderer/index.css`의 `@media (max-width: 999px)` 공통 클래스, `src/renderer/lib/useIsMobile.ts`의 `useIsMobile()`로 처리한다. 세 값은 같아야 한다. PC 앱(exe)은 창 최소 폭이 1000px이라 이 규칙들이 적용되지 않으므로, 휴대폰 대응은 반드시 `compact:` 또는 아래 공통 클래스로만 넣어 PC 화면을 바꾸지 않는다.
  - `m-stack`: 나란히 놓인 패널(입력|결과)을 위아래로 쌓고 화면 전체를 세로 스크롤 / `m-tabs`: 탭 줄 가로 스크롤 / `m-scroll-x`: 넓은 표 좌우 스크롤 / `m-paper`: A4 미리보기 여백 축소 / `m-wrap`, `m-hide`
  - 결과 패널에 `data-mobile-result`를 달면 생성 시작 시 휴대폰에서 그 위치로 자동 스크롤한다(App.tsx).
  - 앱 뼈대: 휴대폰에서는 상단 바(☰·앱 이름·다크 모드) + 서랍 메뉴(기존 사이드바 재사용). 메뉴 이동(`goTo`)이나 학교급 변경을 누르면 서랍이 닫힌다.
- 웹에서 지원하지 않는 기능(폴더 선택·자동 백업·업데이트 확인·웹페이지 스크린샷)은 `src/renderer/lib/platform.ts`의 `platformSupports`로 분기하고, 메뉴·화면 구조는 그대로 둔 채 같은 자리에 안내 문구를 보여준다.

---

## 14. 다른 AI가 작업할 때의 주의사항

- `src/renderer/services/geminiService.ts`는 프롬프트와 생성 품질에 큰 영향을 주므로 문체 지침을 바꿀 때 문서 유형별 충돌을 확인해야 한다.
- 공문서·품의서는 합쇼체, 계획서·보고서는 보고서체라는 분리가 중요하다.
- 학생 명단은 자동 삽입하지 말고, 사용자가 명시적으로 불러온 경우에만 사용해야 한다.
- `preload/index.ts`에 새 API를 추가하면 반드시 `preload/types.d.ts`도 함께 수정해야 한다.
- **웹판 동기화 규칙**: `window.electronAPI`에 새 API를 추가하면 `src/web/webApi.ts`에도 같은 이름으로 구현해야 한다. `webApi`는 `ElectronAPI` 타입으로 고정되어 있어 빠뜨리면 `npm run typecheck`가 실패한다. 웹에서 불가능한 기능이면 비활성 값(null·false)을 돌려주고 `platform.ts`에 지원 여부를 추가한다(13.1절).
- 메인 프로세스 로직을 웹판과 공유하려면 `fs`·`path`·`electron`·`Buffer` 없이 순수 함수로 분리한다(예: `hwpxDocument.ts`·`backupFormat.ts`). 저장·네트워크처럼 환경마다 다른 부분은 함수 인자로 주입받는다(예: `naramarketClient.ts`).
- main process 기능을 추가할 때는 `ipcHandlers.ts`에 IPC를 등록하고 renderer에서는 `window.electronAPI`만 사용한다.
- 파일 저장, 외부 브라우저 열기, PDF 저장은 Electron main process에서 처리한다.
- 퀴즈 앱은 외부 CDN 없이 단일 HTML로 동작해야 하며, AI는 JSON 데이터만 생성하고 HTML 구조는 고정 템플릿을 사용해야 한다.
- 인터넷 데이터를 가져올 때는 Node.js `https` 모듈이 아닌 `electron.net.fetch`를 사용해야 한다.
- `index.css`의 prose 스타일(마크다운 렌더링용)은 `dark-prose-area` 클래스로 범위가 한정되어 있다. 문서 미리보기나 챗봇 응답 영역에 prose를 적용할 때 다크모드에서 배경색과 텍스트 색상이 충돌하지 않도록 적용 범위를 확인해야 한다.
- 릴리즈는 GitHub Actions의 "Release Windows EXE" 워크플로(수동 실행 또는 `v*` 태그)가 처리하며, 성공하면 웹 운영 사이트도 같은 버전으로 자동 배포된다. 로컬에서 EXE를 직접 빌드해 올리거나 Vercel에서 운영 배포를 직접 실행하지 않는다 — 두 버전이 어긋난다(13절 참고).
- 메뉴 항목을 추가할 때는 `AppMode` 열거형, `App.tsx`의 메뉴 배열, `renderMode` switch 세 곳을 모두 수정해야 한다. `AppMode`에는 실제로 어디에서도 참조되지 않는 값(`GUIDELINE_QA`, `QR_MAKER`, `LUCKY_DRAW`)이 남아 있으니 6절을 참고해 혼동하지 않는다.
- Demo 버튼은 `window:open-demo` IPC로 별도 `BrowserWindow`를 열며, 렌더러는 `window.location.hash === '#demo'` 여부로 Demo 전용 창인지 판단해 사이드바 없이 `DemoSamplesScreen`만 렌더링한다. 공문요약·업무추출 샘플에는 일정, 마감일, 참고 웹사이트 주소가 포함된다. 채팅방(`#chat`)도 같은 방식으로 별도 창을 판별한다.
- API 키·시크릿(Gemini·나라장터)을 다루는 코드를 추가할 때는 `secretStore.ts`의 `SECRET_KEYS`에서 파생되는 헬퍼(`SECRET_STORE_KEYS`·`isSecretKey`·`stripSecrets`)를 사용해야 한다. 렌더러 조회 차단·설정 파일 동기화·백업 제외 대상 목록을 각 위치에 따로 나열하면, 새 시크릿을 추가할 때 어느 한 곳이라도 빠뜨려 평문이 유출될 수 있다.
- AI가 완성된 `<!DOCTYPE html>` 문서를 반환하는 기능(문서작성기, 워크시트 등)을 만지거나 비슷한 기능을 추가할 때는 `generatedContent.ts`의 HTML 판별 정규식과 `security.ts`의 `sanitizeHtml`이 전체 문서 입력을 어떻게 다루는지 먼저 확인해야 한다. `<div>`로 감싸 파싱하면 중첩된 `<head>`/`<body>`가 브라우저 트리 구성 규칙에 따라 흐트러진다(10.4·12절, v1.18.4 참고).
- 여러 화면에 걸친 기능(예: 생성 모델 배지, 바이트 수 표시)을 추가할 때는 저수준 `aiGenerate`류 함수의 반환 타입을 바꾸기보다, 필요한 곳에만 선택적 콜백이나 별도 반환 타입을 추가해 TypeScript 컴파일러가 영향받는 호출부를 오류로 잡아내게 하는 방식을 우선 검토한다 — 이 저장소는 이 패턴으로 회귀 위험을 최소화해 왔다(8절·9.6절 참고).

---

## 15. 향후 확장 검토 사항

| 기능 | 검토 내용 |
| --- | --- |
| 상담 녹음 분석 | Gemini 오디오 입력으로 녹음파일 전사와 상담 요약 가능. 개인정보와 API tier 정책 검토 필요 |
| 슬라이드 전체 이미지 생성 | `LessonMaterialGenerator`에 버튼은 있으나 "구현중"으로 비활성화. 안정적인 이미지 생성 흐름 확보 필요 |
| 업무추출 정밀도 개선 | 업무 종류별로 캘린더 제목·날짜를 더 정밀하게 추출하도록 계속 개선 |
| 파일 제출방 | 학생이 QR로 접속해 파일을 제출하고 교사 PC에 저장하는 구조 가능. 인증, 용량 제한, 확장자 제한 필요 |
| 학생 서술 생성기 리팩터링 | 교과·창체·스포츠클럽·생기부 등 4개 컴포넌트에 중복된 생성 흐름 로직(사진 분석·모델 배지 포함)을 공용 훅으로 추출하고, 거대 컴포넌트(예산안작성·교과세특·창의적 체험활동·문서작성기)를 기능 단위로 분할하는 리팩터링 검토. 변경 범위가 커서 작업 전 별도 합의 필요 |

수업 참여방(QR 채팅방)은 v1.14.0에서 Firebase(Firestore+Auth) 기반 구조로 이미 정식 기능으로 도입되었다(9.4절 참고). HWPX 저장 역시 한글 원본 파일과의 바이트 단위 비교로 골격·서식 문제를 순차적으로 해결해 v1.14.0부터 안정적인 정식 기능으로 전환되었다(자세한 경과는 개발일지 참고).
