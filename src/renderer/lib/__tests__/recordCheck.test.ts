import { describe, expect, it } from 'vitest';
import { SchoolLevel } from '../../types';
import { applyIssueFixes, checkRecords, recordIssueGroup, recordIssueKey, similarity } from '../recordCheck';
import type { RecordIssue } from '../recordCheck';
import { classifyArea, makeStudentLabeler, parseCsv, parseRecordTable, parseRecordText, recordStudentKey } from '../recordParse';
import type { RecordEntry } from '../recordParse';

let n = 0;
function entry(partial: Partial<RecordEntry> & { text: string }): RecordEntry {
  const area = partial.area ?? '행동특성 및 종합의견';
  return { id: `t${++n}`, student: '김하늘', number: '1', area, kind: classifyArea(area), fromTable: true, ...partial };
}
const has = (issues: RecordIssue[], category: string, word?: string) =>
  issues.some(i => i.category === category && (!word || i.message.includes(word)));

describe('recordParse', () => {
  it('영역 이름을 종류로 나눈다', () => {
    expect(classifyArea('행동특성 및 종합의견')).toBe('opinion');
    expect(classifyArea('자율·자치활동')).toBe('autonomy');
    expect(classifyArea('동아리활동')).toBe('club');
    expect(classifyArea('진로활동')).toBe('career');
    expect(classifyArea('국어')).toBe('subject');
    expect(classifyArea('과목별 세부능력 및 특기사항')).toBe('subject');
    expect(classifyArea('개인별 세부능력 및 특기사항')).toBe('individual');
    expect(classifyArea('성별')).toBe('other');
  });

  it('가로형 표(학생 1명 = 1행)를 읽는다', () => {
    const rows = parseCsv('번호,성명,자율·자치활동,행동특성 및 종합의견\n1,김하늘,학급 규칙을 정하는 회의에 참여함.,친구를 배려함.\n2,이바다,,책임감이 강함.\n');
    const parsed = parseRecordTable(rows)!;
    expect(parsed.entries).toHaveLength(4);
    expect(parsed.entries[2]).toMatchObject({ student: '이바다', number: '2', kind: 'autonomy', text: '' });
  });

  it('종합일람표 제목 아래 머리글을 읽고 번호로 동명이인을 구분한다', () => {
    const parsed = parseRecordTable([
      ['학교생활기록부 종합일람표'],
      ['학년', '반', '번호', '성명', '주소', '국어', '행동특성 및 종합의견'],
      [4, 1, 1, '김가온', '가상 주소', '읽은 내용을 설명햇음.', '친구의 의견을 존중함.'],
      [4, 1, 2, '김가온', '별도 주소', '글의 중심 내용을 정리함.', ''],
    ])!;
    expect(parsed.entries.map(e => [e.number, e.area])).toEqual([
      ['1', '국어'], ['1', '행동특성 및 종합의견'], ['2', '국어'], ['2', '행동특성 및 종합의견'],
    ]);
    expect(new Set(parsed.entries.map(recordStudentKey)).size).toBe(2);
    expect(parsed.excludedFields).toBe(2);
    expect(checkRecords(parsed.entries, { level: SchoolLevel.ELEMENTARY }).map(({ category }) => category))
      .toEqual(['오타·맞춤법', '누락']);
  });

  it('세로형 표(영역·내용 열)와 병합된 이름 칸을 읽는다', () => {
    const rows = parseCsv('성명,영역,특기사항\n김하늘,국어,글을 읽고 요약함.\n,수학,분수를 이해함.\n이바다,국어,시를 낭송함.\n');
    const parsed = parseRecordTable(rows)!;
    expect(parsed.entries.map(e => `${e.student}/${e.area}`)).toEqual(['김하늘/국어', '김하늘/수학', '이바다/국어']);
  });

  it('글에서 학생과 영역을 나누고 쪽 번호를 지운다', () => {
    const parsed = parseRecordText([
      '1 김하늘', '행동특성 및 종합의견', '친구의 말을 끝까지 듣고', '자기 생각을 차분히 말함.', '- 3 -',
      '2 이바다', '행동특성 및 종합의견: 맡은 일을 끝까지 해냄.',
    ].join('\n'));
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0]).toMatchObject({ student: '김하늘', kind: 'opinion', text: '친구의 말을 끝까지 듣고 자기 생각을 차분히 말함.' });
    expect(parsed.entries[1]).toMatchObject({ student: '이바다', text: '맡은 일을 끝까지 해냄.' });
    expect(parsed.warnings).toHaveLength(0);
  });

  it('이름 가리기는 번호를 우선 쓴다', () => {
    const entries = [entry({ text: 'a' }), entry({ text: 'b', student: '이바다', number: '' })];
    const label = makeStudentLabeler(entries, true);
    expect(label(entries[0])).toBe('1번');
    expect(label(entries[1])).toBe('학생 2');
    expect(makeStudentLabeler(entries, false)(entries[0])).toBe('1번 김하늘');
  });
});

