// 일반 텍스트 생성 모델 정책은 아래 공식 모델·가격·사용 중단 문서를 사람이 함께
// 확인한 뒤 갱신한다. API 목록에 보인다는 사실만으로 무료 제공이나 정식 지원을
// 추측하지 않는다. 새 모델은 이 정책을 앱 업데이트로 갱신하기 전까지 자동 선택하지 않는다.
// https://ai.google.dev/gemini-api/docs/models
// https://ai.google.dev/gemini-api/docs/pricing
// https://ai.google.dev/gemini-api/docs/deprecations
export const MODEL_POLICY_UPDATED_AT = '2026-09-06';
export const MODEL_POLICY_SOURCE = 'Google Gemini 모델·가격·사용 중단 공식 문서';

export type ApiTier = 'free' | 'paid';

export interface VerifiedModelPolicy {
  name: string;
  // 동일 요금제에서 최신 모델부터 정렬하기 위한 공식 출시 순서다.
  releaseOrder: number;
  free: boolean;
  paid: boolean;
  stable: boolean;
  generative: boolean;
  // 유료 모드의 기존 품질 우선순위. 무료 자격 판정에는 사용하지 않는다.
  paidPriority?: number;
  // 무료 모드에서 짧은 글은 먼저 쓰고, 긴 결과물은 한도 대비 안전판으로 두는 검증된 경량 모델.
  liteSafety?: boolean;
}

// 2026-09-06 공식 문서에서 정식·지원 중·일반 텍스트 생성·요금제 제공 여부를 확인한 목록.
// 숫자는 모델명 추측용이 아니라 이 검증 목록 안에서만 사용하는 출시 순서다.
export const VERIFIED_GENERAL_MODELS: readonly VerifiedModelPolicy[] = [
  { name: 'gemini-3.8-flash', releaseOrder: 380, free: true, paid: true, stable: true, generative: true, paidPriority: 1 },
  { name: 'gemini-3.7-flash', releaseOrder: 370, free: true, paid: true, stable: true, generative: true, paidPriority: 1 },
  { name: 'gemini-3.6-flash', releaseOrder: 360, free: true, paid: true, stable: true, generative: true, paidPriority: 1 },
  { name: 'gemini-3.5-flash', releaseOrder: 350, free: true, paid: true, stable: true, generative: true, paidPriority: 1 },
  { name: 'gemini-3.5-flash-lite', releaseOrder: 349, free: true, paid: true, stable: true, generative: true, paidPriority: 2, liteSafety: true },
  { name: 'gemini-3.1-flash-lite', releaseOrder: 310, free: true, paid: true, stable: true, generative: true, paidPriority: 2, liteSafety: true },
];

const MAX_CHAIN_LENGTH = 3;

// ─── 무료 모드 새 모델 자동 탐색 ───────────────────────────────────────────
// Google이 새 모델을 내놓아도 앱 업데이트 없이 무료 키로 바로 써 보게 한다.
// - 무료 키는 결제가 연결되지 않은 프로젝트라 새 모델을 시도해도 요금이 나가지 않는다.
//   무료가 아니면 429(limit: 0)·403 같은 오류가 오고, 그 모델은 하루 동안 빼고 다음 후보로 넘어간다.
// - 유료 모드는 모르는 모델을 자동으로 쓰면 과금될 수 있으므로 검증 목록만 쓴다.
// - 이름이 "gemini-<버전>-<계열>"인 정식판만 받는다. 미리보기·실험판·음성·이미지·임베딩 모델은 뺀다.
const AUTO_MODEL_NAME = /^gemini-(\d+)(?:\.(\d+))?-([a-z]+(?:-[a-z]+)?)$/;
const NON_GENERAL_TOKENS = /(preview|exp|experimental|tts|image|live|audio|embedding|native|thinking|computer|robotics|latest|customtools|search|nano)/;

