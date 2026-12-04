// 공통 학생 명단을 과목·활동별 학생 기록에 다시 맞추는 규칙(교과세특·창체 공용).
//
// 예전에는 배열 순서(index)로 짝지어 이름만 바꿨기 때문에, 명단 순서만 바꿔도([A, B] → [B, A])
// A의 기록·평가에 B의 이름이 붙었다. 공통 명단의 id는 명단을 다시 만들 때마다 새로 생기므로
// id로는 대응시킬 수 없다. 그래서 다음 순서로 맞춘다.
//   1) 이름이 같은 학생끼리 연결한다(동명이인은 앞에서부터 차례로).
//   2) 남은 기존 학생과 남은 새 명단 이름을 순서대로 짝지어 '이름 정정 후보'로 본다.
//   3) 그래도 남은 새 이름은 새 학생, 남은 기존 학생은 명단에서 빠지는 학생이다.
// 2)·3)은 추정이므로 화면에서 반영 전에 교사에게 보여 주고 확인을 받는다.

import { normalizeName } from './generationSafety';

interface RosterEntry {
  id: string;
  name: string;
}

export interface RosterSyncPlan<T extends RosterEntry> {
  students: T[];
  renamed: Array<{ from: string; to: string }>;
  added: string[];
  removed: Array<{ name: string; hasRecord: boolean }>;
  reordered: boolean;
}

export function planRosterSync<T extends RosterEntry>(
  current: T[],
  roster: RosterEntry[],
  createStudent: (entry: RosterEntry) => T,
  hasRecord: (student: T) => boolean,
): RosterSyncPlan<T> {
  const matched: Array<T | undefined> = new Array(roster.length);
  const used = new Set<number>();

  roster.forEach((entry, rosterIndex) => {
    const target = normalizeName(entry.name);
    const found = current.findIndex((student, index) => !used.has(index) && normalizeName(student.name) === target);
    if (found >= 0) {
      used.add(found);
      matched[rosterIndex] = { ...current[found], name: entry.name };
    }
  });

  const leftoverCurrent = current.filter((_, index) => !used.has(index));
  const renamed: RosterSyncPlan<T>['renamed'] = [];
  const added: string[] = [];
  const usedIds = new Set(matched.filter((s): s is T => !!s).map(s => s.id));

  roster.forEach((entry, rosterIndex) => {
    if (matched[rosterIndex]) return;
    const previous = leftoverCurrent.shift();
    if (previous) {
      renamed.push({ from: previous.name, to: entry.name });
      matched[rosterIndex] = { ...previous, name: entry.name };
      usedIds.add(previous.id);
      return;
    }
    let created = createStudent(entry);
    if (usedIds.has(created.id)) created = { ...created, id: `${created.id}-${rosterIndex}` };
    usedIds.add(created.id);
    added.push(entry.name);
    matched[rosterIndex] = created;
  });

  const students = matched as T[];
  // 이름으로 연결된 학생들의 상대 순서가 예전과 달라졌는지(순서만 바뀐 경우 안내용).
  const keptOrder = students.map(s => current.findIndex(c => c.id === s.id)).filter(index => index >= 0);
  const reordered = keptOrder.some((value, index) => index > 0 && value < keptOrder[index - 1]);

  return {
    students,
    renamed,
    added,
    removed: leftoverCurrent.map(student => ({ name: student.name, hasRecord: hasRecord(student) })),
    reordered,
  };
}

// 반영 전 확인 창에 보여 줄 요약. 바뀌는 것이 없으면 null.
export function describeRosterSyncPlan(plan: RosterSyncPlan<RosterEntry>, scopeLabel: string): string | null {
  const lines: string[] = [];
  if (plan.renamed.length > 0) {
    lines.push('이름이 바뀌는 학생(기존 기록을 그대로 이어받습니다):');
    plan.renamed.forEach(({ from, to }) => lines.push(`  - ${from} → ${to}`));
    lines.push('  다른 학생이라면 취소한 뒤 학생 설정에서 명단을 확인해 주세요.');
  }
  if (plan.added.length > 0) lines.push(`새로 추가되는 학생: ${plan.added.join(', ')}`);
  if (plan.removed.length > 0) {
    const withRecord = plan.removed.filter(r => r.hasRecord).map(r => r.name);
    lines.push(`${scopeLabel}에서 빠지는 학생: ${plan.removed.map(r => r.name).join(', ')}`);
    if (withRecord.length > 0) lines.push(`  ⚠ 작성한 기록이 함께 지워집니다: ${withRecord.join(', ')}`);
  }
  if (plan.reordered) lines.push('명단 순서가 바뀝니다. 학생별 기록은 이름을 따라 함께 옮겨집니다.');
  if (lines.length === 0) return null;
  return `공통 학생 명단을 ${scopeLabel}에 반영합니다.\n\n${lines.join('\n')}\n\n계속할까요?`;
}