describe('recordCheck', () => {
  const elem = { level: SchoolLevel.ELEMENTARY };
  const middle = { level: SchoolLevel.MIDDLE };

  it('비어 있는 행발은 고쳐야 함으로 표시한다', () => {
    const issues = checkRecords([entry({ text: '' })], elem);
    expect(issues[0]).toMatchObject({ severity: 'error', category: '누락' });
  });

  it('기재 금지 표현을 찾는다', () => {
    const issues = checkRecords([entry({ text: '교내 글짓기 대회에서 금상을 수상함.' })], elem);
    expect(has(issues, '기재 금지')).toBe(true);
  });

  it('중학교 행발 300자 한도를 넘으면 알려 준다', () => {
    const text = `${'성실하게 과제를 수행함. '.repeat(30)}`.trim();
    expect(has(checkRecords([entry({ text })], middle), '글자 수')).toBe(true);
    expect(has(checkRecords([entry({ text })], elem), '글자 수')).toBe(false);
  });

  it('오타·띄어쓰기를 찾고 고칠 수 있다', () => {
    const e = entry({ text: '맡은 역활을 금새 해내며 문제를 해결할수있음.' });
    const issues = checkRecords([e], elem);
    expect(has(issues, '오타·맞춤법', '역할')).toBe(true);
    expect(has(issues, '띄어쓰기·부호', '할 수 있')).toBe(true);
    expect(applyIssueFixes(e.text, issues)).toBe('맡은 역할을 금세 해내며 문제를 해결할 수 있음.');
  });

  it('명확한 오탈자와 빈 칸을 우선 표시하고 문맥 알림은 확인 필요로 분류한다', () => {
    const records = [
      entry({ text: '모둠 활동을 정리햇음. 토익 점수가 있다고 밝힘.' }),
      entry({ text: '', grade: 3 }),
      entry({ text: '친구를 잘 도우며 이를 바탕으로' }),
      entry({ text: '간간히 들려오는 소리에 집중함. 햇볕에 바램 여부를 관찰함. 도구로써의 기능을 살펴보고 통에서 돌을 들어냄.' }),
    ];
    const issues = checkRecords(records, elem);
    expect(issues.filter(issue => recordIssueGroup(issue) === 'priority').map(issue => issue.category))
      .toEqual(['오타·맞춤법', '누락']);
    expect(issues.some(issue => issue.category === '기재 금지' && recordIssueGroup(issue) === 'review')).toBe(true);
    expect(issues.some(issue => issue.message.includes('중간에 끊긴') && recordIssueGroup(issue) === 'review')).toBe(true);
    const typo = issues.find(issue => issue.category === '오타·맞춤법')!;
    const repeated = checkRecords(records, elem).find(issue => issue.category === '오타·맞춤법')!;
    expect(repeated.id).not.toBe(typo.id);
    expect(recordIssueKey(repeated)).toBe(recordIssueKey(typo));
  });

  it('높임말과 평서형 종결을 알려 준다', () => {
    const issues = checkRecords([entry({ text: '친구를 잘 도와줍니다. 수업에 적극적으로 참여한다.' })], elem);
    expect(issues.filter(i => i.category === '문체')).toHaveLength(2);
  });

  it('허용되지 않은 영문과 글머리 기호를 알려 준다', () => {
    const issues = checkRecords([entry({ text: '● Scratch로 게임을 만들고 PPT로 발표함.' })], elem);
    expect(has(issues, '영문·특수문자', 'Scratch')).toBe(true);
    expect(has(issues, '영문·특수문자', 'PPT')).toBe(false);
    expect(has(issues, '영문·특수문자', '글머리')).toBe(true);
  });

  it('자리표시와 다른 학생 이름을 찾는다', () => {
    const a = entry({ text: '○○ 활동에서 이바다와 협력함.' });
    const b = entry({ student: '이바다', number: '2', text: '모둠 활동을 이끎.' });
    const issues = checkRecords([a, b], elem);
    expect(has(issues, '자리표시')).toBe(true);
    expect(issues.some(i => i.category === '학생 이름' && i.severity === 'error')).toBe(true);
  });

  it('학생 간 동일한 내용을 찾는다', () => {
    const text = '수업 시간에 바른 자세로 참여하며 친구의 의견을 존중하고 자신의 생각을 분명하게 말함.';
    const issues = checkRecords([entry({ text }), entry({ student: '이바다', number: '2', text })], elem);
    expect(issues.filter(i => i.category === '학생 간 중복' && i.severity === 'error')).toHaveLength(2);
    expect(similarity(text, `${text} 노력함.`)).toBeGreaterThan(0.85);
  });

  it('임원 재임기간과 날짜 표기를 점검한다', () => {
    const issues = checkRecords([entry({ area: '자율·자치활동', text: '1학기 학급 부회장으로 회의를 이끎. 2026-03-02에 입학식 행사를 도움.' })], elem);
    expect(has(issues, '임원·날짜 표기', '재임 기간')).toBe(true);
    expect(issues.find(i => i.message.includes('나이스 방식'))?.replacement).toBe('2026.03.02.');
    const ok = checkRecords([entry({ area: '자율·자치활동', text: '1학기 학급 부회장(2026.03.01.-2026.08.18.)으로 회의를 이끎.' })], elem);
    expect(has(ok, '임원·날짜 표기')).toBe(false);
  });

  it('초등 스포츠클럽 이름만 적은 경우는 문제로 보지 않는다', () => {
    const issues = checkRecords([entry({ area: '동아리활동', text: '통키반(피구반): 방과후학교스포츠클럽' })], elem);
    expect(issues).toHaveLength(0);
  });

  it('글 형식에서 다른 학생에게 있는 영역이 없으면 알려 준다', () => {
    const mk = (student: string, number: string, area: string) => entry({ student, number, area, text: '성실함.', fromTable: false });
    const entries = [
      mk('김하늘', '1', '행동특성 및 종합의견'), mk('김하늘', '1', '국어'),
      mk('이바다', '2', '행동특성 및 종합의견'), mk('이바다', '2', '국어'),
      mk('박구름', '3', '국어'),
    ];
    const issues = checkRecords(entries, elem);
    expect(issues.some(i => i.category === '누락' && i.severity === 'error')).toBe(true);
  });
});
