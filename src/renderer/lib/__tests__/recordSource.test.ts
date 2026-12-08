import { describe, expect, it } from 'vitest';
import { joinPdfLine, pdfBoxesForRanges, rangesInSource, wholeEntryRanges } from '../recordSource';
import type { RecordSource } from '../recordSource';

describe('원문 위치 표시', () => {
  it('PDF 조각을 이은 줄은 기존 방식(띄어쓰기로 잇고 공백 정리)과 같고 글자마다 조각을 기억한다', () => {
    const parts = [{ item: 0, s: '  학급  회의에서' }, { item: 1, s: '왠일' }, { item: 2, s: ' 인지 ' }];
    const joined = joinPdfLine(parts);
    expect(joined.text).toBe(parts.map(p => p.s).join(' ').replace(/\s+/g, ' ').trim());
    expect(joined.itemOf.length).toBe(joined.text.length);
    const at = joined.text.indexOf('왠일');
    expect(joined.itemOf.slice(at, at + 2)).toEqual([1, 1]);
    expect(joined.posOf.slice(at, at + 2)).toEqual([0, 1]);
  });

  it('오류 글자 구간을 쪽 위 상자로 바꾸고, 한글은 넓게·띄어쓰기는 좁게 어림한다', () => {
    const line = joinPdfLine([{ item: 0, s: '말하고. 왠일인지' }]);
    const source: RecordSource = {
      id: 's', fileName: 'a.pdf', kind: 'pdf',
      lines: [{ ...line, page: 0 }],
      pdf: { data: new Uint8Array(), pages: [{ width: 600, height: 800, items: [{ left: 0.1, top: 0.2, width: 0.4, height: 0.02, length: line.text.length, text: line.text }] }] },
    };
    const from = line.text.indexOf('왠일');
    const [box] = pdfBoxesForRanges(source, [{ line: 0, from, to: from + 2 }]);
    expect(box.page).toBe(0);
    expect(box.top).toBe(0.2);
    // 앞 글자: 한글 3 + 마침표 + 띄어쓰기 → 비율로 어림한 시작점
    const weights = 3 + 0.35 + 0.3;
    const total = weights + 4;
    expect(box.left).toBeCloseTo(0.1 + 0.4 * (weights / total), 5);
    expect(box.width).toBeCloseTo(0.4 * (2 / total), 5);
  });

  it('항목 글 구간을 여러 줄 원문 구간으로 나누고, 빈 항목은 제목 줄을 가리킨다', () => {
    const ref = { segments: [{ line: 3, lineOffset: 2, textOffset: 0, length: 5 }, { line: 4, lineOffset: 0, textOffset: 6, length: 4 }] };
    expect(rangesInSource(ref, 3, 8)).toEqual([{ line: 3, from: 5, to: 7 }, { line: 4, from: 0, to: 2 }]);
    expect(wholeEntryRanges({ text: '', headingLine: 1 }, [{ text: 'a' }, { text: '행동특성 및 종합의견' }])).toEqual([{ line: 1, from: 0, to: 11 }]);
  });
});
