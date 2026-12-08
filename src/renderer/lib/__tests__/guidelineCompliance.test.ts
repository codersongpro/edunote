import { describe, it, expect } from 'vitest';
import { findGuidelineViolations } from '../guidelineCompliance';

describe('findGuidelineViolations', () => {
  it('교외 대회와 수상 표현을 감지한다', () => {
    const found = findGuidelineViolations('전국 수학 경시대회에서 금상을 수상함.');
    const terms = found.map(v => v.term);
    expect(terms.some(t => t.includes('경시대회') || t.includes('전국'))).toBe(true);
    expect(terms).toContain('금상');
  });

  it('공인어학시험을 감지한다 (대소문자 무관)', () => {
    expect(findGuidelineViolations('TOEIC 900점을 달성함.').map(v => v.category)).toContain('공인어학시험');
    expect(findGuidelineViolations('토익 점수가 향상됨.').map(v => v.category)).toContain('공인어학시험');
  });

  it('특정 대학명을 감지한다', () => {
    expect(findGuidelineViolations('서울대 진학을 희망하여 노력함.').map(v => v.category)).toContain('특정 대학명');
  });

  it('논문·특허·어학연수를 감지한다', () => {
    const categories = findGuidelineViolations('논문을 작성하고 특허를 출원했으며 어학연수를 다녀옴.').map(v => v.category);
    expect(categories).toContain('논문·출판·지식재산권');
    expect(categories).toContain('해외 활동');
  });

  it('2026 기재요령의 추가 금지 항목을 감지한다', () => {
    const categories = (text: string) => findGuidelineViolations(text).map(v => v.category);
    expect(categories('교내 독서 경진대회에 참가함.')).toContain('교내·외 대회·수상');
    expect(categories('구청장 표창장을 받음.')).toContain('교외상');
    expect(categories('한자능력검정 5급에 합격함.')).toContain('공인어학시험');
    expect(categories('컴퓨터 자격증을 취득함.')).toContain('인증시험·자격증');
    expect(categories('의사이신 아버지의 영향을 받아 생명에 관심을 가짐.')).toContain('부모 사회·경제적 지위');
    expect(categories('방과후학교 코딩반에서 앱을 만듦.')).toContain('방과후학교·MOOC');
    expect(categories('한국대학교 캠프에 참여함.')).toContain('특정 대학명');
  });

  it('동아리활동의 학교스포츠클럽 표기와 교육 일반 표현은 감지하지 않는다', () => {
    expect(findGuidelineViolations('통키반(피구반): 방과후학교스포츠클럽')).toEqual([]);
    expect(findGuidelineViolations('학교폭력예방교육에 참여하여 교육대학 진학 대신 꿈을 키움.')).toEqual([]);
  });

  it('정상적인 학생기록 문장에서는 아무것도 감지하지 않는다', () => {
    expect(findGuidelineViolations('수업 시간에 적극적으로 참여하며 모둠 활동에서 협력하는 모습이 돋보임. 학급 행사 대상자 선정 과정에서 공정하게 의견을 조율함.')).toEqual([]);
  });

  it('같은 표현은 한 번만 보고한다', () => {
    const found = findGuidelineViolations('토익 토익 토익');
    expect(found).toHaveLength(1);
  });

  it('빈 입력은 빈 배열을 반환한다', () => {
    expect(findGuidelineViolations('')).toEqual([]);
    expect(findGuidelineViolations(undefined as unknown as string)).toEqual([]);
  });
});
