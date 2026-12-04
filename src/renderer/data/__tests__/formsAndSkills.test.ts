import { describe, expect, it } from 'vitest';
import { PRINT_FORMS } from '../printForms';
import { LEGACY_SAMPLE_TOOL_IDS, SAMPLE_TOOLS, mergeSampleTools } from '../sampleTools';
import { validateImportedTool } from '../../lib/security';
import type { CustomTool } from '../../types';

describe('양식 인쇄 데이터', () => {
  it('양식 id가 겹치지 않는다', () => {
    const ids = PRINT_FORMS.map(form => form.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(['field-trip-application', 'field-trip-report', 'assignment-checklist', 'peer-evaluation', 'presentation-evaluation'])(
    '%s: 모든 입력 칸이 템플릿 자리표시와 맞고 실행 요소가 없다',
    id => {
      const form = PRINT_FORMS.find(item => item.id === id)!;
      expect(form).toBeDefined();
      for (const field of form.fields) expect(form.htmlTemplate).toContain(`{{${field.key}}}`);
      const placeholders = Array.from(form.htmlTemplate.matchAll(/\{\{([^}]+)\}\}/g)).map(match => match[1]);
      for (const key of placeholders) expect(form.fields.some(field => field.key === key)).toBe(true);
      expect(form.htmlTemplate).not.toMatch(/<script|on[a-z]+=/i);
    },
  );

  it('과제·준비물 체크표는 명단 불러오기가 가능한 표 칸을 하나 가진다', () => {
    const form = PRINT_FORMS.find(item => item.id === 'assignment-checklist')!;
    const rosterFields = form.fields.filter(field => field.rosterFill);
    expect(rosterFields).toHaveLength(1);
    expect(rosterFields[0].type).toBe('table');
    expect(rosterFields[0].columns?.slice(0, 2)).toEqual(['번호', '이름']);
  });
});

describe('기본 AI 스킬', () => {
  it('새 기본 스킬은 가져오기 검증을 통과하고 템플릿 변수가 입력 칸과 맞다', () => {
    for (const id of ['sample-rubric', 'sample-meeting-minutes', 'sample-parent-message']) {
      const tool = SAMPLE_TOOLS.find(item => item.id === id)!;
      expect(validateImportedTool(tool).ok, id).toBe(true);
      const vars = Array.from(tool.promptTemplate.matchAll(/\{\{([^}]+)\}\}/g)).map(match => match[1]);
      expect(new Set(vars)).toEqual(new Set(tool.inputs.map(input => input.id)));
    }
  });

  const tool = (id: string) => ({ id, name: id } as unknown as CustomTool);

  it('기록이 없는 기존 사용자에게는 예전 기본 스킬을 다시 넣지 않고 새 기본 스킬만 더한다', () => {
    const stored = [tool('sample-timer'), tool('my-own')]; // sample-feedback·sample-cert는 사용자가 지움
    const result = mergeSampleTools(stored, null);
    const ids = result.tools.map(item => item.id);
    expect(ids).toContain('sample-rubric');
    expect(ids).not.toContain('sample-feedback');
    expect(ids).not.toContain('sample-cert');
    expect(result.seededIds).toEqual(expect.arrayContaining([...LEGACY_SAMPLE_TOOL_IDS, 'sample-rubric']));
  });

  it('한 번 넣은 기본 스킬은 사용자가 지워도 다시 넣지 않는다', () => {
    const allIds = SAMPLE_TOOLS.map(item => item.id);
    const result = mergeSampleTools([tool('my-own')], allIds);
    expect(result.added).toBe(0);
    expect(result.tools.map(item => item.id)).toEqual(['my-own']);
  });
});
