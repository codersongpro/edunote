import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolLevel } from '../../types';
import {
  generateCreativeActivityReport,
  generateOpinion,
  generateSportsClubReport,
  generateSubjectReport,
} from '../geminiService';
import { formatAvoidTerms, getStudentGenerationExtras, parseAvoidTerms, MAX_AVOID_TERMS } from '../../lib/generationSafety';

const aiGenerate = vi.fn();
let config: Record<string, unknown> = {};

beforeEach(() => {
  aiGenerate.mockReset();
  aiGenerate.mockResolvedValue({ text: '생성 결과', model: 'gemini-test', fallbacks: [] });
  config = { privacyModeEnabled: true, cautionTerms: '성실함\n대회, 수상\n성실함\n' + 'ㄱ'.repeat(31) };
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      aiGenerate,
      getConfig: vi.fn(async (key: string) => config[key]),
      readJsonData: vi.fn(async () => null),
    },
  });
});

const sent = () => String(aiGenerate.mock.calls.at(-1)?.[0]);
const base = { schoolLevel: SchoolLevel.MIDDLE, studentName: '김민수', additionalContext: '발표함', lengthOption: '200' as const, lengthUnit: '자' as const, privacyModeEnabled: true };

describe('사용자 주의어를 생성에도 반영', () => {
  it('주의어를 정리한다(중복·빈 줄·30자 초과 제외, 30개 상한)', () => {
    expect(parseAvoidTerms(config.cautionTerms)).toEqual(['성실함', '대회', '수상']);
    expect(parseAvoidTerms(Array.from({ length: 40 }, (_, i) => `표현${i}`).join('\n'))).toHaveLength(MAX_AVOID_TERMS);
    expect(parseAvoidTerms(undefined)).toEqual([]);
    expect(formatAvoidTerms([])).toBe('');
    expect(formatAvoidTerms(['a"b'])).toContain(`"a'b"`);
  });

  it('설정이 켜져 있으면(기본) 생성 부가정보에 주의어를 넣고, 끄면 넣지 않는다', async () => {
    expect((await getStudentGenerationExtras('김민수')).avoidTerms).toEqual(['성실함', '대회', '수상']);
    config.avoidCautionTermsInGeneration = false;
    expect((await getStudentGenerationExtras('김민수')).avoidTerms).toEqual([]);
  });

  it.each([
    ['교과세특', () => generateSubjectReport({ ...base, subject: '수학', tasks: [{ id: 't', task: '분수 비교', level: '중' }], avoidTerms: ['성실함', '대회'] })],
    ['행동특성', () => generateOpinion({ ...base, positiveTags: [], negativeTags: [], avoidTerms: ['성실함', '대회'] })],
    ['스포츠클럽', () => generateSportsClubReport({ ...base, sportName: '축구', clubName: 'FC', avoidTerms: ['성실함', '대회'] })],
    ['창체', () => generateCreativeActivityReport({ ...base, activityName: '자율', activityType: '자율활동', annualPlan: '', keywords: [], avoidTerms: ['성실함', '대회'] })],
  ])('%s 프롬프트에 피할 표현을 넣는다', async (_label, run) => {
    await run();
    expect(sent()).toContain('[교사가 지정한 피할 표현]');
    expect(sent()).toContain('"성실함", "대회"');
  });

  it('주의어가 없으면 프롬프트에 해당 항목을 넣지 않는다', async () => {
    await generateOpinion({ ...base, positiveTags: [], negativeTags: [] });
    expect(sent()).not.toContain('피할 표현');
  });
});
