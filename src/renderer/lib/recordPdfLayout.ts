// 생기부 PDF 표 되살리기 — pdf.js가 준 글자 조각의 위치(x, y)로 표의 행과 칸을 다시 묶는다.
//
// 나이스 출력물은 영역·과목·학년 칸 글자가 칸 세로 가운데에 찍힌다. 줄 단위로만 읽으면
// "자율활동"이 내용 둘째 줄에 붙거나 학년 숫자가 다른 행에 섞인다. 여기서는
// 1) 출결·수상·봉사·성적처럼 칸이 나뉜 표는 머리글 칸 위치로 행마다 빈칸을 찾고,
// 2) 특기사항처럼 긴 글이 든 표는 내용 칸 시작 위치로 한 칸(행)을 묶어, 그 왼쪽 이름표(학년·영역·시간)를 행 첫 줄 앞에 둔다.
// 특정 파일 양식이 아니라 "머리글 낱말"과 "칸 위치"만 쓰므로 학교·학년·학생이 달라도 같은 방식으로 동작한다.

export interface PdfPart { x: number; w: number; s: string; item: number }
export interface PdfRawLine { y: number; parts: PdfPart[] }

export type PdfTableKind = '출결상황' | '수상경력' | '봉사활동실적' | '성적';

export interface PdfTableRow {
  kind: PdfTableKind;
  /** 머리글 줄이면 true(점검하지 않고 글 분석에서도 뺀다) */
  header?: boolean;
  /** 행을 사람이 알아보게 부르는 이름(예: "3학년", "교과우수상(미술)") */
  label: string;
  /** 비어 있으면 안 되는 칸 중 빈 칸 이름 */
  blanks: string[];
  /** 그 밖의 누락(예: 미인정 결석의 사유 공란) */
  notes: string[];
}

export interface PdfOutLine {
  parts: PdfPart[];
  /** 앞쪽 이름표 조각 수. 0보다 크면 이름표와 내용 사이를 탭으로 나눈다 */
  labelCount: number;
  table?: PdfTableRow;
}

import { parsePageFooter } from './recordParse';

const compact = (s: string) => s.replace(/\s+/g, '');
const lineText = (l: PdfRawLine) => l.parts.map(p => p.s).join(' ').replace(/\s+/g, ' ').trim();
const center = (p: { x: number; w: number }) => p.x + p.w / 2;

// ─── 1. 칸이 나뉜 표(출결·수상·봉사·성적) ─────────────────────────────

const TABLES: Array<{ kind: PdfTableKind; test: (t: string) => boolean }> = [
  { kind: '출결상황', test: t => /수업일수/.test(t) },
  { kind: '수상경력', test: t => /수상명/.test(t) && /수여기관|수상연월일|등급/.test(t) },
  { kind: '봉사활동실적', test: t => /활동내용/.test(t) && /장소|주관기관|누계/.test(t) },
  { kind: '성적', test: t => /성취도/.test(t) && /과목/.test(t) },
];

interface Column { name: string; left: number; right: number; leaf: boolean }

const overlaps = (a: { left: number; right: number }, b: { left: number; right: number }) => a.left < b.right && b.left < a.right;

// 머리글이 여러 줄이면(결석일수 / 질병 미인정 기타, 석차 / 등급) 가장 잘게 나뉜 줄을 칸 기준으로 삼는다.
function buildColumns(group: PdfRawLine[]): Column[] {
  const leaf = [...group].sort((a, b) => b.parts.length - a.parts.length)[0];
  const cols: Column[] = leaf.parts.map(p => ({ name: compact(p.s), left: p.x, right: p.x + p.w, leaf: true }));
  for (const line of group) {
    if (line === leaf) continue;
    for (const p of line.parts) {
      const range = { left: p.x, right: p.x + p.w };
      const hit = cols.find(c => overlaps(c, range));
      if (!hit) cols.push({ name: compact(p.s), left: range.left, right: range.right, leaf: false });
      else if (!hit.leaf) {
        // 위아래로 나뉜 한 칸 이름(원점수/과목평균 + (표준편차))은 합친다.
        hit.name = line.y > leaf.y ? compact(p.s) + hit.name : hit.name + compact(p.s);
        hit.left = Math.min(hit.left, range.left);
        hit.right = Math.max(hit.right, range.right);
      } else if (line.y < leaf.y) {
        hit.name += compact(p.s);
      } // 잘게 나뉜 칸 위의 묶음 이름(결석일수)은 버린다.
    }
  }
  return cols.sort((a, b) => a.left - b.left);
}

