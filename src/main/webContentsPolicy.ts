// 모든 웹 콘텐츠(메인 창·webview 게스트·보조 창)에 붙이는 공통 보안 정책.
// index.ts의 app.on('web-contents-created')에서 호출한다. 테스트할 수 있도록 앱 시작 코드에서 분리했다.
import { dialog, shell, type WebContents } from 'electron';
import { isTrustedRendererUrl } from './ipcSecurity';
import { isCaptureContents } from './captureWindow';

export function applyWebContentsPolicy(contents: WebContents, rendererEntryUrl: string): void {
  // 카메라·마이크·위치·알림 등 모든 권한 요청을 기본 거부한다. EduNote는 이런 권한이
  // 필요 없고, 자료실 webview로 여는 임의 사이트가 사용자 개입 없이 권한을 얻지 못하게 한다.
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);

  // 자료실 webview가 임의의 preload·nodeIntegration을 갖지 못하게 하고,
  // http(s) 외 주소(file: 등)는 webview에 붙이지 않는다.
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete (webPreferences as { preload?: string }).preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    const src = String(params.src || '');
    if (src && src !== 'about:blank' && !/^https?:\/\//i.test(src)) {
      event.preventDefault();
    }
  });

  // 앱 본 창(webview 게스트 제외)이 외부 오리진으로 이동하면 preload가 다시 붙어
  // electronAPI가 외부 콘텐츠에 노출된다. 앱 자신(file: 또는 개발 서버) 외 이동을 막고
  // http(s) 주소는 기본 브라우저로 넘긴다. (자료실 webview는 임의 사이트 탐색이 목적이므로 제외)
  if (contents.getType() === 'window') {
    // 창 내용이 그려지지 않는 문제(하얀 빈 화면 등)를 조용히 묻어두지 않고 원인을 알린다.
    // 렌더러 프로세스가 죽거나(보안 소프트웨어의 프로세스 차단 등), 페이지 로드 자체가
    // 실패하면 사용자에게 안내하고 콘솔에 상세를 남겨 다음 진단에 활용한다.
    contents.on('render-process-gone', (_event, details) => {
      console.error('[main] render-process-gone:', details);
      // 숨김 캡처 창은 사용자가 보는 화면이 아니므로 오류창을 띄우지 않는다(썸네일만 생략된다).
      if (isCaptureContents(contents)) return;
      if (details.reason !== 'clean-exit') {
        dialog.showErrorBox(
          '화면을 표시할 수 없습니다',
          `창의 렌더링 프로세스가 예기치 않게 종료되었습니다 (원인: ${details.reason}).\n` +
            '보안 소프트웨어(백신)나 그룹 정책이 앱 실행을 제한하고 있을 수 있습니다.\n' +
            '문제가 계속되면 이 메시지와 함께 문의해 주세요.',
        );
      }
    });
    contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      if (errorCode === -3) return; // ERR_ABORTED — 정상적인 취소/리다이렉트
      console.error('[main] did-fail-load:', errorCode, errorDescription, validatedURL);
    });
    contents.on('unresponsive', () => {
      console.error('[main] webContents unresponsive:', contents.getTitle());
    });

    contents.on('will-navigate', (event, url) => {
      // 캡처 창에서 페이지가 시작한 이동(location 변경 등)은 기본 브라우저로 넘기지 않고 막기만 한다.
      // 서버 리다이렉트는 will-navigate가 아니라 will-redirect로 오며, ipcHandlers의 캡처 처리가 검사한다.
      if (isCaptureContents(contents)) {
        event.preventDefault();
        return;
      }
      if (isTrustedRendererUrl(url, rendererEntryUrl)) return;
      event.preventDefault();
      try {
        if (['http:', 'https:'].includes(new URL(url).protocol)) shell.openExternal(url);
      } catch {
        // 잘못된 URL은 무시한다.
      }
    });
  }

  // webview 안에서 새 창을 띄우려 하면 https 주소만 기본 브라우저로 연다.
  // 캡처 창의 새 창 요청(window.open)은 사용자가 누른 것이 아니므로 외부로 넘기지 않는다.
  contents.setWindowOpenHandler(({ url }) => {
    if (isCaptureContents(contents)) return { action: 'deny' };
    try {
      if (new URL(url).protocol === 'https:') shell.openExternal(url);
    } catch {
      // 잘못된 URL은 무시한다.
    }
    return { action: 'deny' };
  });
}
