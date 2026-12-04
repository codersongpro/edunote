import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

// 파일(HTML·Word·PDF·HWPX)과 클립보드로 나가는 HTML은 앱 CSP가 없는 곳에서 열린다.
// 이런 경로는 모두 내보내기 정책(sanitizeExportHtml)을 거친 getExportContent를 써야 한다.
describe('GeneratedDisplay 내보내기 정화 정책', () => {
  const source = readFileSync(join(__dirname, '..', 'GeneratedDisplay.tsx'), 'utf8');
  const handlerBody = (name: string) => {
    const start = source.indexOf(`const ${name} = async`);
    expect(start, name).toBeGreaterThan(0);
    return source.slice(start, source.indexOf('\n  };', start));
  };

  it('getExportContent는 내보내기 정책으로 정화한다', () => {
    expect(source).toMatch(/const getExportContent = \(\): string => sanitizeExportHtml\(getCurrentContent\(\)\)/);
  });

  it.each(['handleCopy', 'handleCopyByFormat', 'handleDownloadHtml', 'handleDownloadWord', 'handleDownloadHwpxDocument', 'handleSavePdf', 'handleDownloadMarkdown'])(
    '%s는 내보내기용 HTML을 쓴다',
    name => {
      const body = handlerBody(name);
      expect(body).toContain('getExportContent()');
      expect(body).not.toContain('getCurrentContent()');
    },
  );
});
