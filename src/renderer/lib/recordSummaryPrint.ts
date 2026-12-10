import { RECORD_ISSUE_LABELS } from './recordCheck';
import type { RecordIssueGroup } from './recordCheck';

interface SummaryIssue {
  student: string;
  area: string;
  group: RecordIssueGroup;
  message: string;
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
const ROW_LIMIT = 8;

function printText(text: string, limit: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  const short = chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : chars.join('');
  return short.replace(/[&<>]/g, char => char === '&' ? '&amp;' : char === '<' ? '&lt;' : '&gt;');
}

export function buildRecordSummaryPrint({ title, schoolLevel, guidelineYear, studentCount, entryCount, issues }: SummaryOptions): string {
  const grouped = GROUPS.map(group => issues.filter(issue => issue.group === group));
  const shown = grouped.flat().slice(0, ROW_LIMIT);
  const omitted = issues.length - shown.length;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>${printText(title, 40)}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { margin: 0; font: 11pt/1.45 "Malgun Gothic", "Noto Sans CJK KR", sans-serif; color: #1c1917; }
  h1 { margin: 0 0 6pt; font-size: 20pt; }
  h2 { margin: 14pt 0 6pt; font-size: 13pt; }
  p { margin: 0 0 8pt; }
  table { border-collapse: collapse; width: 100%; table-layout: fixed; }
  th, td { padding: 6pt; border: 1px solid #d6d3d1; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #f5f5f4; }
  tr { break-inside: avoid; }
  .severity { width: 13%; }
  .target { width: 25%; }
  .note { margin-top: 8pt; color: #57534e; font-size: 9pt; }
</style>
</head>
<body>
<h1>${printText(title, 40)}</h1>
<p>${printText(schoolLevel, 20)} · ${guidelineYear}학년도 기재요령 기준 · 학생 ${studentCount}명 · 점검 항목 ${entryCount}개</p>
<p>${GROUPS.map((group, index) => `${RECORD_ISSUE_LABELS[group]} ${grouped[index].length}건`).join(' · ')}</p>
${shown.length ? `
<h2>우선 확인할 항목</h2>
<table>
<thead><tr><th class="severity">구분</th><th class="target">학생 / 영역</th><th>점검 내용</th></tr></thead>
<tbody>${shown.map(item => `<tr><td>${RECORD_ISSUE_LABELS[item.group]}</td><td>${printText(item.student, 22)} / ${printText(item.area, 24)}</td><td>${printText(item.message, 105)}</td></tr>`).join('')}</tbody>
</table>
<p class="note">${omitted > 0 ? `여기에 담지 않은 ${omitted}건은 점검 결과 화면에서 확인하세요.` : '세부 내용은 점검 결과 화면에서 확인하세요.'}</p>
` : '<p>점검에서 발견한 항목이 없습니다.</p>'}
</body>
</html>`;
}
