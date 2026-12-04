import { describe, expect, it } from 'vitest';
import { findDuplicateSentences, sentenceSimilarity, splitSentences } from '../sentenceSimilarity';

const src = (key: string, label: string, text: string) => ({ key, label, text });

describe('중복·유사 문장 검사', () => {
  it('다른 학생의 완전히 같은 문장을 찾는다(띄어쓰기·마침표 차이 무시)', () => {
    const results = findDuplicateSentences([
      src('1', '가윤', '모둠 활동에서 역할을 책임감 있게 수행함. 발표를 잘함.'),
      src('2', '나윤', '모둠 활동에서  역할을 책임감 있게 수행함'),
    ]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: 'exact', students: ['가윤', '나윤'], similarity: 1 });
  });

  it('한두 단어만 다른 문장을 비슷한 문장으로 묶고 학생별 실제 문장을 보여 준다', () => {
    const results = findDuplicateSentences([
      src('1', '가윤', '수업 시간에 적극적으로 발표하며 친구들의 의견을 경청함.'),
      src('2', '나윤', '수업 시간에 적극적으로 발표하고 친구의 의견을 잘 경청함.'),
    ]);
    expect(results).toHaveLength(1);
    expect(results[0].kind).toBe('similar');
    expect(results[0].occurrences.map(o => o.sentence)).toEqual([
      '수업 시간에 적극적으로 발표하며 친구들의 의견을 경청함.',
      '수업 시간에 적극적으로 발표하고 친구의 의견을 잘 경청함.',
    ]);
    expect(results[0].similarity).toBeGreaterThanOrEqual(0.6);
  });

  it('흔한 끝맺음("~모습을 보임")만 같은 다른 문장은 묶지 않는다', () => {
    const results = findDuplicateSentences([
      src('1', '가윤', '과학 실험에서 가설을 세우고 결과를 꼼꼼히 기록하는 모습을 보임.'),
      src('2', '나윤', '독서 활동에서 인물의 감정을 파악하고 자신의 생각을 발표하는 모습을 보임.'),
    ]);
    expect(results).toEqual([]);
  });

  it('동명이인은 이름이 같아도 서로 다른 학생으로 본다', () => {
    const results = findDuplicateSentences([
      src('a', '김민준', '모둠 활동에서 역할을 책임감 있게 수행함.'),
      src('b', '김민준', '모둠 활동에서 역할을 책임감 있게 수행함.'),
    ]);
    expect(results).toHaveLength(1);
    expect(results[0].students).toEqual(['김민준', '김민준']);
  });

  it('한 학생 안에서만 반복되거나 비슷한 문장은 학생 간 중복으로 보지 않는다', () => {
    const results = findDuplicateSentences([
      src('1', '가윤', '분수의 덧셈 원리를 이해하고 문제를 정확하게 해결함. 분수의 뺄셈 원리를 이해하고 문제를 정확하게 해결함. 분수의 덧셈 원리를 이해하고 문제를 정확하게 해결함.'),
      src('2', '나윤', '음악 시간에 리듬을 정확히 익히고 즐겁게 합창에 참여함.'),
    ]);
    expect(results).toEqual([]);
  });

  it('너무 짧은 문장은 비교하지 않는다', () => {
    expect(findDuplicateSentences([src('1', '가', '성실함. 착함.'), src('2', '나', '성실함. 착함.')])).toEqual([]);
  });

  it('문장 나누기와 유사도 계산', () => {
    expect(splitSentences('첫 문장입니다. 둘째 문장!\n셋째')).toEqual(['첫 문장입니다.', '둘째 문장!', '셋째']);
    expect(sentenceSimilarity('같은 문장입니다', '같은 문장입니다.')).toBe(1);
    expect(sentenceSimilarity('', '문장')).toBe(0);
  });
});
