// 생기부 오류 점검 — 파일을 기기 안에서 글로 바꾼다. 서버·AI로 보내지 않는다.
// PDF는 pdf.js(앱에 들어 있는 사본)로, xlsx는 앱의 엑셀 읽기 모듈로, hwpx는 앱의 한글 문서 파서로 읽는다.

import { readXlsx } from './classAssignment/xlsx';
import { extractHwpxTextDocument } from './hwpx-parser';
import { parseCsv, parseRecordTable, parseRecordText, mergeParsed, splitSourceLines } from './recordParse';
import type { ParsedRecords } from './recordParse';
import { layoutPdfPages } from './recordPdfLayout';
import type { PdfRawLine, PdfTableRow } from './recordPdfLayout';
import type { RecordEntry } from './recordParse';
import { joinPdfRow, nextSourceId } from './recordSource';
import type { PdfPageInfo, RecordSource, SourceLine } from './recordSource';

export const RECORD_FILE_ACCEPT = '.pdf,.xlsx,.csv,.txt,.hwpx';
export const RECORD_FILE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 600;

export class RecordFileError extends Error {}

function ext(name: string): string {
  return name.toLowerCase().split('.').pop() ?? '';
}

// 같은 줄에 놓인 글자 조각을 위치(y)로 묶어 원래 줄을 되살린다.
// 오류 위치를 원문 쪽 위에 그리려고 글자 조각의 상자(쪽 크기 대비 비율)와 PDF 바이트 사본을 함께 돌려준다.
/** 앱에 들어 있는 pdf.js를 불러온다(외부에서 받지 않음). */
export async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

export async function readPdf(buffer: ArrayBuffer): Promise<{ lines: SourceLine[]; tables: Array<PdfTableRow | undefined>; pages: PdfPageInfo[]; data: Uint8Array }> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(buffer.slice(0)); // pdf.js가 넘겨받은 버퍼를 비우므로 미리보기용 사본을 둔다
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), disableFontFace: true, useSystemFonts: false });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new RecordFileError(`PDF가 너무 깁니다(${doc.numPages}쪽). ${MAX_PDF_PAGES}쪽 이하로 나눠 올려 주세요.`);
    const pages: PdfPageInfo[] = [];
    const rawPages: Array<{ width: number; lines: PdfRawLine[] }> = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfPageInfo['items'] = [];
      const lines: PdfRawLine[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const t = item.transform as number[];
        const [, , , , x, y] = t;
        const h = item.height || Math.hypot(t[2], t[3]) || 10;
        const [x1, y1] = viewport.convertToViewportPoint(x, y - h * 0.2);
        const [x2, y2] = viewport.convertToViewportPoint(x + (item.width || 0), y + h);
        const index = items.length;
        items.push({
          left: Math.min(x1, x2) / viewport.width,
          top: Math.min(y1, y2) / viewport.height,
          width: Math.abs(x2 - x1) / viewport.width,
          height: Math.abs(y2 - y1) / viewport.height,
          length: item.str.replace(/\s+/g, ' ').length,
          text: item.str.replace(/\s+/g, ' '),
        });
        if (!item.str.trim()) continue;
        // 같은 줄에 놓인 글자 조각을 위치(y)로 묶는다.
        let line = lines.find(l => Math.abs(l.y - y) < 2.5);
        if (!line) { line = { y, parts: [] }; lines.push(line); }
        line.parts.push({ x, w: item.width || 0, s: item.str, item: index });
      }
      rawPages.push({ width: viewport.width, lines });
      pages.push({ width: viewport.width, height: viewport.height, items });
      page.cleanup();
    }
    // 표의 칸 위치로 행을 다시 묶는다(영역·학년 이름표를 행 첫 줄 앞으로, 칸이 나뉜 표는 빈칸 찾기).
    const allLines: SourceLine[] = [];
    const tables: Array<PdfTableRow | undefined> = [];
    layoutPdfPages(rawPages).forEach((outLines, p) => {
      for (const l of outLines) {
        const joined = joinPdfRow(l.parts, l.labelCount);
        allLines.push({ text: joined.text, page: p, itemOf: joined.itemOf, posOf: joined.posOf });
        tables.push(l.table);
      }
    });
    if (allLines.map(l => l.text).join('').replace(/\s/g, '').length < 20) {
      throw new RecordFileError('PDF에서 글자를 읽지 못했습니다. 스캔한 이미지 PDF는 읽을 수 없습니다. 나이스에서 출력해 저장한 PDF를 올려 주세요.');
    }
    return { lines: allLines, tables, pages, data };
  } finally {
    await task.destroy();
  }
}

// 칸이 나뉜 표(출결·수상·봉사·성적)에서 빈칸이 있는 행만 점검 항목으로 만든다.
// 학생은 그 줄 바로 앞(없으면 뒤) 항목의 학생으로 정한다.
let tableSeq = 0;
function tableRowEntries(tables: Array<PdfTableRow | undefined>, entries: RecordEntry[], lines: SourceLine[]): RecordEntry[] {
  const out: RecordEntry[] = [];
  const firstLine = (e: RecordEntry) => e.segments?.[0]?.line ?? e.headingLine ?? -1;
  tables.forEach((row, i) => {
    if (!row || row.header || (row.blanks.length === 0 && row.notes.length === 0)) return;
    const before = [...entries].reverse().find(e => firstLine(e) >= 0 && firstLine(e) <= i);
    const owner = before ?? entries.find(e => firstLine(e) > i);
    const text = lines[i].text;
    out.push({
      id: `rec-t${++tableSeq}`,
      student: owner?.student ?? '(이름 없음)',
      number: owner?.number ?? '',
      area: row.label ? `${row.kind} (${row.label})` : row.kind,
      kind: row.kind === '출결상황' ? 'attendance' : 'other',
      text,
      fromTable: true,
      tableRow: { blanks: row.blanks, notes: row.notes },
      segments: [{ line: i, lineOffset: 0, textOffset: 0, length: text.length }],
      headingLine: i,
    });
  });
  return out;
}

