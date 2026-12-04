import * as fs from 'fs';
import * as path from 'path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', async () => (await import('./electronHarness')).electronModule);
vi.mock('../store', async () => (await import('./electronHarness')).storeModule);

import { TRUSTED_URL, electronModule, invoke, resetHarness, userDataDir } from './electronHarness';
import { registerIpcHandlers } from '../ipcHandlers';

const MiB = 1024 * 1024;
const SHEET_ID = 'abcdefghij_1234567890';

beforeAll(() => registerIpcHandlers(TRUSTED_URL));
beforeEach(() => {
  resetHarness();
  vi.mocked(electronModule.net.fetch).mockReset();
});

const pickFile = (name: string, bytes: number) => {
  const filePath = path.join(userDataDir, name);
  fs.writeFileSync(filePath, 'a'.repeat(bytes));
  vi.mocked(electronModule.dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [filePath] } as never);
};

describe('로컬 파일 열기 크기 상한', () => {
  it('5MiB 이하 JSON·CSV는 읽는다', async () => {
    pickFile('ok.json', 10);
    expect(await invoke('file:open-json')).toBe('a'.repeat(10));
    pickFile('ok.csv', 10);
    expect(await invoke('file:open-csv')).toMatchObject({ content: 'a'.repeat(10) });
  });

  it('5MiB를 넘는 파일은 읽지 않고 오류로 알린다', async () => {
    pickFile('big.json', 5 * MiB + 1);
    await expect(invoke('file:open-json')).rejects.toThrow('최대 5MiB');
    pickFile('big.csv', 5 * MiB + 1);
    await expect(invoke('file:open-csv')).rejects.toThrow('최대 5MiB');
  });
});

describe('공유 마켓 시트 읽기', () => {
  it('시트 ID 형식이 아니면 요청하지 않는다', async () => {
    await expect(invoke('data:fetch-market', '../../evil?x=')).rejects.toThrow('시트 ID');
    await expect(invoke('data:fetch-market', 123)).rejects.toThrow('시트 ID');
    expect(electronModule.net.fetch).not.toHaveBeenCalled();
  });

  it('정상 크기 CSV는 그대로 돌려준다', async () => {
    vi.mocked(electronModule.net.fetch).mockResolvedValueOnce(new Response('name,url\n도구,https://x') as never);
    expect(await invoke('data:fetch-market', SHEET_ID)).toBe('name,url\n도구,https://x');
  });

  it('상한을 넘는 응답은 끝까지 읽지 않고 오류로 알린다', async () => {
    const big = () => new Response('a'.repeat(5 * MiB + 1));
    vi.mocked(electronModule.net.fetch).mockResolvedValueOnce(big() as never).mockResolvedValueOnce(big() as never);
    await expect(invoke('data:fetch-market', SHEET_ID)).rejects.toThrow('최대 크기');
  });

  it('Content-Length가 상한을 넘으면 본문을 받기 전에 멈춘다', async () => {
    const declared = () => new Response('작은 본문', { headers: { 'content-length': String(6 * MiB) } });
    vi.mocked(electronModule.net.fetch).mockResolvedValueOnce(declared() as never).mockResolvedValueOnce(declared() as never);
    await expect(invoke('data:fetch-market', SHEET_ID)).rejects.toThrow('최대 크기');
  });
});
