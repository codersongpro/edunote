import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../TourContext', () => ({ useTour: () => ({ startTour: vi.fn() }) }));
vi.mock('../../lib/soundEffect', () => ({ playSuccessSound: vi.fn() }));

import SettingsScreen from '../SettingsScreen';
import { SchoolLevel } from '../../types';

// 설정에서 학교급을 저장하면 실행 중인 앱 상태(생성기에 넘기는 학교급)에도 바로 반영돼야 한다.
describe('설정 화면 학교급 저장', () => {
  let container: HTMLDivElement;
  let root: Root;
  const setConfig = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    setConfig.mockClear();
    const api = new Proxy({ setConfig } as Record<string, unknown>, {
      get: (target, key: string) => target[key] ?? vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const click = async (label: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    await act(async () => { button!.click(); await Promise.resolve(); await Promise.resolve(); });
  };

  it('초등학교로 저장하면 앱 상태 갱신 콜백을 부른다', async () => {
    const onSchoolLevelSaved = vi.fn();
    await act(async () => {
      root.render(React.createElement(SettingsScreen, { onSchoolLevelSaved }));
      await Promise.resolve();
    });
    await click(SchoolLevel.ELEMENTARY);
    await click('설정 저장');
    expect(setConfig).toHaveBeenCalledWith(expect.objectContaining({ schoolLevel: SchoolLevel.ELEMENTARY }));
    expect(onSchoolLevelSaved).toHaveBeenCalledWith(SchoolLevel.ELEMENTARY);
  });
});

// 설정 화면에서 백업을 불러올 때, 백업의 브라우저 저장 영역이 비어 있어도 전체 교체면 이전 항목을 지운다.
describe('설정 화면 백업 불러오기', () => {
  let container: HTMLDivElement;
  let root: Root;
  const restoreBackup = vi.fn();
  const commitBackupRestore = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    restoreBackup.mockReset().mockResolvedValue({ restoreId: 'r1', filePath: 'b.json', localStorage: {}, localStorageIncluded: true });
    const known: Record<string, unknown> = {
      inspectBackup: vi.fn().mockResolvedValue({ inspectionId: 'i1', filePath: 'b.json', schemaVersion: 2, settingsCount: 1, dataFileCount: 1, localStorageCount: 0, warnings: [] }),
      restoreBackup,
      commitBackupRestore,
    };
    const api = new Proxy(known, { get: (target, key: string) => target[key] ?? vi.fn().mockResolvedValue(undefined) });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    container.remove();
  });

  const importBackup = async (answers: boolean[]) => {
    const confirm = vi.spyOn(window, 'confirm');
    answers.forEach(answer => confirm.mockReturnValueOnce(answer));
    await act(async () => {
      root.render(React.createElement(SettingsScreen, {}));
      await Promise.resolve();
    });
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('백업 불러오기'));
    await act(async () => { button!.click(); for (let i = 0; i < 5; i++) await Promise.resolve(); });
  };

  it('전체 교체를 고르면 비어 있는 백업 영역으로도 이전 항목을 지운다', async () => {
    localStorage.setItem('eduNote_oldDraft', '이전 학생 초안');
    await importBackup([true, true]);
    expect(restoreBackup).toHaveBeenCalledWith('i1', 'replace');
    expect(localStorage.getItem('eduNote_oldDraft')).toBeNull();
    expect(commitBackupRestore).toHaveBeenCalledWith('r1');
  });

  it('병합을 고르면 이전 항목을 남긴다', async () => {
    localStorage.setItem('eduNote_oldDraft', '이전 학생 초안');
    await importBackup([true, false]);
    expect(restoreBackup).toHaveBeenCalledWith('i1', 'merge');
    expect(localStorage.getItem('eduNote_oldDraft')).toBe('이전 학생 초안');
  });

  it('첫 확인에서 취소하면 아무것도 바꾸지 않는다', async () => {
    localStorage.setItem('eduNote_oldDraft', '이전 학생 초안');
    await importBackup([false]);
    expect(restoreBackup).not.toHaveBeenCalled();
    expect(localStorage.getItem('eduNote_oldDraft')).toBe('이전 학생 초안');
  });
});

