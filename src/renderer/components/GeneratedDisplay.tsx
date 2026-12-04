import React, { useEffect, useRef } from 'react';
import { notifyToast } from '../lib/toast';
import { AlertTriangle, Copy, Download, FileText, Globe, History, Languages, Loader2, PenLine, Printer, RotateCcw, Trash2 } from 'lucide-react';
import { extractPlainText, markdownOrHtmlToHtml } from '../lib/generatedContent';
import { sanitizeHtml, sanitizeExportHtml } from '../lib/security';
import { safeSetItem } from '../lib/safeStorage';
import { TRANSLATION_LANGUAGES, languageByCode, translateHtml } from '../lib/translation';
import { DOCUMENT_HISTORY_KEY_PREFIX } from '../lib/generationHistory';
import { copyPlainTextToClipboard } from '../lib/clipboard';
import { convertHtmlToMarkdown } from '../lib/htmlToMarkdown';
import type { GroundingInfo } from '../../preload/types';
import { ReviewChecklist, type ReviewChecklistKind } from './ReviewChecklist';
import { AiReviewButton, type ReviewSnapshot } from './AiReviewButton';
import { collectHtmlTextNodes, writeHtmlTextNodes } from '../lib/htmlTextNodes';
import type { DocKind } from '../lib/docRules';

export interface HwpxTemplateData {
  [key: string]: string;
}

interface GeneratedDisplayProps {
  content: string;
  hwpxData?: HwpxTemplateData;
  hwpxFillData?: any[] | null;
  hwpxTemplate?: File;
  title?: string;
  // 가정통신문·메시지처럼 다국어 안내가 필요한 문서에서 번역 버튼을 보여준다.
  enableTranslation?: boolean;
  // 이 결과를 실제로 생성한 AI 모델명 — 주어지면 헤더에 작은 태그로 표시한다.
  model?: string;
  // 웹 검색 참조로 생성한 경우의 출처 정보 — 주어지면 결과 위에 참조 자료 목록을 표시한다.
  grounding?: GroundingInfo;
  // 사용 전 체크리스트에 어느 영역의 확인 항목을 보여줄지 — 생략하면 교무행정 문서 기준.
  reviewKind?: ReviewChecklistKind;
  // AI 오류 검토에서 공문·계획서 규칙(끝 표시, 필수 항목 등)을 적용할 문서 종류 — 생략하면 일반 문서.
  reviewDocKind?: DocKind;
  onContentChange?: (content: string) => void;
}

// 검토로 바뀐 줄을 업로드한 HWPX 양식의 채움 데이터에도 반영한다.
// 양식 칸과 화면의 줄이 1:1로 맞지 않을 수 있어, 바뀌기 전 줄 전체가 그대로 들어 있는 칸만 고친다.
function syncFillData(fillData: any[], before: string[], after: string[]): { data: any[]; missed: number } {
  const data = fillData.map(item => ({ ...item }));
  let missed = 0;
  before.forEach((old, i) => {
    if (after[i] === old) return;
    const target = old.trim().length >= 4 ? data.find(item => typeof item?.value === 'string' && item.value.includes(old)) : undefined;
    if (target) target.value = target.value.replace(old, after[i]);
    else missed += 1;
  });
  return { data, missed };
}

interface SavedGeneratedVersion {
  id: string;
  title: string;
  html?: string;
  text: string;
  createdAt: string;
}

// 학생 데이터 전체 삭제(SettingsScreen)와 동일한 접두사를 쓰기 위해 generationHistory.ts에서 가져온다.
const RESULT_HISTORY_KEY_PREFIX = DOCUMENT_HISTORY_KEY_PREFIX;
const selectClassName = 'bg-white px-2 py-1 text-xs font-semibold text-[#1C1917] outline-none dark:bg-white dark:text-[#1C1917]';
const optionClassName = 'bg-white text-[#1C1917]';

// 미리보기/편집 영역에 들어온 문서 HTML에 공통 표·셀·제목 서식을 적용한다.
// 표가 화면(A4 폭)을 넘지 않도록 table-layout: fixed와 셀 줄바꿈을 함께 지정한다.
// 초기 생성 시점과 번역 결과 주입 직후 모두 호출해, 번역으로 새로 들어온 표에도 동일하게 적용한다.
function applyDocumentStyles(el: HTMLElement): void {
  el.querySelectorAll<HTMLTableElement>('table').forEach(table => {
    if (!table.style.borderCollapse) table.style.borderCollapse = 'collapse';
    if (!table.style.width) table.style.width = '100%';
    if (!table.style.margin) table.style.margin = '10pt 0 14pt';
    // 긴 번역어가 칸을 늘려 표가 화면 밖으로 넘치는 것을 막는다.
    table.style.tableLayout = 'fixed';
    table.style.maxWidth = '100%';
  });
  el.querySelectorAll<HTMLElement>('th, td').forEach(cell => {
    if (!cell.style.border) cell.style.border = '1pt solid #333';
    if (!cell.style.padding) cell.style.padding = '8pt 10pt';
    if (!cell.style.verticalAlign) cell.style.verticalAlign = 'middle';
    // 긴 단어도 칸 안에서 줄바꿈되어 칸 너비를 넘지 않도록 한다.
    cell.style.wordBreak = 'break-word';
    cell.style.overflowWrap = 'break-word';
  });
  el.querySelectorAll<HTMLElement>('h1').forEach(h1 => {
    if (!h1.style.textAlign) h1.style.textAlign = 'center';
  });
  el.querySelectorAll<HTMLElement>('.student-info').forEach(div => {
    div.style.display = 'flex';
    div.style.gap = '16pt';
    div.style.justifyContent = 'flex-end';
    if (!div.style.borderBottom) div.style.borderBottom = '1pt solid #000';
    if (!div.style.paddingBottom) div.style.paddingBottom = '3pt';
    if (!div.style.marginBottom) div.style.marginBottom = '6pt';
  });
  el.querySelectorAll<HTMLElement>('.student-info .fill, .fill').forEach(span => {
    span.style.display = 'inline-block';
    if (!span.style.minWidth) span.style.minWidth = '50pt';
    if (!span.style.borderBottom) span.style.borderBottom = '1pt solid #333';
  });
}

