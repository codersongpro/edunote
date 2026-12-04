import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../TourContext', () => ({ useTour: () => ({ startTour: vi.fn() }) }));
vi.mock('../../lib/soundEffect', () => ({ playSuccessSound: vi.fn() }));
vi.mock('../../hooks/useGenerationTracker', () => ({
  useGenerationTracker: () => ({ startGeneration: vi.fn(), endGeneration: vi.fn(), callWithAbort: (fn: () => unknown) => fn() }),
}));
vi.mock('../../services/geminiService', () => ({
  generateCounselingLog: vi.fn(async () => ({ text: '【 상담일지 】 진로 상담 결과', model: 'test', privacyApplied: true })),
}));

import CounselingLogGenerator from '../CounselingLogGenerator';
import StudentMemoBoard from '../StudentMemoBoard';

describe('상담일지 → 학생 메모 → 생성 근거 선택', () => {
  let container: HTMLDivElement;
  let root: Root;
  let stored: unknown;

  beforeEach(() => {
    stored = null;
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const api: Record<string, unknown> = {
      getConfig: vi.fn().mockResolvedValue(''),
      readJsonData: vi.fn(async () => stored),
      writeJsonData: vi.fn(async (_name: string, data: unknown) => { stored = data; }),
      getJsonDataPath: vi.fn().mockResolvedValue('/data/student-memos.json'),
    };
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(label))!;
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };

  it('예시 결과일 때는 저장할 수 없고, 생성 후 저장하면 근거 사용이 꺼진 메모가 생긴다', async () => {
    await act(async () => { root.render(React.createElement(CounselingLogGenerator)); await flush(); });
    expect(button('학생 메모에 저장').disabled).toBe(true);

    await type(container.querySelector<HTMLInputElement>('input[placeholder^="이니셜"]')!, '김하늘');
    await type(container.querySelector<HTMLTextAreaElement>('textarea')!, '진로 고민 상담');
    const generate = Array.from(container.querySelectorAll('button')).find(b => /생성/.test(b.textContent ?? '') && !b.disabled)!;
    await act(async () => { generate.click(); await flush(); });

    expect(button('학생 메모에 저장').disabled).toBe(false);
    await act(async () => { button('학생 메모에 저장').click(); await flush(); });
    const memos = stored as Array<Record<string, unknown>>;
    expect(memos).toHaveLength(1);
    expect(memos[0]).toMatchObject({ studentNames: ['김하늘'], source: 'counseling', useForGeneration: false, content: '【 상담일지 】 진로 상담 결과' });
  });

  it('메모 보드에서 생성 근거 사용을 켜고 끌 수 있다', async () => {
    stored = [{ id: 'm1', title: '상담일지', studentName: '김하늘', studentNames: ['김하늘'], content: '내용', createdAt: 1, updatedAt: 1, color: '#fff', source: 'counseling', useForGeneration: false }];
    await act(async () => { root.render(React.createElement(StudentMemoBoard)); await flush(); });
    const toggle = container.querySelector<HTMLInputElement>('input[aria-label="상담일지 메모를 생성 근거로 사용"]')!;
    expect(toggle.checked).toBe(false);
    expect(container.textContent).toContain('상담일지');
    await act(async () => { toggle.click(); await flush(); });
    expect((stored as Array<{ useForGeneration: boolean }>)[0].useForGeneration).toBe(true);
    // 체크박스를 눌러도 편집 모드로 들어가지 않는다.
    expect(container.querySelector('textarea')).toBeNull();
  });
});
