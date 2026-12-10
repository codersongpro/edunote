import { describe, expect, it } from 'vitest';
import { SchoolLevel } from '../../types';
import { checkRecords } from '../recordCheck';
import { parseRecordText } from '../recordParse';
import type { RecordEntry } from '../recordParse';

// PDF 표에서 되살린 행("학년 영역 시간<탭>내용")을 읽는 방식. 시연 파일과 다른 가상 학생·학교로 만든다.
const T = '\t';
const sample = [
  '반 3 번호 7 성명 박서준',
  '1. 인적·학적사항',
  `학생정보${T}성명 : 박서준 성별 : 남`,
  '2025년 03월 04일 한빛중학교 제1학년 입학',
  '4. 창의적 체험활동상황',
  `1 자율활동 34${T}학급 환경부원으로 화분을 관리함.`,
  `동아리활동 34${T}(방송반) 교내 방송 대본을 씀.`,
  `진로활동 17${T}`,
  `자율활동 34${T}학급 회의에서 서기를 맡아 기록함.`,
  `동아리활동${T}(방송반) 방송 장비 점검표를 만듦.`,
  `진로활동 17${T}진로 검사 결과를 정리함.`,
  '6. 교과학습발달상황',
  '[1학년]',
  `국어${T}시를 읽고 비유 표현을 찾음.`,
  `과학${T}`,
  '[2학년]',
  `국어${T}설명문의 짜임을 분석함.`,
  '8. 독서활동상황',
  `1 국어${T}(1학기) 어떤 책(어떤 작가)`,
  '9. 행동특성 및 종합의견',
  `1${T}맡은 일을 끝까지 책임짐.`,
  `2${T}`,
  `3${T}친구의 의견을 존중함.`,
].join('\n');

describe('PDF 표 행 읽기', () => {
  const parsed = parseRecordText(sample);
  const byArea = (area: string) => parsed.entries.find(e => e.area === area);

  it('학년 표시가 없는 행은 같은 영역이 다시 나올 때 다음 학년으로 넘긴다', () => {
    expect(parsed.entries.filter(e => ['autonomy', 'club', 'career'].includes(e.kind)).map(e => e.area)).toEqual([
      '자율활동 (1학년)', '동아리활동 (1학년)', '진로활동 (1학년)', '자율활동 (2학년)', '동아리활동 (2학년)', '진로활동 (2학년)',
    ]);
  });

  it('내용이 빈 행은 빈 칸으로, 다른 행에만 있는 시간은 빈 시간 칸으로 표시한다', () => {
    expect(byArea('진로활동 (1학년)')).toMatchObject({ text: '', fromTable: true });
    expect(byArea('동아리활동 (2학년)')?.blankFields).toEqual(['시간']);
    expect(byArea('자율활동 (2학년)')?.blankFields).toBeUndefined();
  });

  it('[N학년] 표시로 세특 학년을 정하고, 빈 세특 칸과 빈 행발 학년을 찾는다', () => {
    expect(byArea('국어 (1학년)')?.kind).toBe('subject');
    expect(byArea('과학 (1학년)')).toMatchObject({ text: '', fromTable: true });
    expect(byArea('국어 (2학년)')?.text).toBe('설명문의 짜임을 분석함.');
    expect(byArea('행동특성 및 종합의견 (2학년)')).toMatchObject({ text: '', kind: 'opinion' });
    expect(byArea('행동특성 및 종합의견 (3학년)')?.text).toBe('친구의 의견을 존중함.');
  });

  it('인적사항과 독서활동은 점검 대상 기록과 섞지 않는다', () => {
    expect(parsed.entries.every(e => e.student === '박서준')).toBe(true);
    expect(parsed.entries.some(e => /입학/.test(e.text))).toBe(false);
    expect(parsed.entries.some(e => e.kind === 'subject' && /어떤 책/.test(e.text))).toBe(false);
  });

  it('점검하면 빈 칸이 누락으로 나온다', () => {
    const issues = checkRecords(parsed.entries, { level: SchoolLevel.MIDDLE });
    const missing = (area: string) => issues.filter(i => i.category === '누락' && parsed.entries.find(e => e.id === i.entryId)?.area === area);
    expect(missing('진로활동 (1학년)')).toHaveLength(1);
    expect(missing('동아리활동 (2학년)')[0].message).toContain("'시간' 칸이 비어 있습니다");
    expect(missing('과학 (1학년)')).toHaveLength(1);
    expect(missing('행동특성 및 종합의견 (2학년)')[0].severity).toBe('error');
  });
});

describe('표 행 항목(출결·수상·봉사·성적)', () => {
  const row: RecordEntry = {
    id: 'r1', student: '박서준', number: '7', area: '수상경력 (글쓰기대회)', kind: 'other', text: '교내 글쓰기대회 금상(1위) 한빛중학교장', fromTable: true,
    tableRow: { blanks: ['수상연월일'], notes: ['미인정 결석 1일의 사유를 특기사항에 적지 않았습니다.'] },
  };
  it('빈 칸과 사유 누락만 알리고 글 규칙(수상 표현·영문 등)은 적용하지 않는다', () => {
    const issues = checkRecords([row], { level: SchoolLevel.MIDDLE });
    expect(issues.map(i => [i.category, i.message])).toEqual([
      ['누락', "'수상연월일' 칸이 비어 있습니다. 빠진 값을 입력해 주세요."],
      ['누락', '미인정 결석 1일의 사유를 특기사항에 적지 않았습니다.'],
    ]);
  });
});
