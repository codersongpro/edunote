// 생기부 오류 점검 — 파일을 기기 안에서 글로 바꾼다. 서버·AI로 보내지 않는다.
// PDF는 pdf.js(앱에 들어 있는 사본)로, xlsx는 앱의 엑셀 읽기 모듈로, hwpx는 앱의 한글 문서 파서로 읽는다.

import { readXlsx } from './classAssignment/xlsx';
import { extractHwpxTextDocument } from './hwpx-parser';
import { parseCsv, parseRecordTable, parseRecordText, mergeParsed, splitSourceLines } from './recordParse';
import type { ParsedRecords } from './recordParse';
import { joinPdfLine, nextSourceId } from './recordSource';
import type { PdfPageInfo, RecordSource, SourceLine } from './recordSource';
import { hasRegisterPdfHeader, parseRecordRegisterPdf, readRegisterGrid } from './recordRegisterPdf';
import type { GridRect } from './recordRegisterPdf';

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
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

async function readPdf(buffer: ArrayBuffer): Promise<{ lines: SourceLine[]; pages: PdfPageInfo[]; grids: GridRect[][]; register: boolean; grade?: number; data: Uint8Array }> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(buffer.slice(0)); // pdf.js가 넘겨받은 버퍼를 비우므로 미리보기용 사본을 둔다
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), disableFontFace: true, useSystemFonts: false });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new RecordFileError(`PDF가 너무 깁니다(${doc.numPages}쪽). ${MAX_PDF_PAGES}쪽 이하로 나눠 올려 주세요.`);
    const allLines: SourceLine[] = [];
    const pages: PdfPageInfo[] = [];
    const grids: GridRect[][] = [];
    let register = false;
    let grade: number | undefined;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const heading = content.items.filter(item => 'str' in item).slice(0, 160).map(item => item.str).join(' ');
      if (p === 1) {
        register = hasRegisterPdfHeader(heading);
        const gradeText = heading.match(/([1-6])\s*학년\s*\d{1,2}\s*반/);
        grade = gradeText ? Number(gradeText[1]) : undefined;
      }
      if (register) grids.push(await readRegisterGrid(page, viewport, pdfjs));
      const items: PdfPageInfo['items'] = [];
      const lines: Array<{ y: number; parts: Array<{ x: number; right: number; s: string; item: number }> }> = [];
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
        let line = lines.find(l => Math.abs(l.y - y) < 2.5);
        if (!line) { line = { y, parts: [] }; lines.push(line); }
        line.parts.push({ x, right: x + (item.width || 0), s: item.str, item: index });
      }
      lines.sort((a, b) => b.y - a.y);
      for (const l of lines) {
        const ordered = l.parts.sort((a, b) => a.x - b.x);
        const joined = joinPdfLine(ordered.map((part, i) => ({ ...part, gap: i ? part.x - ordered[i - 1].right : 0 })));
        allLines.push({ text: joined.text, page: p - 1, baseline: l.y, itemOf: joined.itemOf, posOf: joined.posOf });
      }
      pages.push({ width: viewport.width, height: viewport.height, items });
      page.cleanup();
    }
    if (allLines.map(l => l.text).join('').replace(/\s/g, '').length < 20) {
      throw new RecordFileError('PDF에서 글자를 읽지 못했습니다. 스캔한 이미지 PDF는 읽을 수 없습니다. 나이스에서 출력해 저장한 PDF를 올려 주세요.');
    }
    return { lines: allLines, pages, grids, register, grade, data };
  } finally {
    await task.destroy();
  }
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
    const register = pdf.register ? parseRecordRegisterPdf(pdf.pages, pdf.grids, pdf.grade) : null;
    if (register && register.parsed.entries.length === 0) {
      throw new RecordFileError('종합일람표의 학생 행과 기록 열을 읽지 못했습니다. 나이스에서 엑셀(xlsx)로 내려받은 파일을 올려 주세요.');
    }
    const parsed = register?.parsed ?? parseRecordText(pdf.lines.map(l => l.text).join('\n'), rosterNames, pdf.lines);
    const source: RecordSource = { id: nextSourceId(), fileName: file.name, kind: 'pdf', lines: register?.lines ?? pdf.lines, pdf: { data: pdf.data, pages: pdf.pages } };
    return withName({ ...parsed, entries: parsed.entries.map(e => ({ ...e, sourceId: source.id })), sources: [source] });
  }
  if (kind === 'hwpx') {
    const { nodes } = await extractHwpxTextDocument(file);
    return withName(parseTextWithSource(nodes.join('\n'), file.name, rosterNames));
  }
  if (kind === 'hwp' || kind === 'xls') throw new RecordFileError(`${file.name}: ${kind === 'hwp' ? '한글(.hwp)은 .hwpx나 PDF로' : '예전 엑셀(.xls)은 .xlsx로'} 다시 저장해 올려 주세요.`);
  throw new RecordFileError(`${file.name}: 지원하지 않는 형식입니다(PDF, 엑셀 xlsx, CSV, TXT, HWPX).`);
}
