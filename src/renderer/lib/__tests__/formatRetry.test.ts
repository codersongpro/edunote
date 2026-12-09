import { describe, expect, it, vi } from 'vitest';
import { generateParsed } from '../formatRetry';

describe('generateParsed', () => {
  it('형식이 맞지 않으면 그 결과를 낸 모델을 빼고 다시 만든다', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce({ text: '설명만 있는 글', model: 'gemini-4-hydrogen' })
      .mockResolvedValueOnce({ text: '{"ok":true}', model: 'gemini-3.8-flash' });

    const result = await generateParsed(generate, text => JSON.parse(text) as { ok: boolean });
    expect(result).toEqual({ value: { ok: true }, model: 'gemini-3.8-flash' });
    expect(generate.mock.calls).toEqual([[[]], [['gemini-4-hydrogen']]]);
  });

  it('여러 번 실패하면 마지막 형식 오류를 알린다', async () => {
    const generate = vi.fn().mockResolvedValue({ text: 'x', model: 'gemini-3.8-flash' });
    await expect(generateParsed(generate, () => { throw new Error('형식 오류'); })).rejects.toThrow('형식 오류');
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('API 오류는 다시 시도하지 않고 그대로 전파한다', async () => {
    const generate = vi.fn().mockRejectedValue(new Error('한도 초과'));
    await expect(generateParsed(generate, text => text)).rejects.toThrow('한도 초과');
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