// 한 행의 글자 조각을 칸에 나눈다. 왼쪽부터 순서를 지키며(한 칸에 한 값) 칸 가운데와의 거리 합이 가장 작게 맞춘다.
// 값이 칸 왼쪽에 붙어 찍혀도 옆 칸으로 밀리지 않는다.
function assignColumns(cols: Column[], parts: PdfPart[]): number[] {
  // 거의 붙은 조각(4pt 이하)은 한 값으로 본다.
  const groups: PdfPart[][] = [];
  for (const p of parts) {
    const last = groups[groups.length - 1];
    const end = last ? Math.max(...last.map(q => q.x + q.w)) : -Infinity;
    if (last && p.x - end <= 4) last.push(p); else groups.push([p]);
  }
  const n = groups.length;
  const m = cols.length;
  const mid = cols.map(c => (c.left + c.right) / 2);
  const gc = groups.map(g => (g[0].x + Math.max(...g.map(q => q.x + q.w))) / 2);
  if (n > m) return parts.map(p => { let b = 0; mid.forEach((c, i) => { if (Math.abs(center(p) - c) < Math.abs(center(p) - mid[b])) b = i; }); return b; });
  // cost[i][j]: 앞 i개 값을 앞 j개 칸에 놓을 때 최소 비용
  const INF = Number.POSITIVE_INFINITY;
  const cost = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(INF));
  const pick = Array.from({ length: n + 1 }, () => new Array<boolean>(m + 1).fill(false));
  for (let j = 0; j <= m; j++) cost[0][j] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = i; j <= m; j++) {
      const skip = cost[i][j - 1];
      const take = cost[i - 1][j - 1] + Math.abs(gc[i - 1] - mid[j - 1]);
      if (take <= skip) { cost[i][j] = take; pick[i][j] = true; } else cost[i][j] = skip;
    }
  }
  const colOfGroup = new Array<number>(n).fill(0);
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (pick[i][j]) { colOfGroup[i - 1] = j - 1; i--; j--; } else j--;
  }
  const out: number[] = [];
  groups.forEach((g, k) => g.forEach(() => out.push(colOfGroup[k])));
  return out;
}

const UNEXCUSED_TYPES: Array<[string, string]> = [['결석', '일'], ['지각', '회'], ['조퇴', '회'], ['결과', '회']];

