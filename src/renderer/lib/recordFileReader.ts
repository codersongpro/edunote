// 생기부 오류 점검 — 파일을 기기 안에서 글로 바꾼다. 서버·AI로 보내지 않는다.
// PDF는 pdf.js(앱에 들어 있는 사본)로, xlsx는 앱의 엑셀 읽기 모듈로, hwpx는 앱의 한글 문서 파서로 읽는다.

import { readXlsx } from './classAssignment/xlsx';
import { extractHwpxTextDocument } from './hwpx-parser';
import { parseCsv, parseRecordTable, parseRecordText, mergeParsed } from './recordParse';
import type { ParsedRecords } from './recordParse';

export const RECORD_FILE_ACCEPT = '.pdf,.xlsx,.csv,.txt,.hwpx';
export const RECORD_FILE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 600;

export class RecordFileError extends Error {}

function ext(name: string): string {
  return name.toLowerCase().split('.').pop() ?? '';
}

// 같은 줄에 놓인 글자 조각을 위치(y)로 묶어 원래 줄을 되살린다.
async function readPdfText(buffer: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), disableFontFace: true, useSystemFonts: false });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new RecordFileError(`PDF가 너무 깁니다(${doc.numPages}쪽). ${MAX_PDF_PAGES}쪽 이하로 나눠 올려 주세요.`);
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines: Array<{ y: number; parts: Array<{ x: number; s: string }> }> = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const [, , , , x, y] = item.transform as number[];
        let line = lines.find(l => Math.abs(l.y - y) < 2.5);
        if (!line) { line = { y, parts: [] }; lines.push(line); }
        line.parts.push({ x, s: item.str });
      }
      lines.sort((a, b) => b.y - a.y);
      pages.push(lines.map(l => l.parts.sort((a, b) => a.x - b.x).map(part => part.s).join(' ').replace(/\s+/g, ' ').trim()).join('\n'));
      page.cleanup();
    }
    const text = pages.join('\n');
    if (text.replace(/\s/g, '').length < 20) {
      throw new RecordFileError('PDF에서 글자를 읽지 못했습니다. 스캔한 이미지 PDF는 읽을 수 없습니다. 나이스에서 내려받은 PDF나 엑셀 파일을 올려 주세요.');
    }
    return text;
  } finally {
    await task.destroy();
  }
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
    const parts = sheets.map(s => parseRecordTable(s.rows)).filter((p): p is ParsedRecords => !!p && p.entries.length > 0);
    if (parts.length === 0) throw new RecordFileError(`${file.name}: '성명' 또는 '이름' 머리글이 있는 시트를 찾지 못했습니다.`);
    return withName(mergeParsed(parts));
  }
  if (kind === 'csv') {
    const text = await decodeText(buffer);
    const table = parseRecordTable(parseCsv(text));
    return withName(table && table.entries.length > 0 ? table : parseRecordText(text, rosterNames));
  }
  if (kind === 'txt') return withName(parseRecordText(await decodeText(buffer), rosterNames));
  if (kind === 'pdf') return withName(parseRecordText(await readPdfText(buffer), rosterNames));
  if (kind === 'hwpx') {
    const { nodes } = await extractHwpxTextDocument(file);
    return withName(parseRecordText(nodes.join('\n'), rosterNames));
  }
  if (kind === 'hwp' || kind === 'xls') throw new RecordFileError(`${file.name}: ${kind === 'hwp' ? '한글(.hwp)은 .hwpx나 PDF로' : '예전 엑셀(.xls)은 .xlsx로'} 다시 저장해 올려 주세요.`);
  throw new RecordFileError(`${file.name}: 지원하지 않는 형식입니다(PDF, 엑셀 xlsx, CSV, TXT, HWPX).`);
}
