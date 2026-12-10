import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import { extractGroundingInfo, mergeGroundingInfo, type GroundingInfo } from './groundingSources';
import {
  MODEL_POLICY_SOURCE,
  MODEL_POLICY_UPDATED_AT,
  VERIFIED_GENERAL_MODELS,
  LastVerifiedModelCache,
  selectVerifiedModels,
  selectFreeModels,
  selectEmergencyModels,
  modelPreferenceFor,
  orderByPreference,
  modelVersionOrder,
  isZeroQuotaError,
  type ApiTier,
  type ModelPreference,
  getRetryDelayMs,
  isDailyQuotaError,
  isSearchGroundingUnavailableError,
} from './modelChain';
import { RetryableStreamError, isDegenerateStream, isRetryableStreamError } from './streamGuard';
import { RequestPacer } from './requestPacer';
import { ModelOutputError, assertGenerationResponseAccepted, isOutputLimitError, isParseableJsonText, validateGeneratedResponse } from './generationResponseValidation';

export type { ApiTier } from './modelChain';

// 권한 거부/모델 미지원으로 차단된 모델 → 차단 해제 시각(unix ms)
// 1시간 후 자동 해제 → 상위 모델을 주기적으로 재시도하여 계정 상황 변화에 대응
const permanentlyBlockedModels = new Map<string, number>();
const PERMANENT_BLOCK_MS = 60 * 60 * 1000; // 1시간

// 쿼터 초과로 임시 차단된 모델 → 차단 해제 시각(unix ms)
const quotaBlockedModels = new Map<string, number>();

// 무료 등급에서 제공하지 않는 것으로 확인된 모델(limit: 0, 자동 탐색 모델의 접근 거부)은 하루 동안 뺀다.
// 하루가 지나면 다시 시도해, Google이 나중에 무료로 열어 준 모델도 놓치지 않는다.
const NOT_FREE_BLOCK_MS = 24 * 60 * 60 * 1000;

// 무료로 쓸 수 없다고 확인된 모델 → 차단 해제 시각. 웹판은 새로고침해도 다시 헛시도하지 않도록
// 브라우저 저장소에 남긴다(모델 이름과 시각만 저장한다). 데스크톱은 앱이 켜져 있는 동안 유지된다.
const NOT_FREE_STORAGE_KEY = 'edunote.notFreeModels';
const notFreeModels = new Map<string, number>(loadNotFreeModels());

function browserStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function loadNotFreeModels(): Array<[string, number]> {
  try {
    const raw = browserStorage()?.getItem(NOT_FREE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return [];
    const now = Date.now();
    return Object.entries(parsed as Record<string, unknown>)
      .filter((entry): entry is [string, number] =>
        /^gemini-[a-z0-9.-]{1,60}$/.test(entry[0]) && typeof entry[1] === 'number' && entry[1] > now && entry[1] <= now + NOT_FREE_BLOCK_MS);
  } catch {
    return [];
  }
}

function saveNotFreeModels(): void {
  try {
    const storage = browserStorage();
    if (!storage) return;
    if (notFreeModels.size === 0) storage.removeItem(NOT_FREE_STORAGE_KEY);
    else storage.setItem(NOT_FREE_STORAGE_KEY, JSON.stringify(Object.fromEntries(notFreeModels)));
  } catch {
    // 저장소를 쓸 수 없어도 생성에는 영향이 없다.
  }
}

function blockNotFree(model: string): void {
  notFreeModels.set(model, Date.now() + NOT_FREE_BLOCK_MS);
  saveNotFreeModels();
}

function isNotFree(model: string): boolean {
  const until = notFreeModels.get(model);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  notFreeModels.delete(model);
  saveNotFreeModels();
  return false;
}

// 쿼터 초과 시 재시도 대기 시간 (60초)
const QUOTA_COOLDOWN_MS = 60_000;

// 일일 한도 소진 모델의 차단 시간 (10분) — 매분 재시도해도 의미가 없으므로 길게 둔다
const DAILY_QUOTA_COOLDOWN_MS = 10 * 60_000;

// 분당 제한일 때 같은 모델로 재시도하기 위해 기다려줄 수 있는 최대 시간
const SAME_MODEL_RETRY_MAX_WAIT_MS = 15_000;

// AI 호출 최대 대기 시간 (90초) — 응답이 멈춰도 무한정 기다리지 않도록
const REQUEST_TIMEOUT_MS = 90_000;

// 스트리밍 중 다음 청크를 기다리는 최대 시간 — 중간에 멈추면 다음 모델로 폴백
const STREAM_CHUNK_TIMEOUT_MS = 45_000;

// 순간적인 네트워크 끊김 뒤 같은 모델로 다시 시도하기까지의 대기 시간
const NETWORK_RETRY_WAIT_MS = 2_000;

// 모든 후보가 분당 제한에 걸렸을 때 마지막으로 한 번 더 돌리기 전 대기 시간 범위
const LAST_ROUND_MIN_WAIT_MS = 10_000;
const LAST_ROUND_MAX_WAIT_MS = 60_000;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// 무료 등급 분당 15회 제한 대응 — 호출 간 최소 4초 간격 (일괄 생성 시 429 연쇄 방지)
const freeTierPacer = new RequestPacer(4_000);

// 응답 시간 초과 — 모델이 느린 것일 수 있으므로 모델 체인은 다음 후보로 넘어간다.
class RequestTimeoutError extends Error {
  readonly retryWithNextModel = true;
}

// Promise에 타임아웃을 거는 헬퍼 — 네트워크 hang으로 인한 무한 대기 방지
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new RequestTimeoutError('요청 시간이 초과되었습니다. 네트워크 상태를 확인하고 다시 시도해주세요.')),
      ms,
    );
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

// 조회한 모델 목록을 다시 확인하기까지의 유효 기간.
// 앱을 오래 켜둔 채로 써도 키에서 실제 제공되는 모델 상태를 주기적으로 다시 확인한다.
const MODEL_LIST_TTL_MS = 6 * 60 * 60 * 1000; // 6시간
const LAST_VERIFIED_MODEL_TTL_MS = 24 * 60 * 60 * 1000;

interface AvailableModelsEntry {
  names: string[];
  fetchedAt: number;
}

