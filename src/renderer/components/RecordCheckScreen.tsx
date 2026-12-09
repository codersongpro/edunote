// 생기부 오류 점검 화면.
// 개인정보 보호 원칙
// 1) 파일은 이 기기에서만 읽고 점검한다. 규칙 점검은 네트워크를 쓰지 않는다.
// 2) 올린 파일·점검 결과는 어디에도 저장하지 않는다(작업 임시저장·복원 대상도 아님). 「지우기」나 화면 종료로 사라진다.
//    선생님이 남긴 '오류 아님'·'점검 완료' 표시만 내용을 알 수 없는 해시값으로 이 기기에 남긴다(recordReviewState).
// 3) AI 정밀 점검은 기본으로 꺼져 있고, 이름·개인정보를 가린 글을 미리 보여 주고 동의를 받은 뒤에만 보낸다.
// 4) 결과 복사·CSV 저장은 기본으로 학생 이름을 번호로 바꿔 내보낸다.

import React from 'react';
import {
  AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCopy, Download, Eraser, EyeOff, FileText, FileUp, Info, Loader2, RotateCcw, ScanSearch, ShieldCheck, Sparkles, UserCheck, Wand2, X,
} from 'lucide-react';
import { AppMode, SchoolLevel } from '../types';
import { useGenerationTracker } from '../hooks/useGenerationTracker';
import { notifyToast } from '../lib/toast';
import { copyPlainTextToClipboard } from '../lib/clipboard';
import { toCsv } from '../lib/csv';
import { describeGenerationError } from '../lib/generationErrors';
import { getRosterGenerationExtras } from '../lib/generationSafety';
import { mergeParsed, makeStudentLabeler, UNKNOWN_STUDENT } from '../lib/recordParse';
import type { ParsedRecords, RecordEntry } from '../lib/recordParse';
import { parseTextWithSource, readRecordFile, RECORD_FILE_ACCEPT, RecordFileError } from '../lib/recordFileReader';
import RecordSourcePreview from './RecordSourcePreview';
import {
  applyIssueFixes, checkRecords, ISSUE_CATEGORIES, SEVERITY_LABELS, summarizeIssues,
} from '../lib/recordCheck';
import type { IssueSeverity, RecordIssue } from '../lib/recordCheck';
import { buildAiPayload, formatChunkForPrompt } from '../lib/recordAiPayload';
import { AREA_KIND_LABELS, GUIDELINE_YEAR } from '../lib/recordGuidelines';
import { reviewRecordChunk } from '../services/geminiService';
import { issueReviewKey, loadReviewState, saveReviewState, studentReviewKey, toggleKey } from '../lib/recordReviewState';
import type { ReviewState } from '../lib/recordReviewState';

const inputClass = 'w-full px-3 py-2 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] text-sm text-[#1C1917] dark:text-[#F0EBE6] outline-none focus:ring-2 focus:ring-violet-500';
const toolButtonClass = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#EDE8E1] dark:border-[#2E2822] text-xs text-[#57534E] dark:text-[#C4B8B0] disabled:opacity-40 hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420] whitespace-nowrap';
const selectClass = 'px-3 py-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] text-[#1C1917] dark:text-[#F0EBE6] outline-none focus:ring-2 focus:ring-violet-500';
const cardClass = 'rounded-xl border border-[#EDE8E1] dark:border-[#2E2822] bg-white dark:bg-[#1C1714]';

