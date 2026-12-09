// AI 결과의 형식(JSON 구조·문항 수 등)이 맞지 않을 때, 그 결과를 낸 모델을 빼고 다시 만든다.
// API 오류(한도·네트워크 등)는 메인 프로세스의 모델 체인이 이미 처리했으므로 그대로 전파하고,
// 여기서는 응답은 왔지만 앱이 쓸 수 없는 형식이었던 경우만 다룬다.

export interface GeneratedText {
  text: string;
  model: string;
}

// 첫 시도 포함 최대 3번. 후보 모델이 다 빠지면 메인이 다시 처음 후보부터 시도한다.
export const FORMAT_RETRY_COUNT = 2;

export async function generateParsed<R>(
  generate: (excludeModels: string[]) => Promise<GeneratedText>,
  parse: (text: string) => R,
  retries = FORMAT_RETRY_COUNT,
): Promise<{ value: R; model: string }> {
  const excludeModels: string[] = [];
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const { text, model } = await generate([...excludeModels]);
    try {
      return { value: parse(text), model };
    } catch (error) {
      lastError = error;
      if (model && !excludeModels.includes(model)) excludeModels.push(model);
    }
  }
  throw lastError;
}