export const GeneratedDisplay: React.FC<GeneratedDisplayProps> = ({ content, hwpxData, hwpxFillData: hwpxFillDataProp, hwpxTemplate, title, enableTranslation, model, grounding, reviewKind, reviewDocKind, onContentChange }) => {
  const [copied, setCopied] = React.useState(false);
  const [hwpxDownloading, setHwpxDownloading] = React.useState(false);
  const [cautionTerms, setCautionTerms] = React.useState<string[]>([]);
  const [matchedCautionTerms, setMatchedCautionTerms] = React.useState<string[]>([]);
  const [savedVersions, setSavedVersions] = React.useState<SavedGeneratedVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = React.useState('');
  const [copyFormat, setCopyFormat] = React.useState<'html' | 'excel' | 'md'>('html');
  const [saveFormat, setSaveFormat] = React.useState<'pdf' | 'doc' | 'hwpx' | 'html' | 'md'>('pdf');
  const [translateLang, setTranslateLang] = React.useState('en');
  const [translating, setTranslating] = React.useState(false);
  const [hasTranslation, setHasTranslation] = React.useState(false);
  const [editorRevision, setEditorRevision] = React.useState(0);
  // AI 오류 검토로 고친 HWPX 양식 채움 데이터. 새 결과가 오면 원래 데이터로 돌아간다.
  const [fillDataOverride, setFillDataOverride] = React.useState<any[] | null>(null);
  useEffect(() => setFillDataOverride(null), [hwpxFillDataProp]);
  const hwpxFillData = fillDataOverride ?? hwpxFillDataProp;
  // 번역 전 원문 — 다른 언어로 다시 번역하거나 원문으로 되돌릴 때 쓴다.
  const originalHtmlRef = useRef<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 새 문서가 생성되면 번역 상태를 초기화한다.
    originalHtmlRef.current = null;
    setHasTranslation(false);
  }, [content]);

  // 현재 문서를 선택한 언어로 번역해 원문 아래에 병기한다 (다문화 가정 배포용).
  const handleTranslate = async () => {
    const el = contentRef.current;
    const lang = languageByCode(translateLang);
    if (!el || !lang || translating) return;
    if (originalHtmlRef.current === null) originalHtmlRef.current = el.innerHTML;
    setTranslating(true);
    try {
      const translated = await translateHtml(originalHtmlRef.current, lang);
      el.innerHTML = sanitizeHtml(
        `${originalHtmlRef.current}<hr/><p><strong>[${lang.label} · ${lang.native}]</strong></p>${translated}`,
      );
      // 번역으로 새로 들어온 표에도 고정 레이아웃·셀 줄바꿈을 다시 적용해 화면 밖 넘침을 막는다.
      applyDocumentStyles(el);
      onContentChange?.(el.innerHTML);
      setHasTranslation(true);
      notifyToast({ type: 'success', title: `${lang.label} 번역을 원문 아래에 추가했습니다.` });
    } catch (error) {
      notifyToast({
        type: 'error',
        title: '번역 중 오류가 발생했습니다.',
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setTranslating(false);
    }
  };

  const handleRestoreOriginal = () => {
    const el = contentRef.current;
    if (el && originalHtmlRef.current !== null) {
      el.innerHTML = originalHtmlRef.current;
      onContentChange?.(el.innerHTML);
      originalHtmlRef.current = null;
      setHasTranslation(false);
    }
  };

  // AI 오류 검토용 스냅샷: 편집기의 텍스트 노드만 고쳐 표·서식은 그대로 둔다.
  const getReviewSnapshot = (): ReviewSnapshot | null => {
    const el = contentRef.current;
    if (!el || selectedVersion) return null;
    const snapshot = collectHtmlTextNodes(el);
    return {
      nodes: snapshot.nodes,
      commit: updated => {
        const { skipped } = writeHtmlTextNodes(snapshot, updated);
        onContentChange?.(el.innerHTML);
        setEditorRevision(revision => revision + 1);
        if (hwpxTemplate && hwpxFillData) {
          const synced = syncFillData(hwpxFillData, snapshot.nodes, updated);
          setFillDataOverride(synced.data);
          if (synced.missed > 0) {
            notifyToast({ type: 'warning', title: 'HWPX 양식 칸에는 일부만 반영했습니다.', description: '「HWPX 양식 저장」 파일은 저장 후 한글에서 한 번 더 확인해 주세요.' });
          }
        }
        return { skipped };
      },
    };
  };

  const getPlainText = (): string => {
    const currentHtml = contentRef.current?.innerHTML || content;
    return contentRef.current?.innerText || currentHtml.replace(/<[^>]*>?/gm, '');
  };

  const sanitizeFilenamePart = (value: string): string => {
    return value
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  };

  const getDocumentTitle = (): string => {
    const currentHtml = contentRef.current?.innerHTML || content;
    const doc = new DOMParser().parseFromString(markdownOrHtmlToHtml(currentHtml), 'text/html');
    const plainText = doc.body.innerText || '';
    const titleLabels = ['\uBB38\uC11C\uC81C\uBAA9', '\uC81C\uBAA9', '\uC8FC\uC694\uB0B4\uC6A9'];
    const labeledTitle = plainText
      .split(/\r?\n/)
      .map(line => line.trim())
      .map(line => {
        const label = titleLabels.find(item => line.startsWith(`${item}:`) || line.startsWith(`${item}\uFF1A`));
        return label ? line.slice(label.length + 1).trim() : '';
      })
      .find(Boolean);
    const headingTitle = doc.querySelector('h1, h2')?.textContent?.trim();
    const candidate = hwpxData?.['\uBB38\uC11C\uC81C\uBAA9'] || hwpxData?.['\uC81C\uBAA9'] || hwpxData?.['\uC8FC\uC694\uB0B4\uC6A9'] || labeledTitle || headingTitle || title || '\uC0DD\uC131\uBB38\uC11C';
    return sanitizeFilenamePart(candidate) || '\uC0DD\uC131\uBB38\uC11C';
  };

  const getShortDate = (): string => {
    const now = new Date();
    return `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  };

  const getFormattedFilename = (extension: string): string => {
    return `(${getShortDate()})_${getDocumentTitle()}.${extension}`;
  };

  const getHistoryKey = (): string => {
    const base = title || hwpxData?.['\uBB38\uC11C\uC81C\uBAA9'] || hwpxData?.['\uC81C\uBAA9'] || hwpxData?.['\uC8FC\uC694\uB0B4\uC6A9'] || 'default';
    return `${RESULT_HISTORY_KEY_PREFIX}${encodeURIComponent(base.slice(0, 80))}`;
  };

  const loadSavedVersions = React.useCallback(() => {
    try {
      const raw = localStorage.getItem(getHistoryKey());
      const parsed = raw ? JSON.parse(raw) : [];
      const versions = Array.isArray(parsed)
        ? parsed.map((version: Partial<SavedGeneratedVersion>) => ({
            ...version,
            html: version.html || markdownOrHtmlToHtml(version.text || ''),
          })) as SavedGeneratedVersion[]
        : [];
      setSavedVersions(versions.slice(0, 8));
    } catch {
      setSavedVersions([]);
    }
  }, [title, hwpxData]);

  const saveGeneratedSnapshot = (html: string) => {
    const text = extractPlainText(html);
    if (!text) return;

    let versions: SavedGeneratedVersion[] = [];
    try {
      const raw = localStorage.getItem(getHistoryKey());
      const parsed = raw ? JSON.parse(raw) : [];
      versions = Array.isArray(parsed) ? parsed : [];
    } catch {
      versions = [];
    }

    if (versions[0]?.html === html) {
      setSavedVersions(versions.slice(0, 8));
      return;
    }

    const now = new Date();
    const next: SavedGeneratedVersion = {
      id: `${now.getTime()}`,
      title: title || text.slice(0, 24) || '생성 문서',
      html,
      text,
      createdAt: now.toISOString(),
    };
    const nextVersions = [next, ...versions.filter(version => version.html !== html)].slice(0, 8);
    safeSetItem(getHistoryKey(), JSON.stringify(nextVersions));
    setSavedVersions(nextVersions);
  };

  useEffect(() => {
    window.electronAPI.getConfig('cautionTerms')
      .then(termsValue => {
        const terms = String(termsValue || '')
          .split(/\r?\n|,/)
          .map(term => term.trim())
          .filter(Boolean);
        setCautionTerms(Array.from(new Set(terms)));
      })
      .catch(() => {
        setCautionTerms([]);
      });
    loadSavedVersions();
  }, [loadSavedVersions]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || !content) return;
    const cleanContent = markdownOrHtmlToHtml(content);
    saveGeneratedSnapshot(cleanContent);
    el.innerHTML = cleanContent;

    applyDocumentStyles(el);
  }, [content]);

  useEffect(() => {
    const text = getPlainText();
    setMatchedCautionTerms(cautionTerms.filter(term => text.includes(term)));
  }, [content, cautionTerms]);

  const getCurrentContent = (): string => {
    return markdownOrHtmlToHtml(contentRef.current?.innerHTML || content);
  };

  // 파일·클립보드로 내보낼 때는 앱 CSP가 없는 곳에서 열리므로 원격 리소스까지 걷어 낸 HTML을 쓴다.
  const getExportContent = (): string => sanitizeExportHtml(getCurrentContent());

  const handleCopy = async () => {
    const currentHtml = getExportContent();
    const plainText = getPlainText();
    await copyHtmlToClipboard(currentHtml, plainText);
  };

  const copyHtmlToClipboard = async (currentHtml: string, plainText: string) => {
    let success = false;

    if (navigator.clipboard && window.ClipboardItem) {
      try {
        const htmlBlob = new Blob([currentHtml], { type: 'text/html' });
        const textBlob = new Blob([plainText], { type: 'text/plain' });
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': htmlBlob, 'text/plain': textBlob })]);
        success = true;
      } catch (err) {
        console.error('Clipboard API failed', err);
      }
    }

    if (!success) {
      try {
        const tempDiv = document.createElement('div');
        tempDiv.contentEditable = 'true';
        tempDiv.innerHTML = currentHtml;
        tempDiv.style.position = 'fixed';
        tempDiv.style.left = '-9999px';
        document.body.appendChild(tempDiv);

        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(tempDiv);
        selection?.removeAllRanges();
        selection?.addRange(range);
        const execSuccess = document.execCommand('copy');
        selection?.removeAllRanges();
        document.body.removeChild(tempDiv);
        success = execSuccess;
      } catch (fallbackErr) {
        console.error('Fallback copy failed', fallbackErr);
      }
    }

    if (!success && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(plainText);
        success = true;
      } catch (textErr) {
        console.error('Text copy failed', textErr);
      }
    }

    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      notifyToast({ type: 'error', title: '클립보드 복사에 실패했습니다. 브라우저 설정을 확인해 주세요.' });
    }
  };

  const getHangulOptimizedHtml = (html: string): string => {
    const doc = new DOMParser().parseFromString(markdownOrHtmlToHtml(html), 'text/html');
    const body = doc.body;
    const fontFamily = "'Malgun Gothic', 'Batang', 'Dotum', sans-serif";

    body.style.margin = '0';
    body.style.padding = '18mm 16mm';
    body.style.fontFamily = fontFamily;
    body.style.fontSize = '11pt';
    body.style.lineHeight = '1.7';
    body.style.color = '#000000';
    body.style.backgroundColor = '#ffffff';

    body.querySelectorAll<HTMLElement>('h1').forEach(el => {
      el.style.fontFamily = fontFamily;
      el.style.fontSize = '16pt';
      el.style.fontWeight = '700';
      el.style.textAlign = el.style.textAlign || 'center';
      el.style.lineHeight = '1.5';
      el.style.margin = '0 0 12pt 0';
      el.style.color = '#000000';
    });

    body.querySelectorAll<HTMLElement>('h2').forEach(el => {
      el.style.fontFamily = fontFamily;
      el.style.fontSize = '13pt';
      el.style.fontWeight = '700';
      el.style.lineHeight = '1.5';
      el.style.margin = '10pt 0 6pt 0';
      el.style.color = '#000000';
    });

    body.querySelectorAll<HTMLElement>('h3').forEach(el => {
      el.style.fontFamily = fontFamily;
      el.style.fontSize = '11pt';
      el.style.fontWeight = '700';
      el.style.lineHeight = '1.5';
      el.style.margin = '8pt 0 4pt 0';
      el.style.color = '#000000';
    });

    body.querySelectorAll<HTMLElement>('p, div, section, article, li').forEach(el => {
      el.style.fontFamily = fontFamily;
      el.style.fontSize = '11pt';
      el.style.lineHeight = '1.7';
      el.style.color = '#000000';
      if (el.tagName.toLowerCase() === 'p') el.style.margin = '0 0 8pt 0';
      if (el.tagName.toLowerCase() === 'li') el.style.margin = '0 0 3pt 0';
    });

    body.querySelectorAll<HTMLElement>('ul, ol').forEach(el => {
      el.style.margin = '0 0 6pt 18pt';
      el.style.padding = '0';
    });

    body.querySelectorAll<HTMLTableElement>('table').forEach(table => {
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      table.style.tableLayout = 'fixed';
      table.style.margin = '10pt 0 14pt 0';
      table.style.border = '1pt solid #000000';
    });

    body.querySelectorAll<HTMLElement>('th, td').forEach(cell => {
      cell.style.border = '1pt solid #000000';
      cell.style.padding = '8pt 10pt';
      cell.style.fontFamily = fontFamily;
      cell.style.fontSize = '10pt';
      cell.style.lineHeight = '1.5';
      cell.style.color = '#000000';
      cell.style.verticalAlign = 'middle';
      cell.style.wordBreak = 'break-word';
      cell.style.overflowWrap = 'break-word';
      if (!cell.style.textAlign) cell.style.textAlign = cell.tagName.toLowerCase() === 'th' ? 'center' : 'left';
    });

    body.querySelectorAll<HTMLElement>('th').forEach(cell => {
      cell.style.fontWeight = '700';
      cell.style.backgroundColor = '#f2f2f2';
    });

    body.querySelectorAll<HTMLElement>('strong, b').forEach(el => {
      el.style.fontWeight = '700';
      el.style.color = '#000000';
    });

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm 16mm;}body{box-sizing:border-box;}</style></head><body>${body.innerHTML}</body></html>`;
  };

  const handleDownloadHwpx = async () => {
    if (!hwpxTemplate || !hwpxFillData) return;
    setHwpxDownloading(true);
    try {
      const { fillHwpxTemplate } = await import('../lib/hwpx-parser');
      const blob = await fillHwpxTemplate(hwpxTemplate, hwpxFillData);
      await window.electronAPI.saveBuffer(await blob.arrayBuffer(), getFormattedFilename('hwpx'));
    } catch (error) {
      console.error('Failed to merge HWPX file', error);
      notifyToast({ type: 'error', title: 'HWPX 양식 채우기 중 오류가 발생했습니다.' });
    } finally {
      setHwpxDownloading(false);
    }
  };

  // 현재 문서를 내장 생성기로 HWPX 파일로 저장한다 (한글이 만든 빈 문서 골격에 본문 주입).
  const handleDownloadHwpxDocument = async () => {
    const currentHtml = getExportContent();
    const docTitle = getDocumentTitle();
    try {
      await window.electronAPI.saveHwpx(docTitle, currentHtml, { title: docTitle });
    } catch (error) {
      console.error('Failed to save HWPX file', error);
      notifyToast({ type: 'error', title: 'HWPX 저장 중 오류가 발생했습니다.' });
    }
  };

  const handleDownloadHtml = async () => {
    const currentHtml = getExportContent();
    const fullHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Document</title><style>@page{size:A4;margin:18mm 16mm;}body{margin:0;padding:18mm 16mm;font-family:'Malgun Gothic','Dotum',sans-serif;line-height:1.7;color:#000;background:#fff;word-break:keep-all;overflow-wrap:break-word;}table{width:100%;border-collapse:collapse;margin:10pt 0 14pt;}th,td{border:1pt solid #333;padding:8pt 10pt;vertical-align:middle;}</style></head><body>${currentHtml}</body></html>`;
    await window.electronAPI.saveFile(fullHtml, getFormattedFilename('html'), 'html');
  };

  const handleDownloadWord = async () => {
    const currentHtml = getExportContent();
    const fullHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>Document</title><style>@page{size:A4;margin:18mm 16mm;}body{margin:0;padding:18mm 16mm;font-family:'Batang','Dotum',sans-serif;line-height:1.7;word-break:keep-all;overflow-wrap:break-word;}table{border-collapse:collapse;width:100%;border:1px solid black;margin:10pt 0 14pt;}th,td{border:1px solid black;padding:8pt 10pt;vertical-align:middle;}</style></head><body>${currentHtml}</body></html>`;
    await window.electronAPI.saveFile(fullHtml, getFormattedFilename('doc'), 'doc');
  };

  const handlePrint = () => {
    window.print();
  };

  const htmlToExcelText = (html: string): string => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = Array.from(doc.querySelectorAll('table'));
    if (tables.length === 0) return doc.body.innerText.trim();

    return tables.map(table => Array.from(table.querySelectorAll('tr'))
      .map(row => Array.from(row.querySelectorAll('th,td'))
        .map(cell => cell.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        .join('\t'))
      .join('\n')).join('\n\n');
  };

  const copyText = async (text: string) => {
    const success = await copyPlainTextToClipboard(text);
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      notifyToast({ type: 'error', title: '클립보드 복사에 실패했습니다. 브라우저 설정을 확인해 주세요.' });
    }
  };

  const handleCopyByFormat = async () => {
    const currentHtml = getExportContent();
    if (copyFormat === 'excel') {
      await copyText(htmlToExcelText(currentHtml));
      return;
    }
    if (copyFormat === 'md') {
      await copyText(convertHtmlToMarkdown(currentHtml));
      return;
    }
    await handleCopy();
  };

  const handleSaveByFormat = async () => {
    if (saveFormat === 'pdf') await handleSavePdf();
    else if (saveFormat === 'doc') await handleDownloadWord();
    else if (saveFormat === 'hwpx') await handleDownloadHwpxDocument();
    else if (saveFormat === 'html') await handleDownloadHtml();
    else await handleDownloadMarkdown();
  };

  const handleSaveCurrentVersion = () => {
    saveGeneratedSnapshot(contentRef.current?.innerHTML || markdownOrHtmlToHtml(content));
  };

  const selectedVersion = savedVersions.find(version => version.id === selectedVersionId) || null;
  // localStorage에 저장된 버전 HTML은 외부에서 변조될 수 있으므로 렌더 직전에 다시 소독한다.
  const selectedVersionPreviewHtml = selectedVersion
    ? sanitizeHtml(selectedVersion.html || markdownOrHtmlToHtml(selectedVersion.text))
    : '';

  const handleRestoreVersion = () => {
    if (!selectedVersion || !contentRef.current) return;
    saveGeneratedSnapshot(getCurrentContent());
    contentRef.current.innerHTML = sanitizeHtml(selectedVersion.html || markdownOrHtmlToHtml(selectedVersion.text));
    onContentChange?.(contentRef.current.innerHTML);
    setSelectedVersionId('');
  };

  const handleDeleteVersion = () => {
    if (!selectedVersion) return;
    const next = savedVersions.filter(v => v.id !== selectedVersion.id);
    safeSetItem(getHistoryKey(), JSON.stringify(next));
    setSavedVersions(next);
    setSelectedVersionId('');
  };

  const handleSavePdf = async () => {
    const currentHtml = getExportContent();
    const docTitle = getDocumentTitle();
    const filename = getFormattedFilename('pdf');
    const fullHtml = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${docTitle}</title><style>
@page{size:A4;margin:18mm 16mm;}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;font-family:'Malgun Gothic','Dotum','Apple SD Gothic Neo',sans-serif;font-size:11pt;color:#000;background:#fff;word-break:keep-all;overflow-wrap:break-word;}
h1{font-size:15pt;margin:0 0 10pt;}h2{font-size:13pt;margin:8pt 0 6pt;}h3{font-size:11pt;margin:6pt 0 4pt;}
p,li{line-height:1.75;margin:0 0 8pt;}
table{width:100%;table-layout:fixed;border-collapse:collapse;page-break-inside:avoid;margin:10pt 0 14pt;}
th,td{border:1pt solid #333;padding:8pt 10pt;font-size:10pt;vertical-align:middle;word-break:break-word;overflow-wrap:break-word;}
section,.section,tr{page-break-inside:avoid;}
h2,h3{page-break-after:avoid;}
</style></head><body>${currentHtml}</body></html>`;
    try {
      await (window.electronAPI as any).savePdf(fullHtml, filename);
    } catch {
      notifyToast({ type: 'error', title: 'PDF 저장 중 오류가 발생했습니다.' });
    }
  };

  const handleDownloadMarkdown = async () => {
    const currentHtml = getExportContent();
    const mdContent = convertHtmlToMarkdown(currentHtml);
    await window.electronAPI.saveFile(mdContent, getFormattedFilename('md'), 'md');
  };

  return (
    <div className="bg-white dark:bg-[#221E1B] rounded-lg shadow-sm border border-[#E7E5E4] dark:border-[#2E2822] flex flex-col h-full overflow-hidden compact:h-auto compact:overflow-visible">
      <div className="bg-[#FAF9F7] dark:bg-[#171210] px-4 py-3 border-b border-[#E7E5E4] dark:border-[#2E2822] flex justify-between items-center overflow-x-auto whitespace-nowrap scrollbar-hide compact:whitespace-normal compact:flex-wrap compact:gap-2 compact:px-3 compact:overflow-visible">
        <div className="flex items-center gap-2 mr-4 compact:mr-0 compact:w-full compact:flex-wrap">
          <FileText className="w-5 h-5 text-blue-600 shrink-0" />
          <h2 className="font-bold text-[#1C1917] dark:text-[#F0EBE6] text-base">미리보기 및 편집</h2>
          <span className="text-xs bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-200 px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0">
            <PenLine className="w-3 h-3" />
            수정 가능
          </span>
          {model && (
            <span className="text-xs text-[#A8A29E] bg-[#EDE8E1] dark:bg-[#2E2822] px-2 py-0.5 rounded-full shrink-0" title="이 결과를 생성한 AI 모델">
              {model}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 compact:flex-wrap compact:shrink">
          {(reviewKind ?? 'document') === 'document' && (
            <AiReviewButton target="document" docKind={reviewDocKind} getSnapshot={getReviewSnapshot} disabled={!content || !!selectedVersion} />
          )}
          <button
            onClick={handlePrint}
            className="p-1.5 text-[#78716C] dark:text-[#9C8F87] hover:text-[#1C1917] dark:hover:text-[#F0EBE6] hover:bg-[#EDE8E1] dark:hover:bg-[#2E2822] rounded transition-colors"
            title="인쇄"
          >
            <Printer className="w-4 h-4" />
          </button>
          {hwpxTemplate && hwpxFillData && (
            <button
              onClick={handleDownloadHwpx}
              disabled={hwpxDownloading}
              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
              title="업로드한 HWPX 양식의 텍스트 칸에 현재 데이터를 채워 저장합니다 (양식의 표 구조·서식은 그대로 유지)"
            >
              <Download className="w-3.5 h-3.5" />
              {hwpxDownloading ? '저장 중' : 'HWPX 양식 저장'}
            </button>
          )}
          {enableTranslation && (
            <div className="flex items-center gap-1 rounded-md border border-[#E7E5E4] dark:border-[#2E2822] bg-white p-1 shadow-sm">
              <select
                value={translateLang}
                onChange={e => setTranslateLang(e.target.value)}
                className={selectClassName}
                style={{ colorScheme: 'light' }}
                title="번역할 언어 — 번역문이 원문 아래에 함께 들어갑니다."
              >
                {TRANSLATION_LANGUAGES.map(lang => (
                  <option key={lang.code} className={optionClassName} value={lang.code}>{lang.label}</option>
                ))}
              </select>
              <button
                onClick={handleTranslate}
                disabled={translating}
                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                title="선택한 언어 번역문을 원문 아래에 추가합니다 (다문화 가정 배포용). 날짜·시간·기관명·지명은 그 언어의 표기로 바뀝니다."
              >
                {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
                {translating ? '번역 중' : '번역'}
              </button>
              {hasTranslation && (
                <button
                  onClick={handleRestoreOriginal}
                  className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-bold text-[#44403C] hover:bg-[#EDE8E1]"
                  title="번역문을 지우고 원문만 남깁니다."
                >
                  원문만
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-1 rounded-md border border-[#E7E5E4] dark:border-[#2E2822] bg-white p-1 shadow-sm">
            <select
              value={saveFormat}
              onChange={e => setSaveFormat(e.target.value as typeof saveFormat)}
              className={selectClassName}
              style={{ colorScheme: 'light' }}
            >
              <option className={optionClassName} value="pdf">PDF</option>
              <option className={optionClassName} value="doc">Word/HWP용</option>
              <option className={optionClassName} value="hwpx">HWPX</option>
              <option className={optionClassName} value="html">HTML</option>
              <option className={optionClassName} value="md">Markdown</option>
            </select>
            <button
              onClick={handleSaveByFormat}
              className="inline-flex items-center gap-1 rounded bg-[#44403C] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#1C1917]"
            >
              <Download className="w-3.5 h-3.5" />
              저장
            </button>
          </div>
          <div className="flex items-center gap-1 rounded-md border border-[#E7E5E4] dark:border-[#2E2822] bg-white p-1 shadow-sm">
            <select
              value={copyFormat}
              onChange={e => setCopyFormat(e.target.value as typeof copyFormat)}
              className={selectClassName}
              style={{ colorScheme: 'light' }}
            >
              <option className={optionClassName} value="html">HWP/웹 복사</option>
              <option className={optionClassName} value="excel">Excel로 복사</option>
              <option className={optionClassName} value="md">MD로 복사</option>
            </select>
            <button
              onClick={handleCopyByFormat}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-xs font-bold text-white ${copied ? 'bg-green-600 hover:bg-green-700' : 'bg-blue-600 hover:bg-blue-700'}`}
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? '복사됨' : '복사'}
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto compact:overflow-visible p-2 sm:p-8 bg-[#EAECEF] dark:bg-[#13100E] scrollbar-thin scrollbar-thumb-[#D6CFC7] dark:scrollbar-thumb-[#3A332D] scrollbar-track-transparent">
        {content && (
          <div className="mx-auto w-full max-w-[100%] sm:max-w-[210mm] mb-3 space-y-3">
            <div className="bg-white dark:bg-[#171210] border border-[#EDE8E1] dark:border-[#2E2822] rounded-lg p-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#78716C]" />
                  <span className="text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">{'\uC0DD\uC131 \uACB0\uACFC \uD788\uC2A4\uD1A0\uB9AC'}</span>
                </div>
                <button
                  onClick={handleSaveCurrentVersion}
                  className="px-3 py-1.5 text-xs font-bold rounded-md border border-[#E7E5E4] text-[#44403C] bg-[#FAF9F7] hover:bg-[#EDE8E1] dark:border-[#2E2822] dark:text-[#C4B8B0] dark:bg-[#171210] dark:hover:bg-[#221E1B]"
                >
                  {'\uD604\uC7AC \uBC84\uC804 \uC800\uC7A5'}
                </button>
              </div>
              {savedVersions.length > 0 ? (
                <div className="grid gap-2">
                  <select
                    value={selectedVersionId}
                    onChange={e => setSelectedVersionId(e.target.value)}
                    className="w-full rounded-md border border-[#E7E5E4] bg-white px-2 py-1.5 text-xs font-semibold text-[#1C1917] outline-none dark:bg-white dark:text-[#1C1917]"
                    style={{ colorScheme: 'light' }}
                  >
                    <option className={optionClassName} value="">{'\uC774\uC804 \uBC84\uC804 \uBBF8\uB9AC\uBCF4\uAE30 \uC120\uD0DD'}</option>
                    {savedVersions.map(version => (
                      <option className={optionClassName} key={version.id} value={version.id}>
                        {new Date(version.createdAt).toLocaleString()} - {version.title}
                      </option>
                    ))}
                  </select>
                  {selectedVersion && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRestoreVersion}
                        className="inline-flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#44403C] text-xs font-bold text-white hover:bg-[#1C1917] dark:bg-[#2E2822] dark:hover:bg-[#6B5E57]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {'\uC774 \uBB38\uC11C\uB85C \uB418\uB3CC\uB9AC\uAE30'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteVersion}
                        className="inline-flex w-fit items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-600 text-xs font-bold text-white hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {'\uC774 \uBC84\uC804 \uC0AD\uC81C'}
                      </button>
                      <span className="text-xs text-[#78716C] dark:text-[#9C8F87]">
                        {'\uC120\uD0DD\uD55C \uC774\uC804 \uBC84\uC804\uC740 \uC544\uB798\uC5D0 \uBBF8\uB9AC\uBCF4\uAE30\uB85C\uB9CC \uD45C\uC2DC\uB429\uB2C8\uB2E4.'}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#78716C] dark:text-[#9C8F87]">{'\uD604\uC7AC \uACB0\uACFC\uB97C \uC800\uC7A5\uD558\uBA74 \uB2E4\uC74C \uC0DD\uC131 \uACB0\uACFC\uC640 \uBE44\uAD50\uD558\uAC70\uB098 \uB418\uB3CC\uB9B4 \uC218 \uC788\uC2B5\uB2C8\uB2E4.'}</p>
              )}
            </div>

            {matchedCautionTerms.length > 0 && (
              <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-lg p-3">
                <div
                  className="flex items-center gap-2 mb-2"
                  title="설정에 등록한 사용자 주의어/금지 표현이 생성 결과에 포함되었는지 알려주는 안내입니다. 실제 사용 전 문맥에 맞게 표현을 직접 확인해 주세요."
                >
                  <AlertTriangle className="w-4 h-4 text-rose-500" />
                  <span className="text-sm font-bold text-rose-700 dark:text-rose-200">주의어 감지</span>
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-rose-300 text-[10px] font-bold text-rose-600 dark:border-rose-700 dark:text-rose-200">
                    ?
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {matchedCautionTerms.map(term => (
                    <span key={term} className="px-2 py-0.5 rounded-full bg-white dark:bg-rose-950 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-200">
                      {term}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <ReviewChecklist
              kind={reviewKind}
              content={contentRef.current?.innerText || extractPlainText(content)}
              resetKey={`${title || ''}:${content}:${selectedVersionId}:${editorRevision}`}
            />

            {grounding && (grounding.sources.length > 0 || grounding.searchSuggestionHtml) && (
              <div className="bg-white dark:bg-[#171210] border border-[#EDE8E1] dark:border-[#2E2822] rounded-lg p-3 no-print">
                <div className="flex items-center gap-2 mb-2">
                  <Globe className="w-4 h-4 text-blue-500" />
                  <span className="text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">웹 검색 참조 자료</span>
                  {grounding.sources.length > 0 && (
                    <span className="text-xs text-[#78716C] dark:text-[#9C8F87]">{grounding.sources.length}건</span>
                  )}
                </div>
                <p className="text-xs text-[#78716C] dark:text-[#9C8F87] mb-2 break-keep">
                  AI가 이 문서를 작성하며 참고한 자료입니다. 실제 배포 전에 원문에서 최신 여부를 확인해 주세요.
                </p>
                {grounding.sources.length > 0 && (
                  <ol className="space-y-1 mb-2">
                    {grounding.sources.map((source, index) => (
                      <li key={source.uri} className="text-xs leading-relaxed">
                        <span className="text-[#A8A29E] mr-1">{index + 1}.</span>
                        <button
                          type="button"
                          onClick={() => window.electronAPI.openExternal(source.uri)}
                          className="text-left text-blue-600 dark:text-blue-300 hover:underline break-all"
                          title={source.uri}
                        >
                          {source.title}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                {grounding.searchSuggestionHtml && (
                  <iframe
                    srcDoc={grounding.searchSuggestionHtml}
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    className="w-full h-[72px] border-0"
                    title="구글 검색 제안"
                  />
                )}
              </div>
            )}
          </div>
        )}
        <div
          className={`m-paper mx-auto w-full max-w-[100%] sm:max-w-[210mm] print-section ${selectedVersion ? 'cursor-default' : 'cursor-text'}`}
          style={{
            minHeight: '297mm',
            backgroundColor: 'white',
            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
            padding: '22mm 18mm',
            fontFamily: "'Dotum', sans-serif",
            wordBreak: 'keep-all',
            overflowWrap: 'break-word',
          }}
        >
          {selectedVersion && (
            <div
              key="history-preview"
              className="prose max-w-none text-black leading-relaxed w-full"
              style={{ minHeight: '100%', color: '#000000' }}
              dangerouslySetInnerHTML={{ __html: selectedVersionPreviewHtml }}
            />
          )}
          <div
            key="current-editor"
            ref={contentRef}
            contentEditable
            onInput={() => setEditorRevision(revision => revision + 1)}
            onBlur={event => onContentChange?.(event.currentTarget.innerHTML)}
            suppressContentEditableWarning
            className={selectedVersion ? 'hidden' : 'prose max-w-none text-black leading-relaxed outline-none focus:outline-none ring-0 w-full'}
            style={{ minHeight: '100%', color: '#000000' }}
          />
        </div>
      </div>

      <div className="bg-white dark:bg-[#171210] border-t border-[#E7E5E4] dark:border-[#2E2822] px-4 py-1 flex justify-between items-center text-xs text-[#78716C] dark:text-[#9C8F87]">
        <span className="flex items-center gap-1">
          <PenLine className="w-3 h-3" />
          {'\uB0B4\uC6A9\uC744 \uC9C1\uC811 \uD074\uB9AD\uD558\uC5EC \uC218\uC815\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4.'}
        </span>
        <span>{'PDF, Word/HWP\uC6A9, HWPX, HTML, Markdown \uC800\uC7A5 \uC9C0\uC6D0'}</span>
      </div>
      <style>{`
        @media print {
          @page { size: A4; margin: 18mm 16mm; }
          body { background: #fff !important; }
          /* 웹 검색 참조 자료는 화면 안내용이므로 인쇄물에는 넣지 않는다. */
          .no-print { display: none !important; }
          .print-section {
            box-shadow: none !important;
            border: 0 !important;
            max-width: none !important;
            min-height: auto !important;
            padding: 0 !important;
          }
          .print-section table { margin: 10pt 0 14pt !important; }
          .print-section th,
          .print-section td { padding: 8pt 10pt !important; vertical-align: middle !important; }
        }
      `}</style>
    </div>
  );
};
