import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../TourContext', () => ({ useTour: () => ({ startTour: vi.fn() }) }));

import PrintFormScreen from '../PrintFormScreen';

describe('양식 인쇄 우리반 명단 불러오기', () => {
  let container: HTMLDivElement;
  let root: Root;
  let names = '';

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { getConfig: vi.fn(async () => names) },
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const click = async (text: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(text))!;
    expect(button, text).toBeDefined();
    await act(async () => { button.click(); for (let i = 0; i < 4; i++) await Promise.resolve(); });
  };

  it('체크표에서 명단을 번호와 함께 표에 채운다', async () => {
    names = '1. 김가람\n2. 이나래\n\n';
    await act(async () => root.render(React.createElement(PrintFormScreen)));
    await click('학급 활동');
    await click('과제·준비물 체크표');
    await click('우리반 명단 불러오기');
    const srcdoc = container.querySelector('iframe')!.getAttribute('srcdoc')!;
    expect(srcdoc).toContain('>1</td>');
    expect(srcdoc).toContain('>김가람</td>');
    expect(srcdoc).toContain('>이나래</td>');
    expect(srcdoc).not.toContain('1. 김가람');
  });

  it('명단 칸이 없는 양식에는 버튼을 보이지 않는다', async () => {
    await act(async () => root.render(React.createElement(PrintFormScreen)));
    await click('일기');
    expect(container.textContent).not.toContain('우리반 명단 불러오기');
  });
});
