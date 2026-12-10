// 생기부 오류 점검 — 업로드한 학교생활기록부·나이스 종합일람표를 "학생 × 영역" 항목으로 나눈다.
//
// 개인정보 보호: 이 파일의 함수는 모두 기기 안에서만 동작하며 네트워크를 쓰지 않는다.
// 나이스 출력 양식은 학교·메뉴·저장 형식마다 조금씩 달라 정확한 양식 대신 다음 단서로 나눈다.
// - 표(xlsx·csv): '성명/이름' 머리글 행을 찾고, 가로형(학생 1명 = 1행)과 세로형(영역·내용 열) 모두 읽는다.
// - 글(PDF·붙여넣기·HWPX): '번호 이름' 줄이나 '성명: 이름'으로 학생을, 영역 이름 줄로 영역을 나눈다.

import type { Cell } from './classAssignment/xlsx';
import type { RecordAreaKind } from './recordGuidelines';
import type { EntrySourceRef, RecordSource, SourceSegment } from './recordSource';

export interface RecordEntry extends EntrySourceRef {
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
  /** 이 행에서 비어 있는 칸(예: 창체 '시간') */
  blankFields?: string[];
  /** 출결·수상·봉사·성적처럼 칸이 나뉜 표의 한 행. 글 규칙은 건너뛰고 빈칸만 본다 */
  tableRow?: { blanks: string[]; notes: string[] };
}

export interface ParsedRecords {
  entries: RecordEntry[];
  format: 'table' | 'text';
  warnings: string[];
  /** 점검·전송에서 뺀 인적사항(담임·주소·생년월일 등)과 출력 정보(IP·출력자) 줄·칸 수 */
  excludedFields?: number;
  /** 인적사항에서 찾은 담임·보호자 이름. 점검하지 않고 AI로 보낼 때 가리는 데만 쓴다 */
  personalNames?: string[];
  /** 올린 원문(오류 위치 미리보기용, 메모리에만 둔다) */
  sources?: RecordSource[];
}

/** 글을 파서와 같은 방식으로 줄로 나눈다(원문 미리보기의 줄 번호와 맞추기 위함). */
export function splitSourceLines(text: string): string[] {
  // 끝의 탭은 남긴다(PDF 표에서 내용이 빈 행 표시).
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/^\s+/, '').replace(/[^\S\t]+$/, '').replace(/^(.*\S)\t+$/, '$1\t'));
}

export const UNKNOWN_STUDENT = '(이름 없음)';
const NAME_RE = /^[가-힣]{2,5}$/;

