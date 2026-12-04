import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { DuplicateResultList } from '../DuplicateResultList';
import { findDuplicateSentences } from '../../lib/sentenceSimilarity';

describe('중복·유사 문장 결과 목록', () => {
  it('같은 문장과 비슷한 문장을 나눠 보여 주고 동명이인도 모두 표시한다', async () => {
    const results = findDuplicateSentences([
      { key: 'a', label: '김민준', text: '모둠 활동에서 역할을 책임감 있게 수행함.' },
      { key: 'b', label: '김민준', text: '모둠 활동에서 역할을 책임감 있게 수행함. 수업 시간에 적극적으로 발표하며 친구들의 의견을 경청함.' },
      { key: 'c', label: '이서연', text: '수업 시간에 적극적으로 발표하고 친구의 의견을 잘 경청함.' },
    ]);
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(React.createElement(DuplicateResultList, { results })));

    expect(container.textContent).toContain('같은 문장 1개, 비슷한 문장 1묶음');
    const exact = container.querySelector('[aria-label="같은 문장"]')!;
    expect(exact.textContent!.match(/김민준/g)).toHaveLength(2);
    const similar = container.querySelector('[aria-label="비슷한 문장"]')!;
    expect(similar.textContent).toContain('발표하며 친구들의 의견을 경청함');
    expect(similar.textContent).toContain('발표하고 친구의 의견을 잘 경청함');
    expect(similar.textContent).toContain('이서연');
    await act(async () => root.unmount());
  });

  it.each(['OpinionGenerator', 'SubjectGenerator', 'SportsClubGenerator', 'CreativeActivityGenerator'])(
    '%s는 공용 검사를 쓰고 학생을 id로 구분한다',
    name => {
      const source = readFileSync(join(__dirname, '..', `${name}.tsx`), 'utf8');
      expect(source).toContain('findDuplicateSentences(');
      expect(source).toContain('key: student.id');
      expect(source).toContain('<DuplicateResultList results={duplicateResults} />');
      expect(source).not.toContain('sentenceMap');
    },
  );
});
