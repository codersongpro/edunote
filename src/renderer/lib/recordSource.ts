// 생기부 오류 점검 — 점검 항목의 글이 올린 원문의 어디에서 왔는지 기억하고, 오류 위치를 원문 위에 표시한다.
//
// 개인정보 보호: 원문(PDF 바이트·글)은 화면이 열려 있는 동안 메모리에만 두고 저장하거나 보내지 않는다.

/** 항목 글의 한 조각이 원문 몇째 줄의 몇째 글자에서 왔는지 */
export interface SourceSegment {
  line: number;
  lineOffset: number;
  textOffset: number;
  length: number;
}

export interface SourceLine {
  text: string;
  /** PDF 쪽 번호(0부터) */
  page?: number;
  /** PDF 기준선 좌표(pt). 표에서 세로 가운데에 놓인 학년 표시를 구분하는 데 쓴다. */
  baseline?: number;
  /** 글자마다 그 글자가 든 PDF 글자 조각 번호(-1은 조각 사이에 넣은 띄어쓰기) */
  itemOf?: number[];
  /** 글자마다 조각 안에서의 위치 */
  posOf?: number[];
  /** 표 칸처럼 줄 위에 붙일 제목(학생·영역) */
  label?: string;
  /** 텍스트가 없는 PDF 표 칸의 위치 */
  pdfBox?: PdfMarkBox;
}

/** 쪽 크기 대비 비율(0~1)로 나타낸 글자 조각 상자 */
export interface PdfItemBox {
  left: number;
  top: number;
  width: number;
  height: number;
  /** 조각 글자 수(띄어쓰기 정리 뒤) */
  length: number;
  /** 조각 글(띄어쓰기 정리 뒤). 글자 너비 비율을 어림하는 데 쓴다 */
  text?: string;
}

