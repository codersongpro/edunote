import { describe, expect, it } from 'vitest';
import { describeRosterSyncPlan, planRosterSync } from '../rosterSync';

interface S { id: string; name: string; note: string }
const make = (entry: { id: string; name: string }): S => ({ ...entry, note: '' });
const hasRecord = (s: S) => s.note !== '';
const roster = (...names: string[]) => names.map((name, i) => ({ id: `r${i}`, name }));

describe('공통 명단 반영(planRosterSync)', () => {
  const current: S[] = [
    { id: 'a', name: '김가람', note: 'A의 기록' },
    { id: 'b', name: '이나래', note: 'B의 기록' },
  ];

  it('순서만 바뀌면 기록이 이름을 따라간다([A, B] → [B, A])', () => {
    const plan = planRosterSync(current, roster('이나래', '김가람'), make, hasRecord);
    expect(plan.students.map(s => [s.name, s.note])).toEqual([['이나래', 'B의 기록'], ['김가람', 'A의 기록']]);
    expect(plan.renamed).toEqual([]);
    expect(plan.reordered).toBe(true);
    expect(describeRosterSyncPlan(plan, '현재 과목')).toContain('순서가 바뀝니다');
  });

  it('이름 정정은 이름이 맞지 않는 학생끼리만 짝짓고, 확인 창에 보여 준다', () => {
    const plan = planRosterSync(current, roster('김가람', '이나라'), make, hasRecord);
    expect(plan.students.map(s => [s.name, s.note])).toEqual([['김가람', 'A의 기록'], ['이나라', 'B의 기록']]);
    expect(plan.renamed).toEqual([{ from: '이나래', to: '이나라' }]);
    expect(describeRosterSyncPlan(plan, '현재 과목')).toContain('이나래 → 이나라');
  });

  it('명단이 줄면 빠지는 학생과 지워질 기록을 알린다', () => {
    const plan = planRosterSync(current, roster('이나래'), make, hasRecord);
    expect(plan.students.map(s => s.note)).toEqual(['B의 기록']);
    expect(plan.removed).toEqual([{ name: '김가람', hasRecord: true }]);
    expect(describeRosterSyncPlan(plan, '현재 과목')).toContain('기록이 함께 지워집니다: 김가람');
  });

  it('새 학생은 빈 기록으로 추가한다', () => {
    const plan = planRosterSync(current, roster('김가람', '이나래', '박다온'), make, hasRecord);
    expect(plan.students.map(s => [s.name, s.note])).toEqual([['김가람', 'A의 기록'], ['이나래', 'B의 기록'], ['박다온', '']]);
    expect(plan.added).toEqual(['박다온']);
  });

  it('동명이인은 앞에서부터 차례로 연결한다', () => {
    const twins: S[] = [
      { id: '1', name: '김민준', note: '첫째' },
      { id: '2', name: '이서연', note: '서연' },
      { id: '3', name: '김민준', note: '둘째' },
    ];
    const plan = planRosterSync(twins, roster('이서연', '김민준', '김민준'), make, hasRecord);
    expect(plan.students.map(s => s.note)).toEqual(['서연', '첫째', '둘째']);
    expect(new Set(plan.students.map(s => s.id)).size).toBe(3);
  });

  it('번호가 붙은 이름도 같은 학생으로 본다', () => {
    const plan = planRosterSync(current, roster('1. 김가람', '2. 이나래'), make, hasRecord);
    expect(plan.students.map(s => s.note)).toEqual(['A의 기록', 'B의 기록']);
    expect(plan.renamed).toEqual([]);
  });

  it('바뀌는 것이 없으면 확인 문구를 만들지 않는다', () => {
    const plan = planRosterSync(current, roster('김가람', '이나래'), make, hasRecord);
    expect(describeRosterSyncPlan(plan, '현재 과목')).toBeNull();
  });
});
