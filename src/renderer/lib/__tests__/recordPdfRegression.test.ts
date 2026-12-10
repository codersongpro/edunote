// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { SchoolLevel } from '../../types';
import { checkRecords } from '../recordCheck';
import { readRecordFile } from '../recordFileReader';
import { buildAiPayload } from '../recordAiPayload';
import { rangesInSource, wholeEntryRanges } from '../recordSource';

vi.mock('pdfjs-dist', () => import('pdfjs-dist/legacy/build/pdf.mjs'));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: pathToFileURL(createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href,
}));

describe('초등학교 6학년 시연용 PDF 회귀 점검', () => {
  it('실제 PDF의 18개 의도된 항목을 원문 쪽과 함께 재현한다', async () => {
    const bytes = await readFile(new URL('./fixtures/record-review/elementary-grade-6.pdf', import.meta.url));
    const { entries, sources, warnings } = await readRecordFile(new File([new Uint8Array(bytes)], 'elementary-grade-6.pdf'));
    expect(warnings).toEqual([]);
    const source = sources![0];
    const findings = checkRecords(entries, { level: SchoolLevel.ELEMENTARY }).map(finding => {
      const entry = entries.find(e => e.id === finding.entryId)!;
      const ranges = finding.start !== undefined && finding.end !== undefined
        ? rangesInSource(entry, finding.start, finding.end)
        : wholeEntryRanges(entry, source.lines);
      return {
        page: (source.lines[ranges[0].line].page ?? -1) + 1,
        grade: entry.grade ?? null,
        area: entry.area.replace(/ \(\d학년\)$/, ''),
        category: finding.category,
      };
    });
    expect(findings).toEqual([
      { page: 1, grade: null, area: '학적사항', category: '학적·출결' },
      { page: 1, grade: 3, area: '출결상황', category: '학적·출결' },
      { page: 1, grade: 5, area: '출결상황', category: '학적·출결' },
      { page: 2, grade: 2, area: '동아리활동', category: '반복 문장' },
      { page: 2, grade: 4, area: '진로활동', category: '기재 금지' },
      { page: 2, grade: 5, area: '동아리활동', category: '기재 금지' },
      { page: 2, grade: 6, area: '진로활동', category: '기재 금지' },
      { page: 3, grade: 2, area: '국어', category: '문체' },
      { page: 4, grade: 3, area: '수학', category: '교육과정' },
      { page: 4, grade: 4, area: '과학', category: '띄어쓰기·부호' },
      { page: 5, grade: 5, area: '영어', category: '기재 금지' },
      { page: 5, grade: 6, area: '수학', category: '기재 금지' },
      { page: 5, grade: 6, area: '음악', category: '누락' },
      { page: 5, grade: 6, area: '실과', category: '띄어쓰기·부호' },
      { page: 6, grade: 5, area: '행동특성 및 종합의견', category: '띄어쓰기·부호' },
      { page: 6, grade: 6, area: '행동특성 및 종합의견', category: '과장 표현' },
      { page: 6, grade: 6, area: '행동특성 및 종합의견', category: '표현 적절성' },
      { page: 6, grade: 6, area: '행동특성 및 종합의견', category: '학생 이름' },
    ]);
    expect(entries.filter(e => e.structured === 'attendance')).toHaveLength(6);
    expect(entries.find(e => e.grade === 6 && e.area.startsWith('음악'))?.text).toBe('');
    const payload = buildAiPayload(entries);
    expect(payload.chunks.flatMap(chunk => chunk.entryIds)).not.toContain(entries.find(e => e.structured === 'enrollment')!.id);
    expect(payload.chunks.flatMap(chunk => chunk.labels)).toContain('수학 (3학년)');
    expect(payload.chunks.flatMap(chunk => chunk.nodes).join(' ')).not.toContain('서윤이는');
  });

  it('정상 출결 숫자와 진행 중인 학년의 부분 기록을 오류로 표시하지 않는다', async () => {
    const bytes = await readFile(new URL('./fixtures/record-review/normal-elementary.pdf', import.meta.url));
    const { entries, warnings } = await readRecordFile(new File([new Uint8Array(bytes)], 'normal-elementary.pdf'));
    expect(warnings).toEqual([]);
    expect(entries.filter(e => e.structured === 'attendance').map(e => [e.grade, e.text.split(' ')[0]])).toEqual([[1, '190'], [2, '80']]);
    expect(checkRecords(entries, { level: SchoolLevel.ELEMENTARY })).toEqual([]);
  });
});
