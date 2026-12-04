// 다른 화면(상담일지 등)에서 학생 메모 보드에 메모를 추가할 때 쓰는 저장 함수.
// 메모 보드와 같은 저장 위치(앱 데이터 student-memos.json + localStorage 사본)를 쓴다.
import { safeSetItem } from './safeStorage';
import type { StudentMemoRecord } from './generationSafety';

export const STUDENT_MEMO_STORAGE_KEY = 'eduNote_studentMemos_v1';
const DATA_NAME = 'student-memos';
const COLORS = ['#FFF9C4', '#FCE4EC', '#E8F5E9', '#E3F2FD', '#F3E5F5', '#FFF3E0'];
// 메모 한 건 상한. 학생기록 프롬프트에 그대로 들어가므로 너무 길면 자른다.
export const MAX_MEMO_CONTENT_CHARS = 4000;

export interface NewStudentMemo {
  title: string;
  studentNames: string[];
  content: string;
  source: 'memo' | 'counseling';
  useForGeneration: boolean;
}

async function loadMemos(): Promise<Array<StudentMemoRecord & { id: string }>> {
  const fileData = await window.electronAPI.readJsonData(DATA_NAME).catch(() => null);
  if (Array.isArray(fileData)) return fileData as Array<StudentMemoRecord & { id: string }>;
  try {
    const stored = localStorage.getItem(STUDENT_MEMO_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function appendStudentMemo(input: NewStudentMemo): Promise<string> {
  const memos = await loadMemos();
  const names = input.studentNames.map(name => name.trim()).filter(Boolean);
  const now = Date.now();
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  const memo = {
    id,
    title: input.title.trim().slice(0, 100),
    studentName: names.join(', '),
    studentNames: names,
    content: input.content.trim().slice(0, MAX_MEMO_CONTENT_CHARS),
    createdAt: now,
    updatedAt: now,
    color: COLORS[memos.length % COLORS.length],
    source: input.source,
    useForGeneration: input.useForGeneration,
  };
  const next = [memo, ...memos];
  await window.electronAPI.writeJsonData(DATA_NAME, next);
  safeSetItem(STUDENT_MEMO_STORAGE_KEY, JSON.stringify(next));
  return id;
}
