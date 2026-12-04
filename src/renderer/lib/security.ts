import DOMPurify from 'dompurify';
import type { CustomTool, CustomToolInput } from '../types';

const MAX_IMPORTED_HTML_LENGTH = 250_000;
const MAX_IMPORTED_JSON_LENGTH = 500_000;

const DANGEROUS_HTML_PATTERNS = [
  /<object\b/i,
  /<embed\b/i,
  /javascript:/i,
  /data:text\/html/i,
  // 외부 도메인에서 스크립트를 불러오는 <script src="...">를 차단한다. HTML 앱은 스킬마켓을 통해
  // 제3자가 만든 것을 가져올 수 있는데, 자체 코드를 담은 인라인 <script>(src 속성 없음)는
  // 정상 동작에 필요하므로 계속 허용하고, "다른 서버의 코드를 실행하는" 형태만 막는다.
  /<script\b[^>]*\bsrc\s*=/i,
];

export function isSafeHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

// ── 생성 결과 HTML 정화 ─────────────────────────────────────────────
// AI가 만든 HTML(학생기록·공문·수업자료)과 사용자가 편집한 HTML을 화면에 넣거나 파일로 내보내기 전에
// DOMPurify로 정화한다. 예전의 직접 만든 제거 목록은 <svg><animate>, <math>, 속성 대소문자·엔티티
// 우회처럼 목록에 없는 경로를 놓칠 수 있었다.
//
// 정책은 두 가지다.
//   - 'app'   : 앱 화면(contentEditable 편집기)에 넣을 때. 앱 CSP가 원격 이미지·폼 전송을 한 번 더 막는다.
//   - 'export': HTML·Word·PDF 파일, 클립보드처럼 앱 밖에서 열릴 때. CSP가 없는 곳이므로 문서를 여는
//               순간 외부 서버로 요청이 나가는 원격 리소스(이미지·CSS @import·url())까지 걷어 낸다.
export type HtmlSanitizeProfile = 'app' | 'export';

// 두 정책 공통으로 막는 요소·속성. form/formaction/base는 문서 밖으로 입력값을 보내거나
// 상대 주소의 기준을 바꿀 수 있어 생성 문서에는 필요 없다.
const FORBIDDEN_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal',
  'link', 'meta', 'base', 'form', 'noscript',
];
const FORBIDDEN_ATTRS = ['action', 'formaction', 'srcdoc', 'ping', 'http-equiv'];

