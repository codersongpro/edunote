import type { ApiTier } from './modelChain';

export function selectActiveApiKey(apiTier: ApiTier, freeKey: string, paidKey: string): string {
  return apiTier === 'paid' ? (paidKey || freeKey) : freeKey;
}

export const API_KEY_MISSING_MESSAGE = 'API 키가 설정되지 않았습니다. 설정에서 Gemini API 키를 입력해주세요.';
// 무료 모드인데 유료 키만 저장된 경우. 무료 모드는 과금을 막기 위해 유료 키를 쓰지 않으므로 따로 안내한다.
export const FREE_TIER_ONLY_PAID_KEY_MESSAGE = '무료 모드로 설정되어 있는데 무료 API 키가 없습니다. 설정에서 「유료」 모드를 선택하거나 무료 API 키를 입력해주세요.';

/** 지금 모드에서 쓸 키가 없을 때 보여 줄 오류 문구 */
export function missingApiKeyMessage(apiTier: ApiTier, paidKey: string): string {
  return apiTier !== 'paid' && paidKey.trim() ? FREE_TIER_ONLY_PAID_KEY_MESSAGE : API_KEY_MISSING_MESSAGE;
}
