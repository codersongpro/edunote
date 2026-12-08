// 생기부 오류 점검 — 업로드한 학교생활기록부·나이스 종합일람표를 "학생 × 영역" 항목으로 나눈다.
//
// 개인정보 보호: 이 파일의 함수는 모두 기기 안에서만 동작하며 네트워크를 쓰지 않는다.
// 나이스 출력 양식은 학교·메뉴·저장 형식마다 조금씩 달라 정확한 양식 대신 다음 단서로 나눈다.
// - 표(xlsx·csv): '성명/이름' 머리글 행을 찾고, 가로형(학생 1명 = 1행)과 세로형(영역·내용 열) 모두 읽는다.
// - 글(PDF·붙여넣기·HWPX): '번호 이름' 줄이나 '성명: 이름'으로 학생을, 영역 이름 줄로 영역을 나눈다.

import type { Cell } from './classAssignment/xlsx';
import type { RecordAreaKind } from './recordGuidelines';

export interface RecordEntry {
  id: string;
  /** 학생 이름. 찾지 못하면 '(이름 없음)' */
  student: string;
  /** 번호(있으면) */
  number: string;
  /** 영역 이름(머리글·제목 그대로, 예: '국어', '행동특성 및 종합의견') */
  area: string;
  kind: RecordAreaKind;
  text: string;
  /** 표의 빈 칸처럼 "이 영역이 비어 있음"이 확실한지 */
  fromTable: boolean;
}

export interface ParsedRecords {
  entries: RecordEntry[];
  format: 'table' | 'text';
  warnings: string[];
  /** 점검·전송에서 뺀 인적사항(담임·주소·생년월일 등)과 출력 정보(IP·출력자) 줄·칸 수 */
  excludedFields?: number;
  /** 인적사항에서 찾은 담임·보호자 이름. 점검하지 않고 AI로 보낼 때 가리는 데만 쓴다 */
  personalNames?: string[];
}

export const UNKNOWN_STUDENT = '(이름 없음)';
const NAME_RE = /^[가-힣]{2,5}$/;

const SUBJECTS = [
  '국어', '수학', '사회', '과학', '영어', '도덕', '실과', '체육', '음악', '미술', '정보', '한문', '한국사',
  '바른 ?생활', '슬기로운 ?생활', '즐거운 ?생활', '학교자율시간', '기술[･·・ ]?가정', '보건', '환경', '진로와 직업',
  '통합사회', '통합과학', '과학탐구실험', '공통국어', '공통수학', '공통영어', '문학', '독서', '화법', '작문', '대수', '미적분', '확률과 통계',
  '물리', '화학', '생명과학', '지구과학', '지리', '역사', '윤리', '경제', '정치', '법', '일본어', '중국어', '독일어', '프랑스어', '스페인어',
];
const SUBJECT_RE = new RegExp(`^(?:${SUBJECTS.join('|')})(?:[ⅠⅡ12 ]*)?$|세부능력|성취수준\\s*및\\s*특기사항|세특`);

/** 영역 이름을 점검 규칙이 쓰는 종류로 나눈다. */
export function classifyArea(label: string): RecordAreaKind {
  const t = label.replace(/\s+/g, ' ').trim();
  if (!t) return 'other';
  if (/행동\s*특성|종합\s*의견|행발/.test(t)) return 'opinion';
  if (/출결/.test(t)) return 'attendance';
  if (/개인별/.test(t)) return 'individual';
  if (/자유학기|주제선택|진로탐색활동|예술[･·・ ]?체육활동/.test(t)) return 'freeSemester';
  if (/(자율|자치)/.test(t) && /동아리/.test(t)) return 'creative';
  if (/자율|자치/.test(t)) return 'autonomy';
  if (/동아리|스포츠\s*클럽/.test(t)) return 'club';
  if (/진로/.test(t)) return 'career';
  if (/창의적\s*체험|창체/.test(t)) return 'creative';
  if (SUBJECT_RE.test(t)) return 'subject';
  return 'other';
}

let seq = 0;
const nextId = () => `rec-${++seq}`;

function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return '';
  return String(cell).replace(/\r\n?/g, '\n').trim();
}

