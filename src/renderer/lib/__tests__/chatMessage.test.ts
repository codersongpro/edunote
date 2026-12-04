import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { isOwnChatMessage } from '../chatMessage';

// 학생 화면은 별도 정적 페이지라, 페이지 안의 isOwnMessage 함수를 꺼내 같은 규칙으로 검사한다.
const html = readFileSync(join(__dirname, '../../../../docs/chat/index.html'), 'utf-8');
const source = html.match(/function isOwnMessage\(data, myUid, myNickname\) \{[\s\S]*?\n {2}\}/)?.[0];
const studentIsOwn = new Function(`${source}; return isOwnMessage;`)() as
  (data: { sender?: string; senderUid?: string }, uid: string | null, nickname: string) => boolean;

describe.each([
  ['교사 화면', isOwnChatMessage],
  ['학생 화면', studentIsOwn],
])('%s: 내 메시지 판별', (_label, isOwn) => {
  it('같은 닉네임이어도 uid가 다르면 내 메시지가 아니다', () => {
    expect(isOwn({ sender: '선생님', senderUid: 'student-uid' }, 'teacher-uid', '선생님')).toBe(false);
  });

  it('uid가 같으면 내 메시지다', () => {
    expect(isOwn({ sender: '선생님', senderUid: 'teacher-uid' }, 'teacher-uid', '선생님')).toBe(true);
  });

  it('senderUid가 없는 예전 메시지는 이름으로 비교한다', () => {
    expect(isOwn({ sender: '선생님' }, 'teacher-uid', '선생님')).toBe(true);
    expect(isOwn({ sender: '김가람' }, 'teacher-uid', '선생님')).toBe(false);
  });

  it('아직 인증 전(uid 없음)이면 uid가 붙은 메시지를 내 것으로 보지 않는다', () => {
    expect(isOwn({ sender: '선생님', senderUid: 'x' }, null, '선생님')).toBe(false);
  });
});
