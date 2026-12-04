import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getStudentGenerationExtras } from '../generationSafety';
import { appendStudentMemo, MAX_MEMO_CONTENT_CHARS, STUDENT_MEMO_STORAGE_KEY } from '../studentMemoStore';

// 학생 메모 중 교사가 고른 것만 학생기록 생성 근거로 보낸다.
describe('학생기록 생성 근거 선택', () => {
  let stored: unknown;

  beforeEach(() => {
    stored = null;
    localStorage.clear();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getConfig: vi.fn().mockResolvedValue(true),
        readJsonData: vi.fn(async () => stored),
        writeJsonData: vi.fn(async (_name: string, data: unknown) => { stored = data; }),
      },
    });
  });

  it("'생성 근거로 사용'을 끈 메모는 보내지 않고 예전 메모(값 없음)는 계속 보낸다", async () => {
    stored = [
      { studentName: '김하늘', title: '예전 메모', content: '발표를 즐김', updatedAt: 3 },
      { studentNames: ['김하늘'], title: '끈 메모', content: '보내면 안 됨', updatedAt: 2, useForGeneration: false },
      { studentNames: ['김하늘'], title: '켠 상담', content: '진로 고민', updatedAt: 1, useForGeneration: true, source: 'counseling' },
    ];
    const { studentMemos } = await getStudentGenerationExtras('김하늘');
    expect(studentMemos).toEqual(['예전 메모: 발표를 즐김', '켠 상담: 진로 고민']);
  });

  it('상담일지 메모는 근거로 쓰지 않는 상태로 맨 앞에 저장된다', async () => {
    stored = [{ id: 'old', studentName: '이바다', content: '기존' }];
    await appendStudentMemo({
      title: '상담일지 2026-12-04 (진로상담)',
      studentNames: [' 김하늘 ', ''],
      content: '상담 결과',
      source: 'counseling',
      useForGeneration: false,
    });
    const memos = stored as Array<Record<string, unknown>>;
    expect(memos).toHaveLength(2);
    expect(memos[0]).toMatchObject({
      title: '상담일지 2026-12-04 (진로상담)',
      studentName: '김하늘',
      studentNames: ['김하늘'],
      content: '상담 결과',
      source: 'counseling',
      useForGeneration: false,
    });
    expect(memos[1].id).toBe('old');
    expect(JSON.parse(localStorage.getItem(STUDENT_MEMO_STORAGE_KEY)!)).toHaveLength(2);
    // 저장 직후에는 생성 근거로 쓰이지 않는다.
    expect((await getStudentGenerationExtras('김하늘')).studentMemos).toEqual([]);
  });

  it('너무 긴 내용은 잘라서 저장한다', async () => {
    await appendStudentMemo({ title: 't', studentNames: ['가'], content: 'ㄱ'.repeat(MAX_MEMO_CONTENT_CHARS + 50), source: 'counseling', useForGeneration: false });
    expect(((stored as Array<{ content: string }>)[0].content)).toHaveLength(MAX_MEMO_CONTENT_CHARS);
  });

  it('파일 데이터가 없으면 localStorage 사본에 이어서 저장한다', async () => {
    localStorage.setItem(STUDENT_MEMO_STORAGE_KEY, JSON.stringify([{ id: 'ls', studentName: '가', content: '사본' }]));
    await appendStudentMemo({ title: 't', studentNames: ['가'], content: '새 메모', source: 'counseling', useForGeneration: false });
    expect((stored as Array<{ id: string }>).map(m => m.id).slice(1)).toEqual(['ls']);
  });
});
