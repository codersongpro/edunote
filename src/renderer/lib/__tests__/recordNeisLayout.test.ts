// 나이스 학교생활기록부Ⅱ PDF를 글로 뽑은 모양(여러 쪽·여러 학생·쪽마다 꼬리말)으로 파서를 확인한다.
import { describe, expect, it } from 'vitest';
import { parseRecordText, splitSourceLines } from '../recordParse';
import { rangesInSource, wholeEntryRanges } from '../recordSource';
import { applyRecordEntryFixes, checkRecords } from '../recordCheck';
import { buildAiPayload, findRecordAiSuggestionStart } from '../recordAiPayload';
import { SchoolLevel } from '../../types';

const student = (name: string, no: string, teacher1: string, teacher2: string, opinion: string[]) => [
  // 1쪽
  '학교생활세부사항기록부(학교생활기록부Ⅱ)',
  '졸업 대장 번호',
  '구분 반 번호 담임성명',
  `1 1 ${no} ${teacher1}`,
  `2 1 ${no} ${teacher2}`,
  '1. 인적·학적사항',
  `학생정보 성명 : ${name} 성별 : 여`,
  '주소 : 울산광역시 북구 어딘가로 12',
  '2. 출결상황',
  '학년 수업일수 결석일수 지각 조퇴 결과 특기사항',
  '1 190 0 0 0 0 개근',
  '3. 창의적 체험활동상황',
  '학년 영역 시간 특기사항',
  '1 자율활동 30 학급 규칙을 정하는 회의에서 의견을 차분하게 말함.',
  '동아리활동 34 독서 동아리에서 책을 읽고 느낀 점을 발표함.',
  '진로활동 20 여러 직업을 조사하고 자신의 흥미를 탐색함.',
  `학성초등학교 2026년12월08일 1 / 2 반 1 번호 ${no} 성명 ${name} 학성초등학교/2026.12.08 10:57/172.25.***.16/송동석`,
  // 2쪽
  '4. 교과학습발달상황',
  '학년 과목 교과학습발달상황',
  '1 국어 글을 읽고 중심 생각을 찾아 정리함.',
  '수학 덧셈과 뺄셈의 원리를 이해하고 문제를 해결함.',
  '5. 행동특성 및 종합의견',
  '학년 행동특성 및 종합의견',
  `1 ${opinion[0]}`,
  ...opinion.slice(1),
  `학성초등학교 2026년12월08일 2 / 2 반 1 번호 ${no} 성명 ${name} 학성초등학교/2026.12.08 10:57/172.25.***.16/송동석`,
];

const text = [
  ...student('김로아', '1', '이경숙', '송동석', ['친구의 이야기를 끝까지 듣고 자신의 생각을', '차분하게 말함. 맡은 일을 끝까지 해냄.']),
  ...student('박하늘', '2', '이경숙', '송동석', ['모둠 활동에서 친구들을 도우며 협력함.']),
].join('\n');

