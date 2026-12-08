import { describe, expect, it } from 'vitest';
import { SchoolLevel } from '../../types';
import { checkRecords } from '../recordCheck';
import { buildAiPayload, formatChunkForPrompt } from '../recordAiPayload';
import { parseCsv, parsePageFooter, parseRecordTable, parseRecordText } from '../recordParse';

const FOOTER = '학성초등학교 2026년12월08일 2 / 2 반 1 번호 1 성명 김로아 학성초등학교/2026.12.08 10:57/172.25.***.16/송동석';

describe('나이스 머리말·꼬리말', () => {
  it('한 줄로 붙은 꼬리말에서 학생과 가릴 이름을 찾는다', () => {
    const f = parsePageFooter(FOOTER)!;
    expect(f.student).toEqual({ number: '1', name: '김로아' });
    expect(f.names).toEqual(expect.arrayContaining(['학성초등학교', '송동석']));
  });

  it('여러 줄로 나뉜 꼬리말도 각각 알아본다', () => {
    expect(parsePageFooter('학성초등학교 2026년12월08일 2 / 2')).not.toBeNull();
    expect(parsePageFooter('반 1 번호 1 성명 김로아')?.student?.name).toBe('김로아');
    expect(parsePageFooter('학성초등학교/2026.12.08 10:57/172.25.***.16/송동석')?.names).toContain('송동석');
    expect(parsePageFooter('친구의 말을 끝까지 듣고 자기 생각을 말함.')).toBeNull();
  });

  it('꼬리말·인적사항은 기록에 넣지 않고, 꼬리말의 학생으로 앞 내용을 나눈다', () => {
    const parsed = parseRecordText([
      '인적·학적사항',
      '담임 성명: 송동석',
      '주소 서울특별시 강남구 테헤란로 123',
      '생년월일 2014.03.05.',
      '행동특성 및 종합의견',
      '친구의 말을 끝까지 듣고 자기 생각을 차분하게 말함.',
      FOOTER,
      '국어',
      '시를 읽고 느낌을 발표함.',
      '학성초등학교 2026년12월08일 1 / 1 반 1 번호 2 성명 이바다 학성초등학교/2026.12.08 10:57/172.25.***.16/송동석',
    ].join('\n'));
    expect(parsed.entries.map(e => `${e.student}/${e.area}/${e.text}`)).toEqual([
      '김로아/행동특성 및 종합의견/친구의 말을 끝까지 듣고 자기 생각을 차분하게 말함.',
      '이바다/국어/시를 읽고 느낌을 발표함.',
    ]);
    const all = parsed.entries.map(e => e.text).join('\n');
    for (const leaked of ['송동석', '테헤란로', '2014.03.05', '172.25', '학성초등학교']) expect(all).not.toContain(leaked);
    expect(parsed.personalNames).toEqual(expect.arrayContaining(['송동석', '학성초등학교']));
    expect(parsed.excludedFields).toBeGreaterThanOrEqual(5);
  });

  it('표의 인적사항 열은 점검하지 않는다', () => {
    const parsed = parseRecordTable(parseCsv('번호,성명,생년월일,주소,담임,행동특성 및 종합의견\n1,김로아,2014.03.05.,서울시 강남구 테헤란로 1,송동석,성실함이 돋보이며 맡은 일을 끝까지 해냄.\n'))!;
    expect(parsed.entries.map(e => e.area)).toEqual(['행동특성 및 종합의견']);
    expect(parsed.personalNames).toContain('송동석');
  });
});

describe('AI 정밀 점검으로 보내는 내용', () => {
  it('기록 영역 본문만 보내고 이름·학교명·IP·연락처를 가린다', () => {
    const parsed = parseRecordText([
      '1 김로아',
      '행동특성 및 종합의견',
      '학성초등학교 행사에서 이바다와 협력함. 연락처 010-1234-5678 (출력: 172.25.***.16)',
      '2 이바다',
      '국어',
      '송동석 선생님과 시를 읽음.',
      FOOTER,
    ].join('\n'));
    const payload = buildAiPayload(parsed.entries, { personalNames: parsed.personalNames, teacherName: '송동석' });
    const sent = payload.chunks.map(formatChunkForPrompt).join('\n');
    for (const leaked of ['김로아', '이바다', '송동석', '학성초등학교', '010-1234', '172.25']) expect(sent).not.toContain(leaked);
    expect(sent).toContain('학생');
    expect(sent).toContain('○○○');
  });

  it('영역을 알 수 없는 글은 보내지 않는다', () => {
    const parsed = parseRecordText('1 김로아\n어딘가에 적힌 메모입니다\n행동특성 및 종합의견\n성실함.');
    const payload = buildAiPayload(parsed.entries);
    expect(payload.excludedOther).toBe(1);
    expect(payload.chunks.flatMap(c => c.labels)).toEqual(['행동특성 및 종합의견']);
  });
});

describe('누락·오타 점검 보강', () => {
  const run = (text: string, area = '행동특성 및 종합의견') =>
    checkRecords([{ id: 'x', student: '김로아', number: '1', area, kind: area.includes('행동') ? 'opinion' : 'subject', text, fromTable: true }], { level: SchoolLevel.ELEMENTARY });

  it('끊긴 문장과 빈 괄호를 누락으로 알려 준다', () => {
    expect(run('친구의 말을 끝까지 듣고 자기 생각을').some(i => i.category === '누락')).toBe(true);
    expect(run('학급 부회장( )으로 회의를 이끎.').some(i => i.category === '누락')).toBe(true);
    expect(run('수업에 성실하게 참여하고.').some(i => i.message.includes('연결 어미'))).toBe(true);
    expect(run('비판적 사고.').some(i => i.message.includes('연결 어미'))).toBe(false);
  });

  it('같은 낱말 반복과 조사 겹침을 오타로 알려 준다', () => {
    const issues = run('친구를 친구를 도와 줌. 책을을 읽음.');
    expect(issues.filter(i => i.category === '오타·맞춤법').length).toBeGreaterThanOrEqual(2);
  });

  it('맞춤법 사전을 넓혔다', () => {
    const issues = run('참여률이 높고 꾸준이 노력함.');
    expect(issues.map(i => i.replacement)).toEqual(expect.arrayContaining(['참여율', '꾸준히']));
  });
});