const SUBJECTS = [
  '국어', '수학', '사회', '과학', '영어', '도덕', '실과', '체육', '음악', '미술', '정보', '한문', '한국사',
  '바른 ?생활', '슬기로운 ?생활', '즐거운 ?생활', '안전한 ?생활', '학교자율시간', '기술[･·・ ]?가정', '보건', '환경', '진로와 직업',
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

// 쪽 번호, 학교명·학년도 머리말, 문서 제목처럼 기록이 아닌 줄
function isNoiseLine(line: string): boolean {
  if (line.includes('\t')) return false; // PDF 표에서 되살린 행(학년만 있는 빈 행 포함)
  const t = line.trim();
  return /^[-–]?\s*\d+\s*(?:\/\s*\d+)?\s*[-–]?$/.test(t)
    || /^\(?\s*\d+(?:\.\d+)?\s*cm\s*[×xX*]\s*\d+(?:\.\d+)?\s*cm\s*\)?$/.test(t) // 사진 칸
    || /^사\s*진$/.test(t)
    || /^학교생활(?:세부사항)?기록부(?:Ⅱ|II)?$/.test(t.replace(/\s+/g, ''))
    || /^\d+\s*쪽$/.test(t)
    || /^(?:학교생활기록부|학교생활세부사항기록부)\s*(?:Ⅱ|II)?\s*(?:\(\s*학교생활기록부\s*(?:Ⅱ|II|2)?\s*\))?$/.test(t);
}

// 나이스 생기부 첫 쪽의 졸업대장번호와 학년별 담임 표("구분 반 번호 담임성명" / "1 1 1 이경숙")
const GRADUATION_NO = /^졸업\s*대장\s*번호/;
const TEACHER_TABLE_HEADER = /담임\s*(?:교사\s*)?(?:성\s*명|이\s*름)/;
const TEACHER_ROW = /^(?:\d{1,2}\s+){1,4}([가-힣]{2,5})(?:\s+([가-힣]{2,5}))?\s*$/;
const NOT_A_NAME = /^(?:개근|정근|없음|해당|이하|이상|학년|구분|성명|담임|교사|과목|영역|시간)$/;
// 표 머리글 줄("학년 행동특성 및 종합의견", "학년 영역 시간 특기사항")은 새 영역이 아니다.
const TABLE_HEADER = /^(?=.*(?:학\s*년|구\s*분|과\s*목|영\s*역))(?:학\s*년|학\s*기|구\s*분|과\s*목|영\s*역|시\s*간|또는|독서\s*활동\s*상황|특기\s*사항|교과\s*학습\s*발달\s*상황|세부\s*능력\s*및\s*특기\s*사항|행동\s*특성\s*및\s*종합\s*의견|창의적\s*체험\s*활동\s*상황|활동\s*내용|\s)+$/;
const SUBJECT_SECTION = /^(?:\d{1,2}\s*[.)]\s*)?교과\s*학습\s*발달\s*상황$/;
// 표의 한 행: "1 자율활동 24 학급 회의에서 …", "1 국어 낱말의 뜻을 …", "2 친구와 …"
const CREATIVE_ROW = /^(?:([1-6])\s+)?(자율\s*[·･・]?\s*자치\s*활동|자율\s*활동|자치\s*활동|동아리\s*활동|진로\s*활동|봉사\s*활동)(?:\s+\d{1,3})?(?:\s+(.+))?$/;
const SUBJECT_ROW = new RegExp(`^(?:([1-6])\\s+)?(${SUBJECTS.join('|')})(?:\\s+(.+))?$`);
const GRADE_ROW = /^([1-6])\s+(\S.*)$/;
// 글 기록 표가 아닌 영역 제목(뒤 내용을 앞 영역에 붙이지 않는다)
const OTHER_SECTION = /^(?:\d{1,2}\s*[.)]\s*)?(?:수상\s*경력|봉사\s*활동\s*실적|독서\s*활동\s*상황|자격증\s*및\s*인증\s*취득\s*상황|학교\s*폭력\s*조치\s*상황(?:\s*관리)?|진로\s*희망\s*사항)$/;
const CREATIVE_KINDS = new Set<RecordAreaKind>(['creative', 'autonomy', 'club', 'career']);

function matchAreaHeading(line: string): { area: string; rest: string } | null {
  const t = line.trim();
  // "행동특성 및 종합의견: 본문", "[국어] 본문", "국어 | 본문"
  const labeled = t.match(/^\[?\s*([^\]:：|]{1,24}?)\s*[\]:：|]\s*(.*)$/);
  if (labeled && classifyArea(labeled[1]) !== 'other') return { area: labeled[1].trim(), rest: labeled[2] };
  // 숫자 목차 "5. 행동특성 및 종합의견" 또는 영역 이름만 있는 짧은 줄
  const numbered = /^\d{1,2}\s*[.)]/.test(t);
  const bare = t.replace(/^\d{1,2}\s*[.)]\s*/, '');
  if (bare.length <= 24 && !/[.。]$/.test(bare) && classifyArea(bare) !== 'other' && (numbered || looksLikeTitle(bare))) return { area: bare, rest: '' };
  return null;
}