describe('나이스 생기부 PDF 모양', () => {
  const parsed = parseRecordText(text);
  const byStudent = (name: string) => parsed.entries.filter(e => e.student === name);

  it('여러 쪽·여러 학생을 모두 학생별로 나눈다', () => {
    expect(new Set(parsed.entries.map(e => e.student))).toEqual(new Set(['김로아', '박하늘']));
    for (const name of ['김로아', '박하늘']) {
      const areas = byStudent(name).map(e => e.area);
      expect(areas).toEqual(expect.arrayContaining(['자율활동 (1학년)', '동아리활동 (1학년)', '진로활동 (1학년)', '국어 (1학년)', '수학 (1학년)', '행동특성 및 종합의견 (1학년)']));
    }
  });

  it('행발이 있으면 비어 있다고 하지 않고, 쪽이 넘어가도 한 글로 잇는다', () => {
    const opinions = byStudent('김로아').filter(e => e.kind === 'opinion');
    expect(opinions).toHaveLength(1);
    expect(opinions[0].text.replace(/\s+/g, ' ')).toBe('친구의 이야기를 끝까지 듣고 자신의 생각을 차분하게 말함. 맡은 일을 끝까지 해냄.');
    const issues = checkRecords(parsed.entries, { level: SchoolLevel.ELEMENTARY });
    expect(issues.some(i => /비어 있습니다/.test(i.message))).toBe(false);
  });

  it('담임 표·졸업대장번호·문서 제목·꼬리말은 본문에 남지 않는다', () => {
    const all = parsed.entries.map(e => `${e.area} ${e.text}`).join('\n');
    for (const w of ['이경숙', '송동석', '담임', '졸업', '학교생활세부사항기록부', '172.25', '학성초등학교', '울산']) expect(all).not.toContain(w);
    expect(parsed.entries.some(e => e.kind === 'other' && e.area === '본문')).toBe(false);
    expect(parsed.personalNames).toEqual(expect.arrayContaining(['이경숙', '송동석']));
  });

  it('AI로 보내는 글에도 담임·학교·학생 이름이 없다', () => {
    const payload = buildAiPayload(parsed.entries, { personalNames: parsed.personalNames });
    const sent = JSON.stringify(payload.chunks);
    for (const w of ['이경숙', '송동석', '김로아', '박하늘', '학성초등학교', '172.25']) expect(sent).not.toContain(w);
  });

  it('행발이 정말 비었으면 알려 준다', () => {
    const empty = parseRecordText(text.replace('1 모둠 활동에서 친구들을 도우며 협력함.', ''));
    const issues = checkRecords(empty.entries, { level: SchoolLevel.ELEMENTARY });
    const flagged = issues.filter(i => /행동특성 및 종합의견이 비어/.test(i.message)).map(i => empty.entries.find(e => e.id === i.entryId)?.student);
    expect(flagged).toEqual(['박하늘']);
  });

  it('담임 표 머리글과 행이 한 줄로 붙어 나와도 담임 이름을 뺀다', () => {
    const one = parseRecordText('1 김로아\n학교생활세부사항기록부(학교생활기록부Ⅱ) 졸업 대장 번호 구분 반 번호 담임성명 1 1 1 이경숙 2 1 1 송동석\n행동특성 및 종합의견\n성실함.');
    expect(one.entries.map(e => e.text).join(' ')).not.toMatch(/이경숙|송동석/);
    expect(one.personalNames).toEqual(expect.arrayContaining(['이경숙', '송동석']));
  });
});

describe('표 칸 글자가 칸 가운데에 찍힌 PDF', () => {
  it('학년 표시가 글 중간에 나와도 학년별로 바르게 나눈다', () => {
    const parsed = parseRecordText([
      '1 김로아',
      '5. 행동특성 및 종합의견',
      '학년 행동특성 및 종합의견',
      '친구의 이야기를 끝까지 듣고',
      '1 자신의 생각을 차분하게 말함.',
      '맡은 일을 끝까지 해냄.',
      '모둠 활동에서 친구를',
      '2 도우며 협력함.',
      '규칙을 잘 지킴.',
    ].join('\n'));
    const opinions = parsed.entries.filter(e => e.kind === 'opinion').map(e => [e.area, e.text.replace(/\s+/g, ' ')]);
    expect(opinions).toEqual([
      ['행동특성 및 종합의견 (1학년)', '친구의 이야기를 끝까지 듣고 자신의 생각을 차분하게 말함. 맡은 일을 끝까지 해냄.'],
      ['행동특성 및 종합의견 (2학년)', '모둠 활동에서 친구를 도우며 협력함. 규칙을 잘 지킴.'],
    ]);
  });

  it('창체 영역 이름이 글 중간에 나와도 영역별로 나눈다', () => {
    const parsed = parseRecordText([
      '1 김로아',
      '3. 창의적 체험활동상황',
      '학년 영역 시간 특기사항',
      '1 자율활동 30 학급 회의에서 의견을 말함.',
      '독서 동아리에서 책을',
      '동아리활동 34 읽고 느낀 점을 발표함.',
    ].join('\n'));
    expect(parsed.entries.map(e => [e.area, e.text.replace(/\s+/g, ' ')])).toEqual([
      ['자율활동 (1학년)', '학급 회의에서 의견을 말함.'],
      ['동아리활동 (1학년)', '독서 동아리에서 책을 읽고 느낀 점을 발표함.'],
    ]);
  });
});