// ─── 인적사항·출력 정보(점검 대상 아님) ─────────────────────────────
// 생기부 기록 영역만 점검한다. 담임·주소·생년월일 같은 인적사항과 나이스 출력 정보(IP·출력자)는
// 항목으로 만들지 않으므로 화면·규칙 점검·AI 정밀 점검 어디에도 쓰이지 않는다.

const PERSONAL_LABELS = '담임(?:\\s*교사)?(?:\\s*(?:성명|이름|명))?|교사\\s*(?:성명|이름)|학교장|교장|(?:현\\s*)?주소|생년\\s*월일|생일|성별|보호자(?:\\s*(?:성명|이름|연락처))?|학부모|부모|아버지|어머니|연락처|(?:휴대\\s*)?전화(?:\\s*번호)?|휴대폰|주민(?:\\s*등록)?\\s*번호|학번|학교명|이메일|전자\\s*우편|사진|출력(?:자|일시|일자|일)|IP(?:\\s*주소)?|아이피(?:\\s*주소)?|접속\\s*IP';
const PERSONAL_HEADER = new RegExp(`^(?:${PERSONAL_LABELS}|부|모)$`, 'i');
// "담임 성명: 홍길동", "부: 홍판서", "출력자 IP : 10.***.***.12"은 쌍점이 있을 때만,
// 기록 문장과 헷갈릴 일이 없는 항목("생년월일 2014.03.05.", "주소 서울시 …")은 쌍점 없이도 인적사항으로 본다.
const STRICT_LABELS = '담임(?:\\s*교사)?\\s*(?:성명|이름)|생년\\s*월일|(?:현\\s*)?주소|주민(?:\\s*등록)?\\s*번호|출력(?:자|일시|일자)|보호자\\s*(?:성명|이름|연락처)|IP\\s*주소|접속\\s*IP';
const PERSONAL_LINE = new RegExp(`^\\s*(?:(?:${PERSONAL_LABELS}|부|모)\\s*[:：|]|(?:${STRICT_LABELS})\\s+\\S)`, 'i');
const PERSONAL_SECTION = /^(?:\d{1,2}\s*[.)]\s*)?(?:인적\s*[･·・]?\s*학적\s*사항|인적\s*사항|학적\s*사항|학생\s*정보|가족\s*(?:상황|사항)|보호자\s*정보)\s*$/;
// 마스킹된 것까지 포함한 IP 주소(예: 10.***.***.12, 192.168.*.*)
export const IP_ADDRESS_RE = /(?<![\d.])(?:\d{1,3}|\*{1,3})(?:\.(?:\d{1,3}|\*{1,3}|x{1,3}|X{1,3})){3}(?![\d.])/g;
const hasIpAddress = (text: string) => new RegExp(IP_ADDRESS_RE.source).test(text) && /\*|IP|아이피|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/i.test(text);

// 나이스 출력물의 머리말·꼬리말.
// 예) "학성초등학교 2026년12월08일 2 / 2", "반 1 번호 1 성명 김로아", "학성초등학교/2026.12.08 10:57/172.25.***.16/송동석"
// 한 줄로 붙어 나오기도 하므로 줄 안 어디에 있어도 찾는다.
const PAGE_MARKER_RE = /(?:(\d{1,2})\s*학년\s*)?(\d{1,2})?\s*반\s*(\d{1,2})?\s*(?:번호|번)\s*(\d{1,3})?\s*성\s*명\s*[:：]?\s*([가-힣]{2,5})/;
const PRINT_INFO_RE = /([가-힣A-Za-z0-9]*)\s*\/\s*\d{4}\s*[.-]\s*\d{1,2}\s*[.-]\s*\d{1,2}\.?\s*\d{1,2}:\d{2}(?::\d{2})?\s*\/[^/\n]*\/\s*([가-힣]{2,5})?/;
const SCHOOL_DATE_RE = /[가-힣]+학교\s*\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일/;
const SCHOOL_NAME_RE = /[가-힣]{2,}(?:초등|중|고등|특수|국제|외국어|과학|예술|체육|여자|남자)?학교/g;

export interface PageFooter {
  /** 꼬리말에 들어 있던 학생(번호·이름). 학생을 나누는 데만 쓴다 */
  student?: { number: string; name: string };
  /** 학교명·출력자처럼 가려야 할 이름 */
  names: string[];
}

