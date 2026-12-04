import React from 'react';
import { ShieldAlert } from 'lucide-react';

// AI로 보내는 첨부파일(이미지·PDF·한글 문서 등)에는 이름 치환·번호 가림이 적용되지 않는다.
// 개인정보 보호 모드는 입력한 글자에만 적용되므로, 파일을 올리는 곳마다 이 사실을 알린다.
export const ATTACHMENT_PRIVACY_NOTICE =
  '첨부한 파일은 내용 그대로 AI(Gemini)로 전송됩니다. 파일 속 이름·연락처는 개인정보 보호 모드로 바뀌지 않으니, 필요한 부분만 남기거나 가린 뒤 올려 주세요.';

export const AttachmentPrivacyNotice: React.FC<{ className?: string }> = ({ className = '' }) => (
  <p
    className={`flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300 ${className}`}
    role="note"
  >
    <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
    <span>{ATTACHMENT_PRIVACY_NOTICE}</span>
  </p>
);
