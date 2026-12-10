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

import { generateContent, generateContentMultipartStream, getModelDiagnostics, resetModelCache, testApiKey, generateSlideImage } from '../GeminiService';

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

  it('무료 키 테스트와 실제 생성 모두 Flash-Lite를 기본으로 쓴다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.5-flash-lite', 'gemini-3.8-flash']));
    sdk.generateContent.mockResolvedValue({ text: 'ok' });

    await expect(testApiKey('key-a', 'free')).resolves.toEqual({ ok: true });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
    expect(sdk.generateContent.mock.calls[0][0].model).toBe('gemini-3.5-flash-lite');
  });

  it('무료 목록에 검증 모델이 없으면 생성 호출 없이 실패한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-9-flash-preview', 'gemini-9-flash']));
    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).rejects.toThrow('검증한 무료 생성 모델');
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it('목록 조회 실패 시 같은 키·요금제의 최근 검증 후보만 사용한다', async () => {
    sdk.list.mockResolvedValueOnce(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash']));
    await getModelDiagnostics('key-a', 'free', true);
    sdk.list.mockRejectedValueOnce(new Error('network down'));

    const info = await getModelDiagnostics('key-a', 'free', true);
    expect(info.chain).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash']);
    expect(info.verificationStatus).toBe('latest-unconfirmed');
    expect(info.listFailed).toBe(true);
  });

  it('무료 목록 조회 실패 시 캐시가 없으면 생성 호출 없이 실패한다', async () => {
    sdk.list.mockRejectedValue(new Error('network down'));
    await expect(generateContent('new-key', '작성', { apiTier: 'free' })).rejects.toThrow('network down');
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it('출력 한도에 걸리면 같은 최신 모델을 출력 상한 없이 다시 불러 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '', candidates: [{ finishReason: 'MAX_TOKENS' }] })
      .mockResolvedValueOnce({ text: '완료', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', maxOutputTokens: 8192 })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite', text: '완료' });
    expect(sdk.generateContent.mock.calls[0][0].config.maxOutputTokens).toBe(8192);
    expect(sdk.generateContent.mock.calls[1][0].model).toBe('gemini-3.5-flash-lite');
    expect(sdk.generateContent.mock.calls[1][0].config.maxOutputTokens).toBeUndefined();
  });

  it('빈 응답·서버 오류를 낸 모델은 건너뛰고 다음 모델로 결과를 만든다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '', candidates: [{ finishReason: 'STOP' }] })
      .mockRejectedValueOnce({ status: 500, message: 'Internal error encountered.' })
      .mockResolvedValueOnce({ text: 'Flash 완성', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.7-flash', text: 'Flash 완성' });
  });

  it('JSON을 요청했는데 해석할 수 없는 글이 오면 다음 모델로 다시 만든다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockResolvedValueOnce({ text: '요청하신 퀴즈입니다: {"title": "끊긴', candidates: [{ finishReason: 'STOP' }] })
      .mockResolvedValueOnce({ text: '```json\n{"title":"퀴즈"}\n```', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', responseJson: true })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
  });

  it('형식 오류로 뺀 모델은 이번 요청에서 건너뛴다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockResolvedValue({ text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }] });

    await expect(generateContent('key-a', '작성', { apiTier: 'free', excludeModels: ['gemini-3.5-flash-lite'] })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    await expect(generateContent('key-a', '작성', { apiTier: 'free', excludeModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.7-flash'] })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
  });

  it('안전 정책 차단은 모델을 바꿔도 같으므로 그대로 알린다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockResolvedValue({ promptFeedback: { blockReason: 'SAFETY' } });

    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).rejects.toThrow('안전 정책');
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
  });

  it('무료 후보의 분당 제한이 모두 소진되면 마지막 일괄 재시도를 하지 않는다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockRejectedValue({ status: 429, message: 'Resource exhausted' });
    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).rejects.toThrow('잠시 기다리세요');
    expect(sdk.generateContent).toHaveBeenCalledTimes(2);
  });

  it('Flash-Lite 한도 초과 시 이전 Lite를 거쳐 Flash로 순서대로 폴백한다', async () => {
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
      model: 'gemini-3.8-flash',
    });
    const info = await getModelDiagnostics('key-a', 'free');
    expect(info.actualModel).toBe('gemini-3.8-flash');
    expect(info.selectedModel).toBe('gemini-3.8-flash');
    expect(info.blocked).toContain('gemini-3.5-flash-lite');
    expect(info.blocked).toContain('gemini-3.1-flash-lite');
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
      .mockResolvedValueOnce(complete('Flash 완성'))
      .mockResolvedValueOnce(complete('다음 결과'));

    const progress: string[] = [];
    const first = await generateContentMultipartStream(
      'key-a',
      [{ text: '작성' }],
      { apiTier: 'free' },
      event => progress.push(event.type === 'chunk' ? event.text : event.type),
    );
    expect(first).toMatchObject({
      text: 'Flash 완성',
      model: 'gemini-3.8-flash',
      fallbacks: [
        { fromModel: 'gemini-3.5-flash-lite', reason: 'quota' },
        { fromModel: 'gemini-3.1-flash-lite', reason: 'quota' },
      ],
    });
    expect(progress).toEqual(['start', '미완성', 'start', 'start', 'Flash 완성']);

    const diagnostics = await getModelDiagnostics('key-a', 'free');
    expect(diagnostics.blocked).toEqual(expect.arrayContaining(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']));
    expect(diagnostics.selectedModel).toBe('gemini-3.8-flash');

    await expect(generateContentMultipartStream(
      'key-a',
      [{ text: '다음 작성' }],
      { apiTier: 'free' },
      () => {},
    )).resolves.toMatchObject({ text: '다음 결과', model: 'gemini-3.8-flash' });
  });

  it('무료 모드는 목록에 나타난 미검증 모델을 요청하지 않는다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-9-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent.mockResolvedValue({ text: '완료' });
    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.5-flash-lite' });
    expect(sdk.generateContent).toHaveBeenCalledTimes(1);
  });

  it('검증된 모델도 무료 등급 한도가 0이면 다음 후보를 호출한다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-3.5-flash-lite']));
    sdk.generateContent
      .mockRejectedValueOnce({ status: 429, message: 'Quota exceeded, limit: 0' })
      .mockResolvedValueOnce({ text: '완료' });
    await expect(generateContent('key-a', '작성', { apiTier: 'free' })).resolves.toMatchObject({ model: 'gemini-3.8-flash' });
    expect((await getModelDiagnostics('key-a', 'free')).blocked).toContain('gemini-3.5-flash-lite');
  });



  it('유료 모드는 검증 목록에 없는 새 모델을 자동으로 쓰지 않는다', async () => {
    sdk.list.mockResolvedValue(modelPager(['gemini-5-flash', 'gemini-3.8-flash']));
    const info = await getModelDiagnostics('key-a', 'paid', true);
    expect(info.chain).not.toContain('gemini-5-flash');
    expect(info.autoDiscovered).toEqual([]);
  });
  it.each(['free', 'paid'] as const)('%s 모드는 짧은 분당 제한이면 같은 모델을 한 번 재시도한 뒤 폴백한다', async apiTier => {
    vi.useFakeTimers();
    try {
      sdk.list.mockResolvedValue(modelPager(['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']));
      sdk.generateContent
        .mockRejectedValueOnce({ status: 429, message: 'Please retry in 10s' })
        .mockRejectedValueOnce({ status: 429, message: 'Please retry in 10s' })
        .mockResolvedValueOnce({ text: '완료' });

      const first = apiTier === 'free' ? 'gemini-3.5-flash-lite' : 'gemini-3.8-flash';
      const second = apiTier === 'free' ? 'gemini-3.8-flash' : 'gemini-3.5-flash-lite';
      const result = generateContent('key-a', '작성', { apiTier });
      await vi.advanceTimersByTimeAsync(10_500);
      await expect(result).resolves.toMatchObject({ model: second });
      expect(sdk.generateContent.mock.calls.map(call => call[0].model)).toEqual([
        first, first, second,
      ]);

      sdk.generateContent.mockResolvedValueOnce({ text: '다른 키로 완료' });
      await expect(generateContent('key-b', '작성', { apiTier })).resolves.toMatchObject({ model: first });
    } finally {
      vi.useRealTimers();
    }
  });

  it('앞선 세 모델이 실패해도 네 번째 후보로 결과를 완성한다', async () => {
    sdk.list.mockResolvedValue(modelPager([
      'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite',
    ]));
    sdk.generateContent
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce({ text: '' })
      .mockRejectedValueOnce({ status: 429, message: 'PerDay quota exceeded' })
      .mockResolvedValueOnce({ text: '완료' });

    await expect(generateContent('key-a', '작성', { apiTier: 'paid' })).resolves.toMatchObject({ model: 'gemini-4-hydrogen' });
    expect(sdk.generateContent).toHaveBeenCalledTimes(4);
  });

  it('이미지 응답에 파일이 없으면 다음 Gemini 이미지 모델을 호출한다', async () => {
    sdk.generateContent
      .mockResolvedValueOnce({ text: '이미지 없음' })
      .mockResolvedValueOnce({ candidates: [{ content: { parts: [{ inlineData: { data: 'aW1hZ2U=', mimeType: 'image/png' } }] } }] });

    await expect(generateSlideImage('key-a', '수업 삽화')).resolves.toBe('data:image/png;base64,aW1hZ2U=');
    expect(sdk.generateContent.mock.calls.map(call => call[0].model)).toEqual(['gemini-3.1-flash-image', 'gemini-nano-banana-3']);
  });

});