// PDF에서 칸 너비로 끊긴 짧은 줄("독서 동아리에서 책을")을 영역 제목으로 잘못 보지 않도록,
// 조사·어미로 끝나는 낱말이 있으면 제목이 아니다(과목 이름 "진로와 직업", "실과"는 예외).
function looksLikeTitle(text: string): boolean {
  if (SUBJECT_RE.test(text) && !/세부능력|특기사항|세특/.test(text)) return true;
  return !text.split(/\s+/).some(w => /(?:에서|에게|으로|[에을를이가은는와과의고며여서도]|[함음됨했])$/.test(w) && !/^(?:실과|국가|평가|참가|과|부과|교과)$/.test(w));
}

export function parseRecordText(text: string, rosterNames: string[] = []): ParsedRecords {
  const roster = new Set(rosterNames.filter(n => NAME_RE.test(n)));
  const lines = splitSourceLines(text);
  // 짧은 줄이 여러 번 반복되면 머리말·꼬리말로 본다(마침표로 끝나는 문장은 학생 간 중복 점검을 위해 남긴다).
  const counts = new Map<string, number>();
  for (const t of lines) { if (t && t.length < 40 && !/[.]$/.test(t)) counts.set(t, (counts.get(t) ?? 0) + 1); }

  const matchStudentLine = (line: string) => {
    const m = STUDENT_LINE.map(re => line.match(re)).find(Boolean)
      ?? (roster.has(line) ? ['', '', line] as unknown as RegExpMatchArray : null);
    return m && NAME_RE.test(m[2] ?? '') && !NOT_A_NAME.test(m[2]) && !/학년|학기/.test(m[2]) && classifyArea(m[2]) === 'other' ? { name: m[2], number: m[1] ?? '' } : null;
  };

  // 1) 쪽마다 찍힌 머리말·꼬리말의 학생 표시로 각 줄의 주인을 정한다.
  //    내용보다 먼저 나오면 머리말(뒤 내용의 학생), 내용 뒤에 나오면 꼬리말(앞 내용의 학생)이다.
  const footers = lines.map(l => (l && !isNoiseLine(l) ? parsePageFooter(l) : null));
  // 줄 i 앞까지 나온 머리말·꼬리말 수(두 줄 사이에 쪽이 바뀌었는지 보는 데 쓴다)
  const footerCount: number[] = [];
  footers.reduce((n, f, i) => { footerCount[i] = n; return n + (f ? 1 : 0); }, 0);
  const pageBreakBetween = (a: number, b: number) => b > a && footerCount[b] - footerCount[a + 1 < lines.length ? a + 1 : a] > 0;
  const hasStudentLines = lines.some((l, i) => l && !footers[i] && !!matchStudentLine(l));
  const markerAt = footers.map((f, i) => (f?.student ? i : -1)).filter(i => i >= 0);
  const firstContent = lines.findIndex((l, i) => l && !isNoiseLine(l) && !footers[i]);
  const bottomMarkers = markerAt.length > 0 && firstContent >= 0 && markerAt[0] > firstContent;
  const ownerOf = (i: number): { name: string; number: string } | null => {
    if (hasStudentLines || markerAt.length === 0) return null;
    const at = bottomMarkers
      ? markerAt.find(m => m >= i) ?? markerAt[markerAt.length - 1]
      : [...markerAt].reverse().find(m => m <= i) ?? markerAt[0];
    return footers[at]!.student!;
  };

  const entries: RecordEntry[] = [];
  let student = UNKNOWN_STUDENT;
  let number = '';
  let current: RecordEntry | null = null;
  let foundStudent = false;
  let inPersonalSection = false;
  let inTeacherTable = false;
  let section: RecordAreaKind | 'subjects' | null = null;
  let grade = '';
  const sectionEntries = new Set<RecordEntry>();
  // PDF 표에서 되살린 행(이름표\t내용)으로 만든 항목과, 이름표에 시간이 있었는지
  const rowEntries = new Map<RecordEntry, { hours: boolean }>();
  // 지금 학년에서 이미 나온 영역·과목. 같은 영역이 다시 나오면 다음 학년의 행이다.
  let seenAreas = new Set<string>();
  let ungradedRows: RecordEntry[] = [];
  let excludedFields = 0;
  let lineIdx = 0;
  const personalNames = new Set<string>();

  const setStudent = (name: string, no: string) => {
    // 같은 학생이면 쪽이 바뀌어도 글을 이어 붙인다(인적사항의 '성명'에는 번호가 없고 꼬리말에는 있을 수 있다).
    if (name === student && (no === number || !no || !number)) {
      if (no && !number) { number = no; for (const e of entries) if (e.student === name && !e.number) e.number = no; }
      return;
    }
    current = null;
    student = name;
    number = no;
    foundStudent = true;
    inPersonalSection = false;
    inTeacherTable = false;
    section = null;
    grade = '';
    seenAreas = new Set();
  };

  const startEntry = (area: string, kind: RecordAreaKind = classifyArea(area), asSection = false) => {
    const prev = current as RecordEntry | null;
    // 제목만 있고 내용이 없는 항목(영역 제목 + 첫 행)은 새 항목으로 바꿔 쓴다.
    // 목차 제목(창의적 체험활동상황 등) 아래 첫 행 표시 앞에 나온 글은 칸 가운데 표시 때문에 먼저 나온 그 행의 글이다.
    if (prev && prev.student === student && !rowEntries.has(prev) && ((!prev.text && prev.kind === kind) || sectionEntries.has(prev))) {
      prev.area = area;
      prev.kind = kind;
      if (!asSection) sectionEntries.delete(prev);
      return;
    }
    current = { id: nextId(), student, number, area, kind, text: '', fromTable: false, segments: [], headingLine: lineIdx };
    entries.push(current);
    if (asSection) sectionEntries.add(current);
  };
  // 글 조각을 붙이며 원문 위치(lineIdx 줄의 offset 글자부터)를 함께 적는다.
  const append = (part: string, offset = lines[lineIdx].length - part.length) => {
    if (!current) startEntry('본문');
    const entry = current as unknown as RecordEntry;
    const at = entry.text ? entry.text.length + 1 : 0;
    entry.text = entry.text ? `${entry.text}\n${part}` : part;
    entry.segments!.push({ line: lineIdx, lineOffset: offset, textOffset: at, length: part.length });
  };
  const appendTail = (tail: { text: string; segments: SourceSegment[] }) => {
    if (!tail.text) return;
    if (!current) startEntry('본문');
    const entry = current as unknown as RecordEntry;
    const at = entry.text ? entry.text.length + 1 : 0;
    entry.text = entry.text ? `${entry.text}\n${tail.text}` : tail.text;
    for (const seg of tail.segments) entry.segments!.push({ ...seg, textOffset: seg.textOffset + at });
  };
  // 표의 학년·영역 칸 글자는 칸 세로 가운데에 찍혀 내용 중간에 나올 수 있다.
  // 앞 항목이 문장 중간에서 끝났으면, 마지막 마침표 뒤의 글은 새 항목의 앞부분으로 옮긴다.
  const takeTail = (): { text: string; segments: SourceSegment[] } => {
    const none = { text: '', segments: [] };
    const prev = current as RecordEntry | null;
    if (!prev || !prev.text || prev.student !== student || /[.。]\s*$/.test(prev.text) || sectionEntries.has(prev)) return none;
    // 쪽이 바뀐 뒤라면 끊긴 문장은 다음 쪽에서 이어지는 것이므로 옮기지 않는다(아래 쪽 넘김 잇기에서 처리).
    const lastLine = prev.segments?.[prev.segments.length - 1]?.line;
    if (lastLine !== undefined && pageBreakBetween(lastLine, lineIdx)) return none;
    const m = prev.text.match(/^([\s\S]*[.。])\s+([\s\S]+)$/);
    if (!m) return none;
    const cut = m[1].length;
    const resume = prev.text.length - m[2].length;
    const keep: SourceSegment[] = [];
    const moved: SourceSegment[] = [];
    for (const seg of prev.segments ?? []) {
      const end = seg.textOffset + seg.length;
      if (end <= cut) { keep.push(seg); continue; }
      if (seg.textOffset < cut) keep.push({ ...seg, length: cut - seg.textOffset });
      const from = Math.max(seg.textOffset, resume);
      if (from < end) moved.push({ line: seg.line, lineOffset: seg.lineOffset + (from - seg.textOffset), textOffset: from - resume, length: end - from });
    }
    prev.text = m[1];
    prev.segments = keep;
    return { text: m[2], segments: moved };
  };
  const withGrade = (area: string, g: string) => (g ? `${area} (${g}학년)` : area);
  const excludeTeacher = (name?: string) => {
    excludedFields++;
    if (name && !NOT_A_NAME.test(name) && classifyArea(name) === 'other') personalNames.add(name);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    lineIdx = i;
    if (!line || isNoiseLine(line)) continue;
    // 머리말·꼬리말(학교명·출력일·쪽수·반 번호 성명·출력자 IP)은 점검하지 않는다. 학생 표시는 학생 나누기에만 쓴다.
    const footer = footers[i];
    if (footer) {
      excludedFields++;
      for (const n of footer.names) personalNames.add(n);
      continue;
    }
    const owner = ownerOf(i);
    if (owner) setStudent(owner.name, owner.number);

    // 졸업대장번호·학년별 담임 표는 인적사항이다(담임 이름은 가리기용으로만 모음).
    if (GRADUATION_NO.test(line)) { excludedFields++; continue; }
    if (TEACHER_TABLE_HEADER.test(line) && line.length <= 200 && !/[가-힣][.。](?:\s|$)/.test(line)) {
      inTeacherTable = true;
      excludedFields++;
      // 머리글과 행이 한 줄로 붙어 나온 경우("… 담임성명 1 1 1 이경숙 2 1 1 송동석")
      const tail = line.slice(line.search(TEACHER_TABLE_HEADER)).replace(TEACHER_TABLE_HEADER, '');
      for (const w of tail.match(/[가-힣]{2,5}/g) ?? []) excludeTeacher(w);
      continue;
    }
    const teacherRow = line.replace(/(?:\s+(?:사\s*진|\(?\s*\d+(?:\.\d+)?\s*cm\s*[×xX*]\s*\d+(?:\.\d+)?\s*cm\s*\)?))+$/, '').match(TEACHER_ROW);
    if (teacherRow && (inTeacherTable || /^(?:\d{1,2}\s+){3}/.test(line)) && !NOT_A_NAME.test(teacherRow[1]) && classifyArea(teacherRow[1]) === 'other') {
      excludeTeacher(teacherRow[1]);
      excludeTeacher(teacherRow[2]);
      continue;
    }
    inTeacherTable = false;

    // 영역 제목은 학생마다 되풀이되므로 반복 줄 걸러내기에서 뺀다.
    if ((counts.get(line) ?? 0) >= 3 && !line.includes('\t') && !matchAreaHeading(line) && !TABLE_HEADER.test(line)) continue;
    // 인적사항·출력 정보는 점검하지 않는다(이름만 가리기용으로 모음).
    if (PERSONAL_SECTION.test(line)) { inPersonalSection = true; current = null; section = null; excludedFields++; continue; }
    if (isPersonalLine(line)) {
      excludedFields++;
      for (const w of namesInPersonalLine(line)) personalNames.add(w);
      continue;
    }
    // "[2학년]"은 학년 구분, "<체육·예술>"은 표 묶음 제목이다.
    const gradeMark = line.match(/^\[\s*([1-6])\s*학년\s*\]$/);
    if (gradeMark) { grade = gradeMark[1]; seenAreas = new Set(); continue; }
    if (/^<[^<>]{1,20}>$/.test(line)) continue;
    // 글로만 이뤄진 표가 아닌 영역(봉사활동실적·수상경력·독서활동상황 등) 제목은 앞 영역을 끝낸다.
    if (OTHER_SECTION.test(line.replace(/\t$/, ''))) {
      inPersonalSection = false;
      section = null;
      grade = '';
      current = null;
      startEntry(line.replace(/\t$/, '').replace(/^\d{1,2}\s*[.)]\s*/, ''), 'other');
      // 수상·봉사·독서·자격증 같은 표는 서술형 문장 규칙으로 점검하지 않는다.
      (current as unknown as RecordEntry).tableRow = { blanks: [], notes: [] };
      continue;
    }

    // PDF 표에서 되살린 행: "학년 영역 시간<탭>내용"
    const tab = line.indexOf('\t');
    if (tab >= 0) {
      const label = line.slice(0, tab).trim();
      const body = line.slice(tab + 1).trim();
      const tokens = label.split(/\s+/).filter(Boolean);
      const digits: string[] = [];
      while (tokens.length && /^[1-6]$/.test(tokens[0])) digits.push(tokens.shift()!);
      const hours = tokens.length > 1 && /^\d{1,3}$/.test(tokens[tokens.length - 1]) ? tokens.pop()! : '';
      const area = tokens.join(' ');
      const inTable = !inPersonalSection && section !== null;
      const areaKind = classifyArea(area);
      const isRow = inTable && (
        (area === '' && digits.length > 0)
        || areaKind !== 'other'
        || ((section === 'subjects' || section === 'freeSemester') && /^[가-힣A-Za-zⅠⅡⅢ·･・()\s]{1,20}$/.test(area)));
      if (isRow) {
        const g = digits[0] ?? '';
        if (area === '') {
          // 학년만 있는 행: 행동특성처럼 학년마다 한 칸인 표의 새 학년이다. 다른 표에서는 학년 표시만 기억한다.
          const cur = current as RecordEntry | null;
          if (section === 'opinion' || cur?.kind === 'opinion') {
            if (!grade || Number(g) > Number(grade)) {
              grade = g;
              const base = cur ? cur.area.replace(/\s*\(\d학년\)$/, '') : '행동특성 및 종합의견';
              startEntry(withGrade(base, grade), 'opinion');
              rowEntries.set(current as unknown as RecordEntry, { hours: false });
            }
            if (body) append(body, line.length - body.length);
          } else if (body) append(body, line.length - body.length);
          continue;
        }
        const key = area.replace(/[\s·･・]/g, '');
        if (g && (!grade || Number(g) >= Number(grade))) {
          if (!grade) {
            // 학년 칸 글자는 학년 묶음 가운데에 찍혀 앞 행에는 학년이 없다. 앞 행에도 같은 학년을 붙인다.
            for (const e of ungradedRows) e.area = withGrade(e.area, g);
          } else if (g !== grade) seenAreas = new Set();
          grade = g;
          ungradedRows = [];
        } else if (seenAreas.has(key)) {
          grade = grade ? String(Number(grade) + 1) : '';
          seenAreas = new Set();
        }
        seenAreas.add(key);
        const kind: RecordAreaKind = section === 'freeSemester' ? 'freeSemester'
          : CREATIVE_KINDS.has(areaKind) ? areaKind
            : section === 'subjects' ? 'subject' : areaKind;
        startEntry(withGrade(area, grade), kind);
        rowEntries.set(current as unknown as RecordEntry, { hours: !!hours });
        if (!grade) ungradedRows.push(current as unknown as RecordEntry);
        if (body) append(body, line.length - body.length);
        continue;
      }
      // 표 행이 아니면 이름표와 내용을 한 줄로 보고 아래에서 그대로 처리한다.
      const bodyStudent = body ? matchStudentLine(body) : null;
      if (bodyStudent) {
        const wasPersonal = inPersonalSection;
        setStudent(bodyStudent.name, bodyStudent.number);
        if (wasPersonal) inPersonalSection = true;
        continue;
      }
      lines[i] = body ? `${label} ${body}` : label;
      i--;
      continue;
    }

    const studentLine = matchStudentLine(line);
    if (studentLine) {
      const wasPersonal = inPersonalSection;
      setStudent(studentLine.name, studentLine.number);
      // 인적사항 표 안의 "성명 : 홍길동"이면 뒤 줄(주소·학적사항)도 인적사항이다.
      if (wasPersonal && /성\s*명/.test(line)) inPersonalSection = true;
      continue;
    }
    if (TABLE_HEADER.test(line)) { inPersonalSection = false; continue; }

    if (SUBJECT_SECTION.test(line)) {
      // 쪽마다 되풀이된 표 제목은 건너뛴다(학년을 지우지 않음).
      if (section === 'subjects' && !/^\d/.test(line)) continue;
      inPersonalSection = false;
      section = 'subjects';
      grade = '';
      startEntry(line.replace(/^\d{1,2}\s*[.)]\s*/, ''), 'other', true);
      continue;
    }
    // 창체·교과 표의 한 행은 그 영역의 새 항목이다.
    const creativeRow = section && section !== 'subjects' && CREATIVE_KINDS.has(section) ? line.match(CREATIVE_ROW) : null;
    const subjectRow = section === 'subjects' ? line.match(SUBJECT_ROW) : null;
    const row = creativeRow ?? subjectRow;
    if (row) {
      if (row[1]) grade = row[1];
      const area = row[2].replace(/\s+/g, ' ').trim();
      const tail = takeTail();
      startEntry(withGrade(area, grade), creativeRow ? classifyArea(area) : 'subject');
      appendTail(tail);
      if (row[3]) append(row[3]);
      continue;
    }

    const heading = matchAreaHeading(line);
    if (heading) {
      inPersonalSection = false;
      const kind = classifyArea(heading.area);
      const isSectionTitle = /^\d{1,2}\s*[.)]/.test(line) || /상황$/.test(heading.area.trim());
      // 목차 아래 표 제목이나 쪽마다 되풀이된 표 제목("창의적 체험활동상황")은 같은 영역이 이어지는 것이다.
      if (isSectionTitle && !/^\d{1,2}\s*[.)]/.test(line) && kind === section && !heading.rest) continue;
      if (isSectionTitle || kind !== section) { grade = ''; seenAreas = new Set(); ungradedRows = []; }
      section = kind;
      startEntry(heading.area, kind, isSectionTitle && kind === 'creative');
      if (heading.rest) append(heading.rest);
      continue;
    }
    if (inPersonalSection) {
      excludedFields++;
      for (const w of namesInPersonalLine(line)) personalNames.add(w);
      continue;
    }
    // 학년마다 한 행인 표(행발 등): "1 …", "2 …"가 나오면 학년별 항목으로 나눈다.
    const gradeRow = current && (current as RecordEntry).kind !== 'other' ? line.match(GRADE_ROW) : null;
    // 쪽이 바뀌어 표가 다시 시작되거나 같은 학년의 다음 영역 행이면 학년 칸이 되풀이된다. 학년 숫자만 떼고 이어 쓴다.
    const lastLine = (current as RecordEntry | null)?.segments?.slice(-1)[0]?.line;
    if (gradeRow && current && grade && gradeRow[1] === grade && (!(current as RecordEntry).text || (lastLine !== undefined && pageBreakBetween(lastLine, i)))) {
      append(gradeRow[2]);
      continue;
    }
    if (gradeRow && current && (!grade || Number(gradeRow[1]) > Number(grade))) {
      const entry = current as RecordEntry;
      grade = gradeRow[1];
      const baseArea = entry.area.replace(/\s*\(\d학년\)$/, '');
      // 첫 학년 표시 앞의 글은 그 학년의 글이다. 다음 학년부터는 새 항목으로 나눈다.
      if (entry.text && entry.area !== baseArea) {
        const tail = takeTail();
        startEntry(withGrade(baseArea, grade), entry.kind);
        appendTail(tail);
      } else entry.area = withGrade(baseArea, grade);
      append(gradeRow[2]);
      continue;
    }
    append(line);
  }

  // 쪽 넘김 잇기: 앞 항목이 문장 중간에서 끝나고 쪽이 바뀐 뒤 다음 항목이 시작되면,
  // 다음 항목 첫 문장(첫 마침표까지)은 앞 문장의 뒷부분이다. 다음 쪽 표 머리글 뒤 첫 행으로 잘못 붙은 글을 되돌린다.
  for (let k = 0; k < entries.length; k++) {
    const a = entries[k];
    if (!a.text || /[.。!?]["'”’)\]」]*\s*$/.test(a.text)) continue;
    let j = k + 1;
    while (j < entries.length && !entries[j].text && entries[j].student === a.student) j++;
    const b = entries[j];
    if (!b || b.student !== a.student || !b.text) continue;
    // PDF 표에서 되살린 행은 이름표로 시작이 확실하므로 앞 항목의 이어지는 글이 아니다.
    if (rowEntries.has(b) || a.kind === 'other') continue;
    const aLast = a.segments?.[a.segments.length - 1]?.line;
    const bFirst = b.segments?.[0]?.line;
    if (aLast === undefined || bFirst === undefined || !pageBreakBetween(aLast, bFirst)) continue;
    const m = b.text.match(/^[\s\S]*?[.。](?=\s|$)/);
    const cut = m ? m[0].length : b.text.length;
    const rest = b.text.slice(cut);
    const resume = cut + (rest.length - rest.trimStart().length);
    const moved: SourceSegment[] = [];
    const keep: SourceSegment[] = [];
    for (const seg of b.segments ?? []) {
      const end = seg.textOffset + seg.length;
      if (seg.textOffset < cut) moved.push({ ...seg, length: Math.min(end, cut) - seg.textOffset });
      const from = Math.max(seg.textOffset, resume);
      if (from < end) keep.push({ line: seg.line, lineOffset: seg.lineOffset + (from - seg.textOffset), textOffset: from - resume, length: end - from });
    }
    const at = a.text.length + 1;
    a.text = `${a.text}\n${b.text.slice(0, cut)}`;
    a.segments = [...(a.segments ?? []), ...moved.map(seg => ({ ...seg, textOffset: seg.textOffset + at }))];
    b.text = b.text.slice(resume);
    b.segments = keep;
  }

  // PDF는 칸 너비에서 줄이 끊기므로 문장 중간의 줄바꿈은 띄어쓰기로 잇는다.
  for (const entry of entries) {
    // 글자 수가 그대로인 바꾸기라 원문 위치는 유지된다. 앞 공백을 지우면 그만큼 위치를 당긴다.
    const joined = entry.text.replace(/([^.\n])\n(?=\S)/g, '$1 ');
    const lead = joined.length - joined.trimStart().length;
    entry.text = joined.trim();
    if (lead > 0) entry.segments = (entry.segments ?? []).map(seg => ({ ...seg, textOffset: seg.textOffset - lead }));
  }
  // 표에서 되살린 행이 비어 있으면 빈 칸이 확실하다. 같은 표의 다른 행에 시간이 있는데 이 행에만 없으면 시간 칸이 빈 것이다.
  const byStudentRows = new Map<string, RecordEntry[]>();
  for (const [e] of rowEntries) {
    if (!e.text) e.fromTable = true;
    const key = `${e.student}|${e.kind === 'freeSemester' ? 'free' : CREATIVE_KINDS.has(e.kind) ? 'creative' : e.kind}`;
    byStudentRows.set(key, [...(byStudentRows.get(key) ?? []), e]);
  }
  for (const list of byStudentRows.values()) {
    const withHours = list.filter(e => rowEntries.get(e)!.hours).length;
    if (withHours < 2 || withHours < list.length / 2) continue;
    for (const e of list) if (!rowEntries.get(e)!.hours && e.kind !== 'subject' && e.kind !== 'opinion') e.blankFields = [...(e.blankFields ?? []), '시간'];
  }
  // 내용 없는 목차 제목(창의적 체험활동상황 등)은 아래 행이 항목이 되므로 뺀다.
  const kept = entries.filter(e => e.text || (e.kind !== 'other' && !sectionEntries.has(e)));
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
    sources: parts.flatMap(p => p.sources ?? []),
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
