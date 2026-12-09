// 시연용 나이스 생기부 PDF(가상 학생 3명: 중1·초4·고1)를 pdf.js로 뽑은 글로 파서·점검을 확인한다.
// 표 칸(출결·수상·학교폭력·성적·봉사·독서)은 점검하지 않고, 과목·영역 이름이 칸 가운데 찍혀도 글을 바르게 나눈다.
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { parseRecordText } from '../recordParse';
import { checkRecords } from '../recordCheck';
import { SchoolLevel } from '../../types';

const load = (name: string) => readFileSync(join(__dirname, 'fixtures', `neis-demo-${name}.txt`), 'utf8');
const run = (name: string, level: SchoolLevel) => {
  const parsed = parseRecordText(load(name));
  const issues = checkRecords(parsed.entries, { level });
  const area = (id: string) => parsed.entries.find(e => e.id === id)?.area ?? '';
  return { parsed, issues, found: issues.map(i => `${area(i.entryId)}|${i.category}|${i.message}`) };
};
const text = (r: ReturnType<typeof run>, area: string) => r.parsed.entries.find(e => e.area === area)?.text.replace(/\s+/g, ' ') ?? null;

describe('시연용 나이스 생기부 PDF', () => {
  const mid = run('mid1', SchoolLevel.MIDDLE);
  const elem = run('elem4', SchoolLevel.ELEMENTARY);
  const high = run('high1', SchoolLevel.HIGH);

  it('학생을 쪽 꼬리말의 번호·이름으로 정하고 목차를 학생으로 보지 않는다', () => {
    for (const [r, name, no] of [[mid, '윤지아', '9'], [elem, '이도윤', '12'], [high, '정민재', '15']] as const) {
      expect(new Set(r.parsed.entries.map(e => `${e.number} ${e.student}`))).toEqual(new Set([`${no} ${name}`]));
    }
  });

  it('과목·영역 칸을 바르게 나눈다', () => {
    expect(mid.parsed.entries.map(e => e.area)).toEqual([
      '자율·자치활동 (1학년)', '동아리활동 (1학년)', '진로활동 (1학년)',
      '국어', '사회', '도덕', '수학', '과학', '정보', '영어', '체육', '음악', '미술',
      '자유학기 주제선택활동 (1학년)', '자유학기 진로탐색활동 (1학년)', '행동특성 및 종합의견',
    ]);
    expect(high.parsed.entries.filter(e => e.kind === 'subject').map(e => e.area)).toEqual([
      '공통국어1', '공통수학1', '공통영어1', '한국사1', '통합사회1', '통합과학1', '과학탐구실험1',
      '공통국어2', '공통수학2', '공통영어2', '한국사2', '통합사회2', '통합과학2', '과학탐구실험2', '체육1', '음악', '체육2', '미술',
    ]);
    expect(text(mid, '과학')).toBe('Scratch를 활용한 블록 코딩 수업에서 순차, 선택, 반복 구조를 이해하고 분리배출 안내 게임을 제작함.');
    expect(text(mid, '사회')).toMatch(/^지도 읽기 단원에서.*하여 설명함\.$/);
    expect(text(mid, '자율·자치활동 (1학년)')).toMatch(/방 법을 정리함\.$/);
    expect(text(high, '공통영어1')).toMatch(/^환경 문제를 다룬 지문을.*완성도를 높임\.$/);
    expect(text(high, '공통국어2')).toMatch(/^문학 작품의 사회·문화적 맥락/);
    expect(text(high, '동아리활동 (1학년)')).toMatch(/^\(과학탐구반\).*발생량 을 온도별로/);
    expect(text(elem, '음악 (4학년)')).toBe('');
    expect(text(elem, '미술 (4학년)')).toMatch(/^주변의 풍경을/);
  });

  it('표 칸(출결·수상·학교폭력·성적·봉사·독서)은 오류로 잡지 않는다', () => {
    const all = [...mid.found, ...elem.found, ...high.found].join('\n');
    expect(all).not.toMatch(/같은 낱말이 연달아/);
    expect(all).not.toMatch(/문장 부호 앞에 빈칸/);
    expect(all).not.toMatch(/은상|금상|장려상|우수상|동상|경시대회|자격증|대회/);
    expect(all).not.toMatch(/: [A-EP]$/m);
    expect(all).not.toMatch(/학생 간 중복/);
    const areas = [mid, elem, high].flatMap(r => r.parsed.entries.map(e => e.area));
    expect(areas.some(a => /출결|수상|본문|봉사|독서/.test(a))).toBe(false);
  });

  it('시연 자료에 넣어 둔 실제 오류는 그대로 찾는다', () => {
    expect(mid.found).toEqual(expect.arrayContaining([
      '진로활동 (1학년)|기재 금지|기재요령상 입력할 수 없는 내용일 수 있습니다(부모 사회·경제적 지위): 아버지가 변호사',
      '영어|기재 금지|기재요령상 입력할 수 없는 내용일 수 있습니다(공인어학시험): 토익',
      '행동특성 및 종합의견|누락|행동특성 및 종합의견이 비어 있습니다. 모든 학생에게 입력해야 합니다.',
      '음악|기재 금지|사교육(학원·과외) 관련 내용은 쓰지 않습니다: 피아노 학원',
    ]));
    expect(high.found.join('\n')).toMatch(/공통수학1\|기재 금지\|.*서울대학교/);
    expect(high.found.join('\n')).toMatch(/진로활동 \(1학년\)\|기재 금지\|.*KAIST/);
    expect(high.found.join('\n')).toMatch(/통합과학1\|기재 금지\|.*소논문/);
    expect(high.found.join('\n')).toMatch(/통합사회2\|기재 금지\|.*아버지가 운영하는 회사/);
    expect(high.found.join('\n')).toMatch(/통합사회1\|누락\|/);
    expect(elem.found.join('\n')).toMatch(/음악 \(4학년\)\|누락\|/);
    expect(elem.found.join('\n')).toMatch(/수학 \(4학년\)\|기재 금지\|.*수학 학원/);
  });
});
