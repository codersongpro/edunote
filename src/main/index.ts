import { app, BrowserWindow, nativeImage, Menu, dialog } from 'electron';
import { existsSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { registerIpcHandlers, cleanupSessionTmpDir, migrateApiKeysToSafeStorage } from './ipcHandlers';
import { applyWebContentsPolicy } from './webContentsPolicy';
import { focusFirstAppWindow } from './singleInstance';

// 예기치 못한 메인 프로세스 오류를 조용히 흘려보내지 않고 로그로 남겨 진단을 돕는다(동작 변경 없음).
process.on('uncaughtException', (err) => {
  console.error('[main] uncaughtException:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandledRejection:', reason);
});

function getAppIcon() {
  try {
    const iconPath = [
      join(process.resourcesPath || '', 'build', 'icon.ico'),
      join(app.getAppPath(), 'build', 'icon.ico'),
      join(__dirname, '../../build/icon.ico'),
      join(__dirname, '../../../build/icon.ico'),
    ].find(path => path && existsSync(path));
    if (!iconPath) return undefined;
    return nativeImage.createFromPath(iconPath);
  } catch {
    return undefined;
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1000,
    minHeight: 600,
    title: 'EduNote',
    icon: getAppIcon(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  if (process.env.NODE_ENV === 'development') {
    win.webContents.openDevTools();
  }

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

const rendererEntryUrl = process.env['ELECTRON_RENDERER_URL']
  ? new URL(process.env['ELECTRON_RENDERER_URL']).toString()
  : pathToFileURL(join(__dirname, '../renderer/index.html')).toString();

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  registerIpcHandlers(rendererEntryUrl);
  app.on('second-instance', () => {
    focusFirstAppWindow(BrowserWindow.getAllWindows());
  });
}

function buildAppMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '파일',
      submenu: [{ role: 'quit', label: '종료' }],
    },
    {
      label: '편집',
      submenu: [
        { role: 'undo', label: '실행 취소' },
        { role: 'redo', label: '다시 실행' },
        { type: 'separator' },
        { role: 'cut', label: '잘라내기' },
        { role: 'copy', label: '복사' },
        { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '모두 선택' },
      ],
    },
    {
      label: '도움말',
      submenu: [
        { label: `EduNote v${app.getVersion()}`, enabled: false },
        { type: 'separator' },
        { label: '개발자: 송동석 (Songpro / Dustin)', enabled: false },
        { type: 'separator' },
        {
          label: '사용 주의사항',
          click: () => {
            dialog.showMessageBox({
              type: 'info',
              title: '사용 주의사항',
              message: 'EduNote 사용 시 주의사항',
              detail: [
                '1. AI 생성 결과는 반드시 검토 후 활용하세요.',
                '2. 학생 개인정보(이름 등)는 프롬프트에 최소한으로 입력하세요.',
                '3. 생기부 기재 시 최신 기재요령을 직접 확인하세요.',
                '4. API 키는 타인과 공유하지 마세요.',
                '5. 생성된 문서는 교사가 최종 책임자로서 검수하세요.',
                '',
                '* 무료 Gemini API 키는 분당 15회 요청 제한이 있습니다.',
              ].join('\n'),
              buttons: ['확인'],
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// 데스크톱 앱에서 Web Audio API 즉시 재생 허용 (사용자 제스처 없이도 소리 재생)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// 모든 웹 콘텐츠(메인 창·webview 게스트·보조 창)에 공통 보안 정책을 적용한다(webContentsPolicy.ts).
app.on('web-contents-created', (_event, contents) => {
  applyWebContentsPolicy(contents, rendererEntryUrl);
});

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  // safeStorage는 app ready 이후에만 쓸 수 있으므로 여기서 평문 키를 암호화 저장으로 이관한다.
  migrateApiKeysToSafeStorage();
  buildAppMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  cleanupSessionTmpDir();
});
