// 생기부 오류 점검 — AI 정밀 점검으로 보낼 내용을 만든다.
// 보내기 전에 화면에서 똑같은 내용을 미리 보여 주므로, 여기서 만든 글이 곧 외부로 나가는 전부다.
// - 학생 이름은 보내지 않고 본문 속 이름도 '학생1'처럼 바꾼다. 번호·파일 이름도 보내지 않는다.
// - 주민등록번호·휴대전화 번호는 가린다.

import { maskPersonalInfo } from './docRules';
import { AREA_KIND_LABELS } from './recordGuidelines';
import { UNKNOWN_STUDENT } from './recordParse';
import type { RecordEntry } from './recordParse';

export const AI_CHUNK_CHARS = 12_000;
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
  skipped: number;
  totalChars: number;
}

// 주소처럼 보이는 줄(시·도 + 구·군·로·길 + 번지)을 가린다.
const ADDRESS_RE = /[가-힣]{2,6}(?:시|도)\s?[가-힣]{1,6}(?:구|군|시)\s?[가-힣0-9]{1,10}(?:로|길|동|읍|면)\s?\d{1,4}(?:-\d{1,4})?/g;

export function buildAiPayload(entries: RecordEntry[], rosterNames: string[] = []): AiPayload {
  const targets = entries.filter(e => e.text.trim()).slice(0, AI_MAX_ENTRIES);
  const skipped = entries.filter(e => e.text.trim()).length - targets.length;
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
    let out = maskPersonalInfo(text).replace(ADDRESS_RE, '(주소)');
    for (const [name, token] of pairs) out = out.split(name).join(token);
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
    current.labels.push(entry.kind === 'other' ? '기타' : AREA_KIND_LABELS[entry.kind]);
    size += node.length;
    totalChars += node.length;
  }
  if (current.nodes.length) chunks.push(current);
  return { chunks, restore, skipped, totalChars };
}

/** 미리보기·프롬프트에 쓰는 형식: [번호] (영역) "본문" */
export function formatChunkForPrompt(chunk: AiChunk): string {
  return chunk.nodes.map((node, i) => `[${i}] (${chunk.labels[i]}) ${JSON.stringify(node)}`).join('\n');
}