describe('원문 위치', () => {
  const expectSegmentsMatch = (source: string) => {
    const lines = splitSourceLines(source);
    const parsed = parseRecordText(source);
    for (const e of parsed.entries) {
      for (const seg of e.segments ?? []) {
        expect(lines[seg.line].slice(seg.lineOffset, seg.lineOffset + seg.length)).toBe(e.text.slice(seg.textOffset, seg.textOffset + seg.length));
      }
      // 조각 사이 이음 글자(줄바꿈 자리) 하나씩을 빼면 항목 글 전체가 조각으로 덮인다.
      const covered = (e.segments ?? []).reduce((n, s) => n + s.length, 0);
      if (e.text) expect(covered + (e.segments!.length - 1)).toBe(e.text.length);
    }
    return parsed;
  };

  it('나이스 모양 글의 모든 항목 글자가 원문 줄의 같은 글자를 가리킨다', () => {
    expectSegmentsMatch(text);
  });

  it('칸 가운데 표시로 글을 옮겨도 원문 위치가 맞다', () => {
    const parsed = expectSegmentsMatch(['1 김로아', '5. 행동특성 및 종합의견', '학년 행동특성 및 종합의견', '친구의 이야기를 끝까지 듣고', '1 자신의 생각을 차분하게 말함.', '모둠 활동에서 친구를', '2 도우며 협력함.'].join('\n'));
    const second = parsed.entries.find(e => e.area.endsWith('(2학년)'))!;
    expect(rangesInSource(second, 0, second.text.length).map(r => r.line)).toEqual([5, 6]);
  });
});

describe('쪽을 넘어가며 이어지는 문장', () => {
  const foot = (p: string) => `학성초등학교 2026년12월08일 ${p} / 2 반 1 번호 1 성명 김로아 학성초등학교/2026.12.08 10:57/172.25.***.16/송동석`;
  const build = (nextPage: string[]) => ['3. 창의적 체험활동상황', '학년 창의적 체험활동상황', '영역 특기사항',
    '공동체에 적극 참여하는 태도가 돋보임.',
    '1 자율·자치활동 ((1-3학년) 텃밭키친) 위생 수칙을 지키며 재료를 손질함.',
    '자신의 학교생활과 놀이 경험을 돌아보며 강점을 찾아 정리하고, 이를 바탕으로', foot('1'),
    '학년 창의적 체험활동상황', '영역 특기사항', ...nextPage, foot('2')].join('\n');
  const continued = '앞으로 하고 싶은 일을 그림과 글로 구체화하는 진로 탐색 태도가 돋보임.';
  const layouts: Record<string, string[]> = {
    '다음 영역 이름과 한 줄': [`동아리활동 ${continued}`, '진로활동'],
    '학년 숫자와 한 줄': [`1 ${continued}`, '동아리활동', '진로활동'],
    '학년·영역과 한 줄': [`1 동아리활동 ${continued}`, '진로활동'],
    '영역 이름 다음 줄': ['동아리활동', `1 ${continued}`, '진로활동'],
  };
  for (const [name, nextPage] of Object.entries(layouts)) {
    it(`${name}: 앞 쪽 문장에 이어 붙이고 끊긴 문장으로 알리지 않는다`, () => {
      const source = build(nextPage);
      const parsed = parseRecordText(source);
      const autonomy = parsed.entries.find(e => e.kind === 'autonomy')!;
      expect(autonomy.text.replace(/\s+/g, ' ')).toBe(`공동체에 적극 참여하는 태도가 돋보임. ((1-3학년) 텃밭키친) 위생 수칙을 지키며 재료를 손질함. 자신의 학교생활과 놀이 경험을 돌아보며 강점을 찾아 정리하고, 이를 바탕으로 ${continued}`);
      expect(parsed.entries.find(e => e.kind === 'club')?.text).toBe('');
      const issues = checkRecords(parsed.entries, { level: SchoolLevel.ELEMENTARY });
      expect(issues.filter(i => i.category === '누락' && i.entryId === autonomy.id)).toEqual([]);
      const lines = splitSourceLines(source);
      for (const seg of autonomy.segments ?? []) {
        expect(lines[seg.line].slice(seg.lineOffset, seg.lineOffset + seg.length)).toBe(autonomy.text.slice(seg.textOffset, seg.textOffset + seg.length));
      }
    });
  }

  it('쪽이 바뀌지 않았는데 문장이 끊겼으면 그대로 알린다', () => {
    const parsed = parseRecordText(['1 김로아', '행동특성 및 종합의견', '친구를 잘 도우며 이를 바탕으로'].join('\n'));
    const issues = checkRecords(parsed.entries, { level: SchoolLevel.ELEMENTARY });
    expect(issues.some(i => /중간에 끊긴/.test(i.message))).toBe(true);
  });
});

