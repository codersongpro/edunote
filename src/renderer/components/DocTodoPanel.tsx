import React, { useEffect, useState } from 'react';
import { CalendarDays, CalendarPlus, CheckSquare, ListTodo, Plus, Square, Trash2 } from 'lucide-react';
import { buildTodoCalendar } from '../lib/calendarExport';
import { notifyToast } from '../lib/toast';

// 공문에서 추출하거나 직접 입력한 할 일.
// 데이터는 앱 데이터 폴더의 doc-todos.json에 저장한다 (백업에 자동 포함).
export interface DocTodo {
  id: string;
  title: string;
  deadline: string; // YYYY-MM-DD, 없으면 ''
  memo: string;
  done: boolean;
  createdAt: string;
  submissions?: DocSubmission[];
}

export interface DocSubmission {
  id: string;
  name: string;
  prepared: boolean;
  submitted: boolean;
  destination: string;
  submittedAt: string;
}

const DATA_NAME = 'doc-todos';

export async function loadDocTodos(): Promise<DocTodo[]> {
  try {
    const data = await window.electronAPI.readJsonData(DATA_NAME);
    if (!Array.isArray(data)) return [];
    return data.flatMap((raw): DocTodo[] => {
      if (!raw || typeof raw !== 'object') return [];
      const item = raw as Partial<DocTodo>;
      if (typeof item.id !== 'string' || typeof item.title !== 'string') return [];
      const submissions = Array.isArray(item.submissions)
        ? item.submissions.flatMap((rawSubmission): DocSubmission[] => {
            if (!rawSubmission || typeof rawSubmission !== 'object') return [];
            const submission = rawSubmission as Partial<DocSubmission>;
            if (typeof submission.id !== 'string' || typeof submission.name !== 'string') return [];
            return [{
              id: submission.id,
              name: submission.name,
              prepared: submission.prepared === true,
              submitted: submission.submitted === true,
              destination: typeof submission.destination === 'string' ? submission.destination : '',
              submittedAt: typeof submission.submittedAt === 'string' ? submission.submittedAt : '',
            }];
          })
        : [];
      return [{
        id: item.id,
        title: item.title,
        deadline: typeof item.deadline === 'string' ? item.deadline : '',
        memo: typeof item.memo === 'string' ? item.memo : '',
        done: item.done === true,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(0).toISOString(),
        submissions,
      }];
    });
  } catch {
    return [];
  }
}

export async function saveDocTodos(todos: DocTodo[]): Promise<void> {
  await window.electronAPI.writeJsonData(DATA_NAME, todos);
}

