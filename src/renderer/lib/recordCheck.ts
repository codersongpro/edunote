// 생기부 오류 점검 — 규칙 기반 점검(기기 안에서만 동작, 네트워크를 쓰지 않음).
// 근거: 2026학년도 학교생활기록부 기재요령(초·중·고), 기재 길라잡이, 현장점검 도움자료.
// 규칙은 "확실히 틀림(error) / 확인 필요(warning) / 참고(info)"로 나눠 교사가 판단하도록 돕는다.

import { SchoolLevel } from '../types';
import { findGuidelineViolations } from './guidelineCompliance';
import { ALLOWED_ENGLISH, AREA_KIND_LABELS, BANNED_LANGUAGE_TESTS, officialByteLimit } from './recordGuidelines';
import type { RecordAreaKind } from './recordGuidelines';
import { UNKNOWN_STUDENT } from './recordParse';
import type { RecordEntry } from './recordParse';
import { getByteLength } from './textLength';

export type IssueSeverity = 'error' | 'warning' | 'info';

export const ISSUE_CATEGORIES = [
  '누락', '기재 금지', '글자 수', '오타·맞춤법', '띄어쓰기·부호', '문체', '영문·특수문자',
  '자리표시', '학생 이름', '학생 간 중복', '반복 문장', '임원·날짜 표기', '영역 위치', '과장 표현', 'AI 검토',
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

export const SEVERITY_LABELS: Record<IssueSeverity, string> = { error: '고쳐야 함', warning: '확인 필요', info: '참고' };

export interface RecordCheckOptions {
  level: SchoolLevel;
  /** 학생 명부 이름(다른 학생 이름이 섞였는지 찾는 데만 쓴다) */
  rosterNames?: string[];
}

// ─── 사전 ───────────────────────────────────────────────────────

// [틀린 표기, 바른 표기]. 단어 일부로 쓰여도 틀린 경우만 넣는다.
const TYPO_PAIRS: Array<[RegExp, string]> = [
  [/몇일/g, '며칠'], [/금새/g, '금세'], [/일일히/g, '일일이'], [/틈틈히/g, '틈틈이'], [/깨끗히/g, '깨끗이'],
  [/곰곰히/g, '곰곰이'], [/꼼꼼이/g, '꼼꼼히'], [/솔직이/g, '솔직히'], [/익숙치/g, '익숙지'], [/역활/g, '역할'],
  [/희안/g, '희한'], [/됬/g, '됐'], [/되요/g, '돼요'], [/어떻해/g, '어떡해'], [/설겆이/g, '설거지'],
  [/오랫만/g, '오랜만'], [/왠만/g, '웬만'], [/웬지/g, '왠지'], [/로써의/g, '로서의'],
  [/바램/g, '바람'], [/뵈요/g, '봬요'], [/할려고/g, '하려고'], [/할려는/g, '하려는'], [/어의없/g, '어이없'],
  [/개거품/g, '게거품'], [/요컨데/g, '요컨대'],
  [/생각컨대/g, '생각건대'], [/설레임/g, '설렘'], [/눈쌀/g, '눈살'],
  [/알맞는/g, '알맞은'], [/걸맞는/g, '걸맞은'], [/들어나/g, '드러나'], [/들어냄/g, '드러냄'],
  [/있슴/g, '있음'], [/없슴/g, '없음'], [/했슴/g, '했음'], [/하므로써/g, '함으로써'], [/함므로/g, '하므로'],
  [/정답을 맞추/g, '정답을 맞히'], [/몇 일/g, '며칠'],
  [/왠일/g, '웬일'], [/내노라/g, '내로라'], [/일찌기/g, '일찍이'], [/번번히/g, '번번이'], [/간간히/g, '간간이'],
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
  [/할때(?=[^가-힣]|$|[는도마])/g, '할 때'], [/볼때(?=[^가-힣]|$|[는도마])/g, '볼 때'], [/할줄/g, '할 줄'],
  [/하는것(?=[이을은도])/g, '하는 것'], [/한것(?=[이을은도])/g, '한 것'], [/것같/g, '것 같'],
  [/할뿐(?=[만아])/g, '할 뿐'], [/뿐만아니라/g, '뿐만 아니라'], [/뿐 만 아니라/g, '뿐만 아니라'],
  // '명사 + 있다/없다'는 띄어 쓴다('재미있다', '관계없다'처럼 한 낱말인 것은 넣지 않음).
  [/자신있/g, '자신 있'], [/자신없/g, '자신 없'], [/관심있/g, '관심 있'], [/관심없/g, '관심 없'], [/흥미있/g, '흥미 있'],
  [/의미있/g, '의미 있'], [/가치있/g, '가치 있'], [/소질있/g, '소질 있'], [/책임감있/g, '책임감 있'], [/자부심있/g, '자부심 있'],
];

const PLACEHOLDER_RE = /0000\.00\.00\.?|○○|◯◯|△△|□□|(?<![A-Za-z])(?:OO|XX)(?![A-Za-z])|\*\*|\{\{[^}]*\}\}|\[(?:이름|학생|학생명|활동명|과목)\]|학생\s?\d+(?=[이가은는을의\s,.]|$)|홍길동/g;
const BULLET_RE = /[•◈▣]|(?:^|\n)\s*(?:[●○■□▶►▷◆◇★☆※]\s?|[-*·]\s|\d{1,2}[.)]\s|[①-⑳]|[가-하][.)]\s)/g;
// 꾸밈용 특수문자·이모지·화살표(기재요령: 특수문자 입력 지양)
const SYMBOL_RE = /[★☆♪♩♫♬♥♡❤✔✓☞☜→←↑↓↔⇒⇔⇨▶►▷◀▲▼△▽●◎◆◇■□※♣♠♧♤☀☁☂☺☻♀♂]|[\u{1F300}-\u{1FAFF}\u{2700}-\u{27BF}]/gu;
const HONORIFIC_RE = /[가-힣]*(?:니다|어요|아요|해요|세요|셨|하십니다)(?=[.!?]?(?:\s|$))/g;
const EXAGGERATION_RE = /최고의|최상의|최상위|탁월한|탁월함|뛰어난|완벽한|완벽히|천재적|독보적|압도적|월등|비범한|타의 추종|누구보다/g;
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

