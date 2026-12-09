import { FinishReason, type GenerateContentResponse } from '@google/genai';

const SAFETY_FINISH_REASONS = new Set<FinishReason>([
  FinishReason.SAFETY,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
  FinishReason.IMAGE_PROHIBITED_CONTENT,
]);

// 모델마다 결과가 달라질 수 있는 출력 실패(출력 한도·빈 응답·비정상 종료).
// 모델 체인은 retryWithNextModel 플래그를 보고 다음 후보로 넘어가 결과를 끝까지 만든다.
export class ModelOutputError extends Error {
  readonly retryWithNextModel = true;
  constructor(message: string, readonly outputLimit = false) {
    super(message);
  }
}

export function isOutputLimitError(error: unknown): boolean {
  return (error as { outputLimit?: boolean })?.outputLimit === true;
}

export function assertGenerationResponseAccepted(response: GenerateContentResponse): void {
  if (response.promptFeedback?.blockReason) {
    throw new Error('요청 내용이 안전 정책에 따라 차단되었습니다. 개인정보나 민감한 표현을 줄여 다시 시도해주세요.');
  }

  const finishReason = response.candidates?.[0]?.finishReason;
  if (!finishReason || finishReason === FinishReason.STOP || finishReason === FinishReason.FINISH_REASON_UNSPECIFIED) return;
  if (finishReason === FinishReason.MAX_TOKENS) {
    throw new ModelOutputError('AI 응답이 출력 한도에 도달해 완료되지 않았습니다. 입력 내용을 줄이거나 결과 길이를 낮춰 다시 시도해주세요.', true);
  }
  if (SAFETY_FINISH_REASONS.has(finishReason)) {
    throw new Error('AI 응답이 안전 정책에 따라 중단되었습니다. 개인정보나 민감한 표현을 줄여 다시 시도해주세요.');
  }
  throw new ModelOutputError('AI 응답이 완료되지 않았습니다. 입력 내용을 확인하고 다시 시도해주세요.');
}

export function validateGeneratedResponse(response: GenerateContentResponse, text: string): string {
  assertGenerationResponseAccepted(response);
  if (!text.trim()) {
    throw new ModelOutputError('AI가 빈 응답을 반환했습니다. 입력 내용을 확인하고 다시 시도해주세요.');
  }
  return text;
}

// JSON 응답 모드 결과가 실제로 해석 가능한지 확인한다. 코드펜스나 앞뒤 설명 문장이
// 섞여 와도 렌더러의 해석기(aiJson.ts)처럼 첫 괄호부터 마지막 괄호까지를 읽는다.
export function isParseableJsonText(text: string): boolean {
  const trimmed = String(text ?? '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1]?.trim();
  const source = fenced ?? trimmed;
  const candidates = [source];
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const start = source.indexOf(open);
    const end = source.lastIndexOf(close);
    if (start >= 0 && end > start) candidates.push(source.slice(start, end + 1));
  }
  return candidates.some(candidate => {
    try {
      const parsed: unknown = JSON.parse(candidate);
      return parsed !== null && typeof parsed === 'object';
    } catch {
      return false;
    }
  });
}