// "gemini-3.8-flash" → 380, "gemini-4-hydrogen" → 400. 정식판 일반 모델 이름이 아니면 null.
export function modelVersionOrder(name: string): number | null {
  const bare = name.replace(/^models\//, '');
  const m = bare.match(AUTO_MODEL_NAME);
  if (!m || NON_GENERAL_TOKENS.test(m[3])) return null;
  return Number(m[1]) * 100 + Number(m[2] ?? 0) * 10;
}

const isLiteName = (name: string) => /-lite$/.test(name);

// ─── 기능별 모델 선택 ──────────────────────────────────────────────────────
// fast: 짧은 글(생기부 문구·일지·질문 답변)은 응답이 빠른 Lite를 먼저 쓴다.
// quality: 긴 문서·슬라이드·퀴즈·점검처럼 분량이 많거나 형식이 정해진 결과물은 Flash를 먼저 쓴다.
export type ModelPreference = 'fast' | 'quality';

// 짧은 글로 보는 출력 상한. 학생기록·QA·업무기록 호출이 이 값(8192) 이하로 상한을 건다.
export const FAST_OUTPUT_TOKEN_LIMIT = 8192;

// 호출 옵션만 보고 기능 종류를 판단한다. 출력 상한이 짧고, JSON 형식·웹 검색이 아닐 때만 fast.
export function modelPreferenceFor(options?: {
  maxOutputTokens?: number;
  responseJson?: boolean;
  useSearchGrounding?: boolean;
}): ModelPreference {
  if (!options || options.responseJson || options.useSearchGrounding) return 'quality';
  return options.maxOutputTokens !== undefined && options.maxOutputTokens <= FAST_OUTPUT_TOKEN_LIMIT ? 'fast' : 'quality';
}

// 검증 목록에 없지만, 같은 계열(flash 또는 flash-lite)의 검증된 최신 모델보다 나중에 나온 정식 모델.
// 이름을 모르는 새 계열(argon·carbon 등)은 유료 전용일 수 있고, 헛시도만큼 응답이 늦어지므로 넣지 않는다.
export function discoverNewFamilyModels(
  family: 'flash' | 'flash-lite',
  availableNames: string[],
  policy: readonly VerifiedModelPolicy[] = VERIFIED_GENERAL_MODELS,
): string[] {
  const inFamily = (name: string) => name.replace(/^models\//, '').match(AUTO_MODEL_NAME)?.[3] === family;
  const known = new Set(policy.map(model => model.name));
  const newest = Math.max(0, ...policy.filter(model => model.free && model.stable && inFamily(model.name)).map(model => model.releaseOrder));
  return [...new Set(availableNames.map(name => name.replace(/^models\//, '')))]
    .filter(name => !known.has(name) && inFamily(name))
    .map(name => ({ name, order: modelVersionOrder(name) }))
    .filter((item): item is { name: string; order: number } => item.order !== null && item.order > newest)
    .sort((a, b) => b.order - a.order)
    .map(item => item.name);
}

// 자동 탐색으로 시도해 볼 새 모델 수의 상한. 시도가 실패할 때마다 응답이 늦어지므로 적게 둔다.
const MAX_AUTO_CANDIDATES = 2;

// 같은 묶음 안의 순서는 유지하고, fast면 Lite를, quality면 Lite가 아닌 모델을 앞으로 옮긴다.
export function orderByPreference(models: readonly string[], preference: ModelPreference): string[] {
  const lites = models.filter(isLiteName);
  const others = models.filter(name => !isLiteName(name));
  return preference === 'fast' ? [...lites, ...others] : [...others, ...lites];
}

// 무료 모드 후보 순서
// - fast:    새 Lite(시험) → 검증된 Lite 2개(최신순) → 최신 Flash
// - quality: 새 Flash(시험) → 검증된 Flash 2개(최신순) → 최신 Lite(한도 대비 안전판)
// 새 모델이 무료가 아니면 첫 실패 때 하루 동안 빠지므로, 다음 요청부터는 검증된 모델로 바로 간다.
export function selectFreeModels(
  availableNames: string[],
  policy: readonly VerifiedModelPolicy[] = VERIFIED_GENERAL_MODELS,
  includeAuto = true,
  preference: ModelPreference = 'quality',
): { chain: string[]; autoDiscovered: string[] } {
  const normalized = new Set(availableNames.map(name => name.replace(/^models\//, '')));
  const verified = policy
    .filter(model => normalized.has(model.name) && model.stable && model.generative && model.free)
    .map(model => ({ name: model.name, order: model.releaseOrder }));
  const lites = verified.filter(item => isLiteName(item.name)).sort((a, b) => b.order - a.order);
  const others = verified.filter(item => !isLiteName(item.name)).sort((a, b) => b.order - a.order);
  const [first, second] = preference === 'fast' ? [lites, others] : [others, lites];

  // 먼저 쓸 계열 두 개, 그다음 다른 계열의 최신 하나. 남는 자리는 다음 순서로 채운다.
  const verifiedChain = [...first.slice(0, MAX_CHAIN_LENGTH - 1), ...second.slice(0, 1)].map(item => item.name);
  for (const item of [...first, ...second]) {
    if (verifiedChain.length >= MAX_CHAIN_LENGTH) break;
    if (!verifiedChain.includes(item.name)) verifiedChain.push(item.name);
  }

  const auto = includeAuto
    ? discoverNewFamilyModels(preference === 'fast' ? 'flash-lite' : 'flash', availableNames, policy).slice(0, MAX_AUTO_CANDIDATES)
    : [];
  return { chain: [...auto, ...verifiedChain], autoDiscovered: auto };
}

// 무료 등급에서 아예 제공하지 않는 모델의 한도 오류("limit: 0").
// 분당·일일 한도 초과와 달리 기다려도 풀리지 않는다.
export function isZeroQuotaError(error: unknown): boolean {
  return /limit:\s*0(?![\d.])|free[_ ]tier[^.]*not (?:available|supported)/i.test(errorText(error));
}

export function buildModelChain(preference: readonly string[], availableNames: string[] | null): string[] {
  if (!availableNames?.length) return [];
  const normalized = new Set(availableNames.map(name => name.replace(/^models\//, '')));
  return preference.filter(model => normalized.has(model)).slice(0, MAX_CHAIN_LENGTH);
}

// 검증 목록 안에서만 고른다. 무료 모드는 selectFreeModels의 quality 순서(최신 Flash 우선, Lite는 안전판)다.
export function selectVerifiedModels(
  tier: ApiTier,
  availableNames: string[],
  policy: readonly VerifiedModelPolicy[] = VERIFIED_GENERAL_MODELS,
): string[] {
  if (tier === 'free') return selectFreeModels(availableNames, policy, false).chain;
  const normalized = new Set(availableNames.map(name => name.replace(/^models\//, '')));
  const eligible = policy
    .filter(model =>
      normalized.has(model.name) &&
      model.stable &&
      model.generative &&
      model.paid,
    )
    .sort((a, b) =>
      (a.paidPriority ?? Number.MAX_SAFE_INTEGER) - (b.paidPriority ?? Number.MAX_SAFE_INTEGER) || b.releaseOrder - a.releaseOrder,
    );
  return eligible.slice(0, MAX_CHAIN_LENGTH).map(model => model.name);
}

interface LastVerifiedEntry {
  models: string[];
  verifiedAt: number;
}

export class LastVerifiedModelCache {
  private readonly entries = new Map<string, LastVerifiedEntry>();

  constructor(private readonly ttlMs: number) {}

  private entryKey(keyId: string, tier: ApiTier): string {
    return `${keyId}:${tier}`;
  }

  set(keyId: string, tier: ApiTier, models: string[], verifiedAt = Date.now()): void {
    this.entries.set(this.entryKey(keyId, tier), { models: [...models], verifiedAt });
  }

  get(keyId: string, tier: ApiTier, now = Date.now(), allowed?: ReadonlySet<string>): string[] | null {
    const key = this.entryKey(keyId, tier);
    const entry = this.entries.get(key);
    if (!entry || now - entry.verifiedAt > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    if (allowed && entry.models.some(model => !allowed.has(model))) {
      this.entries.delete(key);
      return null;
    }
    return [...entry.models];
  }

  clearKey(keyId: string): void {
    this.entries.delete(this.entryKey(keyId, 'free'));
    this.entries.delete(this.entryKey(keyId, 'paid'));
  }

  clear(): void {
    this.entries.clear();
  }
}

function errorText(error: unknown): string {
  const msg = (error as { message?: string })?.message || '';
  const str = String(error ?? '');
  return `${msg} ${str}`;
}

// 429 응답에 Google이 포함하는 재시도 대기 시간(RetryInfo retryDelay)을 ms로 파싱한다.
// 예: '"retryDelay":"22s"', 'Please retry in 22.53s'. 없으면 null.
export function getRetryDelayMs(error: unknown): number | null {
  const text = errorText(error);
  const match =
    text.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ||
    text.match(/retry in (\d+(?:\.\d+)?)\s*s/i);
  if (!match) return null;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1000);
}

// 일일 한도(PerDay) 초과인지 판별 — 이 경우 같은 모델 재시도는 의미가 없다.
// 예: quotaId "GenerateRequestsPerDayPerProjectPerModel-FreeTier"
export function isDailyQuotaError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return /perday|per day|daily limit|requests per day/.test(text);
}

// 일반 생성 쿼터 오류와 "이 모델/등급에서는 검색 그라운딩을 쓸 수 없음" 오류를
// 구분한다. 검색 전용 호출에서 이 오류가 나면 모델 자체를 차단하지 않고 다음
// 후보로 넘어가야, 이어지는 일반 문서 생성에서 최신 모델을 그대로 쓸 수 있다.
export function isSearchGroundingUnavailableError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  const mentionsSearchTool = /google search|search grounding|grounding with google|grounded generation|google_search/.test(text);
  const mentionsUnavailable = /not supported|unsupported|not available|unavailable|free tier|permission|not enabled|invalid argument/.test(text);
  return mentionsSearchTool && mentionsUnavailable;
}

// ─── 결과물이 반드시 나오도록 하는 비상 후보 ─────────────────────────────────
// 검증 목록의 모델이 목록에서 사라졌거나 모델 목록 조회 자체가 실패해도 생성을 멈추지 않는다.
// - 무료: 이 키의 목록에 있는 정식 일반 모델을 기능에 맞는 계열 먼저, 최신순으로 시도한다(무료 키는 과금되지 않는다).
// - 유료: 과금 위험이 없는 검증 목록만, 목록 확인 없이 그대로 시도한다.
export function selectEmergencyModels(
  tier: ApiTier,
  availableNames: string[] | null,
  policy: readonly VerifiedModelPolicy[] = VERIFIED_GENERAL_MODELS,
  preference: ModelPreference = 'quality',
): string[] {
  const verifiedNames = policy
    .filter(model => model.stable && model.generative && (tier === 'free' ? model.free : model.paid))
    .map(model => model.name);
  const blind = tier === 'free'
    ? selectFreeModels(verifiedNames, policy, false, preference).chain
    : selectVerifiedModels('paid', verifiedNames, policy);
  if (tier !== 'free' || !availableNames) return blind;
  const listed = [...new Set(availableNames.map(name => name.replace(/^models\//, '')))]
    .map(name => ({ name, order: modelVersionOrder(name) }))
    .filter((item): item is { name: string; order: number } => item.order !== null)
    .sort((a, b) => b.order - a.order)
    .map(item => item.name);
  return [...new Set([...orderByPreference(listed, preference).slice(0, MAX_CHAIN_LENGTH), ...blind])];
}
