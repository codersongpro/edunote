import { givenNameInRecord } from './recordParse';
// 생기부 오류 점검 — AI 정밀 점검으로 보낼 내용을 만든다.
// 보내기 전에 화면에서 똑같은 내용을 미리 보여 주므로, 여기서 만든 글이 곧 외부로 나가는 전부다.
// - 생기부 기록 영역(행발·세특·창체 등)의 본문만 보낸다. 영역을 알 수 없는 글, 인적사항, 머리말·꼬리말은 보내지 않는다.
// - 학생 이름은 보내지 않고 본문 속 이름도 '학생1'처럼 바꾼다. 번호·파일 이름도 보내지 않는다.
// - 담임·출력자·보호자 이름과 학교명은 '○○○'로, 주민등록번호·전화번호·주소·생년월일·IP·전자우편은 가린다.

import { maskPersonalInfo } from './docRules';
import { AREA_KIND_LABELS } from './recordGuidelines';
import { IP_ADDRESS_RE, isPersonalLine, parsePageFooter, UNKNOWN_STUDENT } from './recordParse';
import type { RecordEntry } from './recordParse';
import { isPdfWrapOnlyCorrection } from './recordSource';

// 한 번에 너무 많이 보내면 뒤쪽 문장을 대충 읽으므로 작게 나눠 보낸다.
export const AI_CHUNK_CHARS = 5_000;
export const AI_MAX_ENTRIES = 300;

export interface AiChunk {
  /** 각 노드가 가리키는 원래 항목 */
  entryIds: string[];
  /** 보낼 글(이름·개인정보를 가린 본문) */
  nodes: string[];
  /** 노드 번호별 영역 이름(학생 이름·번호 없음) */
  labels: string[];
}

export interface AiPayload {
  chunks: AiChunk[];
  /** AI 답의 '학생1' 같은 대체어를 원래 이름으로 되돌린다(화면에서만 씀) */
  restore: (text: string) => string;
  /** 항목 수 제한으로 빠진 기록 */
  skipped: number;
  /** 영역을 알 수 없어(인적사항·머리말 등일 수 있음) 보내지 않은 글 */
  excludedOther: number;
  totalChars: number;
}

export interface AiPayloadOptions {
  rosterNames?: string[];
  /** 파일의 인적사항·꼬리말에서 찾은 담임·출력자·보호자 이름, 학교명 */
  personalNames?: string[];
  /** 설정에 저장된 교사 이름 */
  teacherName?: string;
}

/** 모든 일치 위치가 PDF 줄바꿈 공백뿐이면 제안을 숨긴다. */
export function findRecordAiSuggestionStart(entry: RecordEntry, before: string, after?: string): number | null {
  const first = before ? entry.text.indexOf(before) : -1;
  if (first < 0 || after === undefined) return first;
  for (let start = first; start >= 0; start = entry.text.indexOf(before, start + 1)) {
    if (!isPdfWrapOnlyCorrection(entry, start, before, after)) return start;
  }
  return null;
}

// 주소처럼 보이는 줄(시·도 + 구·군·로·길 + 번지)을 가린다.
const ADDRESS_RE = /[가-힣]{2,6}(?:시|도)\s?[가-힣]{1,6}(?:구|군|시)\s?[가-힣0-9]{1,10}(?:로|길|동|읍|면)\s?\d{1,4}(?:-\d{1,4})?/g;
const APARTMENT_RE = /[가-힣0-9]{0,12}(?:아파트|빌라|맨션)?\s?\d{1,4}\s?동\s?\d{1,4}\s?호/g;
const BIRTH_RE = /\d{4}\s*[.년-]\s*\d{1,2}\s*[.월-]\s*\d{1,2}\s*[.일]?\s*(?:생|출생)/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_RE = /(?<!\d)0\d{1,2}[-. )]\s?\d{3,4}[-. ]\d{4}(?!\d)/g;
const SCHOOL_RE = /[가-힣]{2,}(?:초등|중|고등)학교/g;

