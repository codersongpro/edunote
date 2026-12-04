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
