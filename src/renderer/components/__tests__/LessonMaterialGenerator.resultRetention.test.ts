import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const serviceMocks = vi.hoisted(() => ({
  generateLessonSlides: vi.fn(),
  generateLessonWorksheet: vi.fn(),
  generateLessonQuiz: vi.fn(),
  generateLessonPlan: vi.fn(),
}));

vi.mock('../../services/geminiService', () => serviceMocks);
vi.mock('../../TourContext', () => ({ useTour: () => ({ startTour: vi.fn() }) }));
vi.mock('../../hooks/useGenerationTracker', () => ({
  useGenerationTracker: () => ({ startGeneration: vi.fn(), endGeneration: vi.fn() }),
}));
vi.mock('../../lib/soundEffect', () => ({ playSuccessSound: vi.fn() }));
vi.mock('../../lib/a4Check', () => ({ estimateA4Pages: vi.fn().mockResolvedValue(1) }));
// 결과 표시기는 저장 버전·검토 등 자체 의존성이 많아, 이 테스트에서는 받은 내용만 그대로 보여 준다.
vi.mock('../GeneratedDisplay', () => ({
  GeneratedDisplay: ({ content }: { content: string }) => React.createElement('div', { 'data-testid': 'generated' }, content),
}));
vi.mock('../ItemQualityPanel', () => ({ ItemQualityPanel: () => null }));

import LessonMaterialGenerator from '../LessonMaterialGenerator';

const setInputValue = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const clickButton = async (container: HTMLElement, label: string) => {
  const button = Array.from(container.querySelectorAll('button'))
    .find(candidate => candidate.textContent?.includes(label));
  expect(button).toBeDefined();
  await act(async () => {
    (button as HTMLButtonElement).click();
    await Promise.resolve();
  });
};

describe('LessonMaterialGenerator 결과 보존', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    serviceMocks.generateLessonSlides.mockReset();
    serviceMocks.generateLessonQuiz.mockReset();
    serviceMocks.generateLessonWorksheet.mockReset();
    serviceMocks.generateLessonPlan.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        readJsonData: vi.fn().mockResolvedValue([]),
        getConfig: vi.fn().mockResolvedValue(''),
      },
    });
    await act(async () => {
      root.render(React.createElement(LessonMaterialGenerator));
      await Promise.resolve();
    });
    const topic = container.querySelector<HTMLInputElement>('input[placeholder="예: 소화 기관의 역할과 구조"]');
    expect(topic).not.toBeNull();
    await setInputValue(topic!, '생물 분류');
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('슬라이드 재생성 검증이 실패해도 이전 정상 슬라이드를 유지한다', async () => {
    serviceMocks.generateLessonSlides.mockResolvedValueOnce({
      slides: [{ page: 1, title: '기존 슬라이드', content: ['기존 내용', '확인 활동'], notes: '메모' }],
      model: 'gemini-test',
    });
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('기존 슬라이드');

    serviceMocks.generateLessonSlides.mockRejectedValueOnce(new Error('슬라이드 형식 오류'));
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('슬라이드 형식 오류');
    expect(container.textContent).toContain('기존 슬라이드');
  });

  it('퀴즈 재생성 검증이 실패해도 이전 정상 퀴즈를 유지한다', async () => {
    await clickButton(container, '퀴즈 앱');
    serviceMocks.generateLessonQuiz.mockResolvedValueOnce({ text: '<html>기존 퀴즈</html>', model: 'gemini-test' });
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('새 창에서 열기');

    serviceMocks.generateLessonQuiz.mockRejectedValueOnce(new Error('퀴즈 형식 오류'));
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('퀴즈 형식 오류');
    expect(container.textContent).toContain('새 창에서 열기');
  });

  it('워크시트 재생성이 실패해도 이전 워크시트를 유지한다', async () => {
    await clickButton(container, '워크시트');
    serviceMocks.generateLessonWorksheet.mockResolvedValueOnce({
      text: '<html><body><p>기존 워크시트 본문</p><section class="question">1</section><section class="question">2</section></body></html>',
      model: 'gemini-test',
    });
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('기존 워크시트 본문');

    serviceMocks.generateLessonWorksheet.mockRejectedValueOnce(new Error('워크시트 요청 실패'));
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('워크시트 요청 실패');
    expect(container.textContent).toContain('기존 워크시트 본문');
    expect(container.textContent).not.toContain('아직 생성된 워크시트가 없습니다');

    // 응답은 왔지만 문항 연결 검증에 실패한 경우도 기존 워크시트를 지킨다.
    serviceMocks.generateLessonWorksheet.mockResolvedValueOnce({ text: '<html><body><p>문항 하나뿐</p><section class="question">1</section></body></html>', model: 'gemini-test' });
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('요청 2개, 식별 1개');
    expect(container.textContent).toContain('기존 워크시트 본문');
    expect(container.textContent).not.toContain('문항 하나뿐');
  });

  it('수업 계획서 재생성이 실패해도 이전 계획서를 유지한다', async () => {
    await clickButton(container, '수업 계획서');
    serviceMocks.generateLessonPlan.mockResolvedValueOnce({ text: '<div>기존 계획서 본문</div>', model: 'gemini-test' });
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('기존 계획서 본문');

    serviceMocks.generateLessonPlan.mockRejectedValueOnce(new Error('계획서 요청 실패'));
    await clickButton(container, '수업 자료 생성');
    expect(container.textContent).toContain('계획서 요청 실패');
    expect(container.textContent).toContain('기존 계획서 본문');
  });
});
