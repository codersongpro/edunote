import { RECORD_ISSUE_LABELS } from './recordCheck';
import type { RecordIssueGroup } from './recordCheck';

interface SummaryIssue {
  student: string;
  area: string;
  group: RecordIssueGroup;
  category: string;
  message: string;
  pages: string;
}

interface SummaryOptions {
  title: string;
  schoolLevel: string;
  guidelineYear: number;
  studentCount: number;
  entryCount: number;
  issues: SummaryIssue[];
}

const GROUPS = ['priority', 'review'] as const;
function printText(text: string): string {
  return text.replace(/[&<>]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;');
}

export function buildRecordResultPrint({ title, schoolLevel, guidelineYear, studentCount, entryCount, issues }: SummaryOptions): string {
  const grouped = GROUPS.map(group => ({
    label: RECORD_ISSUE_LABELS[group],
    items: issues.filter(issue => issue.group === group),
  }));
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${printText(title)}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { margin: 0; font: 11pt/1.45 "Malgun Gothic", "Noto Sans CJK KR", sans-serif; color: #1c1917; }
  h1 { margin: 0 0 6pt; font-size: 20pt; }
  h2 { margin: 14pt 0 6pt; font-size: 13pt; break-after: avoid; }
  p { margin: 0 0 8pt; }
  table { border-collapse: collapse; width: 100%; table-layout: fixed; }
  th, td { padding: 6pt; border: 1px solid #d6d3d1; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #f5f5f4; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .category { width: 17%; }
  .target { width: 25%; }
  .message { white-space: pre-wrap; }
  .pages { color: #57534e; font-size: 9pt; }
</style>
</head>
<body>
<h1>${printText(title)}</h1>
<p>${printText(schoolLevel)} · ${guidelineYear}학년도 기재요령 기준 · 학생 ${studentCount}명 · 점검 항목 ${entryCount}개</p>
<p>${grouped.map(({ label, items }) => `${label} ${items.length}건`).join(' · ')}</p>
${issues.length ? grouped.filter(({ items }) => items.length).map(({ label, items }) => `
<h2>${label} (${items.length}건)</h2>
<table>
<thead><tr><th class="category">분류</th><th class="target">학생 / 영역</th><th>점검 내용</th></tr></thead>
<tbody>${items.map(item => `<tr><td>${printText(item.category)}</td><td>${printText(item.student)} / ${printText(item.area)}${item.pages ? `<br><span class="pages">${printText(item.pages)}</span>` : ''}</td><td class="message">${printText(item.message)}</td></tr>`).join('')}</tbody>
</table>
`).join('') : '<p>점검에서 발견한 항목이 없습니다.</p>'}
</body>
</html>`;
}
