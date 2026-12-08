import { describe, expect, it } from 'vitest';
import { API_KEY_MISSING_MESSAGE, FREE_TIER_ONLY_PAID_KEY_MESSAGE, missingApiKeyMessage, selectActiveApiKey } from '../apiKeySelection';

describe('selectActiveApiKey', () => {
  it('무료 모드에서는 유료 키가 있어도 대신 사용하지 않는다', () => {
    expect(selectActiveApiKey('free', '', 'paid-key')).toBe('');
    expect(selectActiveApiKey('free', 'free-key', 'paid-key')).toBe('free-key');
  });

  it('유료 모드에서는 설정된 유료 키를 우선한다', () => {
    expect(selectActiveApiKey('paid', 'free-key', 'paid-key')).toBe('paid-key');
  });

  it('무료 모드에 유료 키만 있으면 모드 전환을 안내한다', () => {
    expect(missingApiKeyMessage('free', 'paid-key')).toBe(FREE_TIER_ONLY_PAID_KEY_MESSAGE);
    expect(missingApiKeyMessage('free', '')).toBe(API_KEY_MISSING_MESSAGE);
    expect(missingApiKeyMessage('paid', '')).toBe(API_KEY_MISSING_MESSAGE);
  });
});