function checkEntry(entry: RecordEntry, level: SchoolLevel): RecordIssue[] {
  const out: RecordIssue[] = [];
  const text = entry.text;
  const kind = entry.kind;

  // 출결·수상·봉사·성적 표의 한 행: 빈 칸만 본다.
  if (entry.tableRow) {
    for (const b of entry.tableRow.blanks) out.push(issue(entry, 'error', '누락', `'${b}' 칸이 비어 있습니다. 빠진 값을 입력해 주세요.`));
    for (const n of entry.tableRow.notes) out.push(issue(entry, 'error', '누락', n));
    return out;
  }
  for (const b of entry.blankFields ?? []) out.push(issue(entry, 'warning', '누락', `'${b}' 칸이 비어 있습니다. 같은 표의 다른 행처럼 값을 입력했는지 확인해 주세요.`));

  if (!text.trim()) {
    if (kind === 'opinion') out.push(issue(entry, 'error', '누락', '행동특성 및 종합의견이 비어 있습니다. 모든 학생에게 입력해야 합니다.'));
    else if (kind !== 'other' && kind !== 'attendance' && entry.fromTable) out.push(issue(entry, 'warning', '누락', `${entry.area} 내용이 비어 있습니다. 참여하지 않았다면 사유를 적었는지 확인해 주세요(예: 장기결석으로 활동 내용이 없음.).`));
    return out;
  }

  // 기재 금지
  const seenTerms = new Set<string>();
  for (const v of findGuidelineViolations(text)) {
    if (seenTerms.has(v.term)) continue;
    seenTerms.add(v.term);
    const start = text.indexOf(v.term);
    out.push(issue(entry, 'error', '기재 금지', `기재요령상 입력할 수 없는 내용일 수 있습니다(${v.category}): ${v.term}`, start >= 0 ? { start, end: start + v.term.length } : undefined));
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
  if (!isClubNameOnly && kind !== 'other' && !/[.)」』"']\s*$/.test(text.trim()) && text.trim().length >= 20) {
    out.push(issue(entry, 'info', '띄어쓰기·부호', '마지막 문장이 마침표로 끝나지 않습니다.', { start: text.trimEnd().length - 1, end: text.trimEnd().length }));
  }

  // 문체: 명사형 종결(~함. ~임.)
  eachMatch(text, HONORIFIC_RE, m => out.push(issue(entry, 'warning', '문체', `높임말은 쓰지 않습니다. '~함', '~임'처럼 명사형으로 끝내 주세요: ${m[0]}`, { start: m.index, end: m.index + m[0].length })));
  // '~했다', '~채웠다', '~한다', '~있다', '~이다'처럼 평서형으로 끝난 문장
  eachMatch(text, /([가-힣])다(?=[.!?]?(?:\s|$))/g, m => {
    const jong = (m[1].charCodeAt(0) - 0xac00) % 28;
    if (![4, 18, 20].includes(jong) && m[1] !== '이') return; // ㄴ(한다·된다), ㅄ(없다), ㅆ(했다·있다)
    out.push(issue(entry, 'warning', '문체', `문장은 '~함', '~임'처럼 명사형으로 끝냅니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length }));
  });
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
    if (word.length === 1) return; // y=x 같은 수식 문자, 단위 기호
    if (/^\d/.test(text[m.index - 1] ?? '') || /\d/.test(text[m.index - 1] ?? '')) return; // 3cm, 10kg 같은 단위
    out.push(issue(entry, 'warning', '영문·특수문자', `영문은 원칙적으로 쓰지 않습니다(고유명사·일반화된 약어 제외): ${word}`, { start: m.index, end: m.index + word.length }));
  });
  eachMatch(text, SYMBOL_RE, m => {
    if (/(?:^|\n)\s*$/.test(text.slice(0, m.index))) return; // 줄 맨 앞 기호는 아래 글머리 기호 규칙이 알린다
    out.push(issue(entry, 'warning', '영문·특수문자', `특수문자는 쓰지 않습니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length, replacement: '' }));
  });
  eachMatch(text, /(?<=[가-힣)])~+(?=\s|$|[.,])/g, m => out.push(issue(entry, 'warning', '영문·특수문자', "문장 끝에 물결표(~)를 쓰지 않습니다. 마침표로 끝내 주세요.", { start: m.index, end: m.index + m[0].length, replacement: '.' })));
  eachMatch(text, BULLET_RE, m => {
    const lead = m[0].length - m[0].trimStart().length;
    out.push(issue(entry, 'info', '영문·특수문자', `글머리 기호·특수문자는 쓰지 않는 것이 좋습니다: ${m[0].trim()}`, { start: m.index + lead, end: m.index + m[0].length }));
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
    out.push(issue(entry, 'warning', '누락', '마지막 문장이 중간에 끊긴 것 같습니다. 뒷부분이 빠졌는지 확인해 주세요.', { start: Math.max(0, end - 8), end }));
  }
  eachMatch(text, /[^.\n]*(?:[가-힣](?<!사|최|보|참|광|신|원|재|경|창|금|공|선|숙|요|노|연|학|지)고|[가-힣]며|하여|하고)\.(?=\s|$)/g, m => {
    const end = m.index + m[0].length;
    out.push(issue(entry, 'warning', '누락', '문장이 연결 어미로 끝나 뒷말이 빠진 것 같습니다.', { start: Math.max(m.index, end - 6), end }));
  });
  if (!isExemptNote(text) && (kind === 'opinion' || kind === 'subject' || kind === 'individual') && text.replace(/\s/g, '').length < 15) {
    out.push(issue(entry, 'warning', '누락', `내용이 매우 짧습니다(${text.replace(/\s/g, '').length}자). 빠진 내용이 없는지 확인해 주세요.`));
  }
  // 오타: 같은 낱말이 연달아 나옴, 조사 겹침
  eachMatch(text, /(?<![가-힣])([가-힣]{2,})\s+\1(?![가-힣])/g, m => out.push(issue(entry, 'warning', '오타·맞춤법', `같은 낱말이 연달아 있습니다: ${m[0]}`, { start: m.index, end: m.index + m[0].length, replacement: m[1] })));
  eachMatch(text, /[가-힣](을을|를를|에서에서|으로으로|하고하고)/g, m => out.push(issue(entry, 'warning', '오타·맞춤법', `조사가 겹쳐 있습니다: ${m[0]}`, { start: m.index + 1, end: m.index + m[0].length, replacement: m[1].slice(0, m[1].length / 2) })));
  eachMatch(text, /,(?=[가-힣A-Za-z])/g, m => out.push(issue(entry, 'info', '띄어쓰기·부호', '쉼표 뒤에 빈칸이 없습니다.', { start: m.index, end: m.index + 1, replacement: ', ' })));

  // 반복 문장
  const seen = new Map<string, number>();
  for (const s of splitSentences(text)) {
    if (s.length < 10) continue;
    seen.set(s, (seen.get(s) ?? 0) + 1);
  }
  for (const [s, count] of seen) {
    if (count < 2) continue;
    const start = text.lastIndexOf(s);
    out.push(issue(entry, 'warning', '반복 문장', `같은 문장이 ${count}번 들어 있습니다.`, { start, end: start + s.length }));
  }

  // 과장 표현
  const exaggerations = text.match(EXAGGERATION_RE) ?? [];
  if (exaggerations.length >= 2) {
    out.push(issue(entry, 'info', '과장 표현', `평가 표현이 많습니다(${[...new Set(exaggerations)].join(', ')}). 관찰한 행동과 변화로 바꿔 쓰면 더 믿을 만합니다.`));
  }
  return out;
}

