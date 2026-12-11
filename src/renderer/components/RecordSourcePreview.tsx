// 생기부 오류 점검 — 올린 원문 위에 오류 위치를 붉게 표시하고, 누르면 자세한 내용을 보여 준다.
// PDF는 쪽 모양 그대로 그리고(앱에 든 pdf.js, 기기 안에서만), 엑셀·HWPX·붙여넣기는 원문 글로 보여 준다.

import React from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, FileText, Info, Loader2, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { RecordEntry } from '../lib/recordParse';
import type { RecordIssue } from '../lib/recordCheck';
import { isPriorityRecordIssue, RECORD_ISSUE_LABELS, recordIssueGroup } from '../lib/recordCheck';
import { pdfBoxesForRanges, rangesInSource, wholeEntryRanges } from '../lib/recordSource';
import type { LineRange, PdfMarkBox, RecordSource } from '../lib/recordSource';
import { loadPdfjs } from '../lib/recordFileReader';

interface Mark {
  issue: RecordIssue;
  entry: RecordEntry;
  source: RecordSource;
  ranges: LineRange[];
  boxes: PdfMarkBox[];
  /** 글 위치를 정확히 찾지 못해 영역 전체를 표시함 */
  whole: boolean;
  edited: boolean;
}

interface Props {
  sources: RecordSource[];
  entries: RecordEntry[];
  issues: RecordIssue[];
  originalTexts: Map<string, string>;
  label: (entry: RecordEntry) => string;
  mask: (text: string) => string;
  initialIssueId?: string | null;
  onClose: () => void;
  onMarkNormal: (issue: RecordIssue) => void;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;
const BADGE = {
  priority: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  review: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
};

function buildMarks(sources: RecordSource[], entries: RecordEntry[], issues: RecordIssue[], originalTexts: Map<string, string>): Mark[] {
  const sourceById = new Map(sources.map(s => [s.id, s]));
  const entryById = new Map(entries.map(e => [e.id, e]));
  const marks: Mark[] = [];
  for (const issue of issues) {
    const entry = entryById.get(issue.entryId);
    const source = entry?.sourceId ? sourceById.get(entry.sourceId) : undefined;
    if (!entry || !source) continue;
    const edited = originalTexts.has(entry.id) && originalTexts.get(entry.id) !== entry.text;
    const hasSpan = issue.start !== undefined && issue.end !== undefined && issue.end > issue.start;
    let ranges = hasSpan && !edited ? rangesInSource(entry, issue.start!, issue.end!) : [];
    const whole = ranges.length === 0;
    if (whole) ranges = wholeEntryRanges({ ...entry, text: originalTexts.get(entry.id) ?? entry.text }, source.lines);
    if (ranges.length === 0) continue;
    marks.push({ issue, entry, source, ranges, boxes: source.kind === 'pdf' ? pdfBoxesForRanges(source, ranges) : [], whole, edited });
  }
  const sourceIndex = new Map(sources.map((s, k) => [s.id, k]));
  const pos = (m: Mark) => {
    const b = m.boxes[0];
    return [sourceIndex.get(m.source.id) ?? 0, b?.page ?? 0, b ? Math.round(b.top * 1000) : m.ranges[0].line, b ? b.left : m.ranges[0].from];
  };
  return marks.sort((a, b) => {
    const pa = pos(a); const pb = pos(b);
    for (let k = 0; k < pa.length; k++) if (pa[k] !== pb[k]) return pa[k] - pb[k];
    return SEVERITY_ORDER[a.issue.severity] - SEVERITY_ORDER[b.issue.severity];
  });
}

// 같은 자리를 가리키는 다른 오류(겹치는 줄 구간)
function overlapping(marks: Mark[], target: Mark): Mark[] {
  const hits = (a: LineRange, b: LineRange) => a.line === b.line && a.from < b.to && b.from < a.to;
  return marks.filter(m => m.source.id === target.source.id && m.ranges.some(r => target.ranges.some(t => hits(r, t))));
}

const markClass = (m: Mark, selected: boolean) => {
  const tone = m.whole
    ? 'bg-red-500/10 border-red-500 border-dashed'
    : m.issue.severity === 'info' ? 'bg-red-400/15 border-red-400' : 'bg-red-500/25 border-red-600';
  return `${tone} border-2 rounded-sm ${selected ? 'ring-4 ring-red-600/60 !bg-red-500/40' : 'hover:bg-red-500/40'}`;
};

// ─── PDF 한 쪽 ───
function PdfPageView({ doc, pageIndex, info, marks, selectedId, onSelect }: {
  doc: PdfDoc | null;
  pageIndex: number;
  info: { width: number; height: number };
  marks: Array<{ mark: Mark; box: PdfMarkBox; key: string }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = React.useState(false);
  const [rendered, setRendered] = React.useState(false);

  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(list => { if (list.some(e => e.isIntersecting)) setVisible(true); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  React.useEffect(() => {
    if (!visible || !doc || rendered) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    (async () => {
      const page = await doc.getPage(pageIndex + 1);
      if (cancelled || !canvasRef.current || !wrapRef.current) return;
      const cssWidth = wrapRef.current.clientWidth || 800;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (cssWidth * ratio) / page.getViewport({ scale: 1 }).width });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport, canvas });
      await task.promise.catch(() => undefined);
      if (!cancelled) setRendered(true);
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [visible, doc, pageIndex, rendered]);

  return (
    <div ref={wrapRef} className="relative w-full bg-white shadow-md" style={{ aspectRatio: `${info.width} / ${info.height}` }} data-page={pageIndex}>
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
      {!rendered && <div className="absolute inset-0 flex items-center justify-center text-xs text-[#A8A29E]"><Loader2 className="w-4 h-4 animate-spin mr-1" /> {pageIndex + 1}쪽 불러오는 중</div>}
      {marks.map(({ mark, box, key }) => (
        <button
          key={key}
          type="button"
          data-mark={mark.issue.id}
          onClick={() => onSelect(mark.issue.id)}
          aria-label={`${RECORD_ISSUE_LABELS[recordIssueGroup(mark.issue)]}: ${mark.issue.category}`}
          className={`absolute ${markClass(mark, selectedId === mark.issue.id)}`}
          style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
        />
      ))}
      <span className="absolute bottom-1 right-2 text-[10px] text-[#A8A29E] select-none">{pageIndex + 1}</span>
    </div>
  );
}

type PdfDoc = { getPage: (n: number) => Promise<{
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement }) => { cancel: () => void; promise: Promise<unknown> };
}> };

function PdfView({ source, marks, selectedId, onSelect, zoom }: { source: RecordSource; marks: Mark[]; selectedId: string | null; onSelect: (id: string) => void; zoom: number }) {
  const [doc, setDoc] = React.useState<PdfDoc | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let destroyed = false;
    let task: { promise: Promise<unknown>; destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        task = pdfjs.getDocument({ data: source.pdf!.data.slice(), disableFontFace: false }) as unknown as typeof task;
        const loaded = await task!.promise;
        if (!destroyed) setDoc(loaded as PdfDoc);
      } catch {
        if (!destroyed) setFailed(true);
      }
    })();
    return () => { destroyed = true; void task?.destroy(); };
  }, [source]);

  const byPage = React.useMemo(() => {
    const map = new Map<number, Array<{ mark: Mark; box: PdfMarkBox; key: string }>>();
    // 영역 전체 표시는 아래에, 글자 표시는 위에 그리고, 같은 종류에서는 심각한 오류를 위에 그린다.
    const ordered = [...marks].sort((a, b) => Number(b.whole) - Number(a.whole) || SEVERITY_ORDER[b.issue.severity] - SEVERITY_ORDER[a.issue.severity]);
    for (const mark of ordered) mark.boxes.forEach((box, k) => {
      const list = map.get(box.page) ?? [];
      list.push({ mark, box, key: `${mark.issue.id}-${k}` });
      map.set(box.page, list);
    });
    return map;
  }, [marks]);

  if (failed) return <p className="p-6 text-sm text-red-600">PDF를 그리지 못했습니다.</p>;
  return (
    <div className="mx-auto space-y-4" style={{ width: `${zoom * 100}%`, maxWidth: `${880 * zoom}px` }}>
      {source.pdf!.pages.map((info, k) => (
        <PdfPageView key={`${k}-${zoom}`} doc={doc} pageIndex={k} info={info} marks={byPage.get(k) ?? []} selectedId={selectedId} onSelect={onSelect} />
      ))}
    </div>
  );
}

