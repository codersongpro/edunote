// 표준 일정 파일(.ics, RFC 5545) 만들기. 공문 요약 화면의 단건 저장과 공문 할일의 일괄 저장이 함께 쓴다.
//
// - UID는 할일 id로 고정한다. 같은 파일을 다시 가져와도 캘린더 앱이 새 일정을 겹쳐 만들지 않고
//   기존 일정을 갱신한다(예전 단건 저장은 Date.now()라 저장할 때마다 새 일정이 생겼다).
// - 마감일은 종일 일정으로 넣고, 미리 알림(VALARM)을 붙인다. Outlook·Apple 캘린더는 알림을 쓰고,
//   Google 캘린더는 가져오기에서 알림을 무시하고 자체 기본 알림을 쓴다.

export interface CalendarEventInput {
  uid: string;
  date: string;          // YYYY-MM-DD 또는 YYYYMMDD
  title: string;
  description?: string;
  // 마감일 0시 기준 몇 시간 전에 알릴지. 기본 15시간 전 = 전날 오전 9시. null이면 알림 없음.
  alarmHoursBefore?: number | null;
}

export const DEFAULT_ALARM_HOURS_BEFORE = 15;

export function escapeIcsText(value: string): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\;');
}

// 한 줄은 75바이트(UTF-8)를 넘지 않게 접는다. 한글이 섞이면 글자 수가 아니라 바이트로 세야 한다.
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74; // 이어지는 줄은 앞의 공백 1바이트를 뺀다
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function toIcsDate(date: string): string | null {
  const compact = date.replace(/-/g, '');
  if (!/^\d{8}$/.test(compact)) return null;
  const y = Number(compact.slice(0, 4));
  const m = Number(compact.slice(4, 6));
  const d = Number(compact.slice(6, 8));
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) return null;
  return compact;
}

function nextDay(compact: string): string {
  const date = new Date(Date.UTC(Number(compact.slice(0, 4)), Number(compact.slice(4, 6)) - 1, Number(compact.slice(6, 8)) + 1));
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function safeUid(uid: string): string {
  return `${uid.replace(/[^A-Za-z0-9._-]/g, '-') || 'event'}@edunote.local`;
}

// 날짜가 올바르지 않은 일정은 건너뛴다. 넣을 일정이 하나도 없으면 null.
export function buildIcsCalendar(events: CalendarEventInput[], options: { now?: Date; prodId?: string } = {}): string | null {
  const dtstamp = stamp(options.now ?? new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${options.prodId ?? '-//EduNote//Calendar Export//KO'}`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  let count = 0;
  for (const event of events) {
    const start = toIcsDate(event.date);
    if (!start) continue;
    count += 1;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${safeUid(event.uid)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${nextDay(start)}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
    );
    if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
    const alarm = event.alarmHoursBefore === undefined ? DEFAULT_ALARM_HOURS_BEFORE : event.alarmHoursBefore;
    if (alarm !== null && Number.isFinite(alarm) && alarm >= 0) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeIcsText(`마감: ${event.title}`)}`,
        `TRIGGER;RELATED=START:-PT${Math.round(alarm)}H`,
        'END:VALARM',
      );
    }
    lines.push('END:VEVENT');
  }
  if (count === 0) return null;
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

interface TodoLike {
  id: string;
  title: string;
  deadline: string;
  memo: string;
  done: boolean;
  submissions?: Array<{ name: string; prepared: boolean; submitted: boolean; destination: string }>;
}

function describeTodo(todo: TodoLike): string {
  const lines: string[] = [];
  if (todo.memo.trim()) lines.push(todo.memo.trim());
  const submissions = todo.submissions ?? [];
  if (submissions.length > 0) {
    lines.push('제출 서류:');
    for (const item of submissions) {
      const state = item.submitted ? '제출 완료' : item.prepared ? '준비 완료' : '준비 전';
      lines.push(`- ${item.name} (${state}${item.destination ? `, ${item.destination}` : ''})`);
    }
  }
  return lines.join('\n');
}

// 공문 할일 중 마감일이 있고 끝나지 않은 것만 일정으로 만든다.
export function buildTodoCalendar(todos: TodoLike[], options: { now?: Date; alarmHoursBefore?: number | null } = {}): { ics: string | null; count: number } {
  const events = todos
    .filter(todo => !todo.done && toIcsDate(todo.deadline))
    .map(todo => ({
      uid: todo.id,
      date: todo.deadline,
      title: todo.title,
      description: describeTodo(todo),
      alarmHoursBefore: options.alarmHoursBefore,
    }));
  return { ics: buildIcsCalendar(events, { now: options.now, prodId: '-//EduNote//Official Document Todo//KO' }), count: events.length };
}

// 일정 UID용 짧은 해시(FNV-1a). 보안 용도가 아니라 같은 입력에 같은 값을 주기 위한 것이다.
export function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
