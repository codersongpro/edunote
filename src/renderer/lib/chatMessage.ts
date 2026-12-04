// 채팅 메시지가 "내가 보낸 것"인지 판단한다(교사 화면 공용).
// 이름은 학생이 교사와 같은 닉네임을 쓰면 겹치므로, 보안 규칙이 보낸 사람의 uid와 같다고 보장하는
// senderUid로 판단한다. senderUid가 없는 예전 메시지만 이름으로 비교한다.
// 학생 화면(docs/chat/index.html)의 isOwnMessage도 같은 규칙을 따른다.
export function isOwnChatMessage(
  message: { sender?: string; senderUid?: string },
  myUid: string | null | undefined,
  myName: string,
): boolean {
  if (message.senderUid) return !!myUid && message.senderUid === myUid;
  return !!myName && message.sender === myName;
}
