import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import DocTodoPanel from '../DocTodoPanel';

describe('공문 할일 캘린더 내보내기', () => {
  let container: HTMLDivElement;
  let root: Root;
  const saveFile = vi.fn().mockResolvedValue('/tmp/x.ics');

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    saveFile.mockClear();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        readJsonData: vi.fn().mockResolvedValue([
          { id: 'todo-1', title: '운영 계획 제출', deadline: '2026-12-10', memo: '', done: false, createdAt: '2026-12-01T00:00:00Z' },
          { id: 'todo-2', title: '완료한 일', deadline: '2026-12-11', memo: '', done: true, createdAt: '2026-12-01T00:00:00Z' },
          { id: 'todo-3', title: '마감 없음', deadline: '', memo: '', done: false, createdAt: '2026-12-01T00:00:00Z' },
        ]),
        writeJsonData: vi.fn().mockResolvedValue(undefined),
        saveFile,
      },
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const renderPanel = async () => {
    await act(async () => {
      root.render(React.createElement(DocTodoPanel));
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it('일괄 내보내기는 마감일이 있는 미완료 할 일만 한 파일로 저장한다', async () => {
    await renderPanel();
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('캘린더로 내보내기'))!;
    expect(button.textContent).toContain('(1)');
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [ics, name, ext] = saveFile.mock.calls[0];
    expect(ext).toBe('ics');
    expect(name).toMatch(/^공문할일_\d{4}-\d{2}-\d{2}\.ics$/);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('UID:todo-1@edunote.local');
    expect(ics).toContain('SUMMARY:운영 계획 제출');
    expect(ics).toContain('BEGIN:VALARM');
  });

  it('할 일 하나만 따로 저장할 수 있다', async () => {
    await renderPanel();
    const single = container.querySelector<HTMLButtonElement>('button[aria-label="운영 계획 제출 일정 파일로 저장"]')!;
    expect(single).not.toBeNull();
    expect(container.querySelector('button[aria-label="마감 없음 일정 파일로 저장"]')).toBeNull();
    await act(async () => { single.click(); await Promise.resolve(); });
    expect(saveFile.mock.calls[0][1]).toMatch(/^운영 계획 제출_/);
  });
});
