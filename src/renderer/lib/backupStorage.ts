export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

export function collectStorage(storage: StorageLike): Record<string, string> {
  const dump: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key === null) continue;
    const value = storage.getItem(key);
    if (value !== null) dump[key] = value;
  }
  return dump;
}

/** 새 값 적용에 실패하면 이 함수 안에서 기존 localStorage를 즉시 복원합니다. */
export function replaceStorageTransactionally(
  storage: StorageLike,
  replacement: Record<string, string>,
): void {
  const before = collectStorage(storage);
  try {
    storage.clear();
    for (const [key, value] of Object.entries(replacement)) storage.setItem(key, value);
  } catch (error) {
    storage.clear();
    for (const [key, value] of Object.entries(before)) storage.setItem(key, value);
    throw error;
  }
}

// 복원 후 브라우저 저장(localStorage)에 남길 값을 정한다.
// - merge(병합): 현재 항목에 백업 항목을 덮어쓴다.
// - replace(전체 교체): 백업 항목으로 바꾸되, 이 기기의 채팅방 소유권이 걸린 Firebase 인증 정보는 남긴다.
//   백업 파일에 브라우저 저장 영역 자체가 없으면(예전 백업) 현재 항목을 그대로 둔다(null 반환 = 바꾸지 않음).
// 백업 영역이 비어 있어도({}) 전체 교체라면 현재 항목을 비운다 — 예전에는 이 경우를 건너뛰어
// 이전 자료가 복원한 설정과 섞였다.
const PRESERVED_STORAGE_PREFIXES = ['firebase:'];

export function buildRestoredStorage(
  current: Record<string, string>,
  backup: Record<string, string>,
  mode: 'replace' | 'merge',
  backupIncluded: boolean,
): Record<string, string> | null {
  if (mode === 'merge') return Object.keys(backup).length > 0 ? { ...current, ...backup } : null;
  if (!backupIncluded) return null;
  const preserved = Object.fromEntries(Object.entries(current)
    .filter(([key]) => PRESERVED_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))));
  return { ...preserved, ...backup };
}
