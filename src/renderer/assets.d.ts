// 이미지 등 정적 자산 import를 위한 타입 선언 (electron-vite가 URL 문자열로 변환).
declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.jpg' {
  const src: string;
  export default src;
}

declare module '*.svg' {
  const src: string;
  export default src;
}

// Vite의 '?url' 가져오기: 번들에 넣은 파일의 주소 문자열(예: pdf.js 작업자 스크립트)
declare module '*?url' {
  const src: string;
  export default src;
}

declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist';
}