// ─── 여러 항목을 함께 보는 규칙 ───────────────────────────────────

// 학생 이름에서 성을 뺀 이름(두 글자 성은 4글자 이름일 때만 뺀다)
const givenName = (name: string) => (name.length === 4 ? name.slice(2) : name.slice(1));

function checkNames(entries: RecordEntry[], rosterNames: string[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  // 성을 뺀 이름으로 부르는 말("도윤이는", "태윤은")
  for (const entry of entries) {
    if (entry.tableRow || !/^[가-힣]{3,4}$/.test(entry.student)) continue;
    const given = givenName(entry.student);
    eachMatch(entry.text, new RegExp(`(?<![가-힣])${given}이?(?:는|은|가|의|를|을|와|과|도|에게|랑|처럼)(?=[\\s,.]|$)`, 'g'), m => {
      out.push(issue(entry, 'warning', '학생 이름', `학생을 이름으로 부르는 말(${m[0]})이 들어 있습니다. 특기사항에는 학생 이름을 쓰지 않습니다.`, { start: m.index, end: m.index + m[0].length }));
    });
  }
  const names = new Set([...entries.map(e => e.student), ...rosterNames].filter(n => n !== UNKNOWN_STUDENT && /^[가-힣]{3,4}$/.test(n)));
  for (const entry of entries) {
    if (entry.tableRow) continue;
    for (const name of names) {
      eachMatch(entry.text, new RegExp(`${name}(?![가-힣]{2})`, 'g'), m => {
        const own = name === entry.student;
        out.push(own
          ? issue(entry, 'warning', '학생 이름', '학생 본인의 이름이 들어 있습니다. 특기사항에는 학생 이름을 쓰지 않습니다.', { start: m.index, end: m.index + name.length })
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
    if (e.student === UNKNOWN_STUDENT || e.tableRow || e.text.replace(/\s/g, '').length < 30 || isExemptNote(e.text)) continue;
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
    const compact = group.map(e => e.text.replace(/\s/g, ''));
    const sets = group.map(e => bigrams(e.text));
    const tooMany = group.length > 400; // 너무 많으면 완전히 같은 글만 찾는다
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (group[i].student === group[j].student) continue;
        const same = compact[i] === compact[j];
        let score = same ? 1 : 0;
        if (!same && !tooMany) {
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
    const students = new Set(list.map(e => e.student));
    if (students.size < 3) continue;
    for (const e of list) {
      const start = e.text.indexOf(s);
      out.push(issue(e, 'info', '학생 간 중복', `이 문장이 ${students.size}명의 기록에 똑같이 들어 있습니다.`, { start, end: start + s.length }));
    }
  }
  return out;
}

// 표가 아닌 글에서는 빈 칸을 알 수 없으므로, 다른 학생 대부분에게 있는 영역이 없는 학생을 찾는다.
function checkMissingAreas(entries: RecordEntry[]): RecordIssue[] {
  const out: RecordIssue[] = [];
  const byStudent = new Map<string, RecordEntry[]>();
  for (const e of entries) if (e.student !== UNKNOWN_STUDENT) byStudent.set(e.student, [...(byStudent.get(e.student) ?? []), e]);
  if (byStudent.size < 3) return out;
  const areaCount = new Map<string, { label: string; kind: RecordAreaKind; count: number }>();
  for (const list of byStudent.values()) {
    for (const key of new Set(list.filter(e => e.kind !== 'other').map(e => normalizeArea(e.area)))) {
      const sample = list.find(e => normalizeArea(e.area) === key)!;
      const prev = areaCount.get(key);
      areaCount.set(key, { label: sample.area, kind: sample.kind, count: (prev?.count ?? 0) + 1 });
    }
  }
  const common = [...areaCount.entries()].filter(([, v]) => v.count >= byStudent.size * 0.6 && v.count < byStudent.size);
  for (const list of byStudent.values()) {
    const keys = new Set(list.map(e => normalizeArea(e.area)));
    for (const [key, v] of common) {
      if (keys.has(key)) continue;
      out.push(issue(list[0], v.kind === 'opinion' ? 'error' : 'warning', '누락', `다른 학생 대부분에게 있는 '${v.label}' 영역이 이 학생에게는 없습니다.`));
    }
  }
  return out;
}

// 동아리 특기사항을 "(동아리명)(17시간) …"처럼 시간과 함께 적는 양식이면, 시간이 빠진 동아리를 찾는다.
const CLUB_WITH_HOURS = /^\s*\([^()]{1,30}\)\s*\(\s*\d{1,3}\s*시간\s*\)/;
const CLUB_NAME_ONLY = /^\s*\(([^()]{1,30})\)(?!\s*\(\s*\d{1,3}\s*시간)/;
function checkClubHours(entries: RecordEntry[]): RecordIssue[] {
  const clubs = entries.filter(e => e.kind === 'club' && !e.tableRow);
  if (!clubs.some(e => CLUB_WITH_HOURS.test(e.text))) return [];
  return clubs.filter(e => CLUB_NAME_ONLY.test(e.text) && !(e.blankFields ?? []).includes('시간')).map(e => {
    const m = e.text.match(CLUB_NAME_ONLY)!;
    const start = e.text.indexOf('(');
    return issue(e, 'warning', '누락', `동아리 이수 시간이 빠졌습니다. 다른 동아리처럼 '(${m[1]})(17시간)' 형식으로 적었는지 확인해 주세요.`, { start, end: start + m[1].length + 2 });
  });
}

function groupBySource(entries: RecordEntry[]): Map<string, RecordEntry[]> {
  const groups = new Map<string, RecordEntry[]>();
  for (const e of entries) {
    const key = e.sourceId ?? '';
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return groups;
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

export function checkRecords(entries: RecordEntry[], options: RecordCheckOptions): RecordIssue[] {
  const issues = [
    ...entries.flatMap(e => checkEntry(e, options.level)),
    ...checkNames(entries, options.rosterNames ?? []),
    ...checkClubHours(entries),
    ...checkDuplicates(entries),
    // 빠진 영역은 한 파일(학급 종합일람표 등) 안의 학생끼리만 견준다. 학생마다 따로 올린 생기부는 학년·학교급이 달라 견줄 수 없다.
    ...[...groupBySource(entries).values()].flatMap(group => (group.some(e => !e.fromTable) ? checkMissingAreas(group) : [])),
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
  const usable = fixes
    .filter(f => f.replacement !== undefined && f.start !== undefined && f.end !== undefined)
    .sort((a, b) => b.start! - a.start!);
  let out = text;
  let lastStart = Infinity;
  for (const f of usable) {
    if (f.end! > lastStart) continue; // 겹치는 고침은 건너뜀
    out = out.slice(0, f.start) + f.replacement + out.slice(f.end);
    lastStart = f.start!;
  }
  return out;
}

export const AREA_LABEL = (kind: RecordAreaKind) => AREA_KIND_LABELS[kind];
