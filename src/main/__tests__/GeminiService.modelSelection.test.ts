import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  list: vi.fn(),
  generateContent: vi.fn(),
  generateContentStream: vi.fn(),
}));

vi.mock('@google/genai', async importOriginal => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = sdk;
    },
  };
});

vi.mock('../requestPacer', () => ({
  RequestPacer: class {
    reserve() {
      return Promise.resolve();
    }
  },
}));

import { generateContent, generateContentMultipartStream, getModelDiagnostics, resetModelCache, testApiKey } from '../GeminiService';

function modelPager(names: string[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const name of names) yield { name: `models/${name}`, supportedActions: ['generateContent'] };
    },
  };
}

describe('GeminiService 모델 선택 통합', () => {
  beforeEach(() => {
    resetModelCache();
    sdk.list.mockReset();
    sdk.generateContent.mockReset();
    sdk.generateContentStream.mockReset();
  });

  it('무료 키 테스트와 실제 생성 모두 가장 새 무료 모델을 기본으로 쓴다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.5-flash-lite', 'gemini-3.8-flash']));
    sdk.generateContent.mockResolvedValue({ text: 'ok' });

    await expect(testApiKey('key-a', 'free')).resolves.toEqual({ ok: true });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
    expect(sdk.generateContent.mock.calls[0][0].model).toBe('gemini-3.8-flash');
  });

  it('목록에 검증 모델이 없어도 멈추지 않고 정식 모델과 검증 목록을 비상 후보로 시도한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-9-flash-preview', 'gemini-embedding-001', 'gemini-3.2-flash']));

    const info = await getModelDiagnostics('key-a', 'free', true);
    expect(info.chain[0]).toBe('gemini-3.2-flash');
    expect(info.chain).toContain('gemini-3.8-flash');
    expect(info.chain).not.toContain('gemini-9-flash-preview');
    expect(info.verificationStatus).toBe('latest-unconfirmed');
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it('목록 조회 실패 시 같은 키·요금제의 유효한 마지막 검증 후보만 사용한다', async () => {
    sdk.list.mockResolvedValueOnce(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash']));
    await getModelDiagnostics('key-a', 'free', true);
    sdk.list.mockRejectedValueOnce(new Error('network down'));

    const info = await getModelDiagnostics('key-a', 'free', true);
    expect(info.chain).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash']);
    expect(info.verificationStatus).toBe('latest-unconfirmed');
    expect(info.listFailed).toBe(true);
  });

  it('목록 조회가 실패하고 최근 후보도 없으면 검증 목록을 바로 시도해 결과를 만든다', async () => {
    sdk.list.mockRejectedValue(new Error('network down'));
    sdk.generateContent.mockResolvedValue({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('new-key', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    const info = await getModelDiagnostics('new-key', 'free', true);
    expect(info.listFailed).toBe(true);
    expect(info.chain[0]).toBe('gemini-3.8-flash');
  });

  it('출력 한도에 걸리면 같은 최신 모델을 출력 상한 없이 다시 불러 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '', candidates: [{ finishReason: 'MAX_TOKENS' }] })
      .mockResolvedValueOnce({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', maxOutputTokens: 16384 })).resolves.toMatchObject({ model: 'gemini-3.8-flash', text: '완료' });
    expect(sdk.generateContent.mock.calls[0][0].config.maxOutputTokens).toBe(16384);
    expect(sdk.generateContent.mock.calls[1][0].model).toBe('gemini-3.8-flash');
    expect(sdk.generateContent.mock.calls[1][0].config.maxOutputTokens).toBeUndefined();
  });

  it('빈 응답·서버 오류를 낸 모델은 건너뛰고 다음 모델로 결과를 만든다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '', candidates: [{ finishReason: 'STOP' }] })
      .mockRejectedValueOnce({ status: 500, message: 'Internal error encountered.' })
      .mockResolvedValueOnce({ text: 'Lite 완성', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite', text: 'Lite 완성' });
  });

  it('JSON을 요청했는데 해석할 수 없는 글이 오면 다음 모델로 다시 만든다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '요청하신 퀴즈입니다: {"title": "끊긴', candidates: [{ finishReason: 'STOP' }] })
      .mockResolvedValueOnce({ text: '```json\n{"title":"퀴즈"}\n```', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', responseJson: true })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
  });

  it('형식 오류로 뺀 모델은 이번 요청에서 건너뛴다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockResolvedValue({ text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', excludeModels: ['gemini-3.8-flash'] })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
    await expect(generateContent('key-a', '작성', { apiTier: 'free', excludeModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.7-flash'] })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
  });

  it('안전 정책 차단은 모델을 바꿔도 같으므로 그대로 알린다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockResolvedValue({ promptFeedback: { blockReason: 'SAFETY' } });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).rejects.toThrow('안전 정책');
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
  });

  it('모든 후보가 분당 제한이면 잠시 기다렸다가 다시 시도해 결과를 만든다', async () => {
    vi.useFakeTimers();
    try {
      sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
      sdk.generateContent
        .mockRejectedValueOnce({ status: 429, message: 'Resource exhausted' })
        .mockRejectedValueOnce({ status: 429, message: 'Resource exhausted' })
        .mockResolvedValueOnce({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

      const pending = generateContent('key-a', '작성', { apiTier: 'free' });
      await vi.advanceTimersByTimeAsync(61_000);
      await expect(pending).resolves.toMatchObject({ model: 'gemini-3.8-flash', text: '완료' });
      expect(sdk.generateContent).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('최신 Flash 한도 초과 시 다음 Flash를 거쳐 Lite까지 순서대로 폴백한다', async () => {
    sdk.list.mockResolvedValue(modelPager([
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
    ]));
    sdk.generateContent
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockResolvedValueOnce({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({
      text: '완료',
      model: 'gemini-3.5-flash-lite',
    });
    const info = await getModelDiagnostics('key-a', 'free');
    expect(info.actualModel).toBe('gemini-3.5-flash-lite');
    expect(info.selectedModel).toBe('gemini-3.5-flash-lite');
    expect(info.blocked).toContain('gemini-3.8-flash');
    expect(info.blocked).toContain('gemini-3.7-flash');
  });

  it('스트림 중 429도 해당 모델을 차단하고 다음 무료 후보에서 처음부터 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager([
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
    ]));
    const interrupted = {
      async *[Symbol.asyncIterator]() {
        yield { text: '미완성', candidates: [{ finishReason: 'STOP' }] };
        throw { status: 429, message: 'PerDay quota exceeded during stream' };
      },
    };
    const complete = (text: string) => ({
      async *[Symbol.asyncIterator]() {
        yield { text, candidates: [{ finishReason: 'STOP' }] };
      },
    });
    sdk.generateContentStream
      .mockResolvedValueOnce(interrupted)
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockResolvedValueOnce(complete('Lite 완성'))
      .mockResolvedValueOnce(complete('다음 결과'));

    const progress: string[] = [];
    const first = await generateContentMultipartStream(
      'key-a',
      [{ text: '작성' }],
      { apiTier: 'free' },
      event => progress.push(event.type === 'chunk' ? event.text : event.type),
    );
    expect(first).toMatchObject({
      text: 'Lite 완성',
      model: 'gemini-3.5-flash-lite',
      fallbacks: [
        { fromModel: 'gemini-3.8-flash', reason: 'quota' },
        { fromModel: 'gemini-3.7-flash', reason: 'quota' },
      ],
    });
    expect(progress).toEqual(['start', '미완성', 'start', 'start', 'Lite 완성']);

    const diagnostics = await getModelDiagnostics('key-a', 'free');
    expect(diagnostics.blocked).toEqual(expect.arrayContaining(['gemini-3.8-flash', 'gemini-3.7-flash']));
    expect(diagnostics.selectedModel).toBe('gemini-3.5-flash-lite');

    await expect(generateContentMultipartStream(
      'key-a',
      [{ text: '다음 작성' }],
      { apiTier: 'free' },
      () => {},
    )).resolves.toMatchObject({ text: '다음 결과', model: 'gemini-3.5-flash-lite' });
  });

  it('짧은 글은 빠른 Lite로, 긴 결과물은 Flash로 먼저 만든다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']));
    sdk.generateContent.mockResolvedValue({ text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '생기부 문구', { apiTier: 'free', maxOutputTokens: 8192 })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
    await expect(generateContent('key-a', '수업자료', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    await expect(generateContent('key-a', '퀴즈', { apiTier: 'free', maxOutputTokens: 8192, responseJson: true })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });

    const info = await getModelDiagnostics('key-a', 'free');
    expect(info.chain).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite']);
    expect(info.fastChain).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']);
  });

  it('짧은 글에서 Lite가 모두 한도에 걸리면 Flash로 이어서 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']));
    sdk.generateContent
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockResolvedValueOnce({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', maxOutputTokens: 8192 })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    expect(sdk.generateContent.mock.calls.map(call => call[0].model)).toEqual([
      'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash',
    ]);
  });

  it('목록 조회가 실패해도 짧은 글은 최근 후보 중 Lite를 먼저 쓴다', async () => {
    sdk.list.mockResolvedValueOnce(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite']));
    await getModelDiagnostics('key-a', 'free', true);
    sdk.list.mockRejectedValue(new Error('network down'));
    sdk.generateContent.mockResolvedValue({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await getModelDiagnostics('key-a', 'free', true);
    await expect(generateContent('key-a', '작성', { apiTier: 'free', maxOutputTokens: 8192 })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
  });

  it('검증 목록에 없는 같은 계열의 새 정식 모델을 무료 모드에서 먼저 시도한다', async () => {
    sdk.list.mockResolvedValue(modelPager([
      'gemini-4-flash',
      'gemini-4-flash-preview',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ]));
    sdk.generateContent.mockResolvedValue({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-4-flash' });
    const info = await getModelDiagnostics('key-a', 'free');
    expect(info.chain).toEqual(['gemini-4-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    expect(info.autoDiscovered).toEqual(['gemini-4-flash']);
  });

  it('새 모델이 무료 등급에 없으면(limit: 0) 하루 동안 빼고 다음 모델로 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-4-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockRejectedValueOnce({ status: 429, message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-4-flash' })
      .mockResolvedValue({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    expect(sdk.generateContent).toHaveBeenCalledTimes(2);
    const info = await getModelDiagnostics('key-a', 'free');
    expect(info.blocked).toContain('gemini-4-flash');
    expect(info.selectedModel).toBe('gemini-3.8-flash');
  });

  it('유료 전용 새 모델이 여럿이어도 기다리지 않고 검증된 최신 Flash로 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager([
      'gemini-4-argon', 'gemini-4.1-flash', 'gemini-4-flash',
      'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite',
    ]));
    const paidOnly = new Set(['gemini-4-argon', 'gemini-4.1-flash', 'gemini-4-flash']);
    sdk.generateContent.mockImplementation(async ({ model }: { model: string }) => {
      if (paidOnly.has(model)) {
        // limit: 0 문구가 없는 429도 같은 모델을 기다려 재시도하지 않아야 한다.
        throw { status: 429, message: `Quota exceeded for model ${model}. Please retry in 10s` };
      }
      return { text: '완료', candidates: [{ finishReason: 'STOP' }] };
    });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    expect(sdk.generateContent.mock.calls.map(call => call[0].model)).toEqual([
      'gemini-4.1-flash', 'gemini-4-flash', 'gemini-3.8-flash',
    ]);

    sdk.generateContent.mockClear();
    await expect(generateContent('key-a', '다음', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
  });

  it('유료 모드는 검증 목록에 없는 새 모델을 자동으로 쓰지 않는다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-4-hydrogen', 'gemini-3.8-flash']));
    const info = await getModelDiagnostics('key-a', 'paid', true);
    expect(info.chain).not.toContain('gemini-4-hydrogen');
    expect(info.autoDiscovered).toEqual([]);
  });
});
