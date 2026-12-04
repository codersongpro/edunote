import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', async () => (await import('./electronHarness')).electronModule);
vi.mock('../store', async () => (await import('./electronHarness')).storeModule);

import { FakeBrowserWindow, TRUSTED_URL, invoke, resetHarness } from './electronHarness';
import { registerIpcHandlers } from '../ipcHandlers';

beforeAll(() => registerIpcHandlers(TRUSTED_URL));
beforeEach(() => resetHarness());

describe('채팅 대화 창', () => {
  it('제목이 문서 <title>로 바뀐 뒤에도 같은 창을 다시 쓰고 새 창을 만들지 않는다', async () => {
    await invoke('window:open-chat');
    expect(FakeBrowserWindow.getAllWindows()).toHaveLength(1);
    const chat = FakeBrowserWindow.getAllWindows()[0];
    expect(chat.title).toBe('EduNote');

    await invoke('window:open-chat');
    await invoke('window:open-chat', { reload: true });
    expect(FakeBrowserWindow.getAllWindows()).toHaveLength(1);
    expect(chat.focus).toHaveBeenCalledTimes(2);
    expect(chat.webContents.reloads).toBe(1);
    expect(await invoke('window:is-chat-open')).toBe(true);
  });

  it('창을 닫으면 닫힘으로 알리고, 다시 열면 새 창을 만든다', async () => {
    await invoke('window:open-chat');
    FakeBrowserWindow.getAllWindows()[0].close();
    expect(await invoke('window:is-chat-open')).toBe(false);
    await invoke('window:open-chat');
    expect(FakeBrowserWindow.getAllWindows()).toHaveLength(1);
    expect(await invoke('window:is-chat-open')).toBe(true);
  });
});
