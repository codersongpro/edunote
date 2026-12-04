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


// 개인정보 보호 모드 설명은 실제로 바뀌는 범위만 말해야 한다(이름 치환만으로 모든 전송이 막히는 것처럼 보이지 않게).
describe('설정 화면 개인정보 보호 모드 설명', () => {
  it('적용 범위와 적용되지 않는 경우를 함께 알린다', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const api = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => target[key] ?? vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
    await act(async () => {
      root.render(React.createElement(SettingsScreen, {}));
      await Promise.resolve();
    });
    const text = container.querySelector('[data-testid="privacy-mode-scope"]')?.textContent ?? '';
    expect(text).toContain('우리반 학생 명단');
    expect(text).toContain('첨부 파일 내용');
    expect(text).toContain('바뀌지 않습니다');
    expect(text).toContain('휴대전화 번호·주민등록번호');
    expect(text).not.toBe('학생 이름을 대체어로 바꿔 AI에 보내고 결과에서 원래 이름으로 되돌립니다.');
    await act(async () => root.unmount());
    container.remove();
  });
});

describe('설정 화면 주의어 생성 반영', () => {
  it('저장된 값을 불러오고, 끈 뒤 저장하면 false로 저장한다', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const setConfig = vi.fn().mockResolvedValue(undefined);
    const api = new Proxy({ setConfig, getConfig: vi.fn(async () => undefined) } as Record<string, unknown>, {
      get: (target, key: string) => target[key] ?? vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
    await act(async () => {
      root.render(React.createElement(SettingsScreen, {}));
      await Promise.resolve();
      await Promise.resolve();
    });
    const label = Array.from(container.querySelectorAll('label')).find(l => l.textContent?.includes('이 표현을 피하도록 AI에 요청'))!;
    const box = label.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.checked).toBe(true); // 값이 없으면 기본으로 켠다
    await act(async () => { box.click(); });
    const save = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === '설정 저장')!;
    await act(async () => { save.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(setConfig).toHaveBeenCalledWith(expect.objectContaining({ avoidCautionTermsInGeneration: false }));
    await act(async () => root.unmount());
    container.remove();
  });
});