// 문서를 여는 즉시 불러오는 자원을 가리키는 속성(링크 href는 사용자가 눌러야 하므로 제외).
const RESOURCE_ATTRS = ['src', 'srcset', 'poster', 'background', 'lowsrc', 'dynsrc', 'data'];
const REMOTE_URL = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const REMOTE_CSS_URL = /url\(\s*(['"]?)\s*(?:[a-z][a-z0-9+.-]*:)?\/\/[^)]*\)/gi;
const CSS_IMPORT = /@import\b[^;]*;?/gi;

function stripRemoteCss(css: string): string {
  return css.replace(CSS_IMPORT, '').replace(REMOTE_CSS_URL, 'none');
}

function stripRemoteResources(root: ParentNode): void {
  root.querySelectorAll('style').forEach(style => {
    style.textContent = stripRemoteCss(style.textContent ?? '');
  });
  root.querySelectorAll('*').forEach(node => {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === 'style') {
        const cleaned = stripRemoteCss(attr.value);
        if (cleaned !== attr.value) node.setAttribute(attr.name, cleaned);
        continue;
      }
      // SVG <image>/<use>의 href·xlink:href도 문서를 열 때 바로 불러온다.
      const isSvgResourceHref = (name === 'href' || name === 'xlink:href') && node.namespaceURI === 'http://www.w3.org/2000/svg' && node.localName !== 'a';
      if ((RESOURCE_ATTRS.includes(name) || isSvgResourceHref) && REMOTE_URL.test(attr.value)) {
        node.removeAttribute(attr.name);
      }
    }
  });
}

function purify(html: string, profile: HtmlSanitizeProfile): string {
  const fragment = DOMPurify.sanitize(html, {
    FORBID_TAGS: FORBIDDEN_TAGS,
    FORBID_ATTR: FORBIDDEN_ATTRS,
    // 맨 앞의 <style>이 <head>로 옮겨져 사라지지 않게 본문으로 감싸 파싱한다.
    FORCE_BODY: true,
    RETURN_DOM_FRAGMENT: true,
  });
  if (profile === 'export') stripRemoteResources(fragment);
  const container = document.createElement('div');
  container.appendChild(fragment);
  return container.innerHTML;
}

export function sanitizeHtml(html: string, profile: HtmlSanitizeProfile = 'app'): string {
  const source = String(html ?? '');
  if (typeof DOMParser === 'undefined' || !DOMPurify.isSupported) {
    // DOM이 없는 환경에서는 안전하게 정화할 수 없으므로 태그를 모두 글자로 바꾼다.
    return source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // AI가 <!DOCTYPE html>·<html>·<head>·<body>를 포함한 전체 문서를 만든 경우, 이를 조각으로
  // 파싱하면 브라우저가 중첩된 html/head/body 태그를 특수 처리해(예: <title>이 본문에 낱개 요소로
  // 새어 나옴) 구조가 흐트러진다. 이런 문서는 그대로 파싱해(스크립트는 실행되지 않는다)
  // <head>의 <style>과 <body> 내용만 꺼낸 뒤 같은 정책으로 정화한다.
  if (/<html[\s>]/i.test(source) || /<!DOCTYPE\s+html/i.test(source)) {
    const fullDoc = new DOMParser().parseFromString(source, 'text/html');
    const styles = Array.from(fullDoc.head?.querySelectorAll('style') ?? [])
      .map(style => style.outerHTML)
      .join('');
    return purify(styles + (fullDoc.body?.innerHTML ?? ''), profile);
  }

  return purify(source, profile);
}

// 앱 밖(파일·클립보드)으로 내보낼 HTML. 편집기에서 직접 고친 내용도 이 단계를 거친다.
export function sanitizeExportHtml(html: string): string {
  return sanitizeHtml(html, 'export');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isValidInput(value: unknown): value is CustomToolInput {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    ['text', 'textarea', 'file-upload'].includes(String(value.type)) &&
    (value.placeholder === undefined || typeof value.placeholder === 'string') &&
    (value.required === undefined || typeof value.required === 'boolean')
  );
}

export function validateImportedTool(value: unknown): { ok: true; tool: CustomTool } | { ok: false; reason: string } {
  if (!isPlainObject(value)) return { ok: false, reason: '도구 형식이 올바르지 않습니다.' };
  if (typeof value.name !== 'string' || !value.name.trim()) return { ok: false, reason: '도구 이름이 없습니다.' };
  if (typeof value.description !== 'string') return { ok: false, reason: '도구 설명이 없습니다.' };
  if (!['admin', 'lesson', 'student', 'other'].includes(String(value.category))) return { ok: false, reason: '도구 분류가 올바르지 않습니다.' };
  if (!Array.isArray(value.inputs) || !value.inputs.every(isValidInput)) return { ok: false, reason: '입력 항목 형식이 올바르지 않습니다.' };
  if (typeof value.promptTemplate !== 'string') return { ok: false, reason: '프롬프트 템플릿이 없습니다.' };

  const toolType = value.toolType === 'html-app' ? 'html-app' : 'prompt';
  if (toolType === 'html-app') {
    if (typeof value.htmlContent !== 'string' || !value.htmlContent.trim()) return { ok: false, reason: 'HTML 앱 코드가 없습니다.' };
    if (value.htmlContent.length > MAX_IMPORTED_HTML_LENGTH) return { ok: false, reason: 'HTML 앱 코드가 너무 큽니다.' };
    if (DANGEROUS_HTML_PATTERNS.some(pattern => pattern.test(value.htmlContent as string))) {
      return { ok: false, reason: '허용되지 않는 HTML 실행 요소가 포함되어 있습니다.' };
    }
  }

  return { ok: true, tool: { ...value, toolType } as unknown as CustomTool };
}

export function parseImportedTools(raw: string): { tools: CustomTool[]; error?: string } {
  if (raw.length > MAX_IMPORTED_JSON_LENGTH) return { tools: [], error: '가져올 JSON 파일이 너무 큽니다.' };
  try {
    const parsed = JSON.parse(raw);
    const candidates = Array.isArray(parsed) ? parsed : [parsed];
    const tools: CustomTool[] = [];
    for (const candidate of candidates) {
      const result = validateImportedTool(candidate);
      if (result.ok === false) return { tools: [], error: result.reason };
      tools.push(result.tool);
    }
    return { tools };
  } catch {
    return { tools: [], error: '유효한 JSON 파일이 아닙니다.' };
  }
}