interface ModelDiscovery {
  names: string[] | null;
  checkedAt: number;
  error?: unknown;
}

interface ModelSelection {
  chain: string[];
  available: string[];
  listFailed: boolean;
  verificationStatus: 'verified' | 'latest-unconfirmed';
  checkedAt: number;
  selectionReason: string;
  // 검증 목록에는 없지만 이 키에서 새로 찾아 후보에 넣은 무료 모델
  autoDiscovered: string[];
}

const availableModelsCache = new Map<string, AvailableModelsEntry>();
const lastVerifiedModels = new LastVerifiedModelCache(LAST_VERIFIED_MODEL_TTL_MS);
const lastUsedModels = new Map<string, string>();

// 모델 캐시를 키별로 나누기 위한 식별자. 메모리 안 캐시 키로만 쓰므로 암호학적 해시가 필요 없고,
// 데스크톱(Node)과 웹(브라우저) 양쪽에서 동기로 돌아가도록 순수 JS FNV-1a(두 갈래 32비트)로 만든다.
function modelKeyId(apiKey: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ apiKey.length;
  for (let i = 0; i < apiKey.length; i++) {
    const c = apiKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}:${apiKey.length}`;
}

function tierKey(keyId: string, apiTier: ApiTier): string {
  return `${keyId}:${apiTier}`;
}

async function discoverAvailableModelNames(
  ai: GoogleGenAI,
  apiKey: string,
  forceRefresh = false,
): Promise<ModelDiscovery> {
  const keyId = modelKeyId(apiKey);
  if (forceRefresh) availableModelsCache.delete(keyId);
  const cached = availableModelsCache.get(keyId);
  if (cached && Date.now() - cached.fetchedAt < MODEL_LIST_TTL_MS) {
    return { names: [...cached.names], checkedAt: cached.fetchedAt };
  }

  const checkedAt = Date.now();
  try {
    const names = await withTimeout((async () => {
      const collected: string[] = [];
      const pager = await ai.models.list({ config: { pageSize: 200 } });
      for await (const model of pager) {
        if (!model.name) continue;
        if (model.supportedActions && !model.supportedActions.includes('generateContent')) continue;
        collected.push(model.name);
      }
      return collected;
    })(), 10_000);
    availableModelsCache.set(keyId, { names: [...names], fetchedAt: checkedAt });
    return { names, checkedAt };
  } catch (error: unknown) {
    console.warn('[GeminiService] 모델 목록 조회 실패:', (error as any)?.message ?? error);
    return { names: null, checkedAt, error };
  }
}

async function resolveModelSelection(
  ai: GoogleGenAI,
  apiKey: string,
  apiTier: ApiTier,
  forceRefresh = false,
  preference: ModelPreference = 'quality',
): Promise<ModelSelection> {
  const discovery = await discoverAvailableModelNames(ai, apiKey, forceRefresh);
  const keyId = modelKeyId(apiKey);
  if (discovery.names !== null) {
    const freeSelection = apiTier === 'free' ? selectFreeModels(discovery.names, undefined, true, preference) : null;
    let chain = freeSelection ? freeSelection.chain : selectVerifiedModels(apiTier, discovery.names);
    let autoDiscovered = freeSelection?.autoDiscovered ?? [];
    if (chain.length === 0) {
      // 검증된 모델이 목록에 없어도 멈추지 않는다 — 비상 후보로 결과물을 끝까지 만든다.
      chain = selectEmergencyModels(apiTier, discovery.names, undefined, preference);
      const verifiedNames = new Set(VERIFIED_GENERAL_MODELS.map(model => model.name));
      autoDiscovered = chain.filter(model => !verifiedNames.has(model));
      return {
        chain,
        available: discovery.names.map(name => name.replace(/^models\//, '')).filter(name => name.startsWith('gemini-')).sort(),
        listFailed: false,
        verificationStatus: 'latest-unconfirmed',
        checkedAt: discovery.checkedAt,
        selectionReason: '이 키의 목록에서 앱이 검증한 모델을 찾지 못해, 쓸 수 있는 정식 모델을 Lite 먼저 최신순으로 시도합니다.',
        autoDiscovered,
      };
    }
    // 목록 조회 실패 대비 기록은 기능과 무관하게 같은 후보 묶음이므로 quality 순서로 남긴다.
    if (preference === 'quality' || apiTier === 'paid') lastVerifiedModels.set(keyId, apiTier, chain, discovery.checkedAt);
    return {
      chain,
      available: discovery.names.map(name => name.replace(/^models\//, '')).filter(name => name.startsWith('gemini-')).sort(),
      listFailed: false,
      verificationStatus: 'verified',
      checkedAt: discovery.checkedAt,
      selectionReason: apiTier === 'free'
        ? `${preference === 'fast'
          ? '짧은 글이라 응답이 빠른 최신 무료 Lite 모델을 먼저 쓰고, 한도를 넘으면 다음 Lite와 최신 Flash로 넘어갑니다.'
          : '긴 문서·형식이 정해진 결과물이라 가장 새 무료 Flash 모델을 먼저 쓰고, 한도를 넘으면 다음 Flash와 최신 Lite로 넘어갑니다.'}${autoDiscovered.length ? ` ${autoDiscovered.join(', ')}은(는) 앱 검증 목록에 없던 새 모델이라 직접 시도해 보고, 무료로 쓸 수 없으면 하루 동안 빼 둡니다.` : ''}`
        : '공식 정책에서 유료 제공·정식 지원·생성 가능 여부를 확인한 뒤, 기존 Pro → Flash → Lite 우선순위와 계열별 최신 순서로 선택했습니다.',
      autoDiscovered,
    };
  }

  const allowed = new Set(
    VERIFIED_GENERAL_MODELS
      .filter(model => model.stable && model.generative && (apiTier === 'free' ? model.free : model.paid))
      .map(model => model.name),
  );
  // 무료 모드는 자동 탐색한 새 모델도 마지막 후보에 들어 있을 수 있으므로 이름 규칙으로 함께 허용한다.
  const cached = lastVerifiedModels.get(keyId, apiTier, discovery.checkedAt);
  const cachedChain = cached?.every(model => allowed.has(model) || (apiTier === 'free' && modelVersionOrder(model) !== null))
    ? cached
    : null;
  // 목록 조회가 실패해도 생성은 멈추지 않는다. 최근 확인한 후보가 없으면 검증 목록을 그대로 시도한다.
  const chain = cachedChain?.length
    ? (apiTier === 'free' ? orderByPreference(cachedChain, preference) : cachedChain)
    : selectEmergencyModels(apiTier, null, undefined, preference);
  return {
    chain,
    available: [],
    listFailed: true,
    verificationStatus: 'latest-unconfirmed',
    checkedAt: discovery.checkedAt,
    selectionReason: cachedChain?.length
      ? '이번 모델 목록 확인에 실패해, 24시간 안에 같은 키와 요금제로 확인한 후보만 사용합니다. 최신 여부는 확인되지 않았습니다.'
      : '모델 목록을 확인하지 못해, 앱이 검증한 모델을 최신순으로 바로 시도합니다.',
    autoDiscovered: chain.filter(model => !allowed.has(model)),
  };
}

// 설정 화면의 모델 진단 — 이 키로 실제 쓸 수 있는 모델과, 지금 우선순위가
// 어떻게 정해졌는지를 그대로 보여준다. "왜 최신 모델이 안 쓰이지?"를 추측이 아니라
// 실제 목록으로 확인할 수 있게 하는 것이 목적이다.
export interface ModelDiagnostics {
  apiTier: ApiTier;
  // 실제로 시도하는 순서 (무료 모드는 자동 탐색한 새 모델이 앞에 붙을 수 있다).
  // 무료 모드에서는 긴 문서·형식이 정해진 결과물에 쓰는 순서다.
  chain: string[];
  // 무료 모드에서 짧은 글(생기부 문구·일지·질문 답변)에 쓰는 순서. 유료 모드는 chain과 같다.
  fastChain: string[];
  // 이 키로 조회된 gemini 모델 전체
  available: string[];
  // 이번 모델 목록 조회가 실패해 마지막 검증 후보를 쓰는 경우
  listFailed: boolean;
  // 쿼터·접근 오류로 지금 일시 제외된 모델
  blocked: string[];
  selectedModel: string;
  actualModel?: string;
  verificationStatus: 'verified' | 'latest-unconfirmed';
  checkedAt: string;
  policyUpdatedAt: string;
  policySource: string;
  selectionReason: string;
  autoDiscovered: string[];
}

export async function getModelDiagnostics(
  apiKey: string,
  apiTier: ApiTier,
  forceRefresh = false,
): Promise<ModelDiagnostics> {
  const ai = new GoogleGenAI({ apiKey });
  const selection = await resolveModelSelection(ai, apiKey, apiTier, forceRefresh);
  const fastSelection = apiTier === 'free' ? await resolveModelSelection(ai, apiKey, apiTier, false, 'fast') : selection;
  const blocked = [...new Set([...notFreeModels.keys(), ...permanentlyBlockedModels.keys(), ...quotaBlockedModels.keys()])].filter(isBlocked);
  const selectedModel = selection.chain.find(model => !blocked.includes(model)) ?? '';
  return {
    apiTier,
    chain: selection.chain,
    fastChain: fastSelection.chain,
    available: selection.available,
    listFailed: selection.listFailed,
    blocked,
    selectedModel,
    actualModel: lastUsedModels.get(tierKey(modelKeyId(apiKey), apiTier)),
    verificationStatus: selection.verificationStatus,
    checkedAt: new Date(selection.checkedAt).toISOString(),
    policyUpdatedAt: MODEL_POLICY_UPDATED_AT,
    policySource: MODEL_POLICY_SOURCE,
    selectionReason: selection.selectionReason,
    autoDiscovered: [...new Set([...selection.autoDiscovered, ...fastSelection.autoDiscovered])],
  };
}

// API 키 변경 시 모든 차단 상태를 초기화 (외부에서 호출)
export function resetModelCache(): void {
  permanentlyBlockedModels.clear();
  quotaBlockedModels.clear();
  notFreeModels.clear();
  saveNotFreeModels();
  availableModelsCache.clear();
  lastVerifiedModels.clear();
  lastUsedModels.clear();
}

// 특정 모델이 현재 차단 상태인지 확인 (만료 시 자동 해제)
function isBlocked(model: string): boolean {
  if (isNotFree(model)) return true;
  // 쿼터 임시 차단 (60초)
  const quotaUntil = quotaBlockedModels.get(model);
  if (quotaUntil !== undefined) {
    if (quotaUntil > Date.now()) return true;
    quotaBlockedModels.delete(model);
  }
  // 권한/모델 차단 (1시간 후 자동 해제 → 상위 모델 재시도)
  const permUntil = permanentlyBlockedModels.get(model);
  if (permUntil !== undefined) {
    if (permUntil > Date.now()) return true;
    permanentlyBlockedModels.delete(model);
  }
  return false;
}

// 쿼터 초과 에러인지 판단 (429, 503, RESOURCE_EXHAUSTED 등)
const isQuotaError = (error: unknown): boolean => {
  const msg = (error as any)?.message?.toLowerCase() || '';
  const str = (error as any)?.toString()?.toLowerCase() || '';
  const status = (error as any)?.status || (error as any)?.error?.code || (error as any)?.response?.status;
  const code = (error as any)?.error?.status;

  if (status === 429 || status === 503) return true;
  if (code === 'RESOURCE_EXHAUSTED' || code === 'UNAVAILABLE') return true;
  return msg.includes('429') || msg.includes('503') || msg.includes('quota') ||
    msg.includes('resource exhausted') || msg.includes('rate limit') ||
    msg.includes('exceeded') || msg.includes('overloaded') ||
    str.includes('quota') || str.includes('exceeded');
};

// 권한/모델 문제로 재시도 무의미한 에러인지 판단 (400/403/404)
// → 영구 차단 대상
const isPermanentBlockError = (error: unknown): boolean => {
  const errStatus = ((error as any)?.error?.status || '').toLowerCase();
  const httpStatus = (error as any)?.status ?? (error as any)?.error?.code ?? 0;
  return httpStatus === 400 || httpStatus === 403 || httpStatus === 404 ||
    errStatus === 'invalid_argument' || errStatus === 'not_found' || errStatus === 'permission_denied';
};

// Google 서버 내부 오류(500·502·504) — 다른 모델로는 성공할 수 있다.
const isServerError = (error: unknown): boolean => {
  const httpStatus = (error as any)?.status ?? (error as any)?.error?.code ?? 0;
  const errStatus = String((error as any)?.error?.status || '').toUpperCase();
  const msg = String((error as any)?.message || '').toLowerCase();
  return httpStatus === 500 || httpStatus === 502 || httpStatus === 504 ||
    errStatus === 'INTERNAL' || errStatus === 'DEADLINE_EXCEEDED' ||
    /\b(500|502|504)\b|internal error|bad gateway|deadline exceeded/.test(msg);
};

// 순간적인 네트워크 끊김 — 같은 모델로 한 번 더 시도할 가치가 있다.
const isTransientNetworkError = (error: unknown): boolean => {
  const msg = `${(error as any)?.message || ''} ${(error as any)?.cause?.code || ''} ${(error as any)?.code || ''}`.toLowerCase();
  return /fetch failed|failed to fetch|network|econnreset|etimedout|socket hang up|eai_again|und_err/.test(msg);
};

export interface GenerateOptions {
  systemInstruction?: string;
  temperature?: number;
  // 출력 토큰 상한 — 폭주 방지용. 2.5 계열 모델은 내부 사고(thinking) 토큰도
  // 이 상한에 포함되므로 필요량보다 넉넉하게 잡아야 빈 응답이 생기지 않는다.
  maxOutputTokens?: number;
  // true면 모델이 순수 JSON만 출력하도록 강제한다 (코드펜스·설명 문장 제거 불필요)
  responseJson?: boolean;
  // true면 구글 검색 결과를 근거로 답하게 한다(그라운딩). 검색 건수만큼 과금되고
  // 모델별로 지원 여부가 달라, 사용자가 명시적으로 켠 경우에만 전달한다.
  useSearchGrounding?: boolean;
  // true면 검색 도구가 빠진 응답을 성공으로 인정하지 않는다. 연수자료의 사전 조사처럼
  // 최신 근거 확인이 필수인 호출에만 사용한다.
  requireSearchGrounding?: boolean;
  // 앞선 시도에서 형식이 맞지 않는 결과를 낸 모델 — 이번에는 다른 모델로 생성한다.
  excludeModels?: string[];
  apiTier?: ApiTier;
}

export interface MultipartPart {
  text?: string;
  inlineData?: { data: string; mimeType: string };
}

export interface ModelFallbackInfo {
  fromModel: string;
  reason: 'quota' | 'stream';
}

// withTools가 false면 검색 도구를, uncapped가 true면 출력 토큰 상한을 뺀 옵션을 돌려준다.
function callOptions(options: GenerateOptions | undefined, withTools: boolean, uncapped = false): GenerateOptions | undefined {
  let next = options;
  if (!withTools && next?.useSearchGrounding) next = { ...next, useSearchGrounding: false };
  if (uncapped && next?.maxOutputTokens !== undefined) {
    const { maxOutputTokens: _dropped, ...rest } = next;
    next = rest;
  }
  return next;
}

// 공통 생성 옵션을 SDK config로 변환
function toGenerateConfig(options?: GenerateOptions): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (options?.systemInstruction) config.systemInstruction = options.systemInstruction;
  if (options?.temperature !== undefined) config.temperature = options.temperature;
  if (options?.maxOutputTokens !== undefined) config.maxOutputTokens = options.maxOutputTokens;
  if (options?.responseJson) config.responseMimeType = 'application/json';
  // 검색 도구와 JSON 강제 출력은 함께 쓸 수 없으므로 JSON 모드가 아닐 때만 붙인다.
  if (options?.useSearchGrounding && !options?.responseJson) {
    config.tools = [{ googleSearch: {} }];
  }
  return config;
}

// 검증된 모델 체인을 따라 생성을 시도한다. 목표는 "빠른 최신 무료 모델로, 그래도 결과물은 반드시".
// - 분당 제한(429 + retryDelay)이면 같은 모델로 1회 재시도 (문체 일관성 유지)
// - 일일 한도·무료 미제공·접근 거부면 해당 모델을 차단하고 다음 모델로 폴백
// - 출력 한도 도달이면 같은 모델을 출력 상한 없이 한 번 더, 그래도 안 되면 다음 모델
// - 빈 응답·비정상 종료·시간 초과·서버 오류(500 등)도 다음 모델로 폴백
// - 순간적인 네트워크 오류는 같은 모델로 한 번 더 시도
// - 모든 후보가 분당 제한에 걸렸으면 잠시 기다렸다가 한 번 더 돌린다
async function generateWithModelChain<T>(
  ai: GoogleGenAI,
  apiKey: string,
  apiTier: ApiTier,
  // withTools가 false면 검색 도구 없이, uncapped가 true면 출력 토큰 상한 없이 호출한다.
  doCall: (model: string, withTools: boolean, uncapped: boolean) => Promise<T>,
  usesTools = false,
  requireTools = false,
  hasTokenCap = false,
  excludeModels: readonly string[] = [],
  preference: ModelPreference = 'quality',
): Promise<{ result: T; model: string; fallbacks: ModelFallbackInfo[] }> {
  const selection = await resolveModelSelection(ai, apiKey, apiTier, false, preference);
  const autoDiscovered = new Set(selection.autoDiscovered);
  let lastError: unknown = null;
  const fallbacks: ModelFallbackInfo[] = [];
  // 분당 제한으로 넘어간 모델과 Google이 알려 준 대기 시간 — 마지막 재도전에 쓴다.
  const minuteLimited: Array<{ model: string; retryMs: number | null }> = [];

  const recordFallback = (fromModel: string, reason: ModelFallbackInfo['reason']) => {
    if (!fallbacks.some(item => item.fromModel === fromModel && item.reason === reason)) {
      fallbacks.push({ fromModel, reason });
    }
  };

  const attempt = async (model: string, withTools: boolean, uncapped: boolean): Promise<T> => {
    if (apiTier === 'free') await freeTierPacer.reserve();
    return doCall(model, withTools, uncapped);
  };

  // 한 모델로 결과를 얻으면 { ok: true }, 다음 모델로 넘어가야 하면 { ok: false }.
  // 모델을 바꿔도 소용없는 오류(안전 정책 차단·오프라인 등)는 그대로 던진다.
  const tryModel = async (model: string, allowSameModelWait: boolean): Promise<{ ok: true; result: T } | { ok: false }> => {
    let withTools = usesTools;
    let uncapped = false;
    let waited = !allowSameModelWait;
    let networkRetried = false;
    for (;;) {
      try {
        return { ok: true, result: await attempt(model, withTools, uncapped) };
      } catch (error: unknown) {
        lastError = error;
        const isAuto = autoDiscovered.has(model);

        // 검색 전용 호출에서는 검색 미지원이 모델 자체의 결함이 아니다. 전역 차단 없이 다음 후보로.
        if (usesTools && requireTools && isSearchGroundingUnavailableError(error)) {
          console.warn(`[${model}] 검색 그라운딩 미지원 → 검색 가능한 다음 모델로 폴백`);
          return { ok: false };
        }

        // 무료 등급에 없는 모델: 기다려도 풀리지 않으므로 하루 동안 빼고 바로 다음 후보로 간다.
        if (apiTier === 'free' && isZeroQuotaError(error)) {
          blockNotFree(model);
          console.warn(`[${model}] 무료 등급 미제공(limit: 0) → 하루 동안 제외`);
          return { ok: false };
        }

        if (isQuotaError(error)) {
          const retryMs = getRetryDelayMs(error);
          const daily = isDailyQuotaError(error);
          // 자동 탐색한 새 모델은 무료 제공 여부가 확인되지 않았으므로 기다리지 않고 검증된 모델로 넘어간다.
          if (!waited && !isAuto && !daily && retryMs !== null && retryMs <= SAME_MODEL_RETRY_MAX_WAIT_MS) {
            waited = true;
            await sleep(retryMs + 500);
            continue;
          }
          quotaBlockedModels.set(model, Date.now() + (daily || isAuto ? DAILY_QUOTA_COOLDOWN_MS : QUOTA_COOLDOWN_MS));
          if (!daily && !isAuto) minuteLimited.push({ model, retryMs });
          recordFallback(model, 'quota');
          console.warn(`[${model}] 쿼터 초과(${daily ? '일일 한도' : '분당 제한'}) → 다음 모델로 폴백`);
          return { ok: false };
        }

        // 출력 한도 도달: 최신 모델은 내부 사고 토큰도 상한에 포함하므로, 상한을 풀고 같은 모델로 한 번 더.
        if (hasTokenCap && !uncapped && isOutputLimitError(error)) {
          uncapped = true;
          console.warn(`[${model}] 출력 한도 도달 → 출력 상한 없이 같은 모델로 재시도`);
          continue;
        }

        if (isPermanentBlockError(error)) {
          if (usesTools && requireTools) {
            console.warn(`[${model}] 검색 도구 요청 거부 → 모델을 차단하지 않고 다음 후보로 폴백`);
            return { ok: false };
          }
          // 검색 도구를 지원하지 않는 모델이면 400이 난다. 모델을 차단하기 전에 도구 없이 한 번 더 시도한다.
          if (withTools) {
            withTools = false;
            console.warn(`[${model}] 검색 도구 요청이 거부됨 → 도구 없이 같은 모델로 재시도`);
            continue;
          }
          if (isAuto) blockNotFree(model);
          else permanentlyBlockedModels.set(model, Date.now() + PERMANENT_BLOCK_MS);
          console.warn(`[${model}] 접근 불가 → 임시 차단, 다음 모델로 폴백`);
          return { ok: false };
        }

        // 비정상 반복 출력·스트리밍 중단·빈 응답·출력 한도·시간 초과 — 다음 모델로 폴백
        if (isRetryableStreamError(error)) {
          recordFallback(model, 'stream');
          console.warn(`[${model}] 정상 결과를 받지 못함 → 다음 모델로 폴백:`, (error as Error).message);
          return { ok: false };
        }

        // Google 서버 내부 오류(500·502·504) — 모델별 상황이라 다음 모델로 넘어간다.
        if (isServerError(error)) {
          console.warn(`[${model}] 서버 오류 → 다음 모델로 폴백`);
          return { ok: false };
        }

        // 순간적인 네트워크 끊김은 같은 모델로 한 번 더 시도한다.
        if (!networkRetried && isTransientNetworkError(error)) {
          networkRetried = true;
          await sleep(NETWORK_RETRY_WAIT_MS);
          continue;
        }

        throw error;
      }
    }
  };

  const succeed = (result: T, model: string): { result: T; model: string; fallbacks: ModelFallbackInfo[] } => {
    lastUsedModels.set(tierKey(modelKeyId(apiKey), apiTier), model);
    return { result, model, fallbacks: [...fallbacks] };
  };

  // 모든 후보가 차단 중이면(직전 요청들의 한도 초과 등) 차단을 무시하고 검증된 후보를 다시 시도한다.
  // 형식 오류로 다시 요청한 경우 그 모델을 빼되, 남는 후보가 없으면 그대로 다시 시도한다.
  const excluded = new Set(excludeModels);
  const chain = selection.chain.some(model => !excluded.has(model))
    ? selection.chain.filter(model => !excluded.has(model))
    : selection.chain;
  let models = chain.filter(model => !isBlocked(model));
  if (models.length === 0) models = chain.filter(model => !autoDiscovered.has(model) && !isNotFree(model));
  if (models.length === 0) models = [...chain];

  for (const model of models) {
    const outcome = await tryModel(model, true);
    if (outcome.ok) return succeed(outcome.result, model);
  }

  // 분당 제한만 걸린 모델이 있으면 한도가 풀릴 때까지 잠시 기다렸다가 한 번 더 돌린다.
  if (minuteLimited.length > 0) {
    const waitMs = Math.min(
      LAST_ROUND_MAX_WAIT_MS,
      Math.max(LAST_ROUND_MIN_WAIT_MS, ...minuteLimited.map(item => (item.retryMs ?? 0) + 500)),
    );
    console.warn(`모든 후보가 분당 제한 → ${Math.round(waitMs / 1000)}초 기다린 뒤 다시 시도`);
    await sleep(waitMs);
    for (const { model } of minuteLimited) {
      quotaBlockedModels.delete(model);
      const outcome = await tryModel(model, false);
      if (outcome.ok) return succeed(outcome.result, model);
    }
  }

  if (usesTools && requireTools && lastError && (isSearchGroundingUnavailableError(lastError) || isPermanentBlockError(lastError))) {
    throw new Error('이 API 키에서 웹 검색을 지원하는 모델을 찾지 못했습니다. 웹 검색을 끄거나 다른 API 키를 사용해주세요.');
  }

  if (lastError && isQuotaError(lastError)) {
    throw new Error(
      isDailyQuotaError(lastError)
        ? '오늘 사용할 수 있는 무료 API 한도를 모두 사용했습니다. 내일 다시 시도하거나 설정에서 다른 API 키를 사용해주세요.'
        : 'API 사용을 위해 잠시 기다리세요! 토큰 소모 또는 잦은 요청으로 지금은 결과물을 생성할 수 없습니다.',
    );
  }

  if (lastError instanceof RetryableStreamError) {
    throw new Error('AI가 정상적인 문서를 생성하지 못했습니다 (같은 내용 반복 또는 응답 중단). 잠시 후 다시 시도해 주세요.');
  }

  // 모든 모델이 실패한 경우 마지막 에러 전파
  throw lastError ?? new Error('사용 가능한 모델이 없습니다. 잠시 후 다시 시도해주세요.');
}

// JSON 응답을 요청했는데 해석할 수 없는 글이 오면 다음 모델로 넘어가 다시 만든다.
function assertJsonWhenRequested(options: GenerateOptions | undefined, text: string): string {
  if (options?.responseJson && !isParseableJsonText(text)) {
    throw new ModelOutputError('AI가 올바른 형식으로 응답하지 않았습니다. 다시 시도해주세요.');
  }
  return text;
}

// 텍스트 생성 (단일 프롬프트) — 실제로 성공한 모델명을 함께 반환한다.
export async function generateContent(
  apiKey: string,
  prompt: string,
  options?: GenerateOptions,
): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }> {
  const ai = new GoogleGenAI({ apiKey });
  const { result, model, fallbacks } = await generateWithModelChain(ai, apiKey, options?.apiTier === 'paid' ? 'paid' : 'free', async (model, withTools, uncapped) => {
    const result = await withTimeout(
      ai.models.generateContent({ model, contents: prompt, config: toGenerateConfig(callOptions(options, withTools, uncapped)) }),
      REQUEST_TIMEOUT_MS,
    );
    assertGenerationResponseAccepted(result);
    return { text: assertJsonWhenRequested(options, validateGeneratedResponse(result, result.text ?? '')), grounding: extractGroundingInfo(result) };
  }, options?.useSearchGrounding === true, options?.requireSearchGrounding === true, options?.maxOutputTokens !== undefined, options?.excludeModels, modelPreferenceFor(options));
  return { text: result.text, model, fallbacks, ...(result.grounding ? { grounding: result.grounding } : {}) };
}

// 멀티파트(텍스트+파일) 생성 — 실제로 성공한 모델명을 함께 반환한다.
export async function generateContentMultipart(
  apiKey: string,
  parts: MultipartPart[],
  options?: GenerateOptions,
): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }> {
  const ai = new GoogleGenAI({ apiKey });
  const { result, model, fallbacks } = await generateWithModelChain(ai, apiKey, options?.apiTier === 'paid' ? 'paid' : 'free', async (model, withTools, uncapped) => {
    const result = await withTimeout(
      ai.models.generateContent({ model, contents: { parts }, config: toGenerateConfig(callOptions(options, withTools, uncapped)) }),
      REQUEST_TIMEOUT_MS,
    );
    assertGenerationResponseAccepted(result);
    return { text: assertJsonWhenRequested(options, validateGeneratedResponse(result, result.text ?? '')), grounding: extractGroundingInfo(result) };
  }, options?.useSearchGrounding === true, options?.requireSearchGrounding === true, options?.maxOutputTokens !== undefined, options?.excludeModels, modelPreferenceFor(options));
  return { text: result.text, model, fallbacks, ...(result.grounding ? { grounding: result.grounding } : {}) };
}

// 스트리밍 생성 이벤트 — 'start'는 새 시도(폴백 포함) 시작을 뜻하므로 수신 측은 버퍼를 비운다
export type StreamEvent = { type: 'start' } | { type: 'chunk'; text: string };

// 멀티파트 스트리밍 생성 — 생성 중간 텍스트를 onEvent로 흘려보내고 전체 텍스트와 실제로
// 성공한 모델명을 반환한다. 모델 폴백·재시도 시에는 'start' 이벤트가 다시 와서 화면 미리보기가 초기화된다.
export async function generateContentMultipartStream(
  apiKey: string,
  parts: MultipartPart[],
  options: GenerateOptions | undefined,
  onEvent: (event: StreamEvent) => void,
): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }> {
  const ai = new GoogleGenAI({ apiKey });
  const { result, model, fallbacks } = await generateWithModelChain(ai, apiKey, options?.apiTier === 'paid' ? 'paid' : 'free', async (model, withTools, uncapped) => {
    onEvent({ type: 'start' });
    const stream = await withTimeout(
      ai.models.generateContentStream({ model, contents: { parts }, config: toGenerateConfig(callOptions(options, withTools, uncapped)) }),
      REQUEST_TIMEOUT_MS,
    );
    // for-await 대신 이터레이터를 직접 돌린다 — 청크 간 대기 시간 제한과
    // 비정상 반복 감지 시 스트림을 명시적으로 닫기 위해서다.
    const iterator = stream[Symbol.asyncIterator]();
    let full = '';
    let lastResponse: GenerateContentResponse | null = null;
    // 그라운딩 정보는 청크에 나눠 실려 오므로, 가장 정보가 많은 청크의 값을 남긴다.
    let grounding: GroundingInfo | null = null;
    try {
      while (true) {
        let next: IteratorResult<GenerateContentResponse>;
        try {
          next = await withTimeout(iterator.next(), STREAM_CHUNK_TIMEOUT_MS);
        } catch (error) {
          if (isQuotaError(error)) throw error;
          throw new RetryableStreamError('생성 응답이 중간에 멈췄습니다.');
        }
        if (next.done) break;
        lastResponse = next.value;
        assertGenerationResponseAccepted(next.value);
        grounding = mergeGroundingInfo(grounding, extractGroundingInfo(next.value));
        const text = next.value.text ?? '';
        if (text) {
          full += text;
          onEvent({ type: 'chunk', text });
          // 글자 없는 마크업만 반복 생성 중이면 토큰 낭비를 멈추고 다음 모델로
          if (isDegenerateStream(full)) {
            throw new RetryableStreamError('AI가 같은 내용을 반복하는 비정상 출력을 생성했습니다.');
          }
        }
      }
    } catch (error) {
      await iterator.return?.(undefined).catch(() => undefined);
      throw error;
    }
    validateGeneratedResponse(lastResponse ?? ({} as GenerateContentResponse), full);
    return { text: assertJsonWhenRequested(options, full), grounding };
  }, options?.useSearchGrounding === true, options?.requireSearchGrounding === true, options?.maxOutputTokens !== undefined, options?.excludeModels, modelPreferenceFor(options));
  return { text: result.text, model, fallbacks, ...(result.grounding ? { grounding: result.grounding } : {}) };
}

// API 키 유효성 검증 (설정 화면에서 호출)
//
// 검증 전략: 실제 생성과 같은 공식 검증 모델 체인을 조회해 순서대로 호출하고,
// 실패 시 오류를 원인별로 분류해 정확한 안내를 제공한다.
//   - 학교/조직 Workspace 차단 → 개인 Gmail 키 발급 안내
//   - GCP 프로젝트 API 미활성화 → 활성화 방법 안내
//   - 쿼터 초과 → 키는 유효, 잠시 후 재시도 안내
//   - 그 외 → 원본 에러 메시지와 함께 일반 안내
export async function testApiKey(apiKey: string, apiTier: ApiTier = 'free'): Promise<{ ok: boolean; warning?: string; error?: string; wait?: boolean }> {
  const ai = new GoogleGenAI({ apiKey });
  const TIMEOUT_MS = 10_000;

  type ErrKind = 'invalid_key' | 'network' | 'timeout' | 'permission' | 'quota' | 'model_unavailable' | 'other';
  interface ModelResult { model: string; ok: boolean; kind: ErrKind; rawMsg: string; status: number; }

  // SDK 에러에서 HTTP 상태코드와 메시지를 안전하게 추출
  const extractError = (error: unknown) => {
    const rawMsg =
      (error as any)?.message ||
      (error as any)?.error?.message ||
      String(error) ||
      '';
    const status: number =
      (error as any)?.status ??
      (error as any)?.statusCode ??
      (error as any)?.error?.code ??
      (error as any)?.httpErrorCode ??
      0;
    const errStatusStr: string =
      ((error as any)?.error?.status || (error as any)?.statusText || '').toLowerCase();
    return { rawMsg, msg: rawMsg.toLowerCase(), status, errStatusStr };
  };

  const classifyError = (error: unknown, model: string): ModelResult => {
    const { rawMsg, msg, status, errStatusStr } = extractError(error);

    if (msg.includes('failed to fetch') || msg.includes('network error') ||
        msg.includes('networkerror') || msg.includes('fetch failed') ||
        msg.includes('econnrefused') || msg.includes('connection refused')) {
      return { model, ok: false, kind: 'network', rawMsg, status };
    }

    if (status === 401 ||
        msg.includes('api_key_invalid') || msg.includes('api key not valid') ||
        msg.includes('api key invalid') || msg.includes('invalid api key') ||
        msg.includes('api_key_not_found') || msg.includes('api key expired')) {
      return { model, ok: false, kind: 'invalid_key', rawMsg, status };
    }

    if (status === 403 || errStatusStr === 'permission_denied' ||
        msg.includes('permission_denied') || msg.includes('permission denied')) {
      return { model, ok: false, kind: 'permission', rawMsg, status };
    }

    if (status === 429 || errStatusStr === 'resource_exhausted' ||
        msg.includes('quota') || msg.includes('resource_exhausted') ||
        msg.includes('rate limit') || msg.includes('too many requests')) {
      return { model, ok: false, kind: 'quota', rawMsg, status };
    }

    // 모델 미지원/잘못된 요청 → 키 자체는 유효할 수 있음
    if (status === 400 || status === 404 ||
        errStatusStr === 'invalid_argument' || errStatusStr === 'not_found' ||
        msg.includes('model not found') || msg.includes('is not found') ||
        msg.includes('not supported') || msg.includes('does not exist')) {
      return { model, ok: false, kind: 'model_unavailable', rawMsg, status };
    }

    return { model, ok: false, kind: 'other', rawMsg, status };
  };

  const tryModel = (model: string): Promise<ModelResult> =>
    Promise.race([
      ai.models.generateContent({ model, contents: 'Hi' })
        .then((): ModelResult => ({ model, ok: true, kind: 'other', rawMsg: '', status: 200 })),
      new Promise<ModelResult>((resolve) =>
        setTimeout(() => resolve({ model, ok: false, kind: 'timeout', rawMsg: '응답 없음', status: 0 }), TIMEOUT_MS)
      ),
    ]).catch((error: unknown) => classifyError(error, model));

  let results: ModelResult[] = [];
  try {
    const selection = await resolveModelSelection(ai, apiKey, apiTier, true);
    for (const model of selection.chain) {
      const result = await tryModel(model);
      results.push(result);
      // 자동 탐색한 새 모델의 접근 거부는 키 문제가 아니라 무료 미제공일 수 있으므로 다음 후보를 마저 확인한다.
      const autoDenied = result.kind === 'permission' && selection.autoDiscovered.includes(model);
      if (result.ok || result.kind === 'invalid_key' || result.kind === 'network' || (result.kind === 'permission' && !autoDenied)) break;
    }
  } catch (error: unknown) {
    results = [classifyError(error, '모델 목록 조회')];
  }

  // 디버그 로그 — 실제로 테스트가 이뤄졌는지 확인 가능
  console.log('[API키 테스트]', results.map((r) => `${r.model}: ${r.ok ? '✓' : r.kind}(${r.status})`).join(' | '));

  // ── 성공 판정 ──
  if (results.some((r) => r.ok)) return { ok: true };

  const firstOfKind = (kind: ErrKind) => results.find((r) => r.kind === kind);

  // ── 잘못된 키 ──
  if (firstOfKind('invalid_key')) {
    return { ok: false, error: 'API 키가 유효하지 않습니다. 키를 다시 확인해 주세요.' };
  }

  // ── 네트워크 오류 ──
  if (firstOfKind('network')) {
    return { ok: false, error: '네트워크 오류가 발생했습니다. 인터넷 연결을 확인하세요.' };
  }

  // ── 전체 타임아웃 ──
  if (results.every((r) => r.kind === 'timeout')) {
    return { ok: false, error: '응답 시간이 초과됐습니다. 인터넷 연결을 확인하거나 잠시 후 다시 시도해 주세요.' };
  }

  // ── 쿼터 초과 (단독 또는 모델 미지원과 혼합) → 키는 유효 ──
  const hasQuota = results.some((r) => r.kind === 'quota');
  const allNonQuotaAreModelIssue = results
    .filter((r) => r.kind !== 'quota')
    .every((r) => r.kind === 'model_unavailable' || r.kind === 'other' || r.kind === 'timeout');
  if (hasQuota && allNonQuotaAreModelIssue) {
    return {
      ok: false,
      wait: true,
      error: 'API 사용을 위해 잠시 기다리세요!\n\n토큰 소모 또는 잦은 요청으로 지금은 결과물을 생성할 수 없습니다. 1~2분 후 다시 테스트해 주세요.',
    };
  }

  // ── 403 권한 거부 — 원인별 상세 안내 ──
  const permResult = firstOfKind('permission');
  if (permResult) {
    const lowerRaw = permResult.rawMsg.toLowerCase();

    if (lowerRaw.includes('has not been used') || lowerRaw.includes('not enabled') ||
        lowerRaw.includes('service is disabled') || lowerRaw.includes('enable it') ||
        lowerRaw.includes('serviceusage')) {
      return {
        ok: false,
        error: 'Generative Language API가 활성화되지 않았습니다 (403).\n\n📌 해결 방법 (둘 중 하나):\n\n방법 1: 1~2분 기다린 후 다시 시도\n  • 새로 발급한 키는 API 활성화에 시간이 걸립니다.\n\n방법 2: 키를 새로 발급\n  • aistudio.google.com 접속 → 기존 키 삭제 → 새 키 발급\n  • 새 키는 자동으로 API가 활성화됩니다.\n\n원본 오류:\n' + permResult.rawMsg.substring(0, 300),
      };
    }

    if (lowerRaw.includes('workspace') || lowerRaw.includes('consumer api') ||
        lowerRaw.includes('organization') || lowerRaw.includes('admin') || lowerRaw.includes('policy')) {
      return {
        ok: false,
        error: 'Gemini API가 학교/기관 정책으로 차단되었습니다 (403).\n\n학교/기관 Google Workspace 계정의 키는 조직 관리자가 차단해 놓은 경우 이 오류가 발생합니다.\n\n해결 방법: 개인 Gmail 계정(gmail.com)으로 aistudio.google.com에 접속하여 새 API 키를 발급받아 주세요.\n\n원본 오류:\n' + permResult.rawMsg.substring(0, 300),
      };
    }

    return {
      ok: false,
      error: 'Gemini API 접근이 거부되었습니다 (403).\n\n📌 가능한 원인:\n  ① 키 발급 직후라면 1~2분 후 다시 시도해 주세요 (API 활성화 지연)\n  ② 학교/기관 Workspace 계정이라면 개인 Gmail 키를 사용하세요\n  ③ 키가 만료되었거나 삭제됐다면 새로 발급받으세요\n\n원본 오류:\n' + permResult.rawMsg.substring(0, 300),
    };
  }

  // ── 모든 모델이 미지원/기타 → 키는 인식되나 접근 불가 ──
  if (results.every((r) => r.kind === 'model_unavailable' || r.kind === 'other')) {
    const sample = results.find((r) => r.rawMsg)?.rawMsg || '';
    return {
      ok: false,
      error: '키는 인식됐지만 사용 가능한 Gemini 모델이 없습니다.\n\n키를 새로 발급받거나 잠시 후 다시 시도해 주세요.\n\n원본 오류:\n' + sample.substring(0, 300),
    };
  }

  // ── 최후 폴백 — 실제 오류 메시지와 모델별 결과 노출 ──
  const sample = results.find((r) => r.rawMsg)?.rawMsg || '정보 없음';
  const modelSummary = results.map((r) => `• ${r.model}: ${r.kind}(${r.status})`).join('\n');
  return {
    ok: false,
    error: '오류가 발생했습니다.\n\n원본 오류:\n' + sample.substring(0, 300) + '\n\n모델별 결과:\n' + modelSummary,
  };
}

// 이미지 생성 모델 (2종류만 시도, 캐싱 로직 불필요)
const IMAGE_MODELS_TO_TRY = [
  'gemini-2.0-flash-preview-image-generation',
  'gemini-2.0-flash-exp-image-generation',
];

export async function generateSlideImage(apiKey: string, imagePrompt: string): Promise<string | null> {
  const ai = new GoogleGenAI({ apiKey });

  // 1. Gemini 계열 이미지 생성 모델 시도
  for (const model of IMAGE_MODELS_TO_TRY) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: imagePrompt,
          config: { responseModalities: ['IMAGE', 'TEXT'] },
        }),
        20000,
      );
      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
        }
      }
    } catch (error: unknown) {
      const msg = (error as any)?.message ?? '';
      console.error(`[slideImage] ${model} failed:`, msg);
      if (isQuotaError(error)) await new Promise(r => setTimeout(r, 2000));
    }
  }

  // 2. Imagen 4 (generateImages API) 폴백
  try {
    const response = await withTimeout(
      ai.models.generateImages({
        model: 'imagen-4.0-generate-001',
        prompt: imagePrompt,
        config: { numberOfImages: 1 },
      }),
      30000,
    );
    const imageBytes = response?.generatedImages?.[0]?.image?.imageBytes;
    if (imageBytes) return `data:image/png;base64,${imageBytes}`;
  } catch (error: unknown) {
    console.error('[slideImage] imagen-4 failed:', (error as any)?.message ?? '');
  }

  return null;
}