/** 머리말·꼬리말 줄이면 그 안의 정보를, 아니면 null을 돌려준다. */
export function parsePageFooter(line: string): PageFooter | null {
  const t = line.trim();
  const marker = t.match(PAGE_MARKER_RE);
  const print = t.match(PRINT_INFO_RE);
  // 기록 문장(마침표로 끝나는 긴 줄)은 꼬리말로 보지 않는다. 본문 속 IP·학교명은 AI로 보낼 때 가린다.
  const looksLikeSentence = /[가-힣][.。](?:\s|$)/.test(t) && !print && !marker;
  const isFooter = !looksLikeSentence && (!!marker || !!print || SCHOOL_DATE_RE.test(t) || (hasIpAddress(t) && t.length <= 60));
  if (!isFooter) return null;
  const names = new Set<string>(t.match(SCHOOL_NAME_RE) ?? []);
  if (print?.[2]) names.add(print[2]);
  const ip = t.split('/').map(x => x.trim());
  if (ip.length >= 3 && /^[가-힣]{2,5}$/.test(ip[ip.length - 1])) names.add(ip[ip.length - 1]);
  return {
    ...(marker ? { student: { number: marker[4] ?? marker[3] ?? '', name: marker[5] } } : {}),
    names: [...names],
  };
}

export function isPersonalLabel(label: string): boolean {
  return PERSONAL_HEADER.test(label.replace(/\s+/g, ' ').trim()) || PERSONAL_HEADER.test(label.replace(/\s+/g, ''));
}

export function isPersonalLine(line: string): boolean {
  const t = line.trim();
  return PERSONAL_LINE.test(t) || (hasIpAddress(t) && t.length <= 60 && !/[가-힣][.。](?:\s|$)/.test(t));
}

// 담임·보호자 줄에서 이름처럼 보이는 낱말을 모은다(가리기 전용).
function namesInPersonalLine(line: string): string[] {
  if (!/담임|교사|교장|보호자|학부모|부모|아버지|어머니|^\s*[부모]\s*[:：]/.test(line)) return [];
  const value = line.replace(/^[^:：|]*[:：|]/, ' ');
  return (value.match(/[가-힣]{2,4}/g) ?? []).filter(w => !/^(?:담임|교사|성명|이름|보호자|학부모|아버지|어머니|선생님)$/.test(w));
}

// ─── 표(xlsx·csv) ───────────────────────────────────────────────

const NAME_HEADER = /^(?:학생\s*)?(?:성\s*명|이\s*름)$|^학생\s*명$/;
const NUMBER_HEADER = /^(?:번\s*호|번|출석\s*번호)$/;
const SKIP_HEADER = /^(?:학년|반|성별|생년월일|주민|비고|학번|순|연번)$/;
const AREA_HEADER = /^(?:영역|항목|구분|과목|교과\(?목?\)?|교과목)$/;
const CONTENT_HEADER = /내용|특기사항|기재|종합의견|서술/;

function findHeaderRow(rows: Cell[][]): number {
  const limit = Math.min(rows.length, 20);
  for (let r = 0; r < limit; r++) {
    if (rows[r]?.some(cell => NAME_HEADER.test(cellText(cell).replace(/\s+/g, '')) || NAME_HEADER.test(cellText(cell)))) return r;
  }
  return -1;
}

// 병합 셀은 첫 칸에만 글자가 있으므로 오른쪽으로 채워 위 머리글과 합친다(예: "창의적 체험활동 / 자율·자치활동").
function buildLabels(rows: Cell[][], headerRow: number): string[] {
  const header = rows[headerRow] ?? [];
  const above = headerRow > 0 ? rows[headerRow - 1] ?? [] : [];
  const width = Math.max(header.length, above.length);
  const labels: string[] = [];
  let carry = '';
  for (let c = 0; c < width; c++) {
    const top = cellText(above[c]);
    if (top) carry = top;
    const own = cellText(header[c]);
    const parts = [carry, own].filter(Boolean);
    const unique = parts.filter((p, i) => parts.indexOf(p) === i);
    labels.push(own ? (unique.length > 1 && classifyArea(own) === 'other' ? unique.join(' ') : own) : top);
  }
  return labels;
}