// ─── 글 원문(엑셀·HWPX·TXT·붙여넣기) ───
function TextView({ source, marks, selectedId, onSelect, zoom }: { source: RecordSource; marks: Mark[]; selectedId: string | null; onSelect: (id: string) => void; zoom: number }) {
  const byLine = React.useMemo(() => {
    const map = new Map<number, Array<{ mark: Mark; from: number; to: number }>>();
    for (const mark of marks) for (const r of mark.ranges) map.set(r.line, [...(map.get(r.line) ?? []), { mark, from: r.from, to: r.to }]);
    return map;
  }, [marks]);
  return (
    <div className="mx-auto w-full max-w-[880px] rounded-lg bg-white dark:bg-[#1C1714] shadow-md p-4 sm:p-6 leading-7 text-[#1C1917] dark:text-[#F0EBE6]" style={{ fontSize: `${0.875 * zoom}rem` }}>
      {source.lines.map((line, k) => {
        const spans = (byLine.get(k) ?? []).sort((a, b) => a.from - b.from || SEVERITY_ORDER[a.mark.issue.severity] - SEVERITY_ORDER[b.mark.issue.severity]);
        const parts: React.ReactNode[] = [];
        let pos = 0;
        for (const s of spans) {
          if (s.from < pos) continue;
          if (s.from > pos) parts.push(line.text.slice(pos, s.from));
          const text = line.text.slice(s.from, s.to) || ' ';
          parts.push(
            <button key={`${s.mark.issue.id}-${s.from}`} type="button" data-mark={s.mark.issue.id} onClick={() => onSelect(s.mark.issue.id)}
              className={`inline px-0.5 text-left text-red-800 dark:text-red-200 font-medium ${markClass(s.mark, selectedId === s.mark.issue.id)}`}>
              {text}
            </button>,
          );
          pos = Math.max(pos, s.to);
        }
        parts.push(line.text.slice(pos));
        return (
          <div key={k} className={line.label ? 'mt-3 first:mt-0' : ''}>
            {line.label && <p className="text-xs font-semibold text-violet-700 dark:text-violet-300">{line.label}</p>}
            <p className="whitespace-pre-wrap break-words min-h-[1.75rem]">{line.text ? parts : <span className="text-[#A8A29E] italic">{line.label ? '(빈 칸)' : ''}</span>}</p>
          </div>
        );
      })}
    </div>
  );
}

