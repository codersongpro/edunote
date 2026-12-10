// 생기부 오류 점검 — 규칙 기반 점검(기기 안에서만 동작, 네트워크를 쓰지 않음).
// 근거: 2026학년도 학교생활기록부 기재요령(초·중·고), 기재 길라잡이, 현장점검 도움자료.
// 규칙은 "확실히 틀림(error) / 확인 필요(warning) / 참고(info)"로 나눠 교사가 판단하도록 돕는다.

import { SchoolLevel } from '../types';
import { findGuidelineViolations } from './guidelineCompliance';
import { ALLOWED_ENGLISH, AREA_KIND_LABELS, BANNED_LANGUAGE_TESTS, officialByteLimit } from './recordGuidelines';
import type { RecordAreaKind } from './recordGuidelines';
import { givenNameInRecord, recordStudentKey, UNKNOWN_STUDENT } from './recordParse';
import type { RecordEntry } from './recordParse';
import { isPdfWrapOnlyCorrection } from './recordSource';
import { getByteLength } from './textLength';

export type IssueSeverity = 'error' | 'warning' | 'info';

export const ISSUE_CATEGORIES = [
  '누락', '기재 금지', '글자 수', '오타·맞춤법', '띄어쓰기·부호', '문체', '영문·특수문자',
  '자리표시', '학생 이름', '학생 간 중복', '반복 문장', '임원·날짜 표기', '영역 위치', '과장 표현', '학적·출결', '교육과정', '표현 적절성', 'AI 검토',
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export interface RecordIssue {
  id: string;
  entryId: string;
  severity: IssueSeverity;
  category: IssueCategory;
  message: string;
  /** entry.text 안의 위치(강조 표시용) */
  start?: number;
  end?: number;
  /** 바로 바꿀 수 있는 고침 제안 */
  replacement?: string;
  /** AI 정밀 점검이 찾은 문제 */
  fromAi?: boolean;
}

// 화면과 내보내기에서 같은 우선순위와 라벨을 쓴다. 원래 판정 강도는 규칙의 근거 표시용으로 유지한다.
export function isPriorityRecordIssue(issue: RecordIssue): boolean {
  return (issue.category === '누락' && issue.severity !== 'info') || issue.category === '오타·맞춤법'
    || (issue.category === '띄어쓰기·부호' && issue.replacement !== undefined);
}

export const RECORD_ISSUE_LABELS = { priority: '누락·오탈자', review: '확인 필요' } as const;
export type RecordIssueGroup = keyof typeof RECORD_ISSUE_LABELS;

export function recordIssueGroup(issue: RecordIssue): RecordIssueGroup {
  return isPriorityRecordIssue(issue) ? 'priority' : 'review';
}

export function recordIssueKey(issue: RecordIssue): string {
  return JSON.stringify([issue.entryId, issue.fromAi ?? false, issue.category, issue.message, issue.start, issue.end, issue.replacement]);
}

export interface RecordCheckOptions {
  level: SchoolLevel;
  /** 학생 명부 이름(다른 학생 이름이 섞였는지 찾는 데만 쓴다) */
  rosterNames?: string[];
}

// ─── 사전 ───────────────────────────────────────────────────────

// [틀린 표기, 바른 표기]. 단어 일부로 쓰여도 틀린 경우만 넣는다.
const TYPO_PAIRS: Array<[RegExp, string]> = [
  [/햇음(?=[^가-힣]|$)/g, '했음'], [/었슴(?=[^가-힣]|$)/g, '었음'], [/았슴(?=[^가-힣]|$)/g, '았음'],
  [/귀울이/g, '기울이'], [/귀울여/g, '기울여'],
  [/몇일/g, '며칠'], [/(?<![가-힣])금새(?=\s+[가-힣])/g, '금세'], [/일일히/g, '일일이'], [/틈틈히/g, '틈틈이'], [/깨끗히/g, '깨끗이'],
  [/곰곰히/g, '곰곰이'], [/꼼꼼이/g, '꼼꼼히'], [/솔직이/g, '솔직히'], [/익숙치/g, '익숙지'], [/역활/g, '역할'],
  [/희안/g, '희한'], [/됬/g, '됐'], [/되요/g, '돼요'], [/어떻해/g, '어떡해'], [/설겆이/g, '설거지'],
  [/오랫만/g, '오랜만'], [/왠만/g, '웬만'], [/웬지/g, '왠지'],
  [/뵈요/g, '봬요'], [/할려고/g, '하려고'], [/할려는/g, '하려는'], [/어의없/g, '어이없'],
  [/개거품/g, '게거품'], [/요컨데/g, '요컨대'],
  [/생각컨대/g, '생각건대'], [/설레임/g, '설렘'], [/눈쌀/g, '눈살'],
  [/알맞는/g, '알맞은'], [/걸맞는/g, '걸맞은'],
  [/있슴/g, '있음'], [/없슴/g, '없음'], [/했슴/g, '했음'], [/하므로써/g, '함으로써'], [/함므로/g, '하므로'],
  [/정답을 맞추/g, '정답을 맞히'], [/몇 일/g, '며칠'],
  [/왠일/g, '웬일'], [/내노라/g, '내로라'], [/일찌기/g, '일찍이'], [/번번히/g, '번번이'],
  [/꾸준이/g, '꾸준히'], [/조용이/g, '조용히'], [/가벼히/g, '가벼이'], [/생각치/g, '생각지'], [/넉넉치/g, '넉넉지'],
  [/섭섭치/g, '섭섭지'], [/거칠은/g, '거친'], [/날으는/g, '나는'], [/녹슬은/g, '녹슨'], [/돼어/g, '되어'],
  [/되서(?=[\s.,]|$)/g, '돼서'], [/않하/g, '안 하'], [/않되/g, '안 되'], [/희노애락/g, '희로애락'], [/절대절명/g, '절체절명'],
  [/성취률/g, '성취율'], [/참여률/g, '참여율'], [/비률/g, '비율'], [/실패률/g, '실패율'], [/출석율/g, '출석률'],
  [/합격율/g, '합격률'], [/정답율/g, '정답률'], [/어떡게/g, '어떻게'], [/할께/g, '할게'], [/그러므로써/g, '그럼으로써'],
  [/어줍잖/g, '어쭙잖'], [/삼가하/g, '삼가'], [/우뢰/g, '우레'], [/풍지박산/g, '풍비박산'],
  [/쓰여진/g, '쓰인'], [/잊혀진/g, '잊힌'], [/보여진/g, '보인'], [/되어진/g, '된'],
];

// 의존 명사·보조 용언 띄어쓰기. 자주 틀리고 오탐이 적은 것만 둔다.
const SPACING_PAIRS: Array<[RegExp, string]> = [
  [/있었을때(?=[^가-힣]|$)/g, '있었을 때'], [/경청 함(?=[^가-힣]|$)/g, '경청함'],
  [/할때(?=[^가-힣]|$|[는도마])/g, '할 때'], [/볼때(?=[^가-힣]|$|[는도마])/g, '볼 때'], [/할줄/g, '할 줄'],
  [/자신있게/g, '자신 있게'], [/하는것(?=[이을은도])/g, '하는 것'], [/한것(?=[이을은도])/g, '한 것'], [/것같/g, '것 같'],
  [/할뿐(?=[만아])/g, '할 뿐'], [/뿐만아니라/g, '뿐만 아니라'], [/뿐 만 아니라/g, '뿐만 아니라'],
];

const PLACEHOLDER_RE = /0000\.00\.00\.?|○○|◯◯|△△|□□|(?<![A-Za-z])(?:OO|XX)(?![A-Za-z])|\*\*|\{\{[^}]*\}\}|\[(?:이름|학생|학생명|활동명|과목)\]|학생\s?\d+(?=[이가은는을의\s,.]|$)|홍길동/g;
const BULLET_RE = /[•●◎■▶►▷◆◇★☆※⇒♥♡◈▣]|(?:^|\n)\s*(?:[-*·]\s|\d{1,2}[.)]\s|[①-⑳]|[가-하][.)]\s)/g;
const HONORIFIC_RE = /[가-힣]*(?:니다|어요|아요|해요|세요|셨|하십니다)(?=[.!?]?(?:\s|$))/g;
const PLAIN_END_RE = /[가-힣](?:한다|했다|이다|였다|있다|없다|된다|됐다|었다|았다|겠다|는다|운다|준다)(?=[.!?]?(?:\s|$))/g;
const EXAGGERATION_RE = /최고의|최상의|최상위|탁월한|탁월함|뛰어난|완벽한|완벽히|완벽하게|천재(?:적|이며|임)|독보적|압도적|월등|비범한|타의 추종|누구보다/g;
const ROLE_RE = /(?:학급|전교|학년|학생\s?자치회|학생회|어린이회|전교\s?어린이회)\s?(?:[가-힣]{0,6}\s)?(?:부?회장|부?반장|임원|대의원|부장|차장)/g;
const TERM_RE = /\(\d{4}\.\d{2}\.\d{2}\.\s?[-~]\s?\d{4}\.\d{2}\.\d{2}\.\)/;
const OFFICER_FORMAT_HINT = '예: 1학기 학급 부회장(2026.03.01.-2026.08.18.)';