/** 기록 본문에서 인적사항·꼬리말로 보이는 줄을 빼고 개인정보를 가린다(이름 대체 전 단계). */
export function scrubRecordText(text: string): string {
  return text
    .split('\n')
    .filter(line => !isPersonalLine(line) && !parsePageFooter(line))
    .join('\n')
    .replace(new RegExp(IP_ADDRESS_RE.source, 'g'), '(IP)')
    .replace(EMAIL_RE, '(전자우편)')
    .replace(BIRTH_RE, '(생년월일)')
    .replace(ADDRESS_RE, '(주소)')
    .replace(APARTMENT_RE, '(주소)')
    .replace(SCHOOL_RE, '(학교)');
}

export function buildAiPayload(entries: RecordEntry[], options: AiPayloadOptions = {}): AiPayload {
  const rosterNames = options.rosterNames ?? [];
  const withText = entries.filter(e => !e.structured && e.text.trim());
  // 생기부 기록 영역으로 확인된 글만 보낸다.
  const records = withText.filter(e => e.kind !== 'other');
  const excludedOther = withText.length - records.length;
  const targets = records.slice(0, AI_MAX_ENTRIES);
  const skipped = records.length - targets.length;
  const otherNames = Array.from(new Set([...(options.personalNames ?? []), options.teacherName ?? '']))
    .map(n => n.trim())
    .filter(n => n.length >= 2)
    .sort((a, b) => b.length - a.length);
  const names = Array.from(new Set([...entries.map(e => e.student), ...rosterNames]))
    .filter(n => n !== UNKNOWN_STUDENT && /^[가-힣]{2,5}$/.test(n))
    .sort((a, b) => b.length - a.length);
  const allText = targets.map(e => e.text).join('\n');
  // 본문에 이미 있는 글자와 겹치지 않는 대체어만 쓴다(학생이 몇 명이든 서로 다른 대체어).
  let next = 1;
  const pairs = names.map(name => {
    while (allText.includes(`학생${next}`)) next++;
    return [name, `학생${next++}`] as const;
  });
  const mask = (text: string) => {
    let out = maskPersonalInfo(text);
    // 학교명·담임·출력자 이름은 복원하지 않는 '○○○'로 바꾼다(학생 이름보다 먼저 — 긴 학교명 속 이름 겹침 방지).
    for (const name of otherNames) if (!names.includes(name)) out = out.split(name).join('○○○');
    out = scrubRecordText(out).replace(PHONE_RE, '(전화번호)');
    for (const [name, token] of pairs) {
      const alias = givenNameInRecord(name);
      if (alias) out = out.replace(alias, '○○');
      out = out.split(name).join(token);
    }
    return out;
  };
  const restore = (text: string) => [...pairs]
    .sort((a, b) => b[1].length - a[1].length)
    .reduce((acc, [name, token]) => acc.split(token).join(name), text);

  const chunks: AiChunk[] = [];
  let current: AiChunk = { entryIds: [], nodes: [], labels: [] };
  let size = 0;
  let totalChars = 0;
  for (const entry of targets) {
    const node = mask(entry.text);
    if (size > 0 && size + node.length > AI_CHUNK_CHARS) {
      chunks.push(current);
      current = { entryIds: [], nodes: [], labels: [] };
      size = 0;
    }
    current.entryIds.push(entry.id);
    current.nodes.push(node);
    current.labels.push(entry.kind === 'other' ? '기타' : entry.grade ? entry.area : AREA_KIND_LABELS[entry.kind]);
    size += node.length;
    totalChars += node.length;
  }
  if (current.nodes.length) chunks.push(current);
  return { chunks, restore, skipped, excludedOther, totalChars };
}

/** 미리보기·프롬프트에 쓰는 형식: [번호] (영역) "본문" */
export function formatChunkForPrompt(chunk: AiChunk): string {
  return chunk.nodes.map((node, i) => `[${i}] (${chunk.labels[i]}) ${JSON.stringify(node)}`).join('\n');
}