export function parseRecordTable(rows: Cell[][]): ParsedRecords | null {
  const headerRow = findHeaderRow(rows);
  if (headerRow === -1) return null;
  const labels = buildLabels(rows, headerRow);
  const norm = labels.map(l => l.replace(/\s+/g, ''));
  const nameCol = norm.findIndex(l => NAME_HEADER.test(l));
  const numberCol = norm.findIndex(l => NUMBER_HEADER.test(l));
  const areaCol = norm.findIndex((l, i) => i !== nameCol && AREA_HEADER.test(l));
  const contentCol = labels.findIndex((l, i) => i !== nameCol && i !== areaCol && CONTENT_HEADER.test(l));
  const body = rows.slice(headerRow + 1);
  const entries: RecordEntry[] = [];
  const warnings: string[] = [];
  const personalCols = labels.map((l, i) => i !== nameCol && i !== numberCol && isPersonalLabel(l));
  const personalNames = new Set<string>();
  let excludedFields = 0;
  for (const row of body) {
    personalCols.forEach((on, c) => {
      if (!on || !cellText(row[c])) return;
      excludedFields++;
      if (/담임|교사|교장|보호자|학부모|부모|아버지|어머니|^[부모]$/.test(labels[c])) {
        for (const w of cellText(row[c]).match(/[가-힣]{2,4}/g) ?? []) personalNames.add(w);
      }
    });
  }
  const done = (): ParsedRecords => ({ entries, format: 'table', warnings, excludedFields, personalNames: [...personalNames] });

  // 세로형: 학생마다 여러 행(영역 열 + 내용 열). 병합된 이름 칸은 위 학생을 이어받는다.
  if (areaCol !== -1 && contentCol !== -1) {
    let student = '';
    let number = '';
    for (const row of body) {
      const name = cellText(row[nameCol]);
      if (name) { student = name; number = numberCol === -1 ? '' : cellText(row[numberCol]); }
      const area = cellText(row[areaCol]);
      const text = cellText(row[contentCol]);
      if (!student || (!area && !text)) continue;
      if (isPersonalLabel(area) || (!area && isPersonalLine(text))) {
        excludedFields++;
        for (const w of namesInPersonalLine(`${area}: ${text}`)) personalNames.add(w);
        continue;
      }
      const prev = entries[entries.length - 1];
      if (!area && prev && prev.student === student) { prev.text = [prev.text, text].filter(Boolean).join('\n'); continue; }
      entries.push({ id: nextId(), student, number, area: area || '본문', kind: classifyArea(area), text, fromTable: true });
    }
    return done();
  }

  // 가로형: 학생 1명이 1행. 글이 긴 열과 영역 이름으로 보이는 열만 점검한다.
  const recordCols = labels
    .map((label, col) => ({ label, col }))
    .filter(({ label, col }) => {
      if (col === nameCol || col === numberCol || !label || personalCols[col] || SKIP_HEADER.test(label.replace(/\s+/g, ''))) return false;
      if (classifyArea(label) !== 'other') return true;
      const lengths = body.map(row => cellText(row[col]).length).filter(n => n > 0);
      return lengths.length > 0 && lengths.reduce((a, b) => a + b, 0) / lengths.length >= 20;
    });
  if (recordCols.length === 0) {
    warnings.push('기록이 들어 있는 열을 찾지 못했습니다. 머리글에 영역 이름(예: 행동특성 및 종합의견, 국어)이 있는지 확인해 주세요.');
    return done();
  }
  let last: { student: string; byCol: Map<number, RecordEntry> } | null = null;
  for (const row of body) {
    const name = cellText(row[nameCol]);
    if (!name) {
      // 이름 칸이 병합된 다음 행: 앞 학생 기록의 이어지는 줄로 본다.
      if (last) for (const { col } of recordCols) {
        const more = cellText(row[col]);
        const entry = last.byCol.get(col);
        if (more && entry) entry.text = [entry.text, more].filter(Boolean).join('\n');
      }
      continue;
    }
    if (NAME_HEADER.test(name.replace(/\s+/g, ''))) continue; // 페이지마다 반복된 머리글
    const number = numberCol === -1 ? '' : cellText(row[numberCol]);
    const byCol = new Map<number, RecordEntry>();
    for (const { label, col } of recordCols) {
      const entry: RecordEntry = { id: nextId(), student: name, number, area: label, kind: classifyArea(label), text: cellText(row[col]), fromTable: true };
      byCol.set(col, entry);
      entries.push(entry);
    }
    last = { student: name, byCol };
  }
  return done();
}

