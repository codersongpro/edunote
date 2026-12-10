import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordSource } from '../../lib/recordSource';
import type { RecordEntry } from '../../lib/recordParse';

// 파일마다 다른 PDF 문서를 돌려주고, 어떤 문서의 쪽을 그렸는지 기록한다.
const drawn: string[] = [];
const fakeDoc = (name: string) => ({
  getPage: async () => ({
    getViewport: () => ({ width: 100, height: 140 }),
    render: () => {
      drawn.push(name);
      return { cancel: () => {}, promise: Promise.resolve() };
    },
  }),
});

vi.mock('../../lib/recordFileReader', () => ({
  loadPdfjs: async () => ({
    getDocument: ({ data }: { data: Uint8Array }) => ({
      promise: Promise.resolve(fakeDoc(data[0] === 1 ? '학생A' : '학생B')),
      destroy: async () => {},
    }),
  }),
}));

import RecordSourcePreview from '../RecordSourcePreview';

const pdfSource = (id: string, marker: number, fileName: string): RecordSource => ({
  id,
  fileName,
  kind: 'pdf',
  lines: [{ text: '행동특성 및 종합의견', page: 0 }],
  pdf: { data: new Uint8Array([marker]), pages: [{ width: 100, height: 140, items: [] }] },
});

const entry = (id: string, sourceId: string, student: string): RecordEntry => ({
  id, student, number: '', area: '행동특성 및 종합의견', kind: 'behavior', text: '', fromTable: false, sourceId, segments: [], headingLine: 0,
} as RecordEntry);

const flush = async () => {
  for (let k = 0; k < 6; k++) await act(async () => { await Promise.resolve(); });
};

describe('RecordSourcePreview 여러 파일 전환', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    drawn.length = 0;
    // 화면에 보이는 쪽만 그리므로 모든 쪽이 보이는 것으로 둔다.
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
      observe() { this.cb([{ isIntersecting: true }]); }
      disconnect() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('다른 학생 파일로 바꾸면 그 학생의 원문을 새로 그린다', async () => {
    const sources = [pdfSource('src-a', 1, '학생A.pdf'), pdfSource('src-b', 2, '학생B.pdf')];
    const entries = [entry('rec-a', 'src-a', '학생A'), entry('rec-b', 'src-b', '학생B')];
    await act(async () => root.render(React.createElement(RecordSourcePreview, {
      sources,
      entries,
      issues: [],
      originalTexts: new Map(),
      label: (e: RecordEntry) => e.student,
      mask: (t: string) => t,
      onClose: () => {},
    })));
    await flush();
    expect(drawn).toEqual(['학생A']);

    const select = container.querySelector('select[aria-label="원문 파일"]') as HTMLSelectElement;
    await act(async () => {
      select.value = 'src-b';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(drawn).toEqual(['학생A', '학생B']);
  });
});
