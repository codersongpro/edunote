import { classifyArea, nextRecordEntryId } from './recordParse';
import type { ParsedRecords, RecordEntry } from './recordParse';
import { joinPdfLine } from './recordSource';
import type { PdfPageInfo, SourceLine } from './recordSource';

export type GridRect = { left: number; top: number; right: number; bottom: number };

const compact = (text: string) => text.replace(/\s/g, '');
const noHeader = /^번호$/;
const nameHeader = /(?:성명|이름)$/;

export function hasRegisterPdfHeader(text: string): boolean {
  const heading = compact(text);
  return heading.includes('교과학습발달상황') && heading.includes('종합일람표');
}

export function readRegisterGrid(
  page: import('pdfjs-dist').PDFPageProxy,
  viewport: ReturnType<import('pdfjs-dist').PDFPageProxy['getViewport']>,
  pdfjs: typeof import('pdfjs-dist'),
): Promise<GridRect[]> {
  return page.getOperatorList().then(({ fnArray, argsArray }) => {
    const { OPS, Util } = pdfjs;
    const stack: number[][] = [];
    let matrix = viewport.transform;
    const grid: GridRect[] = [];
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push(matrix);
      if (fn === OPS.restore) matrix = stack.pop() ?? viewport.transform;
      if (fn === OPS.transform) matrix = Util.transform(matrix, args);
      if (fn !== OPS.constructPath || !args?.[2]) continue;
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      Util.axialAlignedBoundingBox(args[2], matrix, bounds);
      const [left, top, right, bottom] = bounds;
      if ((right - left <= 2 && bottom - top > 10) || (bottom - top <= 2 && right - left > 10)) {
        grid.push({ left: left / viewport.width, top: top / viewport.height, right: right / viewport.width, bottom: bottom / viewport.height });
      }
    }
    return grid;
  });
}

type Column = { left: number; right: number };
type Person = { student: string; number: string };
type Pieces = Array<{ heading: string; lines: SourceLine[] }>;

function cellLines(page: PdfPageInfo, pageIndex: number, cell: GridRect): SourceLine[] {
  const lines = new Map<number, Array<{ item: number; s: string; left: number; right: number }>>();
  for (const [index, item] of page.items.entries()) {
    const y = item.top + item.height * 0.65;
    if (item.left < cell.left || item.left >= cell.right || y < cell.top || y >= cell.bottom || !item.text?.trim()) continue;
    const baseline = Math.round(y * page.height / 2) * 2;
    const line = lines.get(baseline) ?? [];
    line.push({ item: index, s: item.text, left: item.left, right: item.left + item.width });
    lines.set(baseline, line);
  }
  return [...lines].sort(([a], [b]) => a - b).map(([baseline, parts]) => {
    parts.sort((a, b) => a.left - b.left);
    return {
      ...joinPdfLine(parts.map((part, i) => ({ ...part, gap: i ? (part.left - parts[i - 1].right) * page.width : 0 }))),
      page: pageIndex,
      baseline: page.height - baseline,
    };
  });
}