const SEVERITY_STYLE: Record<IssueSeverity, { badge: string; mark: string; icon: React.ElementType }> = {
  error: { badge: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300', mark: 'bg-red-200/80 dark:bg-red-800/60', icon: AlertTriangle },
  warning: { badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', mark: 'bg-amber-200/80 dark:bg-amber-800/60', icon: AlertTriangle },
  info: { badge: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300', mark: 'bg-sky-200/70 dark:bg-sky-800/50', icon: Info },
};

const LEVELS = [SchoolLevel.ELEMENTARY, SchoolLevel.MIDDLE, SchoolLevel.HIGH];

// 문제 위치를 형광펜처럼 칠한 본문. 겹치는 구간은 더 심각한 문제의 색을 쓴다.
const DISMISSED_MARK = 'bg-emerald-200/80 dark:bg-emerald-800/60';

function HighlightedText({ text, issues, activeId, dismissed }: { text: string; issues: RecordIssue[]; activeId: string | null; dismissed: Set<string> }) {
  const spans = issues
    .filter(i => i.start !== undefined && i.end !== undefined && i.end > i.start)
    .sort((a, b) => a.start! - b.start!);
  if (!text) return <p className="text-sm italic text-[#A8A29E]">(비어 있음)</p>;
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const s of spans) {
    if (s.start! < pos) continue;
    if (s.start! > pos) parts.push(text.slice(pos, s.start));
    parts.push(
      <mark key={s.id} className={`${dismissed.has(s.id) ? DISMISSED_MARK : SEVERITY_STYLE[s.severity].mark} rounded px-0.5 text-inherit ${activeId === s.id ? 'ring-2 ring-violet-500' : ''}`} title={dismissed.has(s.id) ? `오류 아님으로 표시함: ${s.message}` : s.message}>
        {text.slice(s.start, s.end)}
      </mark>,
    );
    pos = s.end!;
  }
  parts.push(text.slice(pos));
  return <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-[#1C1917] dark:text-[#F0EBE6]">{parts}</p>;
}

interface AiState {
  status: 'idle' | 'running' | 'done';
  done: number;
  total: number;
  error: string;
  model: string;
}

const RecordCheckScreen: React.FC<{ schoolLevel: SchoolLevel }> = ({ schoolLevel }) => {
  const { startGeneration, updateProgress, endGeneration, isCancelRequested, callWithAbort } = useGenerationTracker(AppMode.RECORD_CHECK);
  const [level, setLevel] = React.useState<SchoolLevel>(schoolLevel);
  React.useEffect(() => setLevel(schoolLevel), [schoolLevel]);

  const [files, setFiles] = React.useState<File[]>([]);
  const [pasted, setPasted] = React.useState('');
  const [isDragging, setIsDragging] = React.useState(false);
  const [reading, setReading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [parsed, setParsed] = React.useState<ParsedRecords | null>(null);
  const [entries, setEntries] = React.useState<RecordEntry[]>([]);
  const [ruleIssues, setRuleIssues] = React.useState<RecordIssue[]>([]);
  const [aiIssues, setAiIssues] = React.useState<RecordIssue[]>([]);
  const [rosterNames, setRosterNames] = React.useState<string[]>([]);
  const [teacherName, setTeacherName] = React.useState('');

  const [hideNames, setHideNames] = React.useState(true);
  const [severityFilter, setSeverityFilter] = React.useState<Record<IssueSeverity, boolean>>({ error: true, warning: true, info: false });
  const [categoryFilter, setCategoryFilter] = React.useState('');
  const [studentFilter, setStudentFilter] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [onlyWithIssues, setOnlyWithIssues] = React.useState(true);
  const [activeIssue, setActiveIssue] = React.useState<string | null>(null);
  // 원문 미리보기: undefined = 닫힘, null = 첫 오류부터, 문자열 = 그 오류로 바로 이동
  const [previewIssue, setPreviewIssue] = React.useState<string | null | undefined>(undefined);
  const [originalTexts, setOriginalTexts] = React.useState<Map<string, string>>(() => new Map());
  // 선생님 확인 표시('오류 아님', '점검 완료'). 해시값만 이 기기에 남는다.
  const [review, setReview] = React.useState<ReviewState>(() => loadReviewState());
  const updateReview = (next: ReviewState) => { setReview(next); saveReviewState(next); };

  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiConsent, setAiConsent] = React.useState(false);
  const [ai, setAi] = React.useState<AiState>({ status: 'idle', done: 0, total: 0, error: '', model: '' });
  const runIdRef = React.useRef(0);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // 화면을 떠나면 읽은 내용을 메모리에서도 지운다.
  React.useEffect(() => () => { runIdRef.current++; }, []);
  React.useEffect(() => {
    const handler = () => { runIdRef.current++; setAi(prev => (prev.status === 'running' ? { ...prev, status: 'idle' } : prev)); };
    window.addEventListener('edunote-generation-reset', handler);
    return () => window.removeEventListener('edunote-generation-reset', handler);
  }, []);

  const issues = React.useMemo(() => [...ruleIssues, ...aiIssues], [ruleIssues, aiIssues]);
  const issuesByEntry = React.useMemo(() => {
    const map = new Map<string, RecordIssue[]>();
    for (const i of issues) map.set(i.entryId, [...(map.get(i.entryId) ?? []), i]);
    return map;
  }, [issues]);
  const label = React.useMemo(() => makeStudentLabeler(entries, hideNames), [entries, hideNames]);
  const students = React.useMemo(() => Array.from(new Set(entries.map(e => e.student))), [entries]);
  const entryById = React.useMemo(() => new Map(entries.map(e => [e.id, e])), [entries]);
  const reviewKeyOf = React.useCallback((i: RecordIssue) => {
    const e = entryById.get(i.entryId);
    return e ? issueReviewKey(review.salt, e, i) : '';
  }, [entryById, review.salt]);
  const dismissed = React.useMemo(() => new Set(issues.filter(i => review.dismissed.has(reviewKeyOf(i))).map(i => i.id)), [issues, review.dismissed, reviewKeyOf]);
  const toggleDismiss = (i: RecordIssue) => {
    const key = reviewKeyOf(i);
    if (key) updateReview(toggleKey(review, 'dismissed', key, !dismissed.has(i.id)));
  };
  const openIssues = issues.filter(i => !dismissed.has(i.id));
  const summary = summarizeIssues(openIssues);
  // 학생별 남은 문제(고쳐야 함·확인 필요)와 점검 완료 표시
  const firstEntryOf = (student: string) => entries.find(e => e.student === student)!;
  const remainingOf = (student: string) => openIssues.filter(i => i.severity !== 'info' && entryById.get(i.entryId)?.student === student).length;
  const isDone = (student: string) => review.done.has(studentReviewKey(review.salt, firstEntryOf(student)));

  const addFiles = (list: FileList | File[]) => {
    const accepted = Array.from(list).filter(f => /\.(pdf|xlsx|csv|txt|hwpx|hwp|xls)$/i.test(f.name));
    if (accepted.length < Array.from(list).length) notifyToast({ type: 'error', title: 'PDF, 엑셀(xlsx), CSV, TXT, HWPX 파일만 올릴 수 있습니다.' });
    setFiles(prev => [...prev, ...accepted.filter(f => !prev.some(p => p.name === f.name && p.size === f.size))].slice(0, 10));
  };

  const recheck = React.useCallback((next: RecordEntry[], names = rosterNames, lv = level) => {
    setRuleIssues(checkRecords(next, { level: lv, rosterNames: names }));
  }, [rosterNames, level]);

  const runCheck = async () => {
    if (files.length === 0 && !pasted.trim()) { setError('파일을 올리거나 내용을 붙여넣어 주세요.'); return; }
    const runId = ++runIdRef.current;
    setReading(true);
    setError('');
    setAiIssues([]);
    setAi({ status: 'idle', done: 0, total: 0, error: '', model: '' });
    try {
      const [{ rosterNames: names }, teacher] = await Promise.all([
        getRosterGenerationExtras().catch(() => ({ rosterNames: [] as string[] })),
        Promise.resolve(window.electronAPI.getConfig('teacherName')).catch(() => ''),
      ]);
      setTeacherName(typeof teacher === 'string' ? teacher : '');
      const parts: ParsedRecords[] = [];
      for (const file of files) parts.push(await readRecordFile(file, names));
      if (pasted.trim()) parts.push(parseTextWithSource(pasted, '붙여 넣은 글', names));
      if (runId !== runIdRef.current) return;
      const merged = mergeParsed(parts);
      if (merged.entries.length === 0) throw new RecordFileError('점검할 기록을 찾지 못했습니다. 파일 내용을 확인해 주세요.');
      setRosterNames(names);
      setParsed(merged);
      setEntries(merged.entries);
      setOriginalTexts(new Map(merged.entries.map(e => [e.id, e.text])));
      setPreviewIssue(undefined);
      setRuleIssues(checkRecords(merged.entries, { level, rosterNames: names }));
      // 여러 학생을 올리면 한 번에 한 명씩 본다. 아직 점검을 마치지 않은 첫 학생부터 연다.
      const list = Array.from(new Set(merged.entries.map(e => e.student)));
      const notDone = list.find(st => !review.done.has(studentReviewKey(review.salt, merged.entries.find(e => e.student === st)!)));
      setStudentFilter(list.length > 1 ? notDone ?? list[0] : '');
    } catch (err) {
      if (runId !== runIdRef.current) return;
      setError(err instanceof RecordFileError ? err.message : `파일을 읽지 못했습니다. ${err instanceof Error ? err.message : ''}`.trim());
    } finally {
      if (runId === runIdRef.current) setReading(false);
    }
  };

  const clearAll = () => {
    runIdRef.current++;
    setFiles([]);
    setPasted('');
    setParsed(null);
    setEntries([]);
    setOriginalTexts(new Map());
    setPreviewIssue(undefined);
    setRuleIssues([]);
    setAiIssues([]);
    setError('');
    setAi({ status: 'idle', done: 0, total: 0, error: '', model: '' });
    setAiConsent(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    notifyToast({ type: 'success', title: '올린 파일과 점검 결과를 지웠습니다.' });
  };

  const changeLevel = (next: SchoolLevel) => {
    setLevel(next);
    if (entries.length) recheck(entries, rosterNames, next);
  };

  const applyFixes = (entry: RecordEntry, only?: RecordIssue) => {
    const targets = only ? [only] : (issuesByEntry.get(entry.id) ?? []).filter(i => i.replacement !== undefined && !i.fromAi && !dismissed.has(i.id));
    const aiTargets = only ? [] : (issuesByEntry.get(entry.id) ?? []).filter(i => i.replacement !== undefined && i.fromAi && !dismissed.has(i.id));
    const text = applyIssueFixes(entry.text, [...targets, ...aiTargets]);
    if (text === entry.text) return;
    const next = entries.map(e => (e.id === entry.id ? { ...e, text } : e));
    setEntries(next);
    recheck(next);
    // 글이 바뀌면 그 항목의 AI 제안 위치가 어긋나므로 지운다.
    setAiIssues(prev => prev.filter(i => i.entryId !== entry.id));
  };

  const copyEntry = async (entry: RecordEntry) => {
    if (await copyPlainTextToClipboard(entry.text)) notifyToast({ type: 'success', title: '글을 복사했습니다.', description: '나이스에 붙여넣기 전에 한 번 더 읽어 주세요.' });
  };

  // ─── AI 정밀 점검 ───
  const payload = React.useMemo(
    () => (aiOpen ? buildAiPayload(entries, { rosterNames, personalNames: parsed?.personalNames, teacherName }) : null),
    [aiOpen, entries, rosterNames, parsed, teacherName],
  );

  const runAi = async () => {
    if (!payload || !aiConsent) return;
    const runId = ++runIdRef.current;
    setAiOpen(false);
    setAiConsent(false);
    setAiIssues([]);
    setAi({ status: 'running', done: 0, total: payload.chunks.length, error: '', model: '' });
    startGeneration(0);
    const found: RecordIssue[] = [];
    let model = '';
    try {
      for (let c = 0; c < payload.chunks.length; c++) {
        if (isCancelRequested() || runId !== runIdRef.current) break;
        const chunk = payload.chunks[c];
        const result = await callWithAbort(() => reviewRecordChunk({ nodes: chunk.nodes, labels: chunk.labels, schoolLevel: level }));
        model = result.model || model;
        for (const s of result.suggestions) {
          const entry = entries.find(e => e.id === chunk.entryIds[s.idx]);
          if (!entry) continue;
          const before = payload.restore(s.before);
          const start = before ? entry.text.indexOf(before) : -1;
          const after = s.after !== undefined ? payload.restore(s.after) : undefined;
          found.push({
            id: `ai-${c}-${found.length}`,
            entryId: entry.id,
            severity: s.severity,
            category: 'AI 검토',
            message: `${s.category}: ${payload.restore(s.reason)}${after !== undefined && before ? ` ('${before}' → '${after || '삭제'}')` : ''}${s.needsCheck ? ' (확인 필요)' : ''}`,
            fromAi: true,
            ...(start >= 0 ? { start, end: start + before.length, ...(after !== undefined ? { replacement: after } : {}) } : {}),
          });
        }
        if (runId !== runIdRef.current) return;
        setAiIssues([...found]);
        setAi(prev => ({ ...prev, done: c + 1, model }));
        updateProgress(Math.round(((c + 1) / payload.chunks.length) * 100));
      }
      if (runId !== runIdRef.current) return;
      setAi(prev => ({ ...prev, status: 'done', model }));
      notifyToast({ type: 'success', title: `AI 정밀 점검을 마쳤습니다. 제안 ${found.length}개` });
    } catch (err) {
      if (runId !== runIdRef.current) return;
      const message = err instanceof Error && err.message === 'CANCELLED' ? '중단했습니다.' : describeGenerationError(err);
      setAi(prev => ({ ...prev, status: found.length ? 'done' : 'idle', error: message }));
    } finally {
      endGeneration();
    }
  };

  // ─── 내보내기 (기본: 이름 가림) ───
  const exportRows = () => {
    const byId = new Map(entries.map(e => [e.id, e]));
    return issues.map(i => {
      const e = byId.get(i.entryId)!;
      const excerpt = i.start !== undefined && i.end !== undefined ? e.text.slice(i.start, i.end) : '';
      const hide = (t: string) => (hideNames ? maskNames(t, students) : t);
      return [label(e), e.area, SEVERITY_LABELS[i.severity], i.category, hide(i.message), hide(excerpt), hide(i.replacement ?? ''), dismissed.has(i.id) ? '오류 아님' : ''];
    });
  };
  const copyReport = async () => {
    const lines = [`생기부 오류 점검 결과 (${GUIDELINE_YEAR}학년도 기재요령 기준, ${level})`, `고쳐야 함 ${summary.error} · 확인 필요 ${summary.warning} · 참고 ${summary.info}${dismissed.size ? ` · 오류 아님 ${dismissed.size}` : ''}`, ''];
    for (const [who, area, sev, cat, msg, excerpt, , checked] of exportRows()) lines.push(`- [${who} / ${area}] (${sev}·${cat}) ${msg}${excerpt ? ` 「${excerpt}」` : ''}${checked ? ' → 선생님 확인: 오류 아님' : ''}`);
    if (await copyPlainTextToClipboard(lines.join('\n'))) notifyToast({ type: 'success', title: hideNames ? '이름을 가린 결과를 복사했습니다.' : '결과를 복사했습니다(학생 이름 포함).' });
  };
  const saveCsv = async () => {
    const csv = toCsv([['학생', '영역', '구분', '분류', '내용', '해당 글자', '고침 제안', '선생님 확인'], ...exportRows()]);
    try {
      const saved = await window.electronAPI.saveCsv(csv, `생기부_오류점검_${new Date().toISOString().slice(0, 10)}.csv`);
      if (saved) notifyToast({ type: 'success', title: hideNames ? '이름을 가린 결과를 CSV로 저장했습니다.' : 'CSV로 저장했습니다(학생 이름 포함).' });
    } catch {
      notifyToast({ type: 'error', title: 'CSV를 저장하지 못했습니다.' });
    }
  };

  const multiStudent = students.length > 1;
  const currentStudent = multiStudent ? (students.includes(studentFilter) ? studentFilter : students[0]) : '';
  const studentIndex = multiStudent ? students.indexOf(currentStudent) : -1;
  const goStudent = (step: number) => {
    if (!multiStudent) return;
    setStudentFilter(students[(studentIndex + step + students.length) % students.length]);
    window.requestAnimationFrame(() => document.getElementById('record-student-nav')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const doneCount = multiStudent ? students.filter(isDone).length : 0;
  const toggleDone = () => {
    if (!currentStudent) return;
    const nowDone = !isDone(currentStudent);
    updateReview(toggleKey(review, 'done', studentReviewKey(review.salt, firstEntryOf(currentStudent)), nowDone));
    if (nowDone) {
      // 점검을 마치면 아직 끝내지 않은 다음 학생으로 넘어간다.
      const order = [...students.slice(studentIndex + 1), ...students.slice(0, studentIndex)];
      const next = order.find(st => !isDone(st));
      if (next) { setStudentFilter(next); window.requestAnimationFrame(() => document.getElementById('record-student-nav')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
      else notifyToast({ type: 'success', title: '모든 학생의 점검을 마쳤습니다.' });
    }
  };
  const resetReview = () => {
    if (!window.confirm('이 기기에 남긴 \'오류 아님\'·\'점검 완료\' 표시를 모두 지울까요?')) return;
    updateReview({ salt: review.salt, dismissed: new Set(), done: new Set() });
  };

  // ─── 걸러 보기 ───
  const q = search.trim();
  const visibleIssues = (entry: RecordEntry) => (issuesByEntry.get(entry.id) ?? []).filter(i =>
    severityFilter[i.severity] && (!categoryFilter || i.category === categoryFilter) && (!q || i.message.includes(q)));
  const visibleEntries = entries.filter(e =>
    (!multiStudent || e.student === currentStudent)
    && (!q || e.text.includes(q) || e.area.includes(q) || visibleIssues(e).length > 0)
    && (!onlyWithIssues || visibleIssues(e).length > 0));
  const groups = students
    .map(student => ({ student, list: visibleEntries.filter(e => e.student === student) }))
    .filter(g => g.list.length > 0);
  const studentCount = students.filter(s => s !== UNKNOWN_STUDENT).length;
  const hasSource = (parsed?.sources?.length ?? 0) > 0;
  const canPreview = (entry: RecordEntry) => hasSource && !!entry.sourceId;
  // 원문 미리보기는 모든 학생 파일을 오갈 수 있게 전체 문제를 넘기고, 지금 보는 학생의 첫 문제부터 연다.
  const previewIssues = entries.flatMap(visibleIssues);
  const studentPreviewIssues = entries.filter(e => !multiStudent || e.student === currentStudent).flatMap(visibleIssues);
  const maskText = (t: string) => (hideNames ? maskNames(t, students) : t);

  return (
    <div className="h-full overflow-y-auto bg-[#FAF9F7] dark:bg-[#120E0C]">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-5 space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-lg sm:text-xl font-bold text-[#1C1917] dark:text-[#F0EBE6]">
              <ScanSearch className="w-5 h-5 text-violet-600" /> 생기부 오류 점검
            </h1>
            <p className="mt-1 text-sm text-[#78716C] dark:text-[#9C8F87]">
              학교생활기록부나 나이스 종합일람표를 올리면 누락, 오타, {GUIDELINE_YEAR}학년도 기재요령에 어긋나는 표현을 찾습니다.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm whitespace-nowrap text-[#57534E] dark:text-[#C4B8B0]">
            학교급
            <select value={level} onChange={e => changeLevel(e.target.value as SchoolLevel)} className={`${selectClass} text-sm`} aria-label="학교급">
              {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        </header>

        <div role="note" className="flex gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">이 기능은 파일을 외부로 보내지 않습니다.</p>
            <p className="text-xs sm:text-sm opacity-90">파일은 이 기기에서만 읽고 점검하며 인터넷 연결 없이도 동작합니다. 올린 파일과 결과는 저장하지 않으므로 「지우기」를 누르거나 앱을 닫으면 사라집니다. 선생님이 남긴 '오류 아님'·'점검 완료' 표시는 학생 이름과 글을 알 수 없는 암호값으로만 이 기기에 남아, 같은 파일을 다시 올리면 이어서 점검할 수 있습니다. AI 정밀 점검은 직접 켤 때만, 이름을 가린 내용을 확인받은 뒤 보냅니다.</p>
          </div>
        </div>

        <details className="group rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <summary className="flex items-center gap-2 cursor-pointer select-none font-semibold list-none">
            <Info className="w-4 h-4 shrink-0" />
            로컬 점검이 찾는 것과 놓치는 것
            <span className="ml-auto text-xs font-normal opacity-80 group-open:hidden">펼치기</span>
          </summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 text-xs sm:text-sm leading-relaxed">
            <div>
              <p className="font-semibold mb-1">잘 찾는 것</p>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>사전에 등록된 오탈자와 맞춤법(왠일·되서·않하 등)</li>
                <li>빈 칸, 끝맺지 않은 문장, 짝이 맞지 않는 따옴표·괄호</li>
                <li>같은 낱말·조사 반복, 쉼표 뒤 띄어쓰기</li>
                <li>기재 금지어(교외 수상·등수·부모 직업 등)와 글자 수(바이트) 초과</li>
                <li>다른 학생과 같거나 비슷한 문장</li>
              </ul>
            </div>
            <div>
              <p className="font-semibold mb-1">놓치거나 틀릴 수 있는 것</p>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>사전에 없는 오타, 문맥상 틀린 낱말(예: 귀울이며)</li>
                <li>문장 구조가 어색하거나 서술어가 어긋난 문장</li>
                <li>영역에 맞지 않는 내용, 돌려 쓴 금지 표현</li>
                <li>맞는 표현을 오류로 표시하는 경우</li>
                <li>스캔한 PDF(이미지)는 글자를 읽지 못합니다. 학교마다 다른 나이스 출력 형식은 모두 확인하지 못했습니다.</li>
              </ul>
            </div>
          </div>
          <p className="mt-2 text-xs opacity-90">규칙으로 찾는 점검이라 모든 오류를 찾지는 못합니다. 문맥까지 보려면 AI 정밀 점검을 함께 쓰고, 마지막에는 선생님이 직접 읽어 확인해 주세요.</p>
        </details>

        <section className={`${cardClass} p-4 space-y-3`}>
          <div
            onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={e => { e.preventDefault(); setIsDragging(false); addFiles(e.dataTransfer.files); }}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${isDragging ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30' : 'border-[#E7E5E4] dark:border-[#2E2822]'}`}
          >
            <FileUp className="w-7 h-7 mx-auto text-violet-500" />
            <p className="mt-2 text-sm text-[#57534E] dark:text-[#C4B8B0]">파일을 끌어다 놓거나</p>
            <button type="button" onClick={() => fileInputRef.current?.click()} className="mt-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-sm font-medium">
              파일 선택
            </button>
            <input ref={fileInputRef} type="file" multiple accept={RECORD_FILE_ACCEPT} className="hidden" onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
            <p className="mt-2 text-xs text-[#A8A29E]">PDF · 엑셀(xlsx) · CSV · TXT · HWPX, 최대 10개.</p>
            <p className="mt-1 text-xs font-semibold text-violet-700 dark:text-violet-300">나이스에서 출력한 PDF로 올리기를 권장합니다. 출력한 쪽 모양 그대로 오류 위치를 표시합니다.</p>
          </div>
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map(f => (
                <li key={`${f.name}-${f.size}`} className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-[#F5F2EE] dark:bg-[#2A2420] text-xs text-[#57534E] dark:text-[#C4B8B0]">
                  <span className="max-w-[14rem] truncate">{f.name}</span>
                  <button type="button" aria-label={`${f.name} 빼기`} onClick={() => setFiles(prev => prev.filter(p => p !== f))} className="p-0.5 rounded-full hover:bg-black/10"><X className="w-3.5 h-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          <details className="group">
            <summary className="cursor-pointer text-sm text-[#57534E] dark:text-[#C4B8B0] select-none">글로 붙여넣기</summary>
            <textarea
              value={pasted}
              onChange={e => setPasted(e.target.value)}
              rows={6}
              className={`${inputClass} mt-2 font-mono`}
              placeholder={'학생마다 "번호 이름" 줄을 먼저 쓰고, 영역 이름 다음에 내용을 붙여넣어 주세요.\n예)\n1 홍길동\n행동특성 및 종합의견\n친구의 이야기를 끝까지 듣고 자기 생각을 차분하게 말함.'}
            />
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={runCheck} disabled={reading} className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-sm font-semibold">
              {reading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanSearch className="w-4 h-4" />}
              {reading ? '읽는 중...' : '점검 시작'}
            </button>
            <button type="button" onClick={clearAll} className={toolButtonClass}><Eraser className="w-3.5 h-3.5" /> 지우기</button>
          </div>
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </section>

        {parsed && (
          <>
            <section className={`${cardClass} p-4 space-y-3`}>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Stat label="학생 / 항목" value={`${studentCount}명 / ${entries.length}개`} />
                <Stat label="고쳐야 함" value={summary.error} tone="error" />
                <Stat label="확인 필요" value={summary.warning} tone="warning" />
                <Stat label="참고" value={summary.info} tone="info" />
              </div>
              {dismissed.size > 0 && <p className="flex gap-1.5 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />선생님이 '오류 아님'으로 표시한 {dismissed.size}개는 개수에서 뺐고 초록색으로 보여 줍니다.</p>}
              {(parsed.excludedFields ?? 0) > 0 && (
                <p className="flex gap-1.5 text-xs text-emerald-700 dark:text-emerald-300"><ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />인적사항과 머리말·꼬리말(학교명·출력일·반·번호·성명·출력자·IP 주소) {parsed.excludedFields}줄은 기록이 아니므로 점검하지 않고 AI로도 보내지 않습니다.</p>
              )}
              {parsed.warnings.length > 0 && (
                <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
                  {parsed.warnings.map(w => <li key={w} className="flex gap-1.5"><Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />{w}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => { setAiConsent(false); setAiOpen(true); }} disabled={ai.status === 'running' || entries.length === 0} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-300 dark:border-violet-800 text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 disabled:opacity-40">
                  {ai.status === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {ai.status === 'running' ? `AI 점검 중 (${ai.done}/${ai.total})` : 'AI 정밀 점검 (선택)'}
                </button>
                <button type="button" onClick={copyReport} disabled={issues.length === 0} className={toolButtonClass}><ClipboardCopy className="w-3.5 h-3.5" /> 결과 복사</button>
                <button type="button" onClick={saveCsv} disabled={issues.length === 0} className={toolButtonClass}><Download className="w-3.5 h-3.5" /> CSV 저장</button>
                <label className="flex items-center gap-1.5 text-xs text-[#57534E] dark:text-[#C4B8B0] ml-auto">
                  <input type="checkbox" checked={hideNames} onChange={e => setHideNames(e.target.checked)} className="accent-violet-600" />
                  <EyeOff className="w-3.5 h-3.5" /> 이름 가리기(화면·복사·CSV)
                </label>
              </div>
              {ai.error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">AI 정밀 점검: {ai.error}</p>}
              {ai.status === 'done' && !ai.error && <p className="text-xs text-[#78716C] dark:text-[#9C8F87]">AI 제안 {aiIssues.length}개를 'AI 검토'로 표시했습니다. AI 제안은 틀릴 수 있으니 기재요령과 대조해 주세요.</p>}
            </section>

            {multiStudent && (
              <section id="record-student-nav" aria-label="학생별 점검" className={`${cardClass} sticky top-0 z-10 p-3 space-y-2 shadow-sm scroll-mt-2`}>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => goStudent(-1)} aria-label="이전 학생" className="p-2 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ChevronLeft className="w-4 h-4" /></button>
                  <select value={currentStudent} onChange={e => setStudentFilter(e.target.value)} className={`${selectClass} text-sm font-semibold min-w-0 flex-1 sm:flex-none sm:min-w-[14rem]`} aria-label="점검할 학생">
                    {students.map((st, k) => {
                      const left = remainingOf(st);
                      return <option key={st} value={st}>{k + 1}/{students.length} · {label(firstEntryOf(st))} · {isDone(st) ? '점검 완료' : left ? `남은 문제 ${left}` : '문제 없음'}</option>;
                    })}
                  </select>
                  <button type="button" onClick={() => goStudent(1)} aria-label="다음 학생" className="p-2 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ChevronRight className="w-4 h-4" /></button>
                  <button type="button" onClick={toggleDone} aria-pressed={isDone(currentStudent)}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${isDone(currentStudent) ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 hover:bg-emerald-200' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}>
                    <UserCheck className="w-4 h-4" /> {isDone(currentStudent) ? '점검 완료됨 (되돌리기)' : '이 학생 점검 완료 → 다음'}
                  </button>
                  <span className="ml-auto text-xs text-[#78716C] dark:text-[#9C8F87] whitespace-nowrap">점검 완료 {doneCount} / {students.length}명</span>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="list">
                  {students.map(st => {
                    const left = remainingOf(st);
                    const done = isDone(st);
                    const active = st === currentStudent;
                    return (
                      <button key={st} type="button" role="listitem" onClick={() => setStudentFilter(st)} aria-current={active ? 'true' : undefined}
                        className={`flex items-center gap-1 shrink-0 px-2.5 py-1 rounded-full text-xs border ${active ? 'border-violet-500 ring-2 ring-violet-500/30 font-semibold' : 'border-[#E7E5E4] dark:border-[#2E2822]'} ${done ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : 'bg-white dark:bg-[#171210] text-[#57534E] dark:text-[#C4B8B0]'}`}>
                        {done && <Check className="w-3 h-3" />}
                        <span className="max-w-[8rem] truncate">{label(firstEntryOf(st))}</span>
                        {!done && left > 0 && <span className="px-1.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 text-[10px] font-semibold">{left}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <section className={`${cardClass} p-3 flex flex-wrap items-center gap-2`}>
              {(['error', 'warning', 'info'] as IssueSeverity[]).map(s => (
                <button key={s} type="button" aria-pressed={severityFilter[s]} onClick={() => setSeverityFilter(prev => ({ ...prev, [s]: !prev[s] }))}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border ${severityFilter[s] ? `${SEVERITY_STYLE[s].badge} border-transparent` : 'border-[#E7E5E4] dark:border-[#2E2822] text-[#A8A29E]'}`}>
                  {SEVERITY_LABELS[s]} {summary[s]}
                </button>
              ))}
              <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className={`${selectClass} py-1 text-xs`} aria-label="분류">
                <option value="">모든 분류</option>
                {ISSUE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="찾기" className={`${inputClass} py-1 text-xs flex-1 min-w-[8rem]`} aria-label="결과에서 찾기" />
              {hasSource && (
                <button type="button" onClick={() => setPreviewIssue(studentPreviewIssues[0]?.id ?? null)} disabled={previewIssues.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-semibold whitespace-nowrap">
                  <FileText className="w-3.5 h-3.5" /> 원문에서 오류 보기
                </button>
              )}
              <label className="flex items-center gap-1.5 text-xs text-[#57534E] dark:text-[#C4B8B0]">
                <input type="checkbox" checked={onlyWithIssues} onChange={e => setOnlyWithIssues(e.target.checked)} className="accent-violet-600" /> 문제 있는 항목만
              </label>
              {(review.dismissed.size > 0 || review.done.size > 0) && (
                <button type="button" onClick={resetReview} className={toolButtonClass} title="이 기기에 남긴 확인 표시 지우기"><RotateCcw className="w-3.5 h-3.5" /> 확인 표시 초기화</button>
              )}
            </section>

            {groups.length === 0 ? (
              <div className={`${cardClass} p-8 text-center`}>
                <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
                <p className="mt-2 text-sm text-[#57534E] dark:text-[#C4B8B0]">{issues.length === 0 ? '규칙 점검에서 찾은 문제가 없습니다.' : multiStudent ? '이 학생은 지금 조건에 맞는 문제가 없습니다. 다음 학생으로 넘어가 주세요.' : '지금 조건에 맞는 항목이 없습니다. 걸러 보기 조건을 바꿔 보세요.'}</p>
              </div>
            ) : groups.map(({ student, list }) => (
              <section key={student} className={`${cardClass} overflow-hidden`}>
                <h2 className="px-4 py-2.5 bg-[#F5F2EE] dark:bg-[#231D19] text-sm font-semibold text-[#1C1917] dark:text-[#F0EBE6]">{label(list[0])}</h2>
                <div className="divide-y divide-[#EDE8E1] dark:divide-[#2E2822]">
                  {list.map(entry => {
                    const shown = visibleIssues(entry);
                    const fixable = (issuesByEntry.get(entry.id) ?? []).filter(i => i.replacement !== undefined && !dismissed.has(i.id));
                    return (
                      <article key={entry.id} className="p-4 grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                        <div className="min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-violet-700 dark:text-violet-300">{entry.area}</span>
                            {entry.kind !== 'other' && entry.area !== AREA_KIND_LABELS[entry.kind] && <span className="text-[11px] text-[#A8A29E]">{AREA_KIND_LABELS[entry.kind]}</span>}
                            <span className="text-[11px] text-[#A8A29E]">{entry.text.length.toLocaleString()}자</span>
                          </div>
                          <HighlightedText text={entry.text} issues={issuesByEntry.get(entry.id) ?? []} activeId={activeIssue} dismissed={dismissed} />
                          <div className="flex flex-wrap gap-2">
                            {fixable.length > 0 && <button type="button" onClick={() => applyFixes(entry)} className={toolButtonClass}><Wand2 className="w-3.5 h-3.5" /> 고침 제안 모두 적용 ({fixable.length})</button>}
                            <button type="button" onClick={() => copyEntry(entry)} disabled={!entry.text} className={toolButtonClass}><ClipboardCopy className="w-3.5 h-3.5" /> 글 복사</button>
                          </div>
                        </div>
                        <ul className="space-y-1.5 min-w-0">
                          {shown.length === 0 && <li className="text-xs text-[#A8A29E]">표시할 문제가 없습니다.</li>}
                          {shown.map(i => {
                            const ok = dismissed.has(i.id);
                            const Icon = ok ? CheckCircle2 : SEVERITY_STYLE[i.severity].icon;
                            return (
                              <li key={i.id} onMouseEnter={() => setActiveIssue(i.id)} onMouseLeave={() => setActiveIssue(null)} className={`flex gap-2 rounded-lg p-2 ${ok ? 'bg-emerald-50 dark:bg-emerald-950/30 ring-1 ring-emerald-200 dark:ring-emerald-900' : 'bg-[#FAF9F7] dark:bg-[#171210]'}`}>
                                <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${ok ? 'text-emerald-600' : i.severity === 'error' ? 'text-red-500' : i.severity === 'warning' ? 'text-amber-500' : 'text-sky-500'}`} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {ok
                                      ? <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">오류 아님</span>
                                      : <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${SEVERITY_STYLE[i.severity].badge}`}>{SEVERITY_LABELS[i.severity]}</span>}
                                    <span className="text-[11px] text-[#78716C] dark:text-[#9C8F87]">{i.category}</span>
                                  </div>
                                  <p className={`mt-0.5 text-xs leading-relaxed break-words ${ok ? 'text-[#78716C] dark:text-[#9C8F87]' : 'text-[#1C1917] dark:text-[#F0EBE6]'}`}>{hideNames ? maskNames(i.message, students) : i.message}</p>
                                </div>
                                <div className="self-start flex flex-col gap-1">
                                  <button type="button" onClick={() => toggleDismiss(i)} aria-pressed={ok} title={ok ? '다시 오류로 표시' : '선생님이 확인해 보니 오류가 아니면 눌러 초록색으로 바꿉니다'}
                                    className={`flex items-center gap-1 text-[11px] px-2 py-1 rounded-md whitespace-nowrap ${ok ? 'border border-[#E7E5E4] dark:border-[#2E2822] text-[#57534E] dark:text-[#C4B8B0] hover:bg-white dark:hover:bg-[#2A2420]' : 'border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'}`}>
                                    {ok ? <><RotateCcw className="w-3 h-3" /> 되돌리기</> : <><Check className="w-3 h-3" /> 오류 아님</>}
                                  </button>
                                  {canPreview(entry) && (
                                    <button type="button" onClick={() => setPreviewIssue(i.id)} title="올린 원문에서 이 오류 위치 보기"
                                      className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap">
                                      <FileText className="w-3 h-3" /> 원문
                                    </button>
                                  )}
                                  {i.replacement !== undefined && !ok && (
                                    <button type="button" onClick={() => applyFixes(entry, i)} className="text-[11px] px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white whitespace-nowrap">적용</button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
            <p className="text-xs text-[#A8A29E] pb-4">점검 결과는 참고용입니다. 최종 판단은 {GUIDELINE_YEAR}학년도 학교생활기록부 기재요령과 학교 학업성적관리위원회 기준을 따라 주세요. 고친 글은 나이스에 직접 입력해야 반영됩니다.</p>
          </>
        )}
      </div>

      {previewIssue !== undefined && parsed?.sources && (
        <RecordSourcePreview
          sources={parsed.sources}
          entries={entries}
          issues={previewIssue && !previewIssues.some(i => i.id === previewIssue) ? [...previewIssues, ...issues.filter(i => i.id === previewIssue)] : previewIssues}
          originalTexts={originalTexts}
          label={label}
          mask={maskText}
          initialIssueId={previewIssue}
          dismissed={dismissed}
          onToggleDismiss={toggleDismiss}
          onClose={() => setPreviewIssue(undefined)}
        />
      )}

      {aiOpen && payload && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="record-ai-title">
          <div className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#1C1714] shadow-xl">
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#EDE8E1] dark:border-[#2E2822]">
              <h2 id="record-ai-title" className="flex items-center gap-2 font-semibold text-[#1C1917] dark:text-[#F0EBE6]"><Sparkles className="w-4 h-4 text-violet-600" /> AI 정밀 점검</h2>
              <button type="button" aria-label="닫기" onClick={() => setAiOpen(false)} className="p-1 rounded hover:bg-black/5"><X className="w-4 h-4" /></button>
            </div>
            <div className="overflow-y-auto px-5 py-4 space-y-3 text-sm text-[#57534E] dark:text-[#C4B8B0]">
              <p>규칙으로 찾기 어려운 돌려 쓴 금지 표현, 영역에 맞지 않는 내용, 어색한 문장을 AI(Google Gemini)가 한 번 더 봅니다. 설정한 API 키로 보내며, 이 경우에만 아래 내용이 외부로 나갑니다.</p>
              <ul className="list-disc pl-5 space-y-0.5 text-xs">
                <li>생기부 기록 영역(행동특성 및 종합의견, 교과 세특, 창체 등)의 본문만 보냅니다.</li>
                <li>인적사항(담임 성명·주소·생년월일 등)과 머리말·꼬리말(학교명·출력일·반·번호·성명·출력자·IP 주소)은 보내지 않습니다{(parsed?.excludedFields ?? 0) > 0 ? ` (파일에서 ${parsed?.excludedFields}줄을 뺐습니다)` : ''}.</li>
                <li>학생 이름·번호·파일 이름은 보내지 않습니다. 본문에 나온 학생 이름은 '학생1'처럼, 학교명·담임·출력자 이름은 '○○○'로 바꿉니다.</li>
                <li>주민등록번호·전화번호·주소·생년월일·IP 주소·전자우편으로 보이는 글자는 가립니다.</li>
                {payload.excludedOther > 0 && <li>영역을 알 수 없는 글 {payload.excludedOther}개는 보내지 않습니다.</li>}
                <li>보낸 내용과 결과는 이 앱에 저장하지 않습니다. 보낼 때마다 다시 동의를 받습니다.</li>
                <li>보내는 양: 항목 {payload.chunks.reduce((n, c) => n + c.nodes.length, 0)}개, {payload.totalChars.toLocaleString()}자, {payload.chunks.length}번에 나눠 보냄{payload.skipped > 0 ? ` (항목이 많아 ${payload.skipped}개는 제외)` : ''}</li>
              </ul>
              <div role="note" className="flex gap-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold">보내기 전에 알아 두세요</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>가린 뒤에도 학생 활동 내용은 외부 서비스(Google)로 나갑니다. 글 속 특이한 사건이나 고유한 표현으로 학생을 짐작할 수도 있습니다.</li>
                    <li>보낸 내용은 Google의 API 이용 약관에 따라 처리됩니다. 무료 API 키는 서비스 개선에 쓰일 수 있으니 유료 키를 권장합니다.</li>
                    <li>가리기는 규칙으로 처리하므로 형식이 특이한 개인정보는 빠질 수 있습니다. 아래 미리보기를 꼭 확인해 주세요.</li>
                    <li>AI도 틀릴 수 있습니다. 제안은 참고만 하고 최종 판단은 선생님이 해 주세요.</li>
                    <li>보내기 전에 학교 개인정보 처리 지침에서 외부 AI 사용이 허용되는지 확인해 주세요.</li>
                  </ul>
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold mb-1">실제로 보낼 내용 미리보기</p>
                <pre className="max-h-64 overflow-auto rounded-lg bg-[#FAF9F7] dark:bg-[#120E0C] border border-[#EDE8E1] dark:border-[#2E2822] p-3 text-[11px] leading-relaxed whitespace-pre-wrap break-words">
                  {payload.chunks.map((c, i) => `── ${i + 1}번째 묶음 ──\n${formatChunkForPrompt(c)}`).join('\n\n') || '(보낼 내용이 없습니다)'}
                </pre>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={aiConsent} onChange={e => setAiConsent(e.target.checked)} className="mt-1 accent-violet-600" />
                <span>위 내용이 AI 서비스로 전송된다는 것을 확인했고, 학교 개인정보 처리 지침에 맞게 사용합니다.</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-[#EDE8E1] dark:border-[#2E2822]">
              <button type="button" onClick={() => setAiOpen(false)} className={toolButtonClass}>취소</button>
              <button type="button" onClick={runAi} disabled={!aiConsent || payload.chunks.length === 0} className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-sm font-medium">
                <Sparkles className="w-4 h-4" /> 동의하고 보내기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// 이름 가리기를 켰을 때 문제 설명 속 다른 학생 이름도 가린다.
function maskNames(message: string, students: string[]): string {
  return students.filter(s => s !== UNKNOWN_STUDENT && s.length >= 2).reduce((m, s) => m.split(s).join('○○○'), message);
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: IssueSeverity }) {
  const color = tone === 'error' ? 'text-red-600 dark:text-red-400' : tone === 'warning' ? 'text-amber-600 dark:text-amber-400' : tone === 'info' ? 'text-sky-600 dark:text-sky-400' : 'text-[#1C1917] dark:text-[#F0EBE6]';
  return (
    <div className="rounded-lg bg-[#FAF9F7] dark:bg-[#171210] px-3 py-2">
      <p className="text-[11px] text-[#78716C] dark:text-[#9C8F87]">{label}</p>
      <p className={`text-lg font-bold ${color}`}>{value}</p>
    </div>
  );
}

export default RecordCheckScreen;
