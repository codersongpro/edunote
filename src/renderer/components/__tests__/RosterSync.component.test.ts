import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalStateContext, createInitialGlobalState } from '../../GlobalStateContext';
import type { GlobalState } from '../../types';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/geminiService', () => ({}));
vi.mock('../../TourContext', () => ({ useTour: () => ({ startTour: vi.fn() }) }));
vi.mock('../../hooks/useGenerationTracker', () => ({
  useGenerationTracker: () => ({ startGeneration: vi.fn(), endGeneration: vi.fn() }),
}));
vi.mock('../../lib/soundEffect', () => ({ playSuccessSound: vi.fn() }));

import SubjectGenerator from '../SubjectGenerator';
import CreativeActivityGenerator from '../CreativeActivityGenerator';
import { SchoolLevel } from '../../types';

// 공통 명단 불러오기 버튼을 실제로 눌러, 순서만 바꾼 명단에서 기록이 다른 학생에게 붙지 않는지 본다.
let latest: GlobalState;
function Harness({ initial, children }: { initial: GlobalState; children?: React.ReactNode }) {
  const [state, setState] = useState(initial);
  latest = state;
  const value = {
    state, setState,
    isGlobalGenerating: false, setIsGlobalGenerating: () => {},
    globalProgress: 0, setGlobalProgress: () => {},
    generatingModes: new Map(), setGeneratingMode: () => {},
    requestCancel: () => {}, isCancelled: () => false, clearCancel: () => {},
    getCancelSignal: () => new AbortController().signal,
    hasApiKey: true, apiKeyAvailability: 'usable', setApiKeyAvailability: () => {},
    showActivationModal: () => {}, showToast: () => {}, resetGenerationState: () => {},
    clearStudentData: async () => {},
  } as unknown as React.ContextType<typeof GlobalStateContext>;
  return React.createElement(GlobalStateContext.Provider, { value }, children);
}

describe('공통 명단 불러오기(컴포넌트)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const api = new Proxy({}, { get: () => vi.fn().mockResolvedValue(undefined) });
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  const clickSync = async () => {
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('공통 명단 불러오기'));
    expect(button).toBeDefined();
    await act(async () => { button!.click(); await Promise.resolve(); });
  };

  it('교과세특: [A, B]를 [B, A]로 바꿔도 각자의 기록과 평가가 유지된다', async () => {
    const initial = createInitialGlobalState();
    initial.subject = {
      ...initial.subject,
      step: 'INDIVIDUAL_CONTEXT',
      currentSubject: '국어',
      commonStudents: [{ id: 'n1', name: '이나래' }, { id: 'n2', name: '김가람' }] as any,
      activeStudents: [
        { id: 'a', name: '김가람', additionalContext: 'A의 기록', evaluations: [{ taskId: 't', level: '상' }] as any, selected: false },
        { id: 'b', name: '이나래', additionalContext: 'B의 기록', evaluations: [], selected: false },
      ],
    };
    await act(async () => {
      root.render(React.createElement(Harness, { initial }, React.createElement(SubjectGenerator, { schoolLevel: SchoolLevel.HIGH })));
      await Promise.resolve();
    });
    await clickSync();
    const byName = Object.fromEntries(latest.subject.activeStudents.map(s => [s.name, s]));
    expect(byName['김가람'].additionalContext).toBe('A의 기록');
    expect(byName['김가람'].evaluations).toHaveLength(1);
    expect(byName['이나래'].additionalContext).toBe('B의 기록');
    expect(latest.subject.activeStudents.map(s => s.name)).toEqual(['이나래', '김가람']);
  });

  it('창체: [A, B]를 [B, A]로 바꿔도 각자의 기록이 유지된다', async () => {
    const initial = createInitialGlobalState();
    initial.creative = {
      ...initial.creative,
      step: 'INDIVIDUAL_CONTEXT',
      currentActivityName: '자율활동',
      commonStudents: [{ id: 'n1', name: '이나래' }, { id: 'n2', name: '김가람' }] as any,
      activeStudents: [
        { id: 'a', name: '김가람', selectedTags: ['리더십'], additionalContext: 'A의 기록', selected: false },
        { id: 'b', name: '이나래', selectedTags: [], additionalContext: 'B의 기록', selected: false },
      ],
    } as any;
    await act(async () => {
      root.render(React.createElement(Harness, { initial }, React.createElement(CreativeActivityGenerator, { schoolLevel: SchoolLevel.HIGH })));
      await Promise.resolve();
    });
    await clickSync();
    const byName = Object.fromEntries(latest.creative.activeStudents.map(s => [s.name, s]));
    expect(byName['김가람'].additionalContext).toBe('A의 기록');
    expect(byName['김가람'].selectedTags).toEqual(['리더십']);
    expect(byName['이나래'].additionalContext).toBe('B의 기록');
  });
});