/** 글(붙여넣기·TXT·HWPX)을 점검하고 원문 줄을 함께 붙인다. */
export function parseTextWithSource(text: string, fileName: string, rosterNames: string[] = []): ParsedRecords {
  const parsed = parseRecordText(text, rosterNames);
  const source: RecordSource = { id: nextSourceId(), fileName, kind: 'text', lines: splitSourceLines(text).map(t => ({ text: t })) };
  return { ...parsed, entries: parsed.entries.map(e => ({ ...e, sourceId: source.id })), sources: [source] };
}

// 표는 칸 하나가 항목 하나이므로 칸 글을 원문 줄로 쓴다.
function attachTableSource(parsed: ParsedRecords, fileName: string): ParsedRecords {
  const source: RecordSource = { id: nextSourceId(), fileName, kind: 'table', lines: [] };
  const entries = parsed.entries.map((e, k) => {
    source.lines.push({ text: e.text, label: `${e.number ? `${e.number}번 ` : ''}${e.student} · ${e.area}` });
    return { ...e, sourceId: source.id, segments: e.text ? [{ line: k, lineOffset: 0, textOffset: 0, length: e.text.length }] : [], headingLine: k };
  });
  return { ...parsed, entries, sources: [source] };
}

async function decodeText(buffer: ArrayBuffer): Promise<string> {
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  // 나이스·엑셀에서 저장한 CSV는 EUC-KR(CP949)인 경우가 많다.
  if (!utf8.includes('�')) return utf8;
  try { return new TextDecoder('euc-kr').decode(buffer); } catch { return utf8; }
}

export async function readRecordFile(file: File, rosterNames: string[] = []): Promise<ParsedRecords> {
  if (file.size > RECORD_FILE_MAX_BYTES) throw new RecordFileError(`${file.name}: 파일이 너무 큽니다(20MB까지).`);
  const kind = ext(file.name);
  const buffer = await file.arrayBuffer();
  const withName = (parsed: ParsedRecords): ParsedRecords => ({ ...parsed, warnings: parsed.warnings.map(w => `${file.name}: ${w}`) });

  if (kind === 'xlsx') {
    const sheets = await readXlsx(buffer);
    const parts = sheets
      .map(s => ({ sheet: s.name, parsed: parseRecordTable(s.rows) }))
      .filter((p): p is { sheet: string; parsed: ParsedRecords } => !!p.parsed && p.parsed.entries.length > 0)
      .map(p => attachTableSource(p.parsed, sheets.length > 1 ? `${file.name} (${p.sheet})` : file.name));
    if (parts.length === 0) throw new RecordFileError(`${file.name}: '성명' 또는 '이름' 머리글이 있는 시트를 찾지 못했습니다.`);
    return withName(mergeParsed(parts));
  }
  if (kind === 'csv') {
    const text = await decodeText(buffer);
    const table = parseRecordTable(parseCsv(text));
    return withName(table && table.entries.length > 0 ? attachTableSource(table, file.name) : parseTextWithSource(text, file.name, rosterNames));
  }
  if (kind === 'txt') return withName(parseTextWithSource(await decodeText(buffer), file.name, rosterNames));
  if (kind === 'pdf') {
    const pdf = await readPdf(buffer);
    // 칸이 나뉜 표의 줄은 글 분석에서 빼고(줄 번호는 그대로) 따로 점검한다.
    const parsed = parseRecordText(pdf.lines.map((l, i) => (pdf.tables[i] ? '' : l.text)).join('\n'), rosterNames);
    const tableEntries = tableRowEntries(pdf.tables, parsed.entries, pdf.lines);
    // 표 행 항목은 원문 순서에 맞춰 그 앞 항목 뒤에 끼운다.
    const entries = [...parsed.entries];
    for (const t of tableEntries) {
      const at = entries.findIndex(e => (e.segments?.[0]?.line ?? e.headingLine ?? 0) > t.headingLine!);
      entries.splice(at < 0 ? entries.length : at, 0, t);
    }
    const source: RecordSource = { id: nextSourceId(), fileName: file.name, kind: 'pdf', lines: pdf.lines, pdf: { data: pdf.data, pages: pdf.pages } };
    return withName({ ...parsed, entries: entries.map(e => ({ ...e, sourceId: source.id })), sources: [source] });
  }
  if (kind === 'hwpx') {
    const { nodes } = await extractHwpxTextDocument(file);
    return withName(parseTextWithSource(nodes.join('\n'), file.name, rosterNames));
  }
  if (kind === 'hwp' || kind === 'xls') throw new RecordFileError(`${file.name}: ${kind === 'hwp' ? '한글(.hwp)은 .hwpx나 PDF로' : '예전 엑셀(.xls)은 .xlsx로'} 다시 저장해 올려 주세요.`);
  throw new RecordFileError(`${file.name}: 지원하지 않는 형식입니다(PDF, 엑셀 xlsx, CSV, TXT, HWPX).`);
}