// ─── 도우미 ─────────────────────────────────────────────────────

let issueSeq = 0;
function issue(entry: RecordEntry, severity: IssueSeverity, category: IssueCategory, message: string, span?: { start: number; end: number; replacement?: string }): RecordIssue {
  return { id: `iss-${++issueSeq}`, entryId: entry.id, severity, category, message, ...span };
}

function eachMatch(text: string, re: RegExp, fn: (m: RegExpExecArray) => void): void {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = r.exec(text))) {
    fn(m);
    if (m[0].length === 0) r.lastIndex++;
  }
}

const normalizeArea = (area: string) => area.replace(/[\s·･・]/g, '');
const isExemptNote = (text: string) => /장기\s?결석으로\s?활동\s?내용이\s?없음|해당\s?사항\s?없음|미참여/.test(text);

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
}

function bigrams(text: string): Set<string> {
  const t = text.replace(/\s+/g, '');
  const set = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}

/** 두 글의 글자 2개 단위 겹침 정도(0~1). */
export function similarity(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let common = 0;
  for (const x of A) if (B.has(x)) common++;
  return (2 * common) / (A.size + B.size);
}

// ─── 항목 하나를 보는 규칙 ────────────────────────────────────────

const ENROLLMENT_DATE = /\d{4}(?:\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일|\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}\.?)/g;

