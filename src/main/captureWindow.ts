// 자료실 썸네일용 숨김 캡처 창을 구분하는 표식.
//
// 캡처 창도 'window' 타입이라 앱 전체 정책(webContentsPolicy.ts)이 그대로 붙는다. 그 정책은 외부로
// 나가는 이동·새 창을 기본 브라우저로 넘기는데, 캡처 대상 페이지가 스스로 location을 바꾸거나
// window.open을 부르면 사용자가 아무것도 누르지 않았는데 기본 브라우저가 열렸다. 나중에 붙인
// preventDefault로는 앞선 전역 핸들러가 이미 실행한 openExternal을 되돌릴 수 없으므로, 전역 핸들러가
// 이벤트 시점에 이 표식을 먼저 확인해 캡처 창이면 외부 실행 없이 막기만 한다.
//
// 보호 정책 전체를 끄는 것(예: show:false 창 전부 제외)이 아니라 이 창만 명시적으로 구분한다.

interface ContentsLike { id?: number }

const captureContents = new WeakSet<object>();

// 메모리에만 두는 별도 세션. 앱 본 창의 쿠키·저장소와 섞이지 않는다.
export const CAPTURE_PARTITION = 'edunote-capture';

export function markCaptureContents(contents: ContentsLike): void {
  captureContents.add(contents);
}

export function isCaptureContents(contents: ContentsLike): boolean {
  return captureContents.has(contents);
}
