// 웹 검색 그라운딩을 켠 생성에서만 함께 오는 출처 정보.
export interface GroundingInfo {
  sources: Array<{ title: string; uri: string }>;
  searchQueries: string[];
  searchSuggestionHtml: string;
}

// 설정 화면의 모델 진단 결과.
export interface ModelDiagnostics {
  apiTier: 'free' | 'paid';
  chain: string[];
  available: string[];
  listFailed: boolean;
  blocked: string[];
  selectedModel: string;
  actualModel?: string;
  verificationStatus: 'verified' | 'latest-unconfirmed';
  checkedAt: string;
  policyUpdatedAt: string;
  policySource: string;
  selectionReason: string;
  // 앱 검증 목록에는 없지만 무료 키에서 새로 찾아 후보에 넣은 모델
  autoDiscovered?: string[];
}

export interface ModelFallbackInfo {
  fromModel: string;
  reason: 'quota' | 'stream';
}

export interface ModelFallbackNoticePayload {
  usedModel: string;
  fallbacks: ModelFallbackInfo[];
}

export interface BackupInspection {
  inspectionId: string;
  filePath: string;
  schemaVersion: 1 | 2;
  settingsCount: number;
  dataFileCount: number;
  localStorageCount: number;
  warnings: string[];
}

export interface BackupRestoreResult {
  restoreId: string;
  filePath: string;
  localStorage: Record<string, string>;
  // 백업 파일에 브라우저 저장 영역이 있었는지(없으면 현재 항목을 그대로 둔다).
  localStorageIncluded: boolean;
}

export interface ElectronAPI {
  aiGenerate(prompt: string, systemInstruction?: string, options?: { temperature?: number; maxOutputTokens?: number; responseJson?: boolean; useSearchGrounding?: boolean; requireSearchGrounding?: boolean }): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }>;
  aiGenerateMultipart(
    parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }>,
    systemInstruction?: string,
    options?: { temperature?: number; maxOutputTokens?: number; responseJson?: boolean; useSearchGrounding?: boolean; requireSearchGrounding?: boolean },
  ): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }>;
  aiGenerateMultipartStream(
    parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }>,
    systemInstruction: string | undefined,
    options: { temperature?: number; maxOutputTokens?: number; responseJson?: boolean; useSearchGrounding?: boolean; requireSearchGrounding?: boolean } | undefined,
    onEvent: (event: { type: 'start' | 'chunk'; text?: string }) => void,
  ): Promise<{ text: string; model: string; grounding?: GroundingInfo; fallbacks: ModelFallbackInfo[] }>;
  onModelFallback(callback: (payload: ModelFallbackNoticePayload) => void): () => void;
  getModelInfo(forceRefresh?: boolean): Promise<ModelDiagnostics>;
  testApiKey(key: string, apiTier?: 'free' | 'paid'): Promise<{ ok: boolean; warning?: string; error?: string; wait?: boolean }>;
  testStoredApiKey(): Promise<{ ok: boolean; warning?: string; error?: string; wait?: boolean }>;

  saveFile(content: string, suggestedName: string, ext: string): Promise<string | null>;
  saveBuffer(buffer: ArrayBuffer, suggestedName: string): Promise<string | null>;
  saveTxt(content: string, suggestedName?: string): Promise<string | null>;
  exportHtml(content: string, suggestedName?: string): Promise<string | null>;
  saveCsv(content: string, suggestedName?: string): Promise<string | null>;
  openCsvFile(): Promise<{ filePath: string; content: string } | null>;
  saveHwpx(templateName: string, content: string, meta: Record<string, string>): Promise<string | null>;
  savePdf(htmlContent: string, suggestedName: string): Promise<string | null>;
  openHtmlExternal(htmlContent: string, suggestedName?: string): Promise<string | null>;

  copyImageToClipboard(dataUrl: string): Promise<boolean>;

  openFolder(folderPath: string): Promise<boolean>;
  openExternal(url: string): Promise<boolean>;

  getConfig(key: string): Promise<unknown>;
  getAllConfig(): Promise<Record<string, unknown>>;
  setConfig(data: Record<string, unknown>): Promise<void>;
  setApiKey(key: string, apiTier?: 'free' | 'paid'): Promise<{ usedPlaintext: boolean }>;
  hasApiKey(): Promise<boolean>;
  deleteApiKey(apiTier?: 'free' | 'paid'): Promise<void>;
  readJsonData(name: string): Promise<unknown>;
  writeJsonData(name: string, data: unknown): Promise<string>;
  getJsonDataPath(name: string): Promise<string>;
  exportBackup(localStorageDump?: Record<string, string>): Promise<string | null>;
  inspectBackup(): Promise<BackupInspection | null>;
  /** mode: replace(전체 교체, 기본) — 백업에 없는 자료는 지운다 / merge(병합) — 백업에 있는 항목만 덮어쓴다. */
  restoreBackup(inspectionId: string, mode?: 'replace' | 'merge'): Promise<BackupRestoreResult>;
  commitBackupRestore(restoreId: string): Promise<void>;
  rollbackBackupRestore(restoreId: string): Promise<void>;
  autoBackup(localStorageDump?: Record<string, string>): Promise<string | null>;

  selectFolder(): Promise<string | null>;
  fetchUrlMeta(url: string): Promise<{ title: string; description: string; image: string; domain: string }>;
  fetchYoutubeMeta(url: string): Promise<{ title: string; description: string; thumbnail: string; videoId: string }>;
  fetchImage(url: string): Promise<string | null>;
  screenshotUrl(url: string): Promise<string | null>;
  fetchSlideImage(keyword: string): Promise<string | null>;
  openDemoWindow(): Promise<void>;
  openPriceSearchWindow(itemName: string): Promise<boolean>;
  openEduReferenceSearchWindow(topic: string): Promise<void>;
  openChatWindow(opts?: { reload?: boolean }): Promise<void>;
  isChatWindowOpen(): Promise<boolean>;
  onChatWindowState(callback: (open: boolean) => void): () => void;
  getVersion(): Promise<string>;
  checkUpdate(): Promise<{ currentVersion: string; latestVersion: string | null; hasUpdate: boolean; releaseUrl: string }>;

  openJsonFile(): Promise<string | null>;
  fetchMarket(sheetId: string): Promise<string>;
  fetchUrlJson(url: string): Promise<string>;
  naramarketSearch(keyword: string, pageNo?: number): Promise<unknown>;
  naramarketShoppingSearch(keyword: string, pageNo?: number): Promise<unknown>;
  hasNaramarketKey(): Promise<boolean>;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