const RecordSourcePreview: React.FC<Props> = ({ sources, entries, issues, originalTexts, label, mask, initialIssueId, onClose, onMarkNormal }) => {
  const marks = React.useMemo(() => buildMarks(sources, entries, issues, originalTexts), [sources, entries, issues, originalTexts]);
  const [selectedId, setSelectedId] = React.useState<string | null>(initialIssueId && marks.some(m => m.issue.id === initialIssueId) ? initialIssueId : (marks.find(m => isPriorityRecordIssue(m.issue)) ?? marks[0])?.issue.id ?? null);
  const selected = marks.find(m => m.issue.id === selectedId) ?? null;
  const [sourceId, setSourceId] = React.useState<string>(selected?.source.id ?? sources[0]?.id ?? '');
  const [detailOpen, setDetailOpen] = React.useState(!!initialIssueId);
  const [zoom, setZoom] = React.useState(1);
  const ZOOMS = [1, 1.5, 2, 3];
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const pan = React.useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = React.useRef(false);
  const [dragging, setDragging] = React.useState(false);
  const source = sources.find(s => s.id === sourceId) ?? sources[0];
  const sourceMarks = marks.filter(m => m.source.id === source?.id);
  const index = selected ? marks.indexOf(selected) : -1;

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    if (zoom === 1 || event.pointerType === 'touch') return;
    const viewport = event.currentTarget;
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX >= bounds.left + viewport.clientWidth || event.clientY >= bounds.top + viewport.clientHeight) return;
    pan.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop, moved: false,
    };
  };

  const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = pan.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const viewport = event.currentTarget;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      viewport.setPointerCapture(event.pointerId);
      drag.moved = true;
      suppressClick.current = true;
      setDragging(true);
    }
    viewport.scrollLeft = drag.left - dx;
    viewport.scrollTop = drag.top - dy;
  };

  const endPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pan.current?.id !== event.pointerId) return;
    pan.current = null;
    setDragging(false);
  };

  const select = React.useCallback((id: string, open = true) => {
    const mark = marks.find(m => m.issue.id === id);
    if (!mark) return;
    setSelectedId(id);
    setSourceId(mark.source.id);
    if (open) setDetailOpen(true);
  }, [marks]);
  const move = React.useCallback((step: number) => {
    if (marks.length === 0) return;
    const next = marks[(index + step + marks.length) % marks.length];
    select(next.issue.id);
  }, [marks, index, select]);

  // 고른 오류가 보이도록 옮긴다.
  React.useEffect(() => {
    if (!selectedId) return;
    const id = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector(`[data-mark="${CSS.escape(selectedId)}"]`);
      if (!pan.current?.moved) el?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, 60);
    return () => window.clearTimeout(id);
  }, [selectedId, sourceId, zoom]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (detailOpen) setDetailOpen(false); else onClose(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, onClose, detailOpen]);

  const group = selected ? overlapping(marks, selected) : [];
  const priorityCount = marks.filter(m => isPriorityRecordIssue(m.issue)).length;

  const markNormal = (issue: RecordIssue) => {
    if (issue.id === selectedId) {
      const next = marks[index + 1] ?? marks[index - 1];
      if (next) select(next.issue.id);
      else {
        setSelectedId(null);
        setDetailOpen(false);
      }
    }
    onMarkNormal(issue);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="record-source-title">
      <div className="relative w-full max-w-6xl flex flex-col sm:rounded-2xl overflow-hidden bg-[#F0EDE9] dark:bg-[#0F0C0A] shadow-xl">
        <header className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#1C1714]">
          <h2 id="record-source-title" className="flex items-center gap-2 font-semibold text-[#1C1917] dark:text-[#F0EBE6] mr-auto">
            <FileText className="w-4 h-4 text-red-600" /> 원문에서 오류 보기
          </h2>
          {sources.length > 1 && (
            <select value={source?.id} onChange={e => setSourceId(e.target.value)} aria-label="원문 파일" className="max-w-[12rem] px-2 py-1 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] text-xs text-[#1C1917] dark:text-[#F0EBE6]">
              {sources.map(s => <option key={s.id} value={s.id}>{s.fileName} ({marks.filter(m => m.source.id === s.id).length})</option>)}
            </select>
          )}
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => move(-1)} disabled={marks.length === 0} aria-label="이전 오류" className="p-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] disabled:opacity-40 hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ChevronLeft className="w-4 h-4" /></button>
            <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-[#57534E] dark:text-[#C4B8B0]" aria-live="polite">{marks.length ? `${index + 1} / ${marks.length}` : '0 / 0'}</span>
            <button type="button" onClick={() => move(1)} disabled={marks.length === 0} aria-label="다음 오류" className="p-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] disabled:opacity-40 hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ChevronRight className="w-4 h-4" /></button>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setZoom(z => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])} disabled={zoom === ZOOMS[0]} aria-label="축소" className="p-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] disabled:opacity-40 hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ZoomOut className="w-4 h-4" /></button>
            <span className="w-10 text-center text-xs tabular-nums text-[#57534E] dark:text-[#C4B8B0]">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom(z => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} aria-label="확대" className="p-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] disabled:opacity-40 hover:bg-[#FAF9F7] dark:hover:bg-[#2A2420]"><ZoomIn className="w-4 h-4" /></button>
          </div>
          <button type="button" aria-label="닫기" onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
          <p className="basis-full text-[11px] text-[#78716C] dark:text-[#9C8F87]">
            붉은 표시를 누르면 자세한 내용이 나옵니다. 누락·오탈자 {priorityCount} · 확인 필요 {marks.length - priorityCount}. 원문은 이 기기에서만 그리며 저장하지 않습니다. 원문 속 이름은 가리지 않으니 화면 공유에 주의해 주세요.
          </p>
        </header>

        <div
          ref={scrollRef}
          className={`flex-1 overflow-auto px-2 sm:px-6 py-4 pb-48 ${zoom > 1 ? 'cursor-grab select-none' : ''} ${dragging ? '!cursor-grabbing [&_*]:!cursor-grabbing' : ''}`}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onLostPointerCapture={endPan}
          onPointerLeave={event => { if (!pan.current?.moved) endPan(event); }}
          onClickCapture={event => {
            if (event.detail > 0 && suppressClick.current) event.stopPropagation();
          }}
        >
          {!source ? <p className="p-6 text-sm">원문이 없습니다.</p>
            : source.kind === 'pdf' && source.pdf
              ? <PdfView source={source} marks={sourceMarks} selectedId={selectedId} onSelect={id => select(id)} zoom={zoom} />
              : <TextView source={source} marks={sourceMarks} selectedId={selectedId} onSelect={id => select(id)} zoom={zoom} />}
          {marks.length === 0 && <p className="mt-4 text-center text-sm text-[#57534E] dark:text-[#C4B8B0]">지금 조건에 맞는 오류가 없습니다.</p>}
        </div>

        {selected && detailOpen && (
          <section className="absolute inset-x-0 bottom-0 max-h-[45%] overflow-y-auto border-t-4 border-red-600 bg-white dark:bg-[#1C1714] shadow-[0_-8px_24px_rgba(0,0,0,0.15)] px-4 py-3" aria-label="오류 자세히">
            <div className="flex items-start gap-2">
              <p className="text-xs font-semibold text-[#57534E] dark:text-[#C4B8B0] mr-auto">{mask(label(selected.entry))} · {selected.entry.area}</p>
              <button type="button" aria-label="자세히 닫기" onClick={() => setDetailOpen(false)} className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
            </div>
            <ul className="mt-2 space-y-2">
              {group.map(m => {
                const i = m.issue;
                const excerpt = i.start !== undefined && i.end !== undefined ? m.entry.text.slice(i.start, i.end) : '';
                const Icon = i.severity === 'info' ? Info : AlertTriangle;
                return (
                  <li key={i.id} className={`flex gap-2 rounded-lg p-2.5 ${i.id === selected.issue.id ? 'bg-red-50 dark:bg-red-950/40 ring-1 ring-red-300 dark:ring-red-800' : 'bg-[#FAF9F7] dark:bg-[#171210]'}`}>
                    <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${i.severity === 'error' ? 'text-red-600' : i.severity === 'warning' ? 'text-amber-500' : 'text-sky-500'}`} />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${BADGE[recordIssueGroup(i)]}`}>{RECORD_ISSUE_LABELS[recordIssueGroup(i)]}</span>
                        <span className="text-[11px] text-[#78716C] dark:text-[#9C8F87]">{i.category}</span>
                      </div>
                      <p className="mt-1 leading-relaxed text-[#1C1917] dark:text-[#F0EBE6] break-words">{mask(i.message)}</p>
                      {excerpt && (
                        <p className="mt-1 text-xs text-[#57534E] dark:text-[#C4B8B0] break-words">
                          해당 글자 「<span className="text-red-700 dark:text-red-300 font-semibold">{mask(excerpt)}</span>」
                          {i.replacement !== undefined && <> → 「<span className="text-emerald-700 dark:text-emerald-300 font-semibold">{mask(i.replacement) || '삭제'}</span>」</>}
                        </p>
                      )}
                      {m.whole && <p className="mt-1 text-[11px] text-[#A8A29E]">{m.edited ? '화면에서 고친 글이라 원문의 해당 영역 전체를 표시했습니다.' : '영역 전체에 대한 알림이라 해당 영역 전체를 표시했습니다.'}</p>}
                    </div>
                    <button type="button" onClick={() => markNormal(i)} title="정상으로 표시하고 결과에서 숨기기"
                      className="self-start text-xs px-2 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40">정상</button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};

export default RecordSourcePreview;