// ─── 글(PDF·붙여넣기·HWPX) ─────────────────────────────────────────

const STUDENT_LINE = [
  /^\s*(\d{1,2})\s*번?\s*[.)]?\s+([가-힣]{2,5})\s*$/,
  /^\s*(?:(\d{1,2})\s*번?\s*)?성\s*명\s*[:：]?\s*([가-힣]{2,5})(?:\s|$)/,
  /^\s*\[\s*(?:(\d{1,2})\s*번?\s*)?([가-힣]{2,5})\s*\]\s*$/,
];

// 쪽 번호, 학교명·학년도 머리말처럼 페이지마다 반복되는 줄은 기록이 아니다.
function isNoiseLine(line: string): boolean {
  const t = line.trim();
  return /^[-–]?\s*\d+\s*(?:\/\s*\d+)?\s*[-–]?$/.test(t)
    || /^\d+\s*쪽$/.test(t)
    || /^(?:학교생활기록부|학교생활세부사항기록부)(?:\s*Ⅱ|\s*II)?$/.test(t);
}

function matchAreaHeading(line: string): { area: string; rest: string } | null {
  const t = line.trim();
  // "행동특성 및 종합의견: 본문", "[국어] 본문", "국어 | 본문"
  const labeled = t.match(/^\[?\s*([^\]:：|]{1,24}?)\s*[\]:：|]\s*(.*)$/);
  if (labeled && classifyArea(labeled[1]) !== 'other') return { area: labeled[1].trim(), rest: labeled[2] };
  // 숫자 목차 "5. 행동특성 및 종합의견" 또는 영역 이름만 있는 짧은 줄
  const bare = t.replace(/^\d{1,2}\s*[.)]\s*/, '');
  if (bare.length <= 24 && !/[.。]$/.test(bare) && classifyArea(bare) !== 'other') return { area: bare, rest: '' };
  return null;
}

