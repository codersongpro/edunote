import { CustomTool } from '../types';

const TIMER_HTML = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>수업 타이머</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Malgun Gothic', '맑은 고딕', sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      overflow: hidden;
    }
    .app {
      width: 100%;
      max-width: 520px;
      padding: 32px 24px;
      text-align: center;
      position: relative;
    }
    .activity-name {
      font-size: 1.6em;
      font-weight: 700;
      color: #e0e0ff;
      margin-bottom: 28px;
      border: none;
      background: transparent;
      text-align: center;
      width: 100%;
      outline: none;
      cursor: text;
      border-bottom: 2px solid rgba(255,255,255,0.15);
      padding: 6px 8px;
      transition: border-color 0.2s;
      letter-spacing: 0.02em;
    }
    .activity-name:focus { border-color: rgba(255,255,255,0.5); }
    .activity-name::placeholder { color: rgba(255,255,255,0.3); }
    .timer-ring {
      position: relative;
      width: 240px;
      height: 240px;
      margin: 0 auto 32px;
    }
    .timer-ring svg {
      transform: rotate(-90deg);
      width: 240px;
      height: 240px;
    }
    .ring-bg { fill: none; stroke: rgba(255,255,255,0.08); stroke-width: 10; }
    .ring-fg {
      fill: none;
      stroke: #4fc3f7;
      stroke-width: 10;
      stroke-linecap: round;
      stroke-dasharray: 691;
      stroke-dashoffset: 0;
      transition: stroke-dashoffset 0.5s linear, stroke 0.4s;
    }
    .ring-fg.warning { stroke: #ffa726; }
    .ring-fg.danger  { stroke: #ef5350; }
    .timer-text {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      text-align: center;
    }
    .timer-display {
      font-size: 3.8em;
      font-weight: 700;
      letter-spacing: 0.05em;
      line-height: 1;
      color: #fff;
      transition: color 0.4s;
    }
    .timer-display.warning { color: #ffa726; }
    .timer-display.danger  { color: #ef5350; }
    .timer-label {
      font-size: 0.75em;
      color: rgba(255,255,255,0.45);
      margin-top: 4px;
    }

    /* 입력 영역 */
    .time-inputs {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      margin-bottom: 28px;
    }
    .time-inputs label { font-size: 0.85em; color: rgba(255,255,255,0.5); }
    .time-inputs input {
      width: 68px;
      padding: 8px 4px;
      font-size: 1.4em;
      font-weight: 700;
      text-align: center;
      background: rgba(255,255,255,0.1);
      border: 1.5px solid rgba(255,255,255,0.2);
      border-radius: 10px;
      color: #fff;
      outline: none;
      transition: border-color 0.2s;
      -moz-appearance: textfield;
    }
    .time-inputs input::-webkit-outer-spin-button,
    .time-inputs input::-webkit-inner-spin-button { -webkit-appearance: none; }
    .time-inputs input:focus { border-color: #4fc3f7; }
    .time-inputs input:disabled { opacity: 0.4; cursor: not-allowed; }
    .time-sep { font-size: 1.8em; font-weight: 700; color: rgba(255,255,255,0.5); line-height: 1; }

    /* 버튼들 */
    .btn-row {
      display: flex;
      justify-content: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .btn {
      padding: 12px 24px;
      font-size: 1em;
      font-weight: 700;
      border: none;
      border-radius: 12px;
      cursor: pointer;
      transition: transform 0.15s, opacity 0.15s;
      min-width: 80px;
    }
    .btn:active { transform: scale(0.95); }
    .btn:disabled { opacity: 0.35; cursor: not-allowed; }
    .btn-start  { background: #4caf50; color: #fff; }
    .btn-pause  { background: #ffa726; color: #fff; }
    .btn-reset  { background: rgba(255,255,255,0.12); color: #ddd; }
    .btn-fs     { background: rgba(255,255,255,0.12); color: #ddd; font-size: 0.9em; }

    .done-banner {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.7);
      align-items: center;
      justify-content: center;
      flex-direction: column;
      z-index: 100;
      animation: fadeIn 0.3s;
    }
    .done-banner.show { display: flex; }
    .done-banner h2 { font-size: 2.5em; color: #fff; margin-bottom: 16px; }
    .done-banner p  { color: rgba(255,255,255,0.7); font-size: 1.1em; margin-bottom: 28px; }
    .btn-close { background: #4fc3f7; color: #fff; padding: 12px 36px; font-size: 1em; font-weight: 700; border: none; border-radius: 12px; cursor: pointer; }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes pulse { 0%,100%{transform:scale(1)} 50%{transform:scale(1.04)} }
    .pulsing { animation: pulse 0.8s infinite; }
  </style>
</head>
<body>
<div class="app" id="app">
  <input class="activity-name" id="activityName" type="text"
    placeholder="활동 이름을 입력하세요" maxlength="30" value="수업 활동 타이머" />

  <div class="timer-ring">
    <svg viewBox="0 0 240 240">
      <circle class="ring-bg" cx="120" cy="120" r="110" />
      <circle class="ring-fg" id="ringFg" cx="120" cy="120" r="110" />
    </svg>
    <div class="timer-text">
      <div class="timer-display" id="timerDisplay">05:00</div>
      <div class="timer-label" id="timerLabel">준비</div>
    </div>
  </div>

  <div class="time-inputs" id="timeInputs">
    <label>분</label>
    <input type="number" id="inputMin" value="5" min="0" max="99" />
    <span class="time-sep">:</span>
    <label>초</label>
    <input type="number" id="inputSec" value="0" min="0" max="59" />
  </div>

  <div class="btn-row">
    <button class="btn btn-start" id="btnStart" onclick="startTimer()">시작</button>
    <button class="btn btn-pause" id="btnPause" onclick="pauseTimer()" style="display:none">일시정지</button>
    <button class="btn btn-reset" onclick="resetTimer()">초기화</button>
    <button class="btn btn-fs"   onclick="toggleFullscreen()">전체화면</button>
  </div>
</div>

<div class="done-banner" id="doneBanner">
  <h2>⏰ 시간 종료!</h2>
  <p id="doneName"></p>
  <button class="btn-close" onclick="closeBanner()">확인</button>
</div>

<script>
  const CIRCUMFERENCE = 2 * Math.PI * 110; // ≈ 691.15
  let totalSec = 0, remaining = 0, timer = null, paused = false;
  let audioCtx = null;

  const display  = document.getElementById('timerDisplay');
  const label    = document.getElementById('timerLabel');
  const ring     = document.getElementById('ringFg');
  const btnStart = document.getElementById('btnStart');
  const btnPause = document.getElementById('btnPause');
  const inputMin = document.getElementById('inputMin');
  const inputSec = document.getElementById('inputSec');
  const banner   = document.getElementById('doneBanner');

  function fmt(s) {
    const m = Math.floor(s / 60), ss = s % 60;
    return String(m).padStart(2,'0') + ':' + String(ss).padStart(2,'0');
  }

  function updateRing() {
    const pct = totalSec > 0 ? remaining / totalSec : 1;
    ring.style.strokeDashoffset = CIRCUMFERENCE * (1 - pct);
    const cls = remaining <= 10 ? 'danger' : remaining <= 30 ? 'warning' : '';
    ring.className = 'ring-fg' + (cls ? ' ' + cls : '');
    display.className = 'timer-display' + (cls ? ' ' + cls : '');
  }

  function startTimer() {
    if (paused) { resume(); return; }
    const m = parseInt(inputMin.value) || 0;
    const s = parseInt(inputSec.value) || 0;
    totalSec = remaining = m * 60 + s;
    if (totalSec <= 0) return;
    document.getElementById('timeInputs').querySelectorAll('input').forEach(i => i.disabled = true);
    btnStart.style.display = 'none';
    btnPause.style.display = '';
    label.textContent = '진행 중';
    display.classList.remove('pulsing');
    tick();
    timer = setInterval(tick, 1000);
  }

  function tick() {
    display.textContent = fmt(remaining);
    updateRing();
    if (remaining <= 0) { finish(); return; }
    remaining--;
  }

  function pause() {
    clearInterval(timer); timer = null; paused = true;
    btnPause.textContent = '재개'; label.textContent = '일시정지';
  }
  function resume() {
    paused = false; btnPause.textContent = '일시정지'; label.textContent = '진행 중';
    timer = setInterval(tick, 1000);
  }
  function pauseTimer() { paused ? resume() : pause(); }

  function resetTimer() {
    clearInterval(timer); timer = null; paused = false;
    remaining = 0; totalSec = 0;
    display.textContent = fmt(parseInt(inputMin.value||0) * 60 + parseInt(inputSec.value||0));
    display.className = 'timer-display';
    ring.className = 'ring-fg';
    ring.style.strokeDashoffset = 0;
    label.textContent = '준비';
    display.classList.remove('pulsing');
    btnStart.textContent = '시작'; btnStart.style.display = '';
    btnPause.style.display = 'none';
    document.getElementById('timeInputs').querySelectorAll('input').forEach(i => i.disabled = false);
    banner.classList.remove('show');
  }

  function finish() {
    clearInterval(timer); timer = null;
    display.textContent = '00:00';
    label.textContent = '완료!';
    display.classList.add('pulsing');
    btnStart.textContent = '다시 시작'; btnStart.style.display = ''; btnPause.style.display = 'none';
    document.getElementById('timeInputs').querySelectorAll('input').forEach(i => i.disabled = false);
    playBell();
    const name = document.getElementById('activityName').value || '활동';
    document.getElementById('doneName').textContent = '"' + name + '" 시간이 끝났습니다.';
    setTimeout(() => banner.classList.add('show'), 300);
  }

  function closeBanner() { banner.classList.remove('show'); }

  function playBell() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      [[880,0],[1320,0.04],[2200,0.08],[440,0.12]].forEach(([freq, delay]) => {
        const osc  = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, now + delay);
        gain.gain.linearRampToValueAtTime(0.35, now + delay + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 1.8);
        osc.start(now + delay);
        osc.stop(now + delay + 2);
      });
    } catch(e) {}
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen
        || document.documentElement.mozRequestFullScreen).call(document.documentElement);
    } else {
      (document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen).call(document);
    }
  }

  // 입력 변경 시 display 실시간 갱신
  [inputMin, inputSec].forEach(el => el.addEventListener('input', () => {
    if (!timer && !paused) {
      const m = parseInt(inputMin.value)||0, s = parseInt(inputSec.value)||0;
      display.textContent = fmt(m*60+s);
      ring.style.strokeDashoffset = 0;
    }
  }));

  // AudioContext 초기화 (첫 클릭 시)
  document.addEventListener('click', () => {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }, { once: true });
</script>
</body>
</html>`;

export const SAMPLE_TOOLS: CustomTool[] = [
  {
    id: 'sample-timer',
    name: '수업 타이머',
    description: '활동 이름 입력 후 시간을 설정하고 시작하면 카운트다운. 시간 종료 시 벨 소리와 팝업. 전체화면 지원.',
    category: 'lesson',
    toolType: 'html-app',
    inputs: [],
    promptTemplate: '',
    htmlContent: TIMER_HTML,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sample-feedback',
    name: '과제 피드백 생성기',
    description: '학생 과제를 첨부하면 맞춤형 피드백을 자동으로 작성합니다.',
    category: 'student',
    inputs: [
      { id: 'student_name', label: '학생 이름', type: 'text', placeholder: '예: 홍길동' },
      { id: 'subject', label: '과목/단원', type: 'text', placeholder: '예: 수학 3단원' },
      { id: 'assignment', label: '과제 파일 또는 사진', type: 'file-upload' },
    ],
    promptTemplate: `다음 학생의 과제에 대한 교육적 피드백을 작성해줘.
학생: {{student_name}} / 과목·단원: {{subject}}
잘한 점, 개선할 점, 격려의 말을 포함해서 친절하게 작성해줘.`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sample-cert',
    name: '이수증 연수번호 수집기',
    description: '이수증 파일이나 사진을 올리면 성명·연수명·이수번호 등을 자동 추출합니다. 최대 10장을 한 번에 올릴 수 있습니다.',
    category: 'admin',
    inputs: [
      {
        id: 'cert_file',
        label: '이수증 파일 또는 사진 (최대 10개)',
        type: 'file-upload',
        placeholder: 'PDF·사진·HWPX 모두 가능, Ctrl+V 붙여넣기도 됩니다.',
      },
    ],
    promptTemplate: `첨부된 이수증 이미지/파일에서 연수 정보를 추출하여 마크다운 표 하나로 정리해줘.
이수증이 여러 장이면 한 장씩 모두 읽어서 같은 표에 합쳐줘.
각 이수증에서 반드시 성명(이름)을 먼저 찾아서 첫 번째 열에 기록해줘.

| 성명 | 연수명 | 이수 날짜 | 이수 시간(h) | 연수 기관 | 연수번호 |
|------|--------|-----------|-------------|-----------|---------|

- 없는 항목은 '-'로 표시해줘.
- 결과는 마크다운 표 형식으로만 출력 (다른 설명 없이).
- 완성된 표는 성명 열을 기준으로 가나다 오름차순으로 정렬해줘.
`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sample-rubric',
    name: '채점기준표(루브릭) 만들기',
    description: '성취기준과 평가 과제를 넣으면 평가 요소별 상·중·하 채점기준표를 표로 만듭니다.',
    category: 'lesson',
    inputs: [
      { id: 'grade_subject', label: '학년·과목', type: 'text', placeholder: '예: 5학년 국어', required: true },
      { id: 'standard', label: '성취기준', type: 'textarea', placeholder: '예: [6국01-03] 절차와 규칙을 지키고 근거를 제시하며 토론한다.', required: true },
      { id: 'task', label: '평가 과제', type: 'textarea', placeholder: '예: 모둠별로 "학교 휴대전화 사용"을 주제로 찬반 토론하기', required: true },
      { id: 'elements', label: '평가 요소 (선택)', type: 'text', placeholder: '예: 근거 제시, 토론 규칙, 듣기 태도 — 비우면 과제에 맞게 2~4개 제안' },
    ],
    promptTemplate: `다음 평가 과제의 채점기준표(루브릭)를 만들어 줘.

학년·과목: {{grade_subject}}
성취기준: {{standard}}
평가 과제: {{task}}
평가 요소: {{elements}}

[작성 규칙]
- 평가 요소가 비어 있으면 성취기준과 과제에서 직접 확인할 수 있는 요소 2~4개를 정한다.
- 성취기준 코드와 문장은 입력한 그대로 쓰고, 입력에 없는 성취기준을 만들지 않는다.
- 각 요소를 상·중·하 3단계로 나누고, 교사가 수업 중 관찰하거나 결과물에서 확인할 수 있는 행동으로 쓴다. "우수함", "부족함"처럼 판단만 담긴 말은 쓰지 않는다.
- 단계 사이 차이가 분명하도록 같은 기준(정확성, 완성도, 근거의 수 등)으로 비교해 쓴다.
- 학년 수준에 맞는 쉬운 표현을 쓴다.

[출력 형식]
1. 마크다운 표 하나: | 평가 요소 | 상 | 중 | 하 |
2. 표 아래에 "채점 시 유의사항" 2~3개를 개조식으로 쓴다.
3. 마지막에 학생에게 미리 안내할 수 있는 쉬운 말 버전 평가 기준을 3줄 이내로 쓴다.`,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  },
  {
    id: 'sample-meeting-minutes',
    name: '회의 메모로 회의록 정리',
    description: '회의 중 적은 메모를 안건·논의·결정·후속 조치 순서의 회의록으로 정리합니다.',
    category: 'admin',
    inputs: [
      { id: 'meeting_info', label: '회의 정보', type: 'text', placeholder: '예: 6월 학년협의회 / 6.3.(화) 15:00 / 3학년 연구실 / 참석 5명', required: true },
      { id: 'notes', label: '회의 메모', type: 'textarea', placeholder: '회의 중 적은 메모를 그대로 붙여 넣으세요. 줄임말·순서가 섞여 있어도 됩니다.', required: true },
    ],
    promptTemplate: `다음 회의 메모를 학교에서 쓰는 회의록으로 정리해 줘.

회의 정보: {{meeting_info}}
회의 메모:
{{notes}}

[작성 규칙]
- 메모에 있는 내용만 쓴다. 메모에 없는 결정·수치·담당자·날짜를 만들지 않는다.
- 담당자나 기한이 메모에 없으면 "확인 필요"라고 쓴다.
- 결정된 것과 의견만 나온 것을 구분한다.
- 개조식으로 짧게 쓰고, 문장 끝은 "~함", "~하기로 함"처럼 맺는다.

[출력 형식]
## 회의 개요
- 일시·장소·참석: (회의 정보에서)
## 안건
1. ...
## 논의 내용
- 안건별로 나눠 정리
## 결정 사항
- ...
## 후속 조치
| 할 일 | 담당 | 기한 |
|---|---|---|
## 확인이 필요한 사항
- 메모만으로 판단하기 어려운 부분 (없으면 "없음")`,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  },
  {
    id: 'sample-parent-message',
    name: '학부모 문자 다듬기',
    description: '전하려는 내용을 넣으면 정중하고 오해 없는 학부모 문자 초안 3가지를 만듭니다.',
    category: 'student',
    inputs: [
      { id: 'purpose', label: '문자 종류', type: 'text', placeholder: '예: 준비물 안내 / 생활 지도 상담 요청 / 사과 / 감사', required: true },
      { id: 'content', label: '전하려는 내용', type: 'textarea', placeholder: '예: 오늘 쉬는 시간에 친구와 다툼이 있었고 지금은 화해함. 집에서도 이야기 나눠 주시면 좋겠음.', required: true },
      { id: 'tone', label: '분위기 (선택)', type: 'text', placeholder: '예: 따뜻하게 / 간결하게 / 단호하지만 정중하게' },
    ],
    promptTemplate: `다음 내용을 학부모에게 보낼 문자로 다듬어 줘.

문자 종류: {{purpose}}
전하려는 내용: {{content}}
분위기: {{tone}}

[작성 규칙]
- 입력한 사실만 전한다. 사실을 부풀리거나 줄이지 않고, 입력에 없는 약속·일정을 넣지 않는다.
- 학생을 탓하거나 단정하는 표현("항상", "또", "문제 학생")을 쓰지 않는다.
- 학부모가 다음에 무엇을 하면 되는지(회신, 확인, 준비 등)가 있으면 분명히 쓴다.
- 학생 이름은 "OO"로 두어 교사가 보내기 전에 직접 넣게 한다.
- 담임교사 이름은 "담임 OOO"로 둔다.

[출력 형식]
- 안 1: 짧게 (공백 포함 90자 안팎, 단문 문자용)
- 안 2: 보통 (200자 안팎)
- 안 3: 자세하게 (350자 안팎, 상황 설명이 필요한 경우)
각 안 아래에 글자 수를 적는다.
마지막에 "보내기 전 확인"으로 오해를 부를 수 있는 표현이나 빠진 정보가 있으면 1~2줄로 알려 준다.`,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  },
];

// 예전 버전에 들어 있던 기본 스킬. 기본 스킬을 어디까지 넣었는지 기록이 없는 사용자는 이 목록까지 넣은 것으로 본다.
export const LEGACY_SAMPLE_TOOL_IDS = ['sample-timer', 'sample-feedback', 'sample-cert'];

// 저장된 스킬 목록에 아직 넣지 않은 기본 스킬만 더한다. 사용자가 지운 기본 스킬은 다시 넣지 않는다.
export function mergeSampleTools(
  stored: CustomTool[],
  seededIds: string[] | null,
): { tools: CustomTool[]; seededIds: string[]; added: number } {
  const seeded = new Set(seededIds ?? LEGACY_SAMPLE_TOOL_IDS);
  const additions = SAMPLE_TOOLS.filter(sample => !seeded.has(sample.id) && !stored.some(tool => tool.id === sample.id));
  return {
    tools: [...additions, ...stored],
    seededIds: Array.from(new Set([...seeded, ...SAMPLE_TOOLS.map(sample => sample.id)])),
    added: additions.length,
  };
}