function cluster<T>(items: T[], coordinate: (item: T) => number, tolerance: number): T[][] {
  const groups: T[][] = [];
  for (const item of [...items].sort((a, b) => coordinate(a) - coordinate(b))) {
    const group = groups.at(-1);
    if (group && coordinate(item) - coordinate(group[0]) <= tolerance) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

function getPageTable(page: PdfPageInfo, index: number, grid: GridRect[]) {
  const horizontal = grid.filter(r => r.right - r.left > r.bottom - r.top);
  const vertical = grid.filter(r => r.bottom - r.top > r.right - r.left);
  if (horizontal.length < 2 || vertical.length < 2) return null;
  const extent = Math.max(...horizontal.map(r => r.right)) - Math.min(...horizontal.map(r => r.left));
  const edge = cluster(horizontal, r => r.top, 1.3 / page.height)
    .filter(group => Math.max(...group.map(r => r.right)) - Math.min(...group.map(r => r.left)) >= extent * 0.85)
    .map(group => Math.min(...group.map(r => r.top)));
  if (edge.length < 2) return null;
  const [top, headerBottom] = edge;
  const xs = cluster(vertical.filter(r => r.bottom > top && r.top < headerBottom), r => r.left, 1.3 / page.width)
    .map(group => Math.min(...group.map(r => r.left)));
  if (xs.length < 2) return null;
  // 페이지 끝에서 잘린 학생 행은 아래 가로선 없이 양옆 테두리만 이어질 수 있다.
  const outer = vertical.filter(r => [xs[0], xs[xs.length - 1]].some(x => Math.abs(r.left - x) <= 1.3 / page.width));
  const bottom = Math.max(...outer.map(r => r.bottom));
  if (bottom - edge[edge.length - 1] > 3 / page.height) edge.push(bottom);
  if (edge.length < 3) return null;
  const columns = xs.slice(1).map((right, i) => {
    const col = { left: xs[i], right };
    const header = compact(cellLines(page, index, { ...col, top, bottom: headerBottom }).map(line => line.text).join(''));
    return { col, header };
  });
  const find = (pattern: RegExp) => columns.find(c => pattern.test(c.header))?.col;
  const number = find(noHeader);
  const name = find(nameHeader);
  const subjects = find(/교과학습발달상황/);
  const creative = find(/(?:동아리.*진로|창의적체험활동)/);
  const opinion = find(/행동특성.*종합의견/);
  const days = find(/수업일수/);
  if (!number || !name || !subjects || !creative || !opinion) return null;
  return { number, name, subjects, creative, opinion, days, rows: edge.slice(2).map((bottom, i) => ({ top: edge[i + 1], bottom })) };
}

function addPieces(pieces: Pieces, lines: SourceLine[], accept: (heading: string) => boolean): void {
  for (const line of lines) {
    const match = line.text.match(/^([^:：]{1,32})\s*[:：]\s*/);
    if (match && accept(match[1].trim())) {
      pieces.push({ heading: match[1].trim(), lines: [line] });
    } else {
      pieces.at(-1)?.lines.push(line);
    }
  }
}

function makeEntries(person: Person, groups: Pieces, grade: number | undefined, source: SourceLine[]): RecordEntry[] {
  return groups.map(({ heading, lines }) => {
    const area = heading;
    const segments: NonNullable<RecordEntry['segments']> = [];
    const pdfWrapOffsets: number[] = [];
    let text = '';
    const headingLine = source.length;
    for (const [i, line] of lines.entries()) {
      const prefix = i === 0 ? line.text.match(/^([^:：]{1,32})\s*[:：]\s*/)?.[0].length ?? 0 : 0;
      const part = line.text.slice(prefix);
      const sourceLine = source.push(line) - 1;
      if (!part) continue;
      if (text) {
        pdfWrapOffsets.push(text.length);
        text += ' ';
      }
      segments.push({ line: sourceLine, lineOffset: prefix, textOffset: text.length, length: part.length });
      text += part;
    }
    return { ...person, id: nextRecordEntryId(), area, kind: classifyArea(area), text,
      fromTable: true, register: true, grade, segments, pdfWrapOffsets, headingLine };
  });
}

export function parseRecordRegisterPdf(pages: PdfPageInfo[], grids: GridRect[][], grade: number | undefined): { parsed: ParsedRecords; lines: SourceLine[] } {
  const lines: SourceLine[] = [];
  const entries: RecordEntry[] = [];
  const warnings: string[] = [];
  let person: Person | undefined;
  let pieces: Pieces = [];
  let subjects: Pieces = [];
  let creative: Pieces = [];
  let opinion: Pieces = [];

  for (const [index, page] of pages.entries()) {
    const table = getPageTable(page, index, grids[index] ?? []);
    if (!table) {
      if (person) entries.push(...makeEntries(person, pieces, grade, lines));
      warnings.push(`${index + 1}쪽 종합일람표의 표 경계를 읽지 못해 원문 확인이 필요합니다.`);
      person = undefined;
      continue;
    }
    for (const [rowIndex, row] of table.rows.entries()) {
      const read = (col: Column) => cellLines(page, index, { ...col, ...row });
      const number = read(table.number).map(l => l.text).join('').trim();
      const name = read(table.name).map(l => l.text).join(' ').trim();
      if (/^\d{1,3}$/.test(number) && /^\p{L}[\p{L} .·-]{1,39}$/u.test(name)) {
        if (person) entries.push(...makeEntries(person, pieces, grade, lines));
        person = { number, student: name };
        subjects = [];
        creative = [];
        opinion = [{ heading: '행동특성 및 종합의견', lines: [] }];
        pieces = [];
        if (table.days) {
          const cell = { ...table.days, ...row };
          const days = read(table.days);
          const position = days[0] ?? {
            text: '수업일수',
            page: index,
            pdfBox: { page: index, left: cell.left, top: cell.top, width: cell.right - cell.left, height: cell.bottom - cell.top },
          };
          const headingLine = lines.push(position) - 1;
          entries.push({ ...person, id: nextRecordEntryId(), area: '출결 수업일수', kind: 'attendance',
            structured: 'registerSchoolDays', register: true, grade, fromTable: true, text: days.map(l => l.text).join(' '), headingLine });
        }
      } else if (number || name || rowIndex > 0 || !person) {
        if (person) entries.push(...makeEntries(person, pieces, grade, lines));
        warnings.push(`${index + 1}쪽에서 학생 번호와 성명을 함께 확인할 수 없는 행은 원문에서 확인해 주세요.`);
        person = undefined;
        continue;
      }
      addPieces(subjects, read(table.subjects), heading => classifyArea(heading) === 'subject');
      addPieces(creative, read(table.creative), heading => ['autonomy', 'club', 'career', 'creative'].includes(classifyArea(heading)));
      opinion[0].lines.push(...read(table.opinion));
      pieces = [...subjects, ...creative, ...opinion.filter(piece => piece.lines.length > 0)];
    }
  }
  if (person) entries.push(...makeEntries(person, pieces, grade, lines));
  return { parsed: { entries, warnings, format: 'table' }, lines };
}
