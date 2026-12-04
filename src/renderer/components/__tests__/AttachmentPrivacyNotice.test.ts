import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { FileUpload } from '../FileUpload';
import { ATTACHMENT_PRIVACY_NOTICE } from '../AttachmentPrivacyNotice';

// 개인정보 보호 모드(이름 치환)와 번호 가림은 입력한 글에만 적용된다.
// 파일 내용을 AI로 보내는 업로드 칸에는 이 한계를 알리는 안내가 붙어 있어야 한다.
describe('첨부 파일 AI 전송 안내', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = async (aiNotice?: boolean) => {
    await act(async () => {
      root.render(React.createElement(FileUpload, { label: '자료', files: [], onFilesChange: vi.fn(), aiNotice }));
    });
  };

  it('aiNotice를 켜면 파일 내용이 그대로 전송되고 이름이 바뀌지 않는다고 알린다', async () => {
    await render(true);
    const note = container.querySelector('[role="note"]');
    expect(note?.textContent).toBe(ATTACHMENT_PRIVACY_NOTICE);
    expect(ATTACHMENT_PRIVACY_NOTICE).toContain('그대로');
    expect(ATTACHMENT_PRIVACY_NOTICE).toContain('바뀌지 않');
  });

  it('보관만 하는 업로드(기본값)에는 안내를 붙이지 않는다', async () => {
    await render();
    expect(container.querySelector('[role="note"]')).toBeNull();
  });

  const source = (name: string) => readFileSync(join(__dirname, '..', `${name}.tsx`), 'utf8');
  const fileUploadTags = (text: string) => text.match(/<FileUpload\b[\s\S]*?\/>/g) ?? [];

  it.each(['OfficialDocAnalyzer', 'DocCheckScreen', 'MyToolRunner', 'MyToolChatCreator', 'MyToolEditor'])(
    '%s의 모든 업로드 칸은 AI 전송 안내를 켠다',
    name => {
      const tags = fileUploadTags(source(name));
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) expect(tag).toMatch(/\baiNotice\b/);
    },
  );

  it('자료실 보관 업로드는 AI로 보내지 않으므로 안내를 켜지 않는다', () => {
    for (const tag of fileUploadTags(source('DocArchivePanel'))) expect(tag).not.toMatch(/\baiNotice\b/);
  });

  it.each([
    ['SubjectGenerator', 'ref={fileInputRef}'],
    ['CreativeActivityGenerator', 'ref={planFileInputRef}'],
  ])('%s의 파일 분석 입력(%s) 근처에 안내가 있다', (name, anchor) => {
    const text = source(name);
    const at = text.indexOf(anchor);
    expect(at).toBeGreaterThan(0);
    expect(text.slice(at, at + 3000)).toContain('<AttachmentPrivacyNotice');
  });
});