export function parseRecordText(text: string, rosterNames: string[] = []): ParsedRecords {
  const roster = new Set(rosterNames.filter(n => NAME_RE.test(n)));
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  // 짧은 줄이 여러 번 반복되면 머리말·꼬리말로 본다(마침표로 끝나는 문장은 학생 간 중복 점검을 위해 남긴다).
  const counts = new Map<string, number>();
  for (const l of lines) { const t = l.trim(); if (t && t.length < 40 && !/[.]$/.test(t)) counts.set(t, (counts.get(t) ?? 0) + 1); }

  const entries: RecordEntry[] = [];
  let student = UNKNOWN_STUDENT;
  let number = '';
  let current: RecordEntry | null = null;
  let foundStudent = false;
  let inPersonalSection = false;
  let excludedFields = 0;
  const personalNames = new Set<string>();
  // 꼬리말의 학생 표시 위치: 내용보다 먼저 나오면 머리말(뒤 내용의 학생), 내용 뒤에 나오면 꼬리말(앞 내용의 학생)
  const markers: Array<{ at: number; name: string; number: string }> = [];
  let hasStudentLines = false;
  const setStudent = (name: string, no: string) => {
    if (name !== student) current = null; // 같은 학생이면 쪽이 바뀌어도 글을 이어 붙인다
    student = name;
    number = no;
    foundStudent = true;
    inPersonalSection = false;
  };

  const startEntry = (area: string) => {
    current = { id: nextId(), student, number, area, kind: classifyArea(area), text: '', fromTable: false };
    entries.push(current);
  };
  const append = (line: string) => {
    if (!current) startEntry('본문');
    const entry = current as unknown as RecordEntry;
    entry.text = entry.text ? `${entry.text}\n${line}` : line;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || isNoiseLine(line)) continue;
    // 머리말·꼬리말(학교명·출력일·쪽수·반 번호 성명·출력자 IP)은 점검하지 않는다. 학생 표시는 학생 나누기에만 쓴다.
    const footer = parsePageFooter(line);
    if (footer) {
      excludedFields++;
      for (const n of footer.names) personalNames.add(n);
      if (footer.student) {
        markers.push({ at: entries.length, name: footer.student.name, number: footer.student.number });
        // 본문에 "1 홍길동" 같은 학생 줄이 있으면 그것으로 나누고, 꼬리말의 학생 표시는 쓰지 않는다.
        if (!hasStudentLines) setStudent(footer.student.name, footer.student.number);
      }
      continue;
    }
    // 영역 제목은 학생마다 되풀이되므로 반복 줄 걸러내기에서 뺀다.
    if ((counts.get(line) ?? 0) >= 3 && !matchAreaHeading(line)) continue;
    // 인적사항·출력 정보는 점검하지 않는다(이름만 가리기용으로 모음).
    if (PERSONAL_SECTION.test(line)) { inPersonalSection = true; current = null; excludedFields++; continue; }
    if (isPersonalLine(line)) {
      excludedFields++;
      for (const w of namesInPersonalLine(line)) personalNames.add(w);
      continue;
    }
    const studentMatch = STUDENT_LINE.map(re => line.match(re)).find(Boolean)
      ?? (roster.has(line) ? ['', '', line] as unknown as RegExpMatchArray : null);
    if (studentMatch && NAME_RE.test(studentMatch[2] ?? '') && classifyArea(studentMatch[2]) === 'other') {
      hasStudentLines = true;
      setStudent(studentMatch[2], studentMatch[1] ?? '');
      continue;
    }
    const heading = matchAreaHeading(line);
    if (heading) {
      inPersonalSection = false;
      startEntry(heading.area);
      if (heading.rest) append(heading.rest);
      continue;
    }
    if (inPersonalSection) {
      excludedFields++;
      for (const w of namesInPersonalLine(line)) personalNames.add(w);
      continue;
    }
    append(line);
  }

  // 첫 학생 표시보다 앞에 내용이 있으면 그 표시는 꼬리말이다. 각 내용을 바로 뒤 꼬리말의 학생으로 옮긴다.
  if (!hasStudentLines && markers.length > 0 && markers[0].at > 0) {
    entries.forEach((entry, i) => {
      const owner = markers.find(m => m.at > i) ?? markers[markers.length - 1];
      entry.student = owner.name;
      entry.number = owner.number;
    });
  }

  // PDF는 칸 너비에서 줄이 끊기므로 문장 중간의 줄바꿈은 띄어쓰기로 잇는다.
  for (const entry of entries) {
    entry.text = entry.text.replace(/([^.\n])\n(?=\S)/g, '$1 ').trim();
  }
  const kept = entries.filter(e => e.text || e.kind !== 'other');
  const warnings: string[] = [];
  if (!foundStudent) warnings.push('학생 이름을 찾지 못해 모든 내용을 한 학생의 기록으로 보고 점검했습니다. 학생별로 나누려면 각 학생 기록 앞에 "1 홍길동"처럼 번호와 이름을 한 줄로 넣어 주세요.');
  if (!kept.some(e => e.kind !== 'other')) warnings.push('영역 이름(행동특성 및 종합의견, 국어, 자율·자치활동 등)을 찾지 못해 영역별 누락·글자수 점검은 건너뜁니다.');
  return { entries: kept, format: 'text', warnings, excludedFields, personalNames: [...personalNames] };
}

// CSV 한 덩어리를 2차원 배열로 나눈다(큰따옴표·줄바꿈이 든 칸 지원).
export function parseCsv(text: string): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function mergeParsed(parts: ParsedRecords[]): ParsedRecords {
  return {
    entries: parts.flatMap(p => p.entries),
    format: parts.every(p => p.format === 'table') ? 'table' : 'text',
    warnings: parts.flatMap(p => p.warnings),
    excludedFields: parts.reduce((n, p) => n + (p.excludedFields ?? 0), 0),
    personalNames: [...new Set(parts.flatMap(p => p.personalNames ?? []))],
  };
}

/** 이름 가리기: 번호가 있으면 "3번", 없으면 이름 순서대로 "학생 1"처럼 보여 준다. */
export function makeStudentLabeler(entries: RecordEntry[], hideNames: boolean): (entry: Pick<RecordEntry, 'student' | 'number'>) => string {
  const order = new Map<string, number>();
  for (const e of entries) if (!order.has(e.student)) order.set(e.student, order.size + 1);
  return (entry) => {
    if (!hideNames) return entry.number ? `${entry.number}번 ${entry.student}` : entry.student;
    if (entry.student === UNKNOWN_STUDENT) return entry.student;
    return entry.number ? `${entry.number}번` : `학생 ${order.get(entry.student) ?? '?'}`;
  };
}
