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
      const prev = entries[entries.length - 1];
      if (!area && prev && prev.student === student) { prev.text = [prev.text, text].filter(Boolean).join('\n'); continue; }
      entries.push({ id: nextId(), student, number, area: area || '본문', kind: classifyArea(area), text, fromTable: true });
    }
    return { entries, format: 'table', warnings };
  }

  // 가로형: 학생 1명이 1행. 글이 긴 열과 영역 이름으로 보이는 열만 점검한다.
  const recordCols = labels
    .map((label, col) => ({ label, col }))
    .filter(({ label, col }) => {
      if (col === nameCol || col === numberCol || !label || SKIP_HEADER.test(label.replace(/\s+/g, ''))) return false;
      if (classifyArea(label) !== 'other') return true;
      const lengths = body.map(row => cellText(row[col]).length).filter(n => n > 0);
      return lengths.length > 0 && lengths.reduce((a, b) => a + b, 0) / lengths.length >= 20;
    });
  if (recordCols.length === 0) {
    warnings.push('기록이 들어 있는 열을 찾지 못했습니다. 머리글에 영역 이름(예: 행동특성 및 종합의견, 국어)이 있는지 확인해 주세요.');
    return { entries, format: 'table', warnings };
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
  return { entries, format: 'table', warnings };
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
    // 영역 제목은 학생마다 되풀이되므로 반복 줄 걸러내기에서 뺀다.
    if ((counts.get(line) ?? 0) >= 3 && !matchAreaHeading(line)) continue;
    const studentMatch = STUDENT_LINE.map(re => line.match(re)).find(Boolean)
      ?? (roster.has(line) ? ['', '', line] as unknown as RegExpMatchArray : null);
    if (studentMatch && NAME_RE.test(studentMatch[2] ?? '') && classifyArea(studentMatch[2]) === 'other') {
      student = studentMatch[2];
      number = studentMatch[1] ?? '';
      current = null;
      foundStudent = true;
      continue;
    }
    const heading = matchAreaHeading(line);
    if (heading) {
      startEntry(heading.area);
      if (heading.rest) append(heading.rest);
      continue;
    }
    append(line);
  }

  // PDF는 칸 너비에서 줄이 끊기므로 문장 중간의 줄바꿈은 띄어쓰기로 잇는다.
  for (const entry of entries) {
    entry.text = entry.text.replace(/([^.\n])\n(?=\S)/g, '$1 ').trim();
  }
  const kept = entries.filter(e => e.text || e.kind !== 'other');
  const warnings: string[] = [];
  if (!foundStudent) warnings.push('학생 이름을 찾지 못해 모든 내용을 한 학생의 기록으로 보고 점검했습니다. 학생별로 나누려면 각 학생 기록 앞에 "1 홍길동"처럼 번호와 이름을 한 줄로 넣어 주세요.');
  if (!kept.some(e => e.kind !== 'other')) warnings.push('영역 이름(행동특성 및 종합의견, 국어, 자율·자치활동 등)을 찾지 못해 영역별 누락·글자수 점검은 건너뜁니다.');
  return { entries: kept, format: 'text', warnings };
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
