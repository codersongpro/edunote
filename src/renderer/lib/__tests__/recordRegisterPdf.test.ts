import { expect, it } from 'vitest';
import { SchoolLevel } from '../../types';
import { checkRecords } from '../recordCheck';
import { parseRecordRegisterPdf } from '../recordRegisterPdf';
import type { GridRect } from '../recordRegisterPdf';
import type { PdfPageInfo } from '../recordSource';

const columns = [0.03, 0.06, 0.11, 0.46, 0.71, 0.93, 0.97];
type Text = [number, number, string];

function page(rows: number[], bottom: number, text: Text[]) {
  const labels = ['번호', '성명', '교과학습발달상황', '자율·자치/동아리/진로활동', '행동특성 및 종합의견', '수업일수'];
  const heading: Text[] = labels.map((label, index) => [columns[index] + 0.003, 0.14, label]);
  const pageInfo: PdfPageInfo = {
    width: 1000,
    height: 800,
    items: [...heading, ...text].map(([left, top, value]) => ({ left, top, text: value, height: 0.01, width: 0.02, length: value.length })),
  };
  const grid: GridRect[] = [
    ...[0.1, 0.2, ...rows].map(y => ({ left: columns[0], right: columns.at(-1)!, top: y, bottom: y + 0.001 })),
    ...columns.map(x => ({ left: x, right: x + 0.001, top: 0.1, bottom })),
  ];
  return { pageInfo, grid };
}

it('하단 테두리가 열린 행을 다음 쪽과 연결하고 다음 학생과 공란을 구분한다', () => {
  const a = page([], 0.8, [
    [0.04, 0.65, '1'], [0.07, 0.65, '김민서'], [0.94, 0.65, '190'],
    [0.12, 0.3, '국어 : 내용을 친구에게 설명할수 있음.'], [0.5, 0.3, '자율활동 : 회의에'],
  ]);
  const b = page([0.39, 0.8], 0.8, [
    [0.12, 0.24, '과학 : 실험 보고서를 작성함.'], [0.5, 0.24, '서 자신의 의견을 말함.'],
    [0.5, 0.28, '동아리활동 :'],
    [0.04, 0.6, '2'], [0.07, 0.6, '박가온'],
    [0.12, 0.41, '국어 : 글의 중심을 찾음.'], [0.5, 0.41, '동아리활동 : 동료와 함께 활동함.'],
    [0.72, 0.42, '친구의 이야기를 경청함.'],
  ]);
  const { parsed, lines } = parseRecordRegisterPdf([a.pageInfo, b.pageInfo], [a.grid, b.grid], 4);
  expect(parsed.warnings).toEqual([]);
  const entries = parsed.entries;
  expect(entries.map(e => [e.number, e.area, e.text])).toEqual([
    ['1', '출결 수업일수', '190'],
    ['1', '국어', '내용을 친구에게 설명할수 있음.'],
    ['1', '과학', '실험 보고서를 작성함.'],
    ['1', '자율활동', '회의에 서 자신의 의견을 말함.'],
    ['1', '동아리활동', ''],
    ['2', '출결 수업일수', ''],
    ['2', '국어', '글의 중심을 찾음.'],
    ['2', '동아리활동', '동료와 함께 활동함.'],
    ['2', '행동특성 및 종합의견', '친구의 이야기를 경청함.'],
  ]);
  expect(entries[3].pdfWrapOffsets).toEqual([3]);
  expect(lines[entries[4].headingLine!].page).toBe(1);
  expect(lines[entries[5].headingLine!].pdfBox).toMatchObject({ page: 1, left: 0.93 });
  const areas = new Map(entries.map(e => [e.id, `${e.number}번 ${e.area}`]));
  expect(checkRecords(entries, { level: SchoolLevel.ELEMENTARY }).map(i => [areas.get(i.entryId), i.category])).toEqual([
    ['1번 국어', '띄어쓰기·부호'], ['1번 동아리활동', '누락'], ['2번 출결 수업일수', '누락'],
  ]);
});
