import { describe, expect, it } from 'vitest';
import { buildIcsCalendar, buildTodoCalendar, escapeIcsText, foldIcsLine, hashText } from '../calendarExport';

const now = new Date('2026-12-04T01:02:03.456Z');
const todo = (id: string, patch: Record<string, unknown> = {}) => ({
  id, title: `할일 ${id}`, deadline: '2026-12-10', memo: '', done: false, submissions: [], ...patch,
});
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

describe('공문 할일 일정 파일', () => {
  it('마감일이 있는 미완료 할 일만 각각 일정으로 넣는다', () => {
    const { ics, count } = buildTodoCalendar([
      todo('a'),
      todo('b', { done: true }),
      todo('c', { deadline: '' }),
      todo('d', { deadline: '2026-02-30' }),
      todo('e', { deadline: '2026-12-31' }),
    ], { now });
    expect(count).toBe(2);
    expect(ics!.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain('UID:a@edunote.local');
    expect(ics).toContain('UID:e@edunote.local');
    expect(ics).not.toContain('UID:b@');
  });

  it('UID는 할 일 id로 고정돼 다시 내보내도 같다', () => {
    const first = buildTodoCalendar([todo('todo-1')], { now }).ics;
    const second = buildTodoCalendar([todo('todo-1')], { now: new Date('2027-01-01T00:00:00Z') }).ics;
    const uid = (ics: string | null) => ics!.match(/UID:(.*)/)![1];
    expect(uid(first)).toBe(uid(second));
  });

  it('종일 일정과 마감 전날 오전 9시 알림을 넣는다', () => {
    const ics = buildTodoCalendar([todo('a', { deadline: '2026-12-31' })], { now }).ics!;
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain('DTSTAMP:20261204T010203Z');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics).toContain('TRIGGER;RELATED=START:-PT15H');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('알림을 끄면 VALARM을 넣지 않는다', () => {
    expect(buildTodoCalendar([todo('a')], { now, alarmHoursBefore: null }).ics).not.toContain('VALARM');
  });

  it('메모와 제출 서류 상태를 설명에 넣는다', () => {
    const ics = unfold(buildTodoCalendar([todo('a', {
      memo: '담당: 교무부',
      submissions: [
        { name: '신청서', prepared: true, submitted: false, destination: '교육청' },
        { name: '명단', prepared: false, submitted: false, destination: '' },
      ],
    })], { now }).ics!);
    expect(ics).toContain('DESCRIPTION:담당: 교무부\\n제출 서류:\\n- 신청서 (준비 완료\\, 교육청)\\n- 명단 (준비 전)');
  });

  it('넣을 일정이 없으면 null', () => {
    expect(buildTodoCalendar([todo('a', { done: true })]).ics).toBeNull();
  });
});

describe('ics 기본 규칙', () => {
  it('특수문자와 줄바꿈(CR 포함)을 이스케이프한다', () => {
    expect(escapeIcsText('a,b;c\\d\r\ne\rf')).toBe('a\\,b\;c\\\\d\\ne\\nf');
  });

  it('제목의 줄바꿈으로 다른 속성을 끼워 넣지 못한다', () => {
    const ics = buildIcsCalendar([{ uid: 'x', date: '2026-12-10', title: '제목\nATTENDEE:mailto:evil@example.test' }], { now })!;
    expect(ics.split('\r\n').some(line => line.startsWith('ATTENDEE'))).toBe(false);
  });

  it('UID의 특수문자를 정리한다', () => {
    const ics = buildIcsCalendar([{ uid: 'a b\r\nX:1', date: '20261210', title: 't' }], { now })!;
    expect(ics).toContain('UID:a-b--X-1@edunote.local');
  });

  it('한글이 섞인 긴 줄을 75바이트 이하로 접는다', () => {
    const folded = foldIcsLine(`SUMMARY:${'가'.repeat(60)}`);
    const encoder = new TextEncoder();
    for (const line of folded.split('\r\n')) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(`SUMMARY:${'가'.repeat(60)}`);
  });

  it('같은 제목은 같은 해시', () => {
    expect(hashText('공문')).toBe(hashText('공문'));
    expect(hashText('공문')).not.toBe(hashText('공문2'));
  });
});
