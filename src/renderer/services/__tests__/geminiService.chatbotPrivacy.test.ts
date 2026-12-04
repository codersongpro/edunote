import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askEducationQuestion, askRecordChatbot } from '../geminiService';
import { SchoolLevel } from '../../types';

const aiGenerate = vi.fn();
let config: Record<string, unknown> = {};

beforeEach(() => {
  aiGenerate.mockReset();
  config = { privacyModeEnabled: true, studentNames: '1. 김가람\n2. 이나래', studentMaleNames: '', studentFemaleNames: '' };
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { aiGenerate, getConfig: vi.fn(async (key: string) => config[key]) },
  });
});

const sentPrompt = () => String(aiGenerate.mock.calls.at(-1)?.[0]);

describe.each([
  ['학생기록 챗봇', (history: Array<{ role: 'user' | 'model'; text: string }>, question: string) => askRecordChatbot(SchoolLevel.HIGH, history, question)],
  ['교무행정 챗봇', (history: Array<{ role: 'user' | 'model'; text: string }>, question: string) => askEducationQuestion(question, history)],
])('%s 개인정보 보호', (_label, ask) => {
  it('질문과 대화 이력의 명단 이름을 같은 대체어로 바꿔 보내고 답변에서 되돌린다', async () => {
    aiGenerate.mockImplementation(async (prompt: string) => {
      const token = prompt.match(/학생\d+/)?.[0] ?? '';
      return { text: `${token} 학생의 기록은 이렇게 쓰면 됩니다.`, model: 'gemini-test', fallbacks: [] };
    });
    const answer = await ask(
      [{ role: 'user', text: '김가람 학생이 발표를 잘해요.' }, { role: 'model', text: '김가람 학생의 사례를 알려 주세요.' }],
      '김가람 학생 행특 예시를 써 주세요.',
    );
    const prompt = sentPrompt();
    expect(prompt).not.toContain('김가람');
    const tokens = new Set(prompt.match(/학생\d+/g));
    expect(tokens.size).toBe(1); // 이력과 질문에서 같은 대체어
    expect(answer).toBe('김가람 학생의 기록은 이렇게 쓰면 됩니다.');
  });

  it('휴대전화 번호는 대체어로 보내고 주민등록번호는 가린다', async () => {
    aiGenerate.mockImplementation(async (prompt: string) => ({ text: `연락처는 ${prompt.match(/⟦연락처\d+⟧/)?.[0]}입니다.`, model: 'm', fallbacks: [] }));
    const answer = await ask([], '학부모 연락처 010-1234-5678, 주민번호 080101-3123456 처리 방법은?');
    expect(sentPrompt()).not.toContain('010-1234-5678');
    expect(sentPrompt()).not.toContain('3123456');
    expect(answer).toBe('연락처는 010-1234-5678입니다.');
  });

  it('개인정보 보호 모드를 끄면 이름은 그대로 보낸다(번호 가림은 유지)', async () => {
    config.privacyModeEnabled = false;
    aiGenerate.mockResolvedValue({ text: '답변', model: 'm', fallbacks: [] });
    await ask([], '김가람 학생 연락처 010-1234-5678');
    expect(sentPrompt()).toContain('김가람');
    expect(sentPrompt()).not.toContain('010-1234-5678');
  });
});
