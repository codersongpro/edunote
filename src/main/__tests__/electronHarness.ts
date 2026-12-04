// ipcHandlers.ts를 Electron 없이 실행해 보기 위한 가짜 electron 모듈과 저장소.
// 테스트 파일에서 다음처럼 쓴다.
//   vi.mock('electron', async () => (await import('./electronHarness')).electronModule);
//   vi.mock('../store', async () => (await import('./electronHarness')).storeModule);
import { vi } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

type Listener = (...args: any[]) => unknown;

export const TRUSTED_URL = 'file:///app/renderer/index.html';
export const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunote-ipc-test-'));

class Emitter {
  listeners = new Map<string, Listener[]>();
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  once(event: string, listener: Listener) { return this.on(event, listener); }
  emit(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
}

export class FakeWebContents extends Emitter {
  windowOpenHandler: ((details: { url: string }) => unknown) | null = null;
  sent: Array<[string, unknown]> = [];
  reloads = 0;
  session = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  };
  constructor(public owner: FakeBrowserWindow) { super(); }
  getTitle() { return this.owner.title; }
  send(channel: string, payload: unknown) { this.sent.push([channel, payload]); }
  reload() { this.reloads += 1; }
  setWindowOpenHandler(handler: (details: { url: string }) => unknown) { this.windowOpenHandler = handler; }
  getType() { return 'window'; }
  capturePage = vi.fn(async () => ({ resize: () => ({ toPNG: () => Buffer.from('png') }) }));
}

export class FakeBrowserWindow extends Emitter {
  static all: FakeBrowserWindow[] = [];
  static getAllWindows() { return FakeBrowserWindow.all.filter(w => !w.destroyed); }
  destroyed = false;
  title: string;
  webContents: FakeWebContents;
  loadedUrl = '';
  focus = vi.fn();
  constructor(public options: Record<string, any> = {}) {
    super();
    this.title = options.title ?? '';
    this.webContents = new FakeWebContents(this);
    FakeBrowserWindow.all.push(this);
    electronModule.app.emit('web-contents-created', {}, this.webContents);
  }
  setMenuBarVisibility() {}
  isDestroyed() { return this.destroyed; }
  destroy() { this.close(); }
  close() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }
  async loadURL(url: string) { this.loadedUrl = url; }
  async loadFile(file: string, options?: { hash?: string }) {
    this.loadedUrl = `file://${file}${options?.hash ? `#${options.hash}` : ''}`;
    // 실제 Electron처럼 로드 후 창 제목이 문서 <title>로 바뀐다.
    this.title = 'EduNote';
  }
}

const handlers = new Map<string, Listener>();
export const partitions = new Map<string, { beforeRequest: null | Listener; webRequest: { onBeforeRequest: (listener: Listener) => void } }>();
const appEmitter = new Emitter();

export const electronModule = {
  ipcMain: { handle: (channel: string, listener: Listener) => { handlers.set(channel, listener); } },
  app: Object.assign(appEmitter, {
    getPath: () => userDataDir,
    getVersion: () => '0.0.0-test',
    getAppPath: () => userDataDir,
  }),
  BrowserWindow: FakeBrowserWindow,
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), showMessageBox: vi.fn(), showErrorBox: vi.fn() },
  shell: { openExternal: vi.fn(async () => {}), openPath: vi.fn(async () => '') },
  net: { fetch: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: vi.fn(), decryptString: vi.fn() },
  clipboard: { writeImage: vi.fn() },
  nativeImage: { createFromDataURL: vi.fn(), createFromPath: vi.fn() },
  session: {
    fromPartition: vi.fn((name: string) => {
      if (!partitions.has(name)) {
        const fake = { beforeRequest: null as null | Listener, webRequest: { onBeforeRequest: (listener: Listener) => { fake.beforeRequest = listener; } } };
        partitions.set(name, fake);
      }
      return partitions.get(name);
    }),
  },
};

const storeData = new Map<string, unknown>();
export const storeModule = {
  store: {
    get: (key: string) => storeData.get(key),
    set: (key: string, value: unknown) => { storeData.set(key, value); },
    has: (key: string) => storeData.has(key),
    delete: (key: string) => { storeData.delete(key); },
    get store() { return Object.fromEntries(storeData); },
  },
};

export function resetHarness() {
  // 앞 테스트의 창을 실제로 닫아 'closed' 처리(창 참조 비우기 등)까지 거치게 한다.
  for (const win of FakeBrowserWindow.all) win.close();
  FakeBrowserWindow.all = [];
  storeData.clear();
  vi.mocked(electronModule.shell.openExternal).mockClear();
  vi.mocked(electronModule.dialog.showErrorBox).mockClear();
}

// 신뢰한 앱 화면에서 보낸 것처럼 IPC를 호출한다.
export async function invoke(channel: string, ...args: unknown[]) {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`등록되지 않은 채널: ${channel}`);
  const frame = { url: TRUSTED_URL };
  return handler({ sender: { mainFrame: frame }, senderFrame: frame }, ...args);
}