// 마감일까지 남은 일수. 마감일이 없으면 null.
export function daysUntil(deadline: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return null;
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const due = new Date(Number(deadline.slice(0, 4)), Number(deadline.slice(5, 7)) - 1, Number(deadline.slice(8, 10)));
  return Math.round((due.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
}

function dDayBadge(deadline: string): { label: string; className: string } | null {
  const days = daysUntil(deadline);
  if (days === null) return null;
  if (days < 0) return { label: `D+${-days}`, className: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300' };
  if (days === 0) return { label: 'D-DAY', className: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300' };
  if (days <= 3) return { label: `D-${days}`, className: 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300' };
  return { label: `D-${days}`, className: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' };
}

const DocTodoPanel: React.FC = () => {
  const [todos, setTodos] = useState<DocTodo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [expandedSubmissionIds, setExpandedSubmissionIds] = useState<Set<string>>(new Set());
  const [newSubmissionNames, setNewSubmissionNames] = useState<Record<string, string>>({});

  useEffect(() => {
    const reload = () => loadDocTodos().then(items => {
      setTodos(items);
      setLoaded(true);
    });
    const handleUpdated = () => {
      void reload();
    };

    reload();
    window.addEventListener('edunote:doc-todos-updated', handleUpdated);
    return () => window.removeEventListener('edunote:doc-todos-updated', handleUpdated);
  }, []);

  const update = async (next: DocTodo[]) => {
    setTodos(next);
    await saveDocTodos(next);
  };

  const handleAdd = async () => {
    const title = newTitle.trim();
    if (!title) return;
    const todo: DocTodo = {
      id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title,
      deadline: newDeadline,
      memo: '',
      done: false,
      createdAt: new Date().toISOString(),
    };
    await update([...todos, todo]);
    setNewTitle('');
    setNewDeadline('');
  };

  const handleToggle = (id: string) => update(todos.map(t => (t.id === id ? { ...t, done: !t.done } : t)));

  const handleDelete = (id: string) => update(todos.filter(t => t.id !== id));

  const updateSubmission = (todoId: string, submissionId: string, patch: Partial<DocSubmission>) => update(todos.map(todo => todo.id === todoId
    ? { ...todo, submissions: (todo.submissions ?? []).map(item => item.id === submissionId ? { ...item, ...patch } : item) }
    : todo));

  const addSubmission = (todoId: string) => {
    const name = (newSubmissionNames[todoId] ?? '').trim();
    if (!name) return;
    const submission: DocSubmission = {
      id: `submission-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      prepared: false,
      submitted: false,
      destination: '',
      submittedAt: '',
    };
    void update(todos.map(todo => todo.id === todoId ? { ...todo, submissions: [...(todo.submissions ?? []), submission] } : todo));
    setNewSubmissionNames(previous => ({ ...previous, [todoId]: '' }));
  };

  const deleteSubmission = (todoId: string, submissionId: string) => update(todos.map(todo => todo.id === todoId
    ? { ...todo, submissions: (todo.submissions ?? []).filter(item => item.id !== submissionId) }
    : todo));

  // 미완료(마감 빠른 순) → 완료 순으로 보여준다. 마감 없는 항목은 미완료 뒤쪽.
  const sorted = [...todos].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.deadline && !b.deadline) return a.createdAt.localeCompare(b.createdAt);
    if (!a.deadline) return 1;
    if (!b.deadline) return -1;
    return a.deadline.localeCompare(b.deadline);
  });

  const remaining = todos.filter(t => !t.done).length;

  // 마감일이 있는 미완료 할 일을 한 파일로 저장한다. 할 일마다 UID가 고정이라 다시 가져와도 겹치지 않는다.
  const exportableCount = todos.filter(t => !t.done && /^\d{4}-\d{2}-\d{2}$/.test(t.deadline)).length;
  const handleExportCalendar = async (items: DocTodo[], fileLabel: string) => {
    const { ics, count } = buildTodoCalendar(items);
    if (!ics) {
      notifyToast({ type: 'info', title: '캘린더로 보낼 할 일이 없습니다.', description: '마감일이 있고 끝나지 않은 할 일만 내보냅니다.' });
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const saved = await window.electronAPI.saveFile(ics, `${fileLabel.replace(/[\\/:*?"<>|]/g, '_')}_${today}.ics`, 'ics');
    if (saved) notifyToast({ type: 'success', title: `할 일 ${count}건을 일정 파일로 저장했습니다.` });
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9F7] dark:bg-[#171210] p-6">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center">
            <ListTodo className="w-5 h-5 text-emerald-600 dark:text-emerald-300" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-[#1C1917] dark:text-[#F0EBE6]">공문 할일</h2>
            <p className="text-xs text-[#78716C] dark:text-[#9C8F87]">
              공문요약·업무추출에서 저장한 할 일과 직접 추가한 할 일을 마감일 순으로 관리합니다.
              {remaining > 0 && ` 남은 할 일 ${remaining}건`}
            </p>
          </div>
          <button
            onClick={() => handleExportCalendar(todos, '공문할일')}
            disabled={exportableCount === 0}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#EDE8E1] dark:border-[#2E2822] bg-white dark:bg-[#221E1B] text-xs font-semibold text-[#44403C] dark:text-[#C4B8B0] hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420] disabled:opacity-40"
            title="마감일이 있는 미완료 할 일을 .ics 일정 파일로 저장합니다. 마감 전날 오전 9시 알림이 함께 들어갑니다(Google 캘린더는 가져올 때 자체 기본 알림을 씁니다)."
          >
            <CalendarPlus className="w-4 h-4" />
            캘린더로 내보내기{exportableCount > 0 ? ` (${exportableCount})` : ''}
          </button>
        </div>

        <div className="bg-white dark:bg-[#221E1B] rounded-xl border border-[#EDE8E1] dark:border-[#2E2822] p-4 flex flex-wrap items-center gap-2">
          <input
            value={newTitle}
            onChange={e => setNewTitle(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleAdd(); }}
            className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] text-sm text-[#1C1917] dark:text-[#F0EBE6] outline-none focus:ring-2 focus:ring-emerald-500"
            placeholder="할 일 내용 (예: 학교자율시간 운영 자료 제출)"
          />
          <input
            type="date"
            value={newDeadline}
            onChange={e => setNewDeadline(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] text-sm text-[#1C1917] dark:text-[#F0EBE6] outline-none focus:ring-2 focus:ring-emerald-500"
            title="마감일 (선택)"
          />
          <button
            onClick={handleAdd}
            disabled={!newTitle.trim()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-[#E7E5E4] dark:disabled:bg-[#2E2822] text-white text-sm font-bold transition-colors"
          >
            <Plus className="w-4 h-4" />
            추가
          </button>
        </div>

        {loaded && sorted.length === 0 && (
          <div className="text-center py-16 text-[#A8A29E] dark:text-[#6B5E57]">
            <ListTodo className="w-10 h-10 mx-auto mb-3 opacity-60" />
            <p className="text-sm font-semibold">아직 할 일이 없습니다.</p>
            <p className="text-xs mt-1">공문요약·업무추출 화면에서 "할일로 저장"을 누르거나 위에서 직접 추가하세요.</p>
          </div>
        )}

        <div className="space-y-2">
          {sorted.map(todo => {
            const badge = todo.deadline ? dDayBadge(todo.deadline) : null;
            return (
              <div
                key={todo.id}
                className={`bg-white dark:bg-[#221E1B] rounded-xl border border-[#EDE8E1] dark:border-[#2E2822] p-3.5 ${todo.done ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <button
                    onClick={() => handleToggle(todo.id)}
                    className="mt-0.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                    title={todo.done ? '미완료로 되돌리기' : '완료로 표시'}
                  >
                    {todo.done ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
                  </button>
                  <div className="flex-1 min-w-0">
                  <p className={`text-sm font-semibold text-[#1C1917] dark:text-[#F0EBE6] break-words ${todo.done ? 'line-through' : ''}`}>
                    {todo.title}
                  </p>
                  {todo.memo && (
                    <p className="text-xs text-[#78716C] dark:text-[#9C8F87] mt-1 whitespace-pre-wrap break-words">{todo.memo}</p>
                  )}
                  <div className="flex items-center gap-2 mt-1.5">
                    {todo.deadline && (
                      <span className="inline-flex items-center gap-1 text-xs text-[#78716C] dark:text-[#9C8F87]">
                        <CalendarDays className="w-3.5 h-3.5" />
                        {todo.deadline}
                      </span>
                    )}
                    {!todo.done && badge && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${badge.className}`}>{badge.label}</span>
                    )}
                    <button
                      onClick={() => setExpandedSubmissionIds(previous => { const next = new Set(previous); next.has(todo.id) ? next.delete(todo.id) : next.add(todo.id); return next; })}
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-300"
                    >제출 서류 {(todo.submissions ?? []).filter(item => item.submitted).length}/{(todo.submissions ?? []).length}</button>
                  </div>
                  </div>
                  {!todo.done && todo.deadline && (
                    <button
                      onClick={() => handleExportCalendar([todo], todo.title)}
                      className="p-1.5 text-[#A8A29E] dark:text-[#6B5E57] hover:text-emerald-600 dark:hover:text-emerald-400 shrink-0"
                      title="이 할 일만 .ics 일정 파일로 저장"
                      aria-label={`${todo.title} 일정 파일로 저장`}
                    >
                      <CalendarPlus className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(todo.id)}
                    className="p-1.5 text-[#A8A29E] dark:text-[#6B5E57] hover:text-red-600 dark:hover:text-red-400 shrink-0"
                    title="삭제"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {expandedSubmissionIds.has(todo.id) && (
                  <div className="mt-3 ml-8 border-t border-[#EDE8E1] dark:border-[#2E2822] pt-3 space-y-2">
                    {(todo.submissions ?? []).map(submission => (
                      <div key={submission.id} className="grid grid-cols-[minmax(120px,1fr)_auto_auto_minmax(100px,0.8fr)_140px_auto] gap-2 items-center text-xs">
                        <input value={submission.name} onChange={event => updateSubmission(todo.id, submission.id, { name: event.target.value })} className="rounded border px-2 py-1.5 dark:bg-[#171210]" aria-label="제출물 이름" />
                        <label className="flex items-center gap-1"><input type="checkbox" checked={submission.prepared} onChange={event => updateSubmission(todo.id, submission.id, { prepared: event.target.checked })} />준비</label>
                        <label className="flex items-center gap-1"><input type="checkbox" checked={submission.submitted} onChange={event => updateSubmission(todo.id, submission.id, { submitted: event.target.checked, submittedAt: event.target.checked ? submission.submittedAt || new Date().toISOString().slice(0, 10) : '' })} />제출</label>
                        <input value={submission.destination} onChange={event => updateSubmission(todo.id, submission.id, { destination: event.target.value })} placeholder="제출처" className="rounded border px-2 py-1.5 dark:bg-[#171210]" />
                        <input type="date" value={submission.submittedAt} onChange={event => updateSubmission(todo.id, submission.id, { submittedAt: event.target.value })} className="rounded border px-2 py-1.5 dark:bg-[#171210]" />
                        <button onClick={() => deleteSubmission(todo.id, submission.id)} className="text-red-500" title="제출물 삭제"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <input value={newSubmissionNames[todo.id] ?? ''} onChange={event => setNewSubmissionNames(previous => ({ ...previous, [todo.id]: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter') addSubmission(todo.id); }} placeholder="제출물 추가 (예: 신청서, 학생 명단)" className="flex-1 rounded border px-2 py-1.5 text-xs dark:bg-[#171210]" />
                      <button onClick={() => addSubmission(todo.id)} className="rounded bg-blue-600 px-3 py-1.5 text-xs font-bold text-white">추가</button>
                    </div>
                    <p className="text-[11px] text-[#78716C]">준비 완료와 실제 제출 완료를 각각 확인합니다.</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default DocTodoPanel;
