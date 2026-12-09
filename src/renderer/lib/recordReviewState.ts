// 생기부 오류 점검 — 선생님이 남긴 확인 표시('오류 아님', 학생별 '점검 완료')를 이 기기에 남긴다.
//
// 개인정보 보호: 학생 이름·기록 글은 저장하지 않는다. 기기마다 만든 임의 값(salt)을 섞은 해시값만 남기므로
// 저장된 값으로는 학생이나 내용을 알 수 없다. 같은 파일을 다시 올리면 같은 해시가 나와 표시가 되살아난다.

import type { RecordEntry } from './recordParse';
import type { RecordIssue } from './recordCheck';

const STORE_KEY = 'edunote.recordCheck.review.v1';
const MAX_KEYS = 5000;

export interface ReviewState {
  salt: string;
  /** '오류 아님'으로 표시한 문제 */
  dismissed: Set<string>;
  /** '점검 완료'로 표시한 학생 */
  done: Set<string>;
}

// 빠른 53비트 해시(cyrb53). 암호용은 아니지만 salt를 섞어 저장값에서 원문을 되짚기 어렵게 한다.
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function newSalt(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') || String(Math.random()).slice(2);
}

const isKeyList = (v: unknown): v is string[] => Array.isArray(v) && v.every(k => typeof k === 'string' && /^[0-9a-z]{1,16}$/.test(k));

export function loadReviewState(): ReviewState {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { salt?: unknown; dismissed?: unknown; done?: unknown } | null;
    if (raw && typeof raw.salt === 'string' && /^[0-9a-f]{8,64}$|^\d{4,}$/.test(raw.salt)) {
      return {
        salt: raw.salt,
        dismissed: new Set(isKeyList(raw.dismissed) ? raw.dismissed : []),
        done: new Set(isKeyList(raw.done) ? raw.done : []),
      };
    }
  } catch { /* 깨진 값은 새로 만든다 */ }
  return { salt: newSalt(), dismissed: new Set(), done: new Set() };
}

export function saveReviewState(state: ReviewState): void {
  const tail = (set: Set<string>) => [...set].slice(-MAX_KEYS);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ salt: state.salt, dismissed: tail(state.dismissed), done: tail(state.done) }));
  } catch { /* 저장 공간이 없으면 이번 화면에서만 기억한다 */ }
}

/** 문제 하나의 저장 키: 같은 학생·영역·같은 글자에 나온 같은 문제면 같은 값. */
export function issueReviewKey(salt: string, entry: Pick<RecordEntry, 'student' | 'number' | 'area' | 'text'>, issue: Pick<RecordIssue, 'category' | 'message' | 'start' | 'end'>): string {
  const excerpt = issue.start !== undefined && issue.end !== undefined ? entry.text.slice(issue.start, issue.end) : '';
  return hash(`${salt}|i|${entry.student}|${entry.number}|${entry.area}|${issue.category}|${issue.message}|${excerpt}`);
}

/** 학생 하나의 저장 키 */
export function studentReviewKey(salt: string, entry: Pick<RecordEntry, 'student' | 'number'>): string {
  return hash(`${salt}|s|${entry.student}|${entry.number}`);
}

export function toggleKey(state: ReviewState, field: 'dismissed' | 'done', key: string, on: boolean): ReviewState {
  const next = new Set(state[field]);
  if (on) { next.delete(key); next.add(key); } else next.delete(key);
  return { ...state, [field]: next };
}
