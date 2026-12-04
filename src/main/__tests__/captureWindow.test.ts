import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', async () => (await import('./electronHarness')).electronModule);
vi.mock('../store', async () => (await import('./electronHarness')).storeModule);

import { FakeBrowserWindow, TRUSTED_URL, electronModule, invoke, partitions, resetHarness } from './electronHarness';
import { registerIpcHandlers } from '../ipcHandlers';
import { applyWebContentsPolicy } from '../webContentsPolicy';
import { CAPTURE_PARTITION } from '../captureWindow';

beforeAll(() => {
  // index.ts와 같은 방식으로 모든 창에 전역 정책을 붙인다.
  electronModule.app.on('web-contents-created', (_event: unknown, contents: any) => applyWebContentsPolicy(contents, TRUSTED_URL));
  registerIpcHandlers(TRUSTED_URL);
});
beforeEach(() => resetHarness());

const navigateEvent = () => ({ preventDefault: vi.fn() });

// 캡처를 시작하고, 페이지가 로드되는 동안(캡처 전) 숨김 창을 넘겨준다.
async function startCapture(url = 'https://example.com') {
  const result = invoke('resource:screenshot', url);
  await Promise.resolve();
  const win = FakeBrowserWindow.getAllWindows().find(w => w.options.webPreferences?.partition === CAPTURE_PARTITION);
  expect(win).toBeDefined();
  return { win: win!, result };
}

describe('썸네일 캡처 창', () => {
  it('페이지가 시작한 이동은 막기만 하고 기본 브라우저를 열지 않는다', async () => {
    const { win, result } = await startCapture();
    const event = navigateEvent();
    win.webContents.emit('will-navigate', event, 'https://other.example.com/redirected');
    expect(event.preventDefault).toHaveBeenCalled();
    expect(electronModule.shell.openExternal).not.toHaveBeenCalled();
    await result;
  });

  it('window.open 요청도 기본 브라우저로 넘기지 않는다', async () => {
    const { win, result } = await startCapture();
    expect(win.webContents.windowOpenHandler?.({ url: 'https://popup.example.com' })).toEqual({ action: 'deny' });
    expect(electronModule.shell.openExternal).not.toHaveBeenCalled();
    await result;
  });

  it('숨김 창의 렌더러가 죽어도 사용자에게 오류창을 띄우지 않는다', async () => {
    const { win, result } = await startCapture();
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(electronModule.dialog.showErrorBox).not.toHaveBeenCalled();
    await result;
  });

  it('하위 요청도 주소 정책을 거친다(루프백 차단, 인트라넷 사설 IP는 데스크톱 정책대로 허용)', async () => {
    const { result } = await startCapture();
    const guard = partitions.get(CAPTURE_PARTITION)?.beforeRequest;
    expect(guard).toBeTypeOf('function');
    const decide = (url: string) => { let answer: unknown; guard!({ url }, (value: unknown) => { answer = value; }); return answer; };
    expect(decide('http://127.0.0.1:8080/admin')).toEqual({ cancel: true });
    expect(decide('http://169.254.169.254/latest/meta-data')).toEqual({ cancel: true });
    expect(decide('https://cdn.example.com/a.png')).toEqual({});
    expect(decide('http://192.168.0.10/school')).toEqual({});
    expect(decide('data:image/png;base64,AAAA')).toEqual({});
    await result;
  });
});

describe('일반 앱 창의 기존 정책 유지', () => {
  it('외부 주소로의 이동은 막고 기본 브라우저로 넘긴다', async () => {
    const win = new FakeBrowserWindow({ title: 'EduNote' });
    const event = navigateEvent();
    win.webContents.emit('will-navigate', event, 'https://example.com/help');
    expect(event.preventDefault).toHaveBeenCalled();
    expect(electronModule.shell.openExternal).toHaveBeenCalledWith('https://example.com/help');
  });

  it('렌더러가 죽으면 오류창으로 알린다', () => {
    const win = new FakeBrowserWindow({ title: 'EduNote' });
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(electronModule.dialog.showErrorBox).toHaveBeenCalled();
  });
});