describe('교과 표 마지막 행의 안전한 생활', () => {
  const header = '학년 과 목 교과학습발달상황';
  const parse = (safetyRow?: string) => {
    const rows: Array<[number, number, string]> = [
      [0, 180, '1 김로아'],
      [0, 170, '5. 교과학습발달상황'],
      [0, 150, header],
      [0, 130, '바른 생활 학교 규칙을'],
      [0, 124, '1'],
      [0, 118, '친구들에게 소개함.'],
      [0, 97, '즐거운 생활 노랫말을 바꾸어 부름.'],
      ...(safetyRow === undefined ? [] : [[0, 76, safetyRow] as [number, number, string]]),
      [1, 780, header],
      [1, 759, '받침이 있는 글자를 읽고'],
      [1, 752, '국어'],
      [1, 745, '글의 중심을 파악함.'],
    ];
    const lines = rows.map(([page, baseline, text]) => ({ page, baseline, text }));
    const { entries } = parseRecordText(lines.map(l => l.text).join('\n'), [], lines);
    return { lines, entries };
  };

  it.each(['안전한 생활', '안전한생활'])('%s 공란을 1학년 원문 위치에서 표시한다', area => {
    const { entries, lines } = parse(area);
    const safety = entries.find(e => e.area === `${area} (1학년)`)!;
    expect(safety).toMatchObject({ grade: 1, kind: 'subject', text: '', fromTable: true });
    expect(wholeEntryRanges(safety, lines).map(range => lines[range.line])).toEqual([lines[7]]);
    expect(lines[7]).toMatchObject({ text: area, page: 0 });
    expect(entries.find(e => e.area.startsWith('즐거운 생활'))?.text).toBe('노랫말을 바꾸어 부름.');
    expect(entries.find(e => e.area === '국어')?.text).toBe('받침이 있는 글자를 읽고 글의 중심을 파악함.');
    expect(checkRecords(entries, { level: SchoolLevel.ELEMENTARY }).filter(i => i.category === '누락'))
      .toEqual([expect.objectContaining({ entryId: safety.id })]);
  });

  it.each([undefined, '안전한 생활 횡단보도 이용 규칙을 지킴.'])('행이 생략되었거나 내용이 있으면 누락을 표시하지 않는다 (%s)', safetyRow => {
    const { entries } = parse(safetyRow);
    expect(checkRecords(entries, { level: SchoolLevel.ELEMENTARY }).filter(i => i.category === '누락')).toEqual([]);
  });
});

describe('PDF 쪽 경계와 본문의 줄바꿈', () => {
  it('앞 과목의 문장이 끊겼어도 다음 쪽의 새 과목 본문을 옮기지 않는다', () => {
    const lines = [
      { page: 0, text: '1 김로아' },
      { page: 0, text: '5. 교과학습발달상황' },
      { page: 0, text: '1 즐거운 생활 놀이에 참여하며' },
      { page: 1, text: '학년 과 목 교과학습발달상황' },
      { page: 1, text: '국어 글을 읽고 줄거리를 파악함.' },
    ];
    const { entries } = parseRecordText(lines.map(l => l.text).join('\n'), [], lines);
    expect(entries.map(entry => entry.text)).toEqual(['놀이에 참여하며', '글을 읽고 줄거리를 파악함.']);
  });

  it('AI와 규칙에서 줄을 잇기 위해 생긴 공백만 제외한다', () => {
    const lines = [
      { page: 0, text: '1 김로아' },
      { page: 0, text: '5. 교과학습발달상황' },
      { page: 0, text: '2 국어 설명햇음. 회의에' },
      { page: 0, text: '서 친구의 말을 경청' },
      { page: 0, text: '함. 친구의 발표를 경청 함.' },
    ];
    const { entries } = parseRecordText(lines.map(l => l.text).join('\n'), [], lines);
    const record = entries[0];
    expect(findRecordAiSuggestionStart(record, '회의에 서', '회의에서')).toBeNull();
    expect(findRecordAiSuggestionStart(record, '경청 함', '경청함')).toBe(record.text.lastIndexOf('경청 함'));
    expect(findRecordAiSuggestionStart(record, '회의에 서 친구의', '회의에서 친구 의')).toBe(record.text.indexOf('회의에'));
    const issues = checkRecords(entries, { level: SchoolLevel.ELEMENTARY });
    expect(issues.filter(i => i.replacement === '경청함').map(i => i.start)).toEqual([record.text.lastIndexOf('경청 함')]);
    const edits = [{ ...issues.find(i => i.replacement === '했음')!, start: 0, end: 5, replacement: '설명함' }];
    const edited = { ...record, ...applyRecordEntryFixes(record, edits) };
    expect(findRecordAiSuggestionStart(edited, '회의에 서', '회의에서')).toBeNull();
    const plain = parseRecordText(lines.map(l => l.text).join('\n')).entries[0];
    expect(findRecordAiSuggestionStart(plain, '회의에 서', '회의에서')).toBe(plain.text.indexOf('회의에'));
  });
});