function judgeRow(kind: PdfTableKind, cols: Column[], cells: string[], grade: string): PdfTableRow | null {
  const filled = cells.filter(Boolean).length;
  if (filled < 2) return { kind, label: '', blanks: [], notes: [] }; // 아직 지나지 않은 학년, 병합 칸 조각
  const col = (re: RegExp) => cols.findIndex(c => re.test(c.name));
  const val = (re: RegExp) => { const i = col(re); return i >= 0 ? cells[i] : undefined; };
  const blanks: string[] = [];
  const notes: string[] = [];
  const need = (re: RegExp, label?: string) => {
    const i = col(re);
    if (i >= 0 && !cells[i]) blanks.push(label ?? cols[i].name.replace(/\(.*$/, ''));
  };
  let label = '';
  if (kind === '출결상황') {
    label = cells[0] && /^\d$/.test(cells[0]) ? `${cells[0]}학년` : '';
    need(/수업일수/, '수업일수');
    const note = val(/특기사항/);
    cols.forEach((c, i) => {
      if (!/미인정/.test(c.name)) return;
      const n = Number(cells[i]);
      const order = cols.slice(0, i).filter(x => /미인정/.test(x.name)).length;
      const [type, unit] = UNEXCUSED_TYPES[order] ?? ['결석', '일'];
      if (n > 0 && !note) notes.push(`미인정 ${type} ${n}${unit}의 사유를 특기사항에 적지 않았습니다.`);
    });
  } else if (kind === '수상경력') {
    label = val(/수상명/) || '';
    cols.forEach((c, i) => { if (!/구분|비고/.test(c.name) && !cells[i]) blanks.push(c.name.replace(/\(.*$/, '')); });
  } else if (kind === '봉사활동실적') {
    label = [val(/일자|기간/), val(/활동내용/)].filter(Boolean).join(' ');
    cols.forEach((c, i) => { if (!/누계|비고|학년/.test(c.name) && !cells[i]) blanks.push(c.name.replace(/\(.*$/, '')); });
  } else {
    const subject = val(/^과목/) || '';
    label = `${grade ? `${grade}학년 ` : ''}${subject}`.trim();
    if (!subject) return { kind, label: '', blanks: [], notes: [] };
    need(/성취도/, '성취도');
    const score = val(/원점수/);
    if (score) { need(/석차/, '석차등급'); need(/단위수|학점/); }
  }
  return { kind, label, blanks, notes };
}

interface TableState { grade: string }

function detectTables(lines: PdfRawLine[], pageWidth: number, state: TableState): Map<PdfRawLine, PdfTableRow> {
  const marks = new Map<PdfRawLine, PdfTableRow>();
  const hasWideRun = (l: PdfRawLine) => runs(l.parts).some(r => r.end - r.x >= pageWidth * 0.4);
  for (let i = 0; i < lines.length; i++) {
    const text = lineText(lines[i]);
    const grade = text.match(/^\[\s*(\d)\s*학년\s*\]$/);
    if (grade) state.grade = grade[1];
    if (marks.has(lines[i])) continue;
    // 머리글: 기준 줄 위아래 14pt 안의 숫자 없는 짧은 줄들. 표 이름 낱말은 여러 줄에 나뉘어 있을 수 있다.
    const y0 = lines[i].y;
    const headerLike = (l: PdfRawLine) => l.parts.every(p => p.s.trim().length <= 14 && !/^\d/.test(p.s.trim()));
    if (!headerLike(lines[i]) || hasWideRun(lines[i])) continue;
    const group = lines.filter(l => Math.abs(l.y - y0) <= 14 && !marks.has(l) && headerLike(l));
    // 머리글이 세 줄 넘게 이어지면(결석일수 / 학년 수업일수 / 질병 미인정 기타) 이웃 줄로 넓힌다.
    for (let grown = true; grown;) {
      grown = false;
      for (const l of lines) {
        if (group.includes(l) || marks.has(l) || !headerLike(l) || !group.some(g => Math.abs(g.y - l.y) <= 12)) continue;
        if (group.length >= 5) break;
        group.push(l); grown = true;
      }
    }
    const spec = TABLES.find(t => t.test(compact(group.map(lineText).join(' '))));
    if (!spec) continue;
    const cols = buildColumns(group);
    if (cols.length < 3) continue;
    for (const g of group) marks.set(g, { kind: spec.kind, header: true, label: '', blanks: [], notes: [] });
    let prevY = Math.min(...group.map(g => g.y));
    for (let j = 0; j < lines.length; j++) {
      const row = lines[j];
      if (row.y >= prevY || marks.has(row)) continue;
      const t = lineText(row);
      // 표가 끝나는 곳: 간격이 크게 벌어짐, 긴 글, 목차·묶음 제목, 다른 표 머리글, 글 기록 표의 머리글, 쪽 머리말·꼬리말
      if (prevY - row.y > 45 || hasWideRun(row) || /^(?:\d{1,2}\s*\.\s*[가-힣]|[[<])/.test(t) || TABLES.some(s => s.test(compact(t)))
        || /특기사항|세부능력|종합의견|독서활동/.test(compact(t)) || parsePageFooter(t)) break;
      if (row.parts.some(p => p.s.trim().length > 28)) break;
      const cells = cols.map(() => '');
      const colOf = assignColumns(cols, row.parts);
      for (const [idx, p] of row.parts.entries()) {
        const k = colOf[idx];
        const v = p.s.trim();
        // 출결의 '.'은 0을 뜻하는 기호라 빈칸이 아니다.
        cells[k] = cells[k] ? `${cells[k]} ${v}` : v;
      }
      const judged = judgeRow(spec.kind, cols, cells.map(c => (c === '.' && spec.kind !== '출결상황' ? '' : c)), state.grade);
      if (judged) marks.set(row, judged);
      prevY = row.y;
    }
  }
  return marks;
}

// ─── 2. 긴 글이 든 표(창체·세특·행발·자유학기) ─────────────────────────

interface Run { x: number; end: number; from: number; to: number }

// 글자 조각 사이가 8pt 넘게 벌어지면 다른 칸으로 본다(양쪽 정렬된 낱말 사이는 보통 6pt 안팎).
function runs(parts: PdfPart[]): Run[] {
  const out: Run[] = [];
  parts.forEach((p, i) => {
    const last = out[out.length - 1];
    if (last && p.x - last.end <= 8) { last.end = Math.max(last.end, p.x + p.w); last.to = i; } else out.push({ x: p.x, end: p.x + p.w, from: i, to: i });
  });
  return out;
}

type Kind = { type: 'content'; cx: number; k: number } | { type: 'label' } | { type: 'other' };

/** 한 쪽의 줄을 표 행 단위로 다시 묶는다. 줄은 위에서 아래(y 큰 것부터) 순서로 들어온다. */
function arrangePage(lines: PdfRawLine[], pageWidth: number, marks: Map<PdfRawLine, PdfTableRow>): PdfOutLine[] {
  const plain = (l: PdfRawLine, table?: PdfTableRow): PdfOutLine => ({ parts: l.parts, labelCount: 0, ...(table ? { table } : {}) });
  // 내용 칸 시작 위치: 쪽 너비 40% 넘게 이어지는 글이 시작하는 x
  const starts: number[] = [];
  for (const l of lines) {
    if (marks.has(l)) continue;
    for (const r of runs(l.parts)) if (r.end - r.x >= pageWidth * 0.4 && !starts.some(s => Math.abs(s - r.x) <= 3)) starts.push(r.x);
  }
  if (starts.length === 0) return lines.map(l => plain(l, marks.get(l)));
  const kinds: Kind[] = lines.map(l => {
    if (marks.has(l)) return { type: 'other' };
    const k = l.parts.findIndex(p => starts.some(s => Math.abs(p.x - s) <= 3));
    if (k >= 0 && l.parts.slice(0, k).every(p => p.x + p.w <= l.parts[k].x - 4)) return { type: 'content', cx: l.parts[k].x, k };
    const t = lineText(l);
    const extent = l.parts[l.parts.length - 1].x + l.parts[l.parts.length - 1].w - l.parts[0].x;
    if (extent <= pageWidth * 0.35 && l.parts.length <= 6 && !/^(?:\d{1,2}\s*\.\s*\S|[[<(])/.test(t) && t.length <= 24) return { type: 'label' };
    return { type: 'other' };
  });

  // 같은 칸 안의 줄 간격: 같은 x에서 시작하는 이웃 내용 줄 사이 간격 중 가장 흔한 값
  const gaps: number[] = [];
  let prev = -1;
  lines.forEach((l, i) => {
    const kd = kinds[i];
    if (kd.type === 'label') return;
    if (kd.type === 'content' && prev >= 0) {
      const pk = kinds[prev];
      if (pk.type === 'content' && Math.abs(pk.cx - kd.cx) <= 3) gaps.push(Math.round(lines[prev].y - l.y));
    }
    prev = kd.type === 'content' ? i : -1;
  });
  const freq = new Map<number, number>();
  for (const g of gaps) if (g > 0) freq.set(g, (freq.get(g) ?? 0) + 1);
  const repeated = [...freq.entries()].filter(([, n]) => n >= 2).map(([g]) => g);
  const lineGap = repeated.length ? Math.min(...repeated) : gaps.length ? Math.min(...gaps.filter(g => g > 0)) : 0;
  const thr = lineGap * 1.3;

  // 칸(블록): 같은 x에서 시작하고 줄 간격이 좁게 이어지는 내용 줄 묶음
  interface Block { cx: number; rows: number[]; labels: PdfPart[]; labelYs: number[]; top: number; bottom: number }
  const blocks: Block[] = [];
  const blockOf = new Map<number, Block>();
  let cur: Block | null = null;
  lines.forEach((l, i) => {
    const kd = kinds[i];
    if (kd.type === 'label') return;
    if (kd.type === 'other') { cur = null; return; }
    const c = cur as Block | null;
    if (c && Math.abs(c.cx - kd.cx) <= 3 && c.bottom - l.y <= thr) {
      c.rows.push(i); c.bottom = l.y;
    } else {
      cur = { cx: kd.cx, rows: [i], labels: [], labelYs: [], top: l.y, bottom: l.y };
      blocks.push(cur);
    }
    const b = cur as unknown as Block;
    blockOf.set(i, b);
    for (const p of l.parts.slice(0, kd.k)) { b.labels.push(p); b.labelYs.push(l.y); }
  });

  // 이름표만 있는 줄을 세로로 겹치는 칸에 붙인다. 붙일 칸이 없으면 빈 칸의 행(내용 없는 영역)이다.
  const tol = Math.max(lineGap * 0.6, 4);
  const attached = new Set<number>();
  lines.forEach((l, i) => {
    if (kinds[i].type !== 'label') return;
    const right = Math.max(...l.parts.map(p => p.x + p.w));
    const candidates = blocks.filter(b => right <= b.cx - 2 && l.y <= b.top + tol && l.y >= b.bottom - tol);
    if (candidates.length === 0) return;
    const inside = candidates.find(b => l.y <= b.top && l.y >= b.bottom);
    const b = inside ?? candidates.sort((a, z) => Math.min(Math.abs(a.top - l.y), Math.abs(a.bottom - l.y)) - Math.min(Math.abs(z.top - l.y), Math.abs(z.bottom - l.y)))[0];
    for (const p of l.parts) { b.labels.push(p); b.labelYs.push(l.y); }
    attached.add(i);
  });

  // 이름표 정렬: 왼쪽 칸부터, 같은 칸 안에서는 위 줄부터
  const orderLabels = (b: Block): PdfPart[] => {
    const items = b.labels.map((p, k) => ({ p, y: b.labelYs[k] }));
    items.sort((a, z) => center(a.p) - center(z.p));
    const cols: Array<typeof items> = [];
    for (const it of items) {
      const col = cols.find(c => c.some(o => overlaps({ left: o.p.x, right: o.p.x + o.p.w }, { left: it.p.x, right: it.p.x + it.p.w })));
      if (col) col.push(it); else cols.push([it]);
    }
    cols.sort((a, z) => Math.min(...a.map(o => o.p.x)) - Math.min(...z.map(o => o.p.x)));
    return cols.flatMap(c => c.sort((a, z) => z.y - a.y || a.p.x - z.p.x).map(o => o.p));
  };

  const out: PdfOutLine[] = [];
  lines.forEach((l, i) => {
    if (attached.has(i)) return;
    const kd = kinds[i];
    // 어느 칸에도 붙지 않은 이름표 줄은 내용이 빈 행이다(예: 특기사항이 빈 '진로활동', 내용 없는 학년).
    if (kd.type === 'label' && Math.max(...l.parts.map(p => p.x + p.w)) <= Math.max(...starts) - 2) { out.push({ parts: l.parts, labelCount: l.parts.length }); return; }
    if (kd.type !== 'content') { out.push(plain(l, marks.get(l))); return; }
    const b = blockOf.get(i)!;
    const content = l.parts.slice(kd.k);
    if (b.rows[0] === i) {
      const labels = orderLabels(b);
      out.push({ parts: [...labels, ...content], labelCount: labels.length });
    } else out.push({ parts: content, labelCount: 0 });
  });
  return out;
}

export interface PdfLayoutPage { width: number; lines: PdfRawLine[] }

/** 여러 쪽의 줄을 표 구조에 맞게 다시 묶는다. 쪽 순서와 각 쪽 안의 위→아래 순서를 지킨다. */
export function layoutPdfPages(pages: PdfLayoutPage[]): PdfOutLine[][] {
  const state: TableState = { grade: '' };
  return pages.map(page => {
    const lines = [...page.lines].sort((a, b) => b.y - a.y).map(l => ({ y: l.y, parts: [...l.parts].sort((a, b) => a.x - b.x) }));
    const marks = detectTables(lines, page.width, state);
    return arrangePage(lines, page.width, marks);
  });
}
