import { describe, expect, it } from 'vitest';
import { SchoolLevel } from '../../types';
import { checkRecords } from '../recordCheck';
import type { RecordEntry } from '../recordParse';

// 시연 파일에 없는 가상 학생·문장으로 일반 규칙을 확인한다.
let n = 0;
const entry = (over: Partial<RecordEntry>): RecordEntry => ({
  id: `e${++n}`, student: '최유진', number: '3', area: '국어', kind: 'subject', text: '', fromTable: false, ...over,
});
const run = (text: string, over: Partial<RecordEntry> = {}, level = SchoolLevel.HIGH) => checkRecords([entry({ text, ...over })], { level });
const hit = (issues: ReturnType<typeof run>, category: string, word: string) =>
  issues.some(i => i.category === category && i.message.includes(word));

describe('기재 금지 표현(일반 규칙)', () => {
  it('사교육: 학원·과외·학습지·도장', () => {
    expect(hit(run('영어 학원에서 배운 문법을 설명함.'), '기재 금지', '영어 학원')).toBe(true);
    expect(hit(run('주말마다 다니는 합기도장에서 익힌 낙법을 시범 보임.'), '기재 금지', '합기도장')).toBe(true);
    expect(hit(run('과외 선생님과 풀던 문제를 소개함.'), '기재 금지', '과외')).toBe(true);
    expect(hit(run('대학원 진학을 목표로 연구 과정을 조사함.'), '기재 금지', '학원')).toBe(false);
  });

  it('부모의 직업·지위를 드러내는 말', () => {
    expect(hit(run('약사인 어머니의 조언으로 약의 성분을 조사함.'), '기재 금지', '부모')).toBe(true);
    expect(hit(run('아빠가 운영하시는 식당에서 위생 관리를 관찰함.'), '기재 금지', '부모')).toBe(true);
    expect(hit(run('부모님께 감사 편지를 씀.'), '기재 금지', '부모')).toBe(false);
  });

  it('상호명·방송 프로그램·외부 기관 주최 활동', () => {
    expect(hit(run('카카오 본사 견학에서 서비스 기획 과정을 들음.'), '기재 금지', '상호명')).toBe(true);
    expect(hit(run("방송 프로그램 '과학 탐험대'를 보고 실험을 따라 함."), '기재 금지', '상호명')).toBe(true);
    expect(hit(run('한빛시청소년문화의집 주최 과학 캠프에 참여함.'), '기재 금지', '교외 기관')).toBe(true);
  });
});

describe('표기 규칙', () => {
  it('꾸밈용 특수문자와 문장 끝 물결표', () => {
    const issues = run('발표를 마치고 박수를 받음☺ 실험 결과를 정리함~ 원인 ⇒ 결과 순서로 설명함.');
    expect(issues.filter(i => i.category === '영문·특수문자').map(i => i.message)).toEqual([
      '특수문자는 쓰지 않습니다: ☺',
      '문장 끝에 물결표(~)를 쓰지 않습니다. 마침표로 끝내 주세요.',
      '특수문자는 쓰지 않습니다: ⇒',
    ]);
  });

  it('명사형이 아닌 평서형 종결(과거·현재)', () => {
    const issues = run('토론에서 근거를 들어 반박했다. 실험 기구를 정리해 두었다. 모둠을 이끈다.');
    expect(issues.filter(i => i.category === '문체').map(i => i.message.split(': ')[1])).toEqual(['했다', '었다', '끈다']);
    expect(run('토론에서 근거를 들어 반박함. 바다 생물을 조사함.').filter(i => i.category === '문체')).toHaveLength(0);
  });

  it("'명사 + 있다' 띄어쓰기, 한 글자 수식 문자는 영문으로 보지 않음", () => {
    expect(hit(run('관심있는 주제를 골라 발표함.'), '띄어쓰기·부호', '관심 있')).toBe(true);
    expect(run('직선 y=x에 대칭인 점을 구하고 pH 값을 측정함.').some(i => i.category === '영문·특수문자')).toBe(false);
  });
});

describe('학생 이름·동아리 시간', () => {
  it('성을 뺀 이름으로 부르는 말을 찾는다', () => {
    expect(hit(run('유진이는 실험을 꼼꼼히 기록함.'), '학생 이름', '유진이는')).toBe(true);
    expect(hit(run('유진은 토론에서 근거를 정리함.'), '학생 이름', '유진은')).toBe(true);
    const twoChar = checkRecords([entry({ student: '남궁하린', text: '하린이가 모둠을 이끔.' })], { level: SchoolLevel.HIGH });
    expect(hit(twoChar, '학생 이름', '하린이가')).toBe(true);
  });

  it('동아리를 "(이름)(N시간)"으로 적는 양식이면 시간이 빠진 동아리를 찾는다', () => {
    const issues = checkRecords([
      entry({ area: '동아리활동 (1학년)', kind: 'club', text: '(합창반)(30시간) 화음을 맞추어 노래함.' }),
      entry({ area: '동아리활동 (2학년)', kind: 'club', text: '(천문반) 별자리 관측 일지를 씀.' }),
    ], { level: SchoolLevel.ELEMENTARY });
    expect(issues.filter(i => i.message.includes('동아리 이수 시간'))).toHaveLength(1);
    // 시간 칸이 따로 있는 양식(모든 동아리에 시간 표기가 없음)은 알리지 않는다
    expect(checkRecords([entry({ kind: 'club', text: '(천문반) 별자리 관측 일지를 씀.' })], { level: SchoolLevel.MIDDLE })
      .some(i => i.message.includes('동아리 이수 시간'))).toBe(false);
  });
});
