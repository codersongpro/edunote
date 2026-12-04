import React, { useEffect, useState } from 'react';

export const REVIEW_CHECKLIST_UPDATED_EVENT = 'edunote:review-checklist-updated';

/** 검토 항목이 달라지는 영역. 학생기록과 교무행정은 확인해야 할 내용이 서로 다르다. */
export type ReviewChecklistKind = 'student' | 'document' | 'lesson';

/** 어느 영역에서든 똑같이 확인해야 하는 항목. */
const COMMON_ITEM = '개인정보·보안: 이름·연락처 등 불필요한 개인정보나 대외 공개가 곤란한 내용이 없는지 확인';

const KIND_ITEMS: Record<ReviewChecklistKind, readonly string[]> = {
  student: [
    '관찰 근거·과장: 실제 관찰과 다른 내용이나 과장 표현이 없는지 확인',
    '기재 요령: 최신 학교생활기록부 기재요령에서 금지한 내용이 들어가지 않았는지 확인',
    '분량·문체: 입력 글자 수 제한을 넘지 않고 학생기록에 맞는 문체인지 확인',
  ],
  document: [
    '사실 확인: 일시·장소·대상·금액 등 수치와 일정이 입력 자료와 일치하는지 확인',
    '근거·붙임: 관련 문서와 붙임 표기가 실제 근거·첨부와 맞는지 확인',
    '형식·문체: 항목 기호와 공문서 문체가 기관 서식에 맞는지 확인',
  ],
  lesson: [
    '교육과정: 학년 수준과 성취기준에 맞고 사실 오류가 없는지 확인',
    '활동 적합성: 수업 시간, 준비물, 안전 측면에서 실제로 운영 가능한지 확인',
    '저작권: 외부 자료를 쓴 경우 출처와 수업 활용 범위를 확인',
  ],
};

export const reviewChecklistItems = (kind: ReviewChecklistKind): string[] =>
  [COMMON_ITEM, ...KIND_ITEMS[kind]];

// 검토 체크리스트는 영역(학생기록·교무행정·수업자료)마다 처음 한 번만 확인받는다.
// 모든 항목을 체크하면 그 영역을 확인 완료로 저장하고, 다음 결과부터는 표시하지 않는다.
// 설정 화면의 "체크리스트 다시 보기"로 확인 기록을 지우면 다시 나타난다.
export const REVIEW_CHECKLIST_ACK_EVENT = 'edunote:review-checklist-acknowledged';

export const parseAcknowledgedKinds = (value: unknown): ReviewChecklistKind[] =>
  typeof value === 'string'
    ? value.split(',').map(kind => kind.trim()).filter((kind): kind is ReviewChecklistKind => kind in KIND_ITEMS)
    : [];

/** 한 영역을 확인 완료로 저장하고, 열려 있는 다른 체크리스트에도 알린다. */
export async function acknowledgeReviewChecklist(kind: ReviewChecklistKind): Promise<void> {
  const current = parseAcknowledgedKinds(await window.electronAPI.getConfig('reviewChecklistAcknowledged').catch(() => ''));
  const next = Array.from(new Set([...current, kind]));
  await window.electronAPI.setConfig({ reviewChecklistAcknowledged: next.join(',') });
  window.dispatchEvent(new CustomEvent(REVIEW_CHECKLIST_ACK_EVENT, { detail: next }));
}

/** 모든 영역의 확인 기록을 지워 체크리스트를 다시 보이게 한다. */
export async function resetReviewChecklistAcknowledgement(): Promise<void> {
  await window.electronAPI.setConfig({ reviewChecklistAcknowledged: '' });
  window.dispatchEvent(new CustomEvent(REVIEW_CHECKLIST_ACK_EVENT, { detail: [] }));
}

interface ReviewChecklistProps {
  content: string;
  resetKey: string;
  /** 생략하면 교무행정 문서 기준으로 표시한다. */
  kind?: ReviewChecklistKind;
}

export const ReviewChecklist: React.FC<ReviewChecklistProps> = ({ content, resetKey, kind = 'document' }) => {
  const items = reviewChecklistItems(kind);
  const [enabled, setEnabled] = useState(false);
  const [acknowledged, setAcknowledged] = useState<ReviewChecklistKind[] | null>(null);
  // 이번 결과에서 방금 확인을 마친 경우: 안내 문구를 보여 주고 다음 결과부터 숨긴다.
  const [justCompleted, setJustCompleted] = useState(false);
  const [checked, setChecked] = useState<boolean[]>(() => items.map(() => false));

  useEffect(() => {
    let cancelled = false;
    window.electronAPI.getConfig('reviewChecklistEnabled')
      .then(value => { if (!cancelled) setEnabled(value === true); })
      .catch(() => { if (!cancelled) setEnabled(false); });
    window.electronAPI.getConfig('reviewChecklistAcknowledged')
      .then(value => { if (!cancelled) setAcknowledged(parseAcknowledgedKinds(value)); })
      .catch(() => { if (!cancelled) setAcknowledged([]); });
    const handleUpdate = (event: Event) => setEnabled((event as CustomEvent<boolean>).detail === true);
    const handleAck = (event: Event) => setAcknowledged(parseAcknowledgedKinds(((event as CustomEvent<string[]>).detail ?? []).join(',')));
    window.addEventListener(REVIEW_CHECKLIST_UPDATED_EVENT, handleUpdate);
    window.addEventListener(REVIEW_CHECKLIST_ACK_EVENT, handleAck);
    return () => {
      cancelled = true;
      window.removeEventListener(REVIEW_CHECKLIST_UPDATED_EVENT, handleUpdate);
      window.removeEventListener(REVIEW_CHECKLIST_ACK_EVENT, handleAck);
    };
  }, []);

  useEffect(() => {
    setChecked(items.map(() => false));
    setJustCompleted(false);
  }, [resetKey, kind]);

  if (!enabled || !content.trim() || acknowledged === null) return null;
  if (acknowledged.includes(kind) && !justCompleted) return null;

  const handleToggle = (index: number, value: boolean) => {
    const next = checked.map((current, itemIndex) => (itemIndex === index ? value : current));
    setChecked(next);
    if (next.every(Boolean) && !acknowledged.includes(kind)) {
      setJustCompleted(true);
      void acknowledgeReviewChecklist(kind).catch(() => setJustCompleted(false));
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30 no-print">
      <p className="mb-2 text-xs font-bold text-amber-800 dark:text-amber-200">사용 전 체크리스트</p>
      <div className="space-y-1.5">
        {items.map((item, index) => (
          <label key={item} className="flex cursor-pointer items-start gap-2 text-xs text-[#44403C] dark:text-[#C4B8B0]">
            <input
              type="checkbox"
              checked={checked[index] ?? false}
              onChange={event => handleToggle(index, event.target.checked)}
              className="mt-0.5"
            />
            <span>{item}</span>
          </label>
        ))}
      </div>
      {justCompleted ? (
        <p className="mt-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">확인했습니다. 다음 결과부터는 이 체크리스트를 표시하지 않습니다. 설정에서 다시 볼 수 있습니다.</p>
      ) : (
        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">자동 검토가 아니라 교사가 직접 확인하는 체크리스트입니다. 처음 한 번 모두 확인하면 다음부터는 표시하지 않습니다.</p>
      )}
    </div>
  );
};
