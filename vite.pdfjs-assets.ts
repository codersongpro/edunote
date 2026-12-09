// pdf.js가 한글 PDF를 화면에 그릴 때 쓰는 문자 지도(CMap)와 표준 글꼴을 앱에 함께 넣는다.
// 이 파일이 없으면 글꼴을 넣지 않은 PDF(나이스 출력물 등)가 원문 보기에서 빈 쪽으로 보인다.
// 외부 CDN에서 받지 않고 앱 안의 사본을 쓴다(데스크톱·웹판 공통).
import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import type { Plugin } from 'vite';

const PDFJS_DIR = resolve(__dirname, 'node_modules/pdfjs-dist');
const FOLDERS = ['cmaps', 'standard_fonts'] as const;
const SAFE_NAME = /^[\w.-]+$/;

export function pdfjsAssets(): Plugin {
  return {
    name: 'edunote-pdfjs-assets',
    // 개발 서버: /pdfjs/<폴더>/<파일>을 node_modules에서 바로 보낸다.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = (req.url ?? '').split('?')[0].match(/\/pdfjs\/(cmaps|standard_fonts)\/([^/]+)$/);
        if (!m || !SAFE_NAME.test(m[2])) return next();
        try {
          res.setHeader('Content-Type', 'application/octet-stream');
          res.end(readFileSync(join(PDFJS_DIR, m[1], m[2])));
        } catch {
          next();
        }
      });
    },
    // 빌드: 결과물의 pdfjs/ 폴더에 그대로 복사한다.
    generateBundle() {
      for (const folder of FOLDERS) {
        for (const file of readdirSync(join(PDFJS_DIR, folder))) {
          if (!SAFE_NAME.test(file)) continue;
          this.emitFile({ type: 'asset', fileName: `pdfjs/${folder}/${file}`, source: readFileSync(join(PDFJS_DIR, folder, file)) });
        }
      }
    },
  };
}