// 한 조각 안의 글자 위치를 너비로 어림한다(한글·한자는 넓고 숫자·영문·띄어쓰기·문장부호는 좁다).
function charWeight(ch: string): number {
  if (/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF\u4E00-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/.test(ch)) return 1;
  if (/\s/.test(ch)) return 0.3;
  if (/[.,·:;'"()[\]!?/\-]/.test(ch)) return 0.35;
  return 0.55;
}

function fractionAt(box: PdfItemBox, pos: number): number {
  if (!box.text || box.text.length !== box.length) return pos / Math.max(box.length, 1);
  let before = 0;
  let total = 0;
  for (let k = 0; k < box.text.length; k++) {
    const w = charWeight(box.text[k]);
    if (k < pos) before += w;
    total += w;
  }
  return total > 0 ? before / total : 0;
}

export interface PdfPageInfo {
  width: number;
  height: number;
  items: PdfItemBox[];
}

export interface RecordSource {
  id: string;
  fileName: string;
  kind: 'pdf' | 'text' | 'table';
  lines: SourceLine[];
  pdf?: { data: Uint8Array; pages: PdfPageInfo[] };
}

/** 항목에 붙는 원문 위치 정보 */
export interface EntrySourceRef {
  sourceId?: string;
  segments?: SourceSegment[];
  /** PDF 줄을 이을 때 들어간 공백의 본문 위치 */
  pdfWrapOffsets?: number[];
  /** 영역 제목이 있던 줄(내용이 없을 때 표시용) */
  headingLine?: number;
}

function whitespaceRuns(text: string): Map<number, { start: number; value: string }> {
  const runs = new Map<number, { start: number; value: string }>();
  let removed = 0;
  for (const match of text.matchAll(/\s+/g)) {
    runs.set(match.index - removed, { start: match.index, value: match[0] });
    removed += match[0].length;
  }
  return runs;
}

/** PDF에서 만들어 낸 줄 사이 공백만 바꾸는 제안은 원문의 띄어쓰기를 판정할 근거가 없다. */
export function isPdfWrapOnlyCorrection(ref: EntrySourceRef, start: number, before: string, after: string): boolean {
  if (!ref.pdfWrapOffsets?.length || before === after || before.replace(/\s/g, '') !== after.replace(/\s/g, '')) return false;
  const original = whitespaceRuns(before);
  const replacement = whitespaceRuns(after);
  for (const offset of replacement.keys()) {
    if (!original.has(offset)) return false;
  }
  for (const [offset, run] of original) {
    if (replacement.get(offset)?.value === run.value) continue;
    if (run.value.length !== 1 || !ref.pdfWrapOffsets.includes(start + run.start)) return false;
  }
  return true;
}

export interface LineRange {
  line: number;
  from: number;
  to: number;
}

/** 항목 글의 [start, end) 구간을 원문 줄 구간들로 바꾼다. */
export function rangesInSource(ref: EntrySourceRef, start: number, end: number): LineRange[] {
  const out: LineRange[] = [];
  for (const seg of ref.segments ?? []) {
    const a = Math.max(start, seg.textOffset);
    const b = Math.min(end, seg.textOffset + seg.length);
    if (a >= b) continue;
    out.push({ line: seg.line, from: seg.lineOffset + (a - seg.textOffset), to: seg.lineOffset + (b - seg.textOffset) });
  }
  return out;
}

/** 항목 전체(내용이 없으면 제목 줄)의 원문 구간 */
export function wholeEntryRanges(ref: EntrySourceRef & { text: string }, lines: SourceLine[]): LineRange[] {
  const ranges = ref.text ? rangesInSource(ref, 0, ref.text.length) : [];
  if (ranges.length > 0) return ranges;
  if (ref.headingLine !== undefined && lines[ref.headingLine]) return [{ line: ref.headingLine, from: 0, to: lines[ref.headingLine].text.length }];
  return [];
}

export interface PdfMarkBox {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 원문 줄 구간을 PDF 쪽 위의 상자로 바꾼다(한 조각 안에서는 글자 수 비율로 자른다). */
export function pdfBoxesForRanges(source: RecordSource, ranges: LineRange[]): PdfMarkBox[] {
  const pages = source.pdf?.pages;
  if (!pages) return [];
  const boxes: PdfMarkBox[] = [];
  for (const r of ranges) {
    const line = source.lines[r.line];
    if (line?.pdfBox) {
      boxes.push(line.pdfBox);
      continue;
    }
    if (!line || line.page === undefined || !line.itemOf || !line.posOf) continue;
    const items = pages[line.page]?.items ?? [];
    let k = r.from;
    while (k < r.to) {
      const item = line.itemOf[k];
      if (item === undefined || item < 0) { k++; continue; }
      let last = k;
      while (last + 1 < r.to && line.itemOf[last + 1] === item) last++;
      const box = items[item];
      if (box && box.length > 0) {
        const a = fractionAt(box, line.posOf[k]);
        const b = fractionAt(box, line.posOf[last] + 1);
        boxes.push({ page: line.page, left: box.left + box.width * a, top: box.top, width: Math.max(box.width * (b - a), 0.004), height: box.height });
      }
      k = last + 1;
    }
  }
  return mergeBoxes(boxes);
}

// 같은 줄에서 붙어 있는 상자는 하나로 합친다.
function mergeBoxes(boxes: PdfMarkBox[]): PdfMarkBox[] {
  const out: PdfMarkBox[] = [];
  for (const b of boxes) {
    const prev = out[out.length - 1];
    if (prev && prev.page === b.page && Math.abs(prev.top - b.top) < b.height * 0.5 && b.left - (prev.left + prev.width) < 0.02 && b.left >= prev.left) {
      const right = Math.max(prev.left + prev.width, b.left + b.width);
      prev.top = Math.min(prev.top, b.top);
      prev.height = Math.max(prev.height, b.height);
      prev.width = right - prev.left;
    } else out.push({ ...b });
  }
  return out;
}

/**
 * PDF 글자 조각들을 한 줄로 잇는다. 눈에 보이는 간격과 원본 공백을 보존하고,
 * 글자마다 어느 조각의 몇째 글자인지 함께 돌려준다.
 */
export function joinPdfLine(parts: Array<{ item: number; s: string; gap?: number }>): { text: string; itemOf: number[]; posOf: number[] } {
  let text = '';
  const itemOf: number[] = [];
  const posOf: number[] = [];
  for (const part of parts) {
    if (text && !text.endsWith(' ') && !/^\s/.test(part.s) && (part.gap === undefined || part.gap > 1.5)) {
      text += ' '; itemOf.push(-1); posOf.push(0);
    }
    const s = part.s.replace(/\s+/g, ' ');
    for (let k = 0; k < s.length; k++) {
      if (s[k] === ' ' && (text === '' || text.endsWith(' '))) continue;
      text += s[k];
      itemOf.push(part.item);
      posOf.push(k);
    }
  }
  while (text.endsWith(' ')) { text = text.slice(0, -1); itemOf.pop(); posOf.pop(); }
  return { text, itemOf, posOf };
}

let sourceSeq = 0;
export const nextSourceId = () => `src-${++sourceSeq}`;