function calendarDate(text: string): Date | null {
  const [year, month, day] = text.match(/\d+/g)!.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

function checkStructuredEntry(entry: RecordEntry): RecordIssue[] {
  const out: RecordIssue[] = [];
  const text = entry.text;
  if (entry.structured === 'enrollment') {
    let valid = false;
    eachMatch(text, ENROLLMENT_DATE, m => {
      valid = true;
      if (!calendarDate(m[0])) {
        out.push(issue(entry, 'error', '학적·출결', `달력에 없는 날짜입니다: ${m[0]}. 학적 원자료를 확인해 주세요.`,
          { start: m.index, end: m.index + m[0].length }));
      } else if (!m[0].includes('년') && new Set(m[0].match(/[./-]/g)).size > 1) {
        out.push(issue(entry, 'warning', '학적·출결', '날짜 구분 기호가 서로 다릅니다. 학적 원자료의 날짜 표기를 확인해 주세요.',
          { start: m.index, end: m.index + m[0].length }));
      }
    });
    if (!valid && /입학|전입|전출|졸업/.test(text)) out.push(issue(entry, 'warning', '학적·출결', '학적 변동 날짜를 찾지 못했습니다. 원자료의 날짜와 표기 형식을 확인해 주세요.'));
    return out;
  }

  const numbers = [...text.matchAll(/[-−]?\d+|[-–—.]/g)].map(m => ({
    value: /^[-–—.]$/.test(m[0]) ? null : Number(m[0].replace('−', '-')),
    start: m.index, end: m.index + m[0].length,
  }));
  if (!numbers.length) return out;
  const [days, ...counts] = numbers;
  for (const n of numbers) {
    if (n.value !== null && n.value < 0) {
      out.push(issue(entry, 'error', '학적·출결', '출결 횟수나 일수는 음수일 수 없습니다. 출결 원자료를 확인해 주세요.', n));
    }
  }
  const absences = counts.slice(0, 3);
  if (days.value !== null && days.value >= 0 && absences.length === 3 && absences.every(n => n.value !== null && n.value >= 0)) {
    const total = absences.reduce((sum, n) => sum + (n.value ?? 0), 0);
    if (total > days.value) {
      out.push(issue(entry, 'error', '학적·출결', `결석일수 합계(${total}일)가 수업일수(${days.value}일)를 초과합니다.`,
        { start: days.start, end: absences[2].end }));
    }
  }
  return out;
}

function checkEntry(entry: RecordEntry, level: SchoolLevel): RecordIssue[] {
  const out: RecordIssue[] = [];
  const text = entry.text;
  const kind = entry.kind;

  if (entry.structured === 'registerSchoolDays') return out;
  if (entry.structured) return checkStructuredEntry(entry);
  if (kind === 'attendance' && /^[-−–—\d\s]+$/.test(text)) return [];
  if (!text.trim()) {
    if (kind === 'opinion') out.push(issue(entry, entry.grade ? 'warning' : 'error', '누락', '행동특성 및 종합의견이 비어 있습니다. 작성 시점과 학적 상태를 확인해 주세요.'));
    else if (kind !== 'other' && kind !== 'attendance' && entry.fromTable) out.push(issue(entry, 'warning', '누락', `${entry.area} 내용이 비어 있습니다. 참여하지 않았다면 사유를 적었는지 확인해 주세요(예: 장기결석으로 활동 내용이 없음.).`));
    return out;
  }

  // 기재 금지
  const byCategory = new Map<string, { category: string; start: number; end: number }>();
  for (const violation of findGuidelineViolations(text)) {
    const start = text.indexOf(violation.term);
    if (start < 0) continue;
    const end = start + violation.term.length;
    const sentenceStart = Math.max(text.lastIndexOf('.', start - 1), text.lastIndexOf('\n', start - 1));
    const key = `${violation.category}:${sentenceStart}`;
    const prior = byCategory.get(key);
    if (!prior || end - start > prior.end - prior.start) byCategory.set(key, { category: violation.category, start, end });
  }
  for (const { category, ...span } of byCategory.values()) {
    out.push(issue(entry, 'error', '기재 금지', `기재요령상 입력할 수 없는 내용일 수 있습니다(${category}): ${text.slice(span.start, span.end)}`, span));
  }
  eachMatch(text, /(?:학원|과외)(?:에서|를\s*받|에\s*다니|을\s*다니)[^.\n]{0,45}|(?:선행\s*학습)(?:한|으로|을\s*통해)[^.\n]{0,25}/g, m => {
    if (out.some(i => i.category === '기재 금지' && (i.end ?? 0) > m.index && (i.start ?? 0) < m.index + m[0].length)) return;
    out.push(issue(entry, 'warning', '기재 금지', '사교육 또는 선행학습 성과를 기록한 표현인지 확인해 주세요.', { start: m.index, end: m.index + m[0].length }));
  });
  if (entry.register) {
    eachMatch(text, /다니고\s*있는\s*태권도\s*장/g, m => {
      out.push(issue(entry, 'warning', '기재 금지', '사교육 기관에서 배운 내용을 기록한 표현인지 확인해 주세요.', { start: m.index, end: m.index + m[0].length }));
    });
    const namedReferences = [
      ['기업명', /(?:네이버|카카오|삼성전자)\s*본사\s*(?:견학|방문)/g],
      ['방송 프로그램명', /도전\s*골\s*든\s*벨/g],
      ['교재명', /EBS\s*수능특강/g],
    ] as const;
    for (const [label, pattern] of namedReferences) {
      eachMatch(text, pattern, m => out.push(issue(entry, 'warning', '표현 적절성',
        `${label}이 포함된 표현입니다. 기재 기준과 맥락을 확인해 주세요.`, { start: m.index, end: m.index + m[0].length })));
    }
    eachMatch(text, /→|(?<=[가-힣])~(?=\s|$)/g, m => {
      out.push(issue(entry, 'info', '영문·특수문자', `특수기호 ${m[0]}의 사용이 적절한지 확인해 주세요.`, { start: m.index, end: m.index + m[0].length }));
    });
  }
  if (!/봉사활동\s*(?:실적|시간|장소|주관기관)/.test(entry.area)) {
    eachMatch(text, /(?:[가-힣]{2,12}\s*(?:연구소|협회|재단)|(?:강사\s*[:：]\s*|[가-힣]{2,4}\s*강사(?:의|가)))[^.\n]{0,12}/g, m => {
      if (/교육부|교육청|교육지원청|국립특수교육원|국립국제교육원|국사편찬위원회/.test(m[0])) return;
      out.push(issue(entry, 'warning', '기재 금지', '특정 기관·강사명인지 확인해 주세요. 교육관련기관 등 기재 예외가 적용될 수 있습니다.', { start: m.index, end: m.index + m[0].length }));
    });
  }
  if (level === SchoolLevel.ELEMENTARY && kind === 'subject' && /^수학(?:\s|$)/.test(entry.area)) {
    eachMatch(text, /(?:적분|미분)(?:하여|해|을|를|법|으로)/g, m => {
      out.push(issue(entry, 'warning', '교육과정', '초등 수학 성취기준과 다른 개념이 언급됩니다. 실제 탐구 활동과 교사의 관찰 근거를 확인해 주세요.', { start: m.index, end: m.index + m[0].length }));
    });
  }
  if (kind === 'opinion') {
    eachMatch(text, /나쁜\s*(?:아이|학생|사람)|문제\s*아동|구제\s*불능|게으른\s*(?:아이|학생)/g, m => {
      out.push(issue(entry, 'warning', '표현 적절성', '학생을 낙인찍는 표현인지 확인하고 관찰한 행동을 구체적으로 적어 주세요.', { start: m.index, end: m.index + m[0].length }));
    });
  }
  if (level === SchoolLevel.ELEMENTARY && kind === 'club' && /스포츠\s?클럽/.test(text) && text.replace(/\s/g, '').length > 40) {
    out.push(issue(entry, 'warning', '기재 금지', '초등학교 학교스포츠클럽은 특기사항을 입력하지 않고 클럽명만 적습니다. 예: 통키반(피구반): 방과후학교스포츠클럽'));
  }

  // 글자 수
  const limit = officialByteLimit(level, kind);
  const bytes = getByteLength(text);
  if (limit && bytes > limit) {
    out.push(issue(entry, 'error', '글자 수', `나이스 입력 한도를 넘습니다: ${bytes.toLocaleString()}바이트 / ${limit.toLocaleString()}바이트(약 ${Math.round(limit / 3)}자)`));
  }
  eachMatch(text, /\(([^():]{1,20}):\s?자율동아리\)\s?([^\n]*)/g, m => {
    const intro = m[2].trim();
    if (intro.length > 30) out.push(issue(entry, 'warning', '글자 수', `자율동아리 소개는 30자 이내로 적습니다(현재 ${intro.length}자).`, { start: m.index, end: m.index + m[0].length }));
  });

  // 자리표시·남은 표시
  eachMatch(text, PLACEHOLDER_RE, m => out.push(issue(entry, 'error', '자리표시', `채워 넣지 않은 자리표시가 남아 있습니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length })));

  // 오타·띄어쓰기
  for (const [re, right] of TYPO_PAIRS) eachMatch(text, re, m => out.push(issue(entry, 'warning', '오타·맞춤법', `'${m[0]}' → '${right}'`, { start: m.index, end: m.index + m[0].length, replacement: right })));
  for (const [re, right] of SPACING_PAIRS) eachMatch(text, re, m => out.push(issue(entry, 'info', '띄어쓰기·부호', `'${m[0]}' → '${right}'`, { start: m.index, end: m.index + m[0].length, replacement: right })));
  eachMatch(text, /([할될볼알갈줄올칠쓸받])\s?수\s?(있|없)/g, m => {
    const right = `${m[1]} 수 ${m[2]}`;
    if (m[0] !== right) out.push(issue(entry, 'info', '띄어쓰기·부호', `'${m[0]}' → '${right}'`, { start: m.index, end: m.index + m[0].length, replacement: right }));
  });
  eachMatch(text, / {2,}/g, m => out.push(issue(entry, 'info', '띄어쓰기·부호', '빈칸이 두 번 이상 들어가 있습니다.', { start: m.index, end: m.index + m[0].length, replacement: ' ' })));
  eachMatch(text, / +(?=[.,])/g, m => out.push(issue(entry, 'info', '띄어쓰기·부호', '문장 부호 앞에 빈칸이 있습니다.', { start: m.index, end: m.index + m[0].length, replacement: '' })));
  eachMatch(text, /([.,])\1+|\.,|,\./g, m => out.push(issue(entry, 'warning', '띄어쓰기·부호', `문장 부호가 겹쳐 있습니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length, replacement: m[0][m[0].length - 1] })));
  eachMatch(text, /\.(?=[가-힣])/g, m => {
    // "2026.03.01." 같은 날짜와 "1.5" 같은 수는 제외
    if (/\d/.test(text[m.index - 1] ?? '')) return;
    out.push(issue(entry, 'info', '띄어쓰기·부호', '마침표 뒤에 빈칸이 없습니다.', { start: m.index, end: m.index + 1, replacement: '. ' }));
  });
  const open = (text.match(/[(（]/g) ?? []).length;
  const close = (text.match(/[)）]/g) ?? []).length;
  if (open !== close) out.push(issue(entry, 'warning', '띄어쓰기·부호', `여는 괄호(${open}개)와 닫는 괄호(${close}개)의 수가 다릅니다.`));
  const isClubNameOnly = level === SchoolLevel.ELEMENTARY && kind === 'club' && /:\s?(?:방과후학교스포츠클럽|자율동아리)/.test(text) && text.length < 60;
  if (!isClubNameOnly && kind !== 'other' && kind !== 'attendance' && /[가-힣]$/.test(text.trimEnd()) && text.trim().length >= 6) {
    out.push(issue(entry, 'info', '띄어쓰기·부호', '마지막 문장이 마침표로 끝나지 않습니다.', { start: text.trimEnd().length - 1, end: text.trimEnd().length }));
  }

  // 문체: 명사형 종결(~함. ~임.)
  eachMatch(text, HONORIFIC_RE, m => out.push(issue(entry, 'warning', '문체', `높임말은 쓰지 않습니다. '~함', '~임'처럼 명사형으로 끝내 주세요: ${m[0]}`, { start: m.index, end: m.index + m[0].length })));
  eachMatch(text, PLAIN_END_RE, m => out.push(issue(entry, 'info', '문체', `문장은 '~함', '~임'처럼 명사형으로 끝냅니다: ${m[0].slice(1)}`, { start: m.index + 1, end: m.index + m[0].length })));
  // '~해결.'처럼 명사로 끝나 서술어(~함)가 빠진 문장. 받침이 ㅁ·ㄻ인 명사형(함·임·음·이끎)과 '~다'는 제외한다.
  eachMatch(text, /([가-힣]{2,})\.(?=\s|$)/g, m => {
    const last = m[1].charCodeAt(m[1].length - 1) - 0xac00;
    const jong = last % 28;
    if (jong === 16 || jong === 10 || m[1].endsWith('다') || /^\d/.test(text[m.index - 1] ?? '')) return;
    const end = m.index + m[0].length - 1;
    out.push(issue(entry, 'info', '누락', `문장이 '${m[1]}'(으)로 끝나 서술어가 빠진 것 같습니다. '~함', '~임'처럼 끝맺었는지 확인해 주세요.`, { start: m.index, end }));
  });
  // 순위·입상 표현: 대회·행사 이름을 바꿔 써도 순위가 남아 있으면 기재 금지 대상일 수 있다.
  eachMatch(text, /\d{1,2}\s?(?:등|위)(?=[을를으로에이가\s,.]|$)|우승|준우승|입상|입선|장려상|최우수|은상|동상/g, m => {
    out.push(issue(entry, 'warning', '기재 금지', `순위·입상 표현이 있습니다(${m[0]}). 대회·행사 결과라면 기재할 수 없습니다.`, { start: m.index, end: m.index + m[0].length }));
  });

  // 영문·특수문자
  eachMatch(text, /[A-Za-z][A-Za-z0-9+#.&-]*/g, m => {
    const word = m[0].replace(/[.&-]+$/, '');
    const upper = word.toUpperCase();
    if (ALLOWED_ENGLISH.has(word) || ALLOWED_ENGLISH.has(upper) || BANNED_LANGUAGE_TESTS.includes(upper)) return;
    if (/^\d/.test(text[m.index - 1] ?? '') || /\d/.test(text[m.index - 1] ?? '')) return; // 3cm, 10kg 같은 단위
    out.push(issue(entry, 'warning', '영문·특수문자', `영문은 원칙적으로 쓰지 않습니다(고유명사·일반화된 약어 제외): ${word}`, { start: m.index, end: m.index + word.length }));
  });
  eachMatch(text, BULLET_RE, m => {
    const lead = m[0].length - m[0].trimStart().length;
    const ending = entry.register && /[♡♥]$/.test(m[0]) && m.index + m[0].length === text.length;
    const message = ending ? `문장 끝의 특수기호(${m[0]})와 마침표 누락을 확인해 주세요.`
      : `글머리 기호·특수문자는 쓰지 않는 것이 좋습니다: ${m[0].trim()}`;
    out.push(issue(entry, 'info', '영문·특수문자', message, { start: m.index + lead, end: m.index + m[0].length }));
  });

  // 임원 표기, 날짜 표기
  eachMatch(text, ROLE_RE, m => {
    const around = text.slice(m.index, m.index + m[0].length + 30);
    if (TERM_RE.test(around)) {
      if (/~/.test(around.match(TERM_RE)?.[0] ?? '')) out.push(issue(entry, 'info', '임원·날짜 표기', `재임 기간은 '-'로 잇습니다. ${OFFICER_FORMAT_HINT}`, { start: m.index, end: m.index + m[0].length }));
      return;
    }
    out.push(issue(entry, 'warning', '임원·날짜 표기', `임원 활동은 재임 기간을 함께 적습니다. ${OFFICER_FORMAT_HINT}`, { start: m.index, end: m.index + m[0].length }));
  });
  eachMatch(text, /(?<!\d)\d{4}\s?[-/]\s?\d{1,2}\s?[-/]\s?\d{1,2}(?!\d)|\d{4}년\s?\d{1,2}월\s?\d{1,2}일|(?<!\d)\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\.?(?!\d)/g, m => {
    if (/^\d{4}\.\d{2}\.\d{2}\.$/.test(m[0])) return;
    const [y, mo, d] = (m[0].match(/\d+/g) ?? []).map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return;
    const fixed = `${y}.${String(mo).padStart(2, '0')}.${String(d).padStart(2, '0')}.`;
    out.push(issue(entry, 'info', '임원·날짜 표기', `날짜는 나이스 방식으로 적습니다: ${fixed}`, { start: m.index, end: m.index + m[0].length, replacement: fixed }));
  });
  eachMatch(text, /정근|\d\s?년\s?개근/g, m => out.push(issue(entry, 'warning', '임원·날짜 표기', `'${m[0]}'은(는) 쓰지 않습니다. 해당 학년도 개근만 '개근'으로 적습니다.`, { start: m.index, end: m.index + m[0].length })));

  // 영역 위치
  if (kind !== 'subject' && kind !== 'individual' && kind !== 'other') {
    eachMatch(text, /영재(?:교육|학급|교육원|원)|발명(?:교육|교실|교육원)/g, m => out.push(issue(entry, 'warning', '영역 위치', '영재·발명교육 실적은 교과학습발달상황의 특기사항에 기관명 없이 적습니다.', { start: m.index, end: m.index + m[0].length })));
  }

  // 누락: 빈 괄호·따옴표 짝, 끊긴 문장, 지나치게 짧은 기록
  eachMatch(text, /\(\s*\)|\[\s*\]|「\s*」/g, m => out.push(issue(entry, 'warning', '누락', '괄호 안 내용이 비어 있습니다. 빠진 글자가 있는지 확인해 주세요.', { start: m.index, end: m.index + m[0].length })));
  const dq = (text.match(/["“”]/g) ?? []).length;
  if (dq % 2 === 1) out.push(issue(entry, 'warning', '띄어쓰기·부호', '큰따옴표의 짝이 맞지 않습니다.'));
  const lastSentence = text.trim().split(/(?<=[.!?])\s+/).pop() ?? '';
  if (!isClubNameOnly && kind !== 'other' && /(?:[가-힣](?:고|며|면서|하여|해서|하고|지만|는데|으며|에서|에게|으로|와|과|을|를|이|가|의|및))\s*$/.test(lastSentence.trim()) && lastSentence.trim().length >= 6) {
    const end = text.trimEnd().length;
    out.push(issue(entry, 'info', '누락', '마지막 문장이 중간에 끊긴 것 같습니다. 뒷부분이 빠졌는지 확인해 주세요.', { start: Math.max(0, end - 8), end }));
  }
  eachMatch(text, /[^.\n]*(?:[가-힣](?<!사|최|보|참|광|신|원|재|경|창|금|공|선|숙|요|노|연|학|지)고|[가-힣]며|하여|하고)\.(?=\s|$)/g, m => {
    const end = m.index + m[0].length;
    out.push(issue(entry, 'info', '누락', '문장이 연결 어미로 끝나 뒷말이 빠진 것 같습니다.', { start: Math.max(m.index, end - 6), end }));
  });
  // 오타: 같은 낱말이 연달아 나옴, 조사 겹침
  eachMatch(text, /(?<![가-힣])([가-힣]{2,})\s+\1(?![가-힣])/g, m => out.push(issue(entry, 'warning', '오타·맞춤법', `같은 낱말이 연달아 있습니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length, replacement: m[1] })));
  eachMatch(text, /[가-힣](을을|를를|에서에서|으로으로|하고하고)/g, m => out.push(issue(entry, 'warning', '오타·맞춤법', `조사가 겹쳐 있습니다: ${m[0]}`, { start: m.index + 1, end: m.index + m[0].length, replacement: m[1].slice(0, m[1].length / 2) })));
  eachMatch(text, /,(?=[가-힣A-Za-z])/g, m => out.push(issue(entry, 'info', '띄어쓰기·부호', '쉼표 뒤에 빈칸이 없습니다.', { start: m.index, end: m.index + 1, replacement: ', ' })));

  // 반복 문장
  const seen = new Map<string, number>();
  for (const s of splitSentences(text)) {
    if (s.length < 10) continue;
    const sentence = s.replace(/^\([^)]*\)\s*/, '');
    seen.set(sentence, (seen.get(sentence) ?? 0) + 1);
  }
  for (const [s, count] of seen) {
    if (count < 2) continue;
    const start = text.lastIndexOf(s);
    out.push(issue(entry, 'warning', '반복 문장', `같은 문장이 ${count}번 들어 있습니다.`, { start, end: start + s.length }));
  }

  // 과장 표현
  const exaggerations = text.match(EXAGGERATION_RE) ?? [];
  if (exaggerations.length >= 2) {
    out.push(issue(entry, 'warning', '과장 표현', `평가 표현이 많습니다(${[...new Set(exaggerations)].join(', ')}). 관찰한 행동과 변화로 바꿔 쓰면 더 믿을 만합니다.`));
  }
  return out;
}

// ─── 여러 항목을 함께 보는 규칙 ───────────────────────────────────

function checkNames(entries: RecordEntry[], rosterNames: string[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  const names = new Set([...entries.map(e => e.student), ...rosterNames].filter(n => n !== UNKNOWN_STUDENT && /^[가-힣]{3,4}$/.test(n)));
  for (const entry of entries) {
    if (entry.structured) continue;
    const givenName = entry.kind === 'opinion' || entry.register ? givenNameInRecord(entry.student) : null;
    if (givenName) eachMatch(entry.text, givenName, m => {
      out.push(issue(entry, 'info', '학생 이름', '학생 본인의 이름이 들어 있습니다. 관찰 내용만 적어도 뜻이 통하는지 확인해 주세요.', { start: m.index, end: m.index + m[0].length }));
    });
    for (const name of names) {
      eachMatch(entry.text, new RegExp(`${name}(?![가-힣]{2})`, 'g'), m => {
        const own = name === entry.student;
        out.push(own
          ? issue(entry, 'info', '학생 이름', '학생 본인의 이름이 들어 있습니다. 특기사항에는 이름을 쓰지 않아도 됩니다.', { start: m.index, end: m.index + name.length })
          : issue(entry, 'error', '학생 이름', `다른 학생의 이름(${name})이 들어 있습니다. 다른 학생 기록을 옮겨 붙였는지 확인해 주세요.`, { start: m.index, end: m.index + name.length }));
      });
    }
  }
  return out;
}

function checkDuplicates(entries: RecordEntry[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  const groups = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    if (e.student === UNKNOWN_STUDENT || e.text.replace(/\s/g, '').length < 30 || isExemptNote(e.text)) continue;
    const key = normalizeArea(e.area);
    const list = groups.get(key);
    if (list) list.push(e); else groups.set(key, [e]);
  }
  // 학생마다 비슷한 상대를 모아 알림 하나로 묶는다(같은 글을 여러 학생에게 붙여도 알림이 폭증하지 않게).
  const matches = new Map<string, Array<{ other: RecordEntry; score: number }>>();
  const addMatch = (self: RecordEntry, other: RecordEntry, score: number) => {
    const list = matches.get(self.id) ?? [];
    list.push({ other, score });
    matches.set(self.id, list);
  };
  for (const group of groups.values()) {
    const studentKeys = group.map(recordStudentKey);
    const compact = group.map(e => e.text.replace(/\s/g, ''));
    const sets = group.map(e => bigrams(e.text));
    const exactOnly = group.length > 400;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (studentKeys[i] === studentKeys[j]) continue;
        const same = compact[i] === compact[j];
        let score = same ? 1 : 0;
        if (!same && !exactOnly) {
          const [small, big] = sets[i].size <= sets[j].size ? [sets[i], sets[j]] : [sets[j], sets[i]];
          // 크기 차이만으로 0.85를 넘을 수 없으면 건너뛴다.
          if ((2 * small.size) / (small.size + big.size) < 0.85) continue;
          let common = 0;
          for (const x of small) if (big.has(x)) common++;
          score = (2 * common) / (small.size + big.size);
        }
        if (score < 0.85) continue;
        addMatch(group[i], group[j], score);
        addMatch(group[j], group[i], score);
      }
    }
  }
  const byId = new Map(entries.map(e => [e.id, e]));
  const who = (e: RecordEntry) => (e.number ? `${e.number}번` : '학생');
  for (const [id, list] of matches) {
    const self = byId.get(id)!;
    const same = list.filter(m => m.score === 1);
    const similar = list.filter(m => m.score < 1);
    const names = (ms: typeof list) => `${ms.slice(0, 5).map(m => who(m.other)).join(', ')}${ms.length > 5 ? ` 외 ${ms.length - 5}명` : ''}`;
    if (same.length) {
      out.push(issue(self, 'error', '학생 간 중복', `다른 학생 ${same.length}명(${names(same)})과 내용이 똑같습니다. 영역 전체가 학생 간 동일하면 정정 대상입니다.`));
    }
    if (similar.length) {
      const top = Math.round(Math.max(...similar.map(m => m.score)) * 100);
      out.push(issue(self, 'warning', '학생 간 중복', `다른 학생 ${similar.length}명(${names(similar)})과 내용이 비슷합니다(최대 ${top}%). 학생마다 관찰한 내용을 담았는지 확인해 주세요.`));
    }
  }
  // 영역 전체는 달라도 같은 문장을 3명 이상이 공유하면 알려 준다.
  const bySentence = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    if (e.student === UNKNOWN_STUDENT) continue;
    for (const s of new Set(splitSentences(e.text))) {
      if (s.replace(/\s/g, '').length < 25) continue;
      const list = bySentence.get(s);
      if (list) list.push(e); else bySentence.set(s, [e]);
    }
  }
  for (const [s, list] of bySentence) {
    const students = new Set(list.map(recordStudentKey));
    if (students.size < 3) continue;
    for (const e of list) {
      const start = e.text.indexOf(s);
      out.push(issue(e, 'info', '학생 간 중복', `이 문장이 ${students.size}명의 기록에 똑같이 들어 있습니다.`, { start, end: start + s.length }));
    }
  }
  return out;
}

// 표가 아닌 글에서는 빈 칸을 알 수 없으므로, 다른 학생 대부분에게 있는 영역이 없는 학생을 찾는다.
function checkMissingAreas(entries: RecordEntry[], registerLevel?: SchoolLevel): RecordIssue[] {
  const out: RecordIssue[] = [];
  const byStudent = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    if (e.student === UNKNOWN_STUDENT) continue;
    const key = recordStudentKey(e);
    byStudent.set(key, [...(byStudent.get(key) ?? []), e]);
  }
  if (byStudent.size < 3) return out;
  const areaCount = new Map<string, { label: string; kind: RecordAreaKind; count: number }>();
  for (const list of byStudent.values()) {
    for (const key of new Set(list.filter(e => e.kind !== 'other').map(e => normalizeArea(e.area)))) {
      const sample = list.find(e => normalizeArea(e.area) === key)!;
      const prev = areaCount.get(key);
      areaCount.set(key, { label: sample.area, kind: sample.kind, count: (prev?.count ?? 0) + 1 });
    }
  }
  const common = [...areaCount.entries()].filter(([, v]) => {
    const minimum = !registerLevel ? byStudent.size * 0.6
      : registerLevel === SchoolLevel.HIGH && v.kind === 'subject' ? byStudent.size - 1 : byStudent.size * 0.8;
    return v.count >= minimum && v.count < byStudent.size;
  });
  for (const list of byStudent.values()) {
    const keys = new Set(list.map(e => normalizeArea(e.area)));
    for (const [key, v] of common) {
      if (keys.has(key)) continue;
      const message = `다른 학생 대부분에게 있는 '${v.label}' 영역이 이 학생에게는 없습니다.`;
      const reference = registerLevel ? list.find(entry => entry.kind === v.kind || !entry.structured) ?? list[0] : list[0];
      out.push(issue(reference, v.kind === 'opinion' && !registerLevel ? 'error' : 'warning', '누락',
        registerLevel ? `${message} 이수 여부와 출력 범위를 확인해 주세요.` : message));
    }
  }
  return out;
}

function checkRegisterEntries(entries: RecordEntry[], level: SchoolLevel): RecordIssue[] {
  const out: RecordIssue[] = [];
  const days = entries.filter(e => e.structured === 'registerSchoolDays');
  const counts = new Map<string, number>();
  for (const e of days) {
    if (/^\d+$/.test(e.text)) counts.set(e.text, (counts.get(e.text) ?? 0) + 1);
  }
  const common = [...counts].find(([, count]) => count >= 3 && count >= days.length * 0.8)?.[0];
  for (const e of days) {
    if (!e.text) {
      out.push(issue(e, 'warning', '누락', '수업일수가 비어 있습니다. 출결 원자료를 확인해 주세요.'));
    } else if (common && /^\d+$/.test(e.text) && e.text !== common) {
      out.push(issue(e, 'warning', '학적·출결', `수업일수(${e.text}일)가 다른 학생 대부분(${common}일)과 다릅니다. 재학 기간과 출결 원자료를 확인해 주세요.`));
    }
  }
  const clubs = entries.filter(e => e.kind === 'club' && /^\([^()]{1,35}\)/.test(e.text));
  const hasTime = (entry: RecordEntry) => /^\([^()]+\)\s*\(\s*\d+\s*시간\s*\)/.test(entry.text);
  const withTime = clubs.filter(hasTime).length;
  if (withTime >= 3 && withTime >= clubs.length * 0.8) {
    for (const entry of clubs.filter(e => !hasTime(e))) {
      out.push(issue(entry, 'warning', '누락', '다른 학생의 동아리 기록에 있는 활동 시간이 빠져 있습니다. 활동 시간 표기 대상인지 확인해 주세요.'));
    }
  }
  return [...checkMissingAreas(entries, level), ...out];
}

function checkStructuredHistory(entries: RecordEntry[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  const previousDate = new Map<string, number>();
  const grades = new Map<string, RecordEntry[]>();
  for (const entry of entries) {
    const student = `${entry.number}:${entry.student}`;
    if (entry.structured === 'enrollment') {
      eachMatch(entry.text, ENROLLMENT_DATE, m => {
        const timestamp = calendarDate(m[0])?.getTime();
        if (timestamp === undefined) return;
        const previous = previousDate.get(student);
        if (previous !== undefined && timestamp < previous) {
          out.push(issue(entry, 'warning', '학적·출결', '학적 변동일이 앞선 기록보다 이릅니다. 원자료에서 날짜 순서를 확인해 주세요.',
            { start: m.index, end: m.index + m[0].length }));
        }
        previousDate.set(student, timestamp);
      });
    }
    if (entry.structured === 'attendance' && entry.grade) {
      const group = grades.get(student) ?? [];
      group.push(entry);
      grades.set(student, group);
    }
  }
  for (const group of grades.values()) {
    group.sort((a, b) => a.grade! - b.grade!);
    for (let index = 0; index < group.length; index++) {
      const entry = group[index];
      if (index < group.length - 1 && /^[-–—](?:\s|$)/.test(entry.text)) {
        out.push(issue(entry, 'warning', '학적·출결', '이전 학년 수업일수 칸에 숫자가 없습니다. 원자료와 학적 상태를 확인해 주세요.', { start: 0, end: 1 }));
      }
      const previous = group[index - 1];
      if (entry.schoolYear !== undefined && previous?.schoolYear !== undefined
        && entry.grade! - previous.grade! !== entry.schoolYear - previous.schoolYear) {
        out.push(issue(entry, 'warning', '학적·출결', '학년과 표기된 학년도의 증가 폭이 다릅니다. 유예·재취학 등 학적 이력을 확인해 주세요.'));
      }
    }
  }
  return out;
}

const ELEMENTARY_SUBJECTS_LOWER = ['국어', '수학', '바른 생활', '슬기로운 생활', '즐거운 생활'];
const ELEMENTARY_SUBJECTS_UPPER = ['국어', '수학', '사회', '도덕', '과학', '체육', '음악', '미술', '영어'];

function checkEarlierElementaryGrades(entries: RecordEntry[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  const byStudent = new Map<string, RecordEntry[]>();
  for (const entry of entries) {
    if (!entry.structured && !entry.grade && entry.kind !== 'subject') continue;
    const key = `${entry.number}:${entry.student}`;
    const group = byStudent.get(key) ?? [];
    group.push(entry);
    byStudent.set(key, group);
  }
  for (const group of byStudent.values()) {
    const attendance = group.filter(e => e.structured === 'attendance' && e.grade);
    const subjects = group.filter(e => e.kind === 'subject' && e.fromTable && e.grade);
    const currentGrade = Math.max(0, ...attendance.map(e => e.grade ?? 0));
    // 부분 출력이나 전입 자료는 전체 누락으로 단정하지 않는다.
    if (!currentGrade || attendance.length !== currentGrade || new Set(attendance.map(e => e.grade)).size !== currentGrade) continue;
    const subjectGrades = new Set(subjects.map(e => e.grade));
    if (subjectGrades.size < Math.max(2, currentGrade - 1)) continue;
    // 학년 칸을 읽지 못한 교과 내용을 전체 학년의 누락으로 세지 않는다.
    if (group.some(e => e.kind === 'subject' && e.fromTable && e.grade === undefined && e.text)) continue;
    for (let grade = 1; grade < currentGrade; grade++) {
      const records = group.filter(e => e.grade === grade);
      const actualSubjects = new Set(records.filter(e => e.kind === 'subject').map(e => normalizeArea(e.area.replace(/\s*\(\d학년\)$/, ''))));
      const expected = grade <= 2 ? ELEMENTARY_SUBJECTS_LOWER : grade <= 4 ? ELEMENTARY_SUBJECTS_UPPER : [...ELEMENTARY_SUBJECTS_UPPER, '실과'];
      const missing = expected.filter(subject => !actualSubjects.has(normalizeArea(subject)));
      const hasCreativeTable = group.some(e => e.fromTable && (e.kind === 'autonomy' || e.kind === 'club' || e.kind === 'career'));
      if (hasCreativeTable && !records.some(e => e.kind === 'autonomy' || e.kind === 'club' || e.kind === 'career' || e.kind === 'creative')) missing.push('창의적 체험활동');
      if (group.some(e => e.kind === 'opinion') && !records.some(e => e.kind === 'opinion')) missing.push('행동특성 및 종합의견');
      const reference = records.find(e => e.kind === 'subject') ?? records[0];
      if (reference && missing.length) out.push(issue(reference, 'warning', '누락',
        `${grade}학년 기록에서 ${missing.join(', ')}을(를) 찾지 못했습니다. 출력 범위, 교육과정과 학적 상태를 원자료에서 확인해 주세요.`));
    }
  }
  return out;
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

export function checkRecords(entries: RecordEntry[], options: RecordCheckOptions): RecordIssue[] {
  const issues = [
    ...entries.flatMap(e => checkEntry(e, options.level).filter(i => (
      i.replacement === undefined || i.start === undefined || i.end === undefined
      || !isPdfWrapOnlyCorrection(e, i.start, e.text.slice(i.start, i.end), i.replacement)
    ))),
    ...checkStructuredHistory(entries),
    ...checkNames(entries, options.rosterNames ?? []),
    ...checkDuplicates(entries.filter(e => !e.register)),
    ...(options.level === SchoolLevel.ELEMENTARY ? checkEarlierElementaryGrades(entries) : []),
    ...(entries.some(e => !e.fromTable) ? checkMissingAreas(entries) : []),
    ...checkRegisterEntries(entries.filter(e => e.register), options.level),
  ];
  const order = new Map(entries.map((e, i) => [e.id, i]));
  return issues.sort((a, b) => (order.get(a.entryId)! - order.get(b.entryId)!) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.start ?? 0) - (b.start ?? 0));
}

export function summarizeIssues(issues: RecordIssue[]): Record<IssueSeverity, number> {
  const sum: Record<IssueSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) sum[i.severity]++;
  return sum;
}

/** 고침 제안이 있는 문제를 한꺼번에 적용한다(뒤에서부터 바꿔 위치가 어긋나지 않게 함). */
export function applyIssueFixes(text: string, fixes: RecordIssue[]): string {
  return applyRecordEntryFixes({ text }, fixes).text;
}

export function applyRecordEntryFixes(
  entry: Pick<RecordEntry, 'text' | 'pdfWrapOffsets'>,
  fixes: RecordIssue[],
): Pick<RecordEntry, 'text' | 'pdfWrapOffsets'> {
  const usable = fixes
    .filter(f => f.replacement !== undefined && f.start !== undefined && f.end !== undefined)
    .sort((a, b) => b.start! - a.start!);
  let { text, pdfWrapOffsets } = entry;
  let lastStart = Infinity;
  for (const f of usable) {
    if (f.end! > lastStart) continue; // 겹치는 고침은 건너뜀
    const start = f.start!;
    const end = f.end!;
    const replacement = f.replacement!;
    const shift = replacement.length - (end - start);
    text = text.slice(0, start) + replacement + text.slice(end);
    pdfWrapOffsets = pdfWrapOffsets?.filter(offset => offset < start || offset >= end)
      .map(offset => (offset >= end ? offset + shift : offset));
    lastStart = f.start!;
  }
  return { text, pdfWrapOffsets };
}

export const AREA_LABEL = (kind: RecordAreaKind) => AREA_KIND_LABELS[kind];
