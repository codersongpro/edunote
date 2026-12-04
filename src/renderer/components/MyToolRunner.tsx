import React, { useState, useRef, useEffect } from 'react';
import { CustomTool, FileData } from '../types';
import { FileUpload } from './FileUpload';
import { GeneratedDisplay } from './GeneratedDisplay';
import type { ReviewChecklistKind } from './ReviewChecklist';
import { runCustomTool } from '../services/geminiService';
import { ChevronLeft, Zap, AlertTriangle, Pencil, X, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useIsMobile } from '../lib/useIsMobile';
import { useGlobalState } from '../GlobalStateContext';

interface MyToolRunnerProps {
  tool: CustomTool;
  onBack: () => void;
  onEdit?: () => void;
  schoolLevel?: string;
}

const MyToolRunner: React.FC<MyToolRunnerProps> = ({ tool, onBack, onEdit, schoolLevel }) => {
  // 휴대폰에서는 입력 패널 접기를 쓰지 않는다(입력과 결과가 위아래로 쌓인다).
  const isMobile = useIsMobile();
  const { apiKeyAvailability, hasApiKey } = useGlobalState();
  // 키가 저장되어 있는데 아직 한 번도 생성해 보지 않은 상태('unknown')는 오류가 아니므로
  // 경고를 띄우지 않는다. 키가 아예 없거나 일시 제한일 때만 안내한다.
  const showApiKeyNotice = !hasApiKey || apiKeyAvailability === 'wait';
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [fileValues, setFileValues] = useState<Record<string, FileData[]>>({});
  const [result, setResult] = useState('');
  const [resultModel, setResultModel] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [inputPanelCollapsed, setInputPanelCollapsed] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [teacherVars, setTeacherVars] = useState<Record<string, string>>({});

  useEffect(() => {
    (async () => {
      const [name, inst, level] = await Promise.all([
        window.electronAPI.getConfig('teacherName'),
        window.electronAPI.getConfig('institution'),
        window.electronAPI.getConfig('schoolLevel'),
      ]);
      const vars: Record<string, string> = {};
      if (name) vars['teacher_name'] = name as string;
      if (inst) vars['institution'] = inst as string;
      if (level) vars['school_level'] = level as string;
      setTeacherVars(vars);
    })();
  }, []);

  const firstTextInputIdx = tool.inputs.findIndex(i => i.type !== 'file-upload');
  const fileUploadMaxFiles = tool.id === 'sample-cert' || tool.name.includes('연수번호') || tool.name.includes('이수증') ? 10 : 20;
  const getFileUploadLabel = (label: string) => fileUploadMaxFiles === 10 ? label.replace(/20/g, '10') : label;

  const handleGenerate = async () => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsLoading(true);
    setError('');
    setResult('');
    setResultModel('');
    const uploadCount = Object.values(fileValues).flat().length;
    setProgress(uploadCount > 0 ? { current: 0, total: uploadCount } : null);
    try {
      const { text: output, model } = await runCustomTool(
        tool,
        { ...teacherVars, ...fieldValues },
        fileValues,
        (current, total) => setProgress({ current, total }),
        controller.signal,
        schoolLevel,
      );
      setResult(output);
      setResultModel(model);
    } catch (e: any) {
      if (e?.message !== '취소되었습니다.') {
        setError(e?.message || '생성 중 오류가 발생했습니다.');
      }
    } finally {
      setIsLoading(false);
      setProgress(null);
      abortControllerRef.current = null;
    }
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
  };

  // 도구 분류에 맞는 사용 전 체크리스트를 보여준다. 분류가 없는 도구는 문서 기준.
  const reviewKindByCategory: Record<CustomTool['category'], ReviewChecklistKind> = {
    admin: 'document',
    lesson: 'lesson',
    student: 'student',
    other: 'document',
  };

  const categoryLabel: Record<string, string> = {
    admin: '교무 행정',
    lesson: '수업 자료',
    student: '학생 기록',
    other: '기타',
  };

  const categoryColor: Record<string, string> = {
    admin: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
    lesson: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
    student: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
    other: 'bg-[#EDE8E1] text-[#44403C] dark:bg-[#2E2822] dark:text-[#C4B8B0]',
  };

  return (
    <div className="flex h-full overflow-hidden m-stack compact:p-3 compact:gap-3">
      {/* 좌측 폼 패널 */}
      {inputPanelCollapsed && (
        <div className="w-11 shrink-0 compact:hidden border-r border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] flex justify-center py-3">
          <button
            onClick={() => setInputPanelCollapsed(false)}
            className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] hover:bg-[#EDE8E1] dark:hover:bg-[#221E1B] transition-colors"
            title="입력 패널 펼치기"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}
      {(!inputPanelCollapsed || isMobile) && (
      <div className="w-[360px] shrink-0 flex flex-col border-r border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#171210] overflow-y-auto">
        <div className="p-4 border-b border-[#EDE8E1] dark:border-[#2E2822]">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={onBack}
              className="flex items-center gap-1.5 text-sm text-[#78716C] dark:text-[#9C8F87] hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              내 도구 목록으로
            </button>
            {onEdit && (
              <button
                onClick={onEdit}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#78716C] dark:text-[#9C8F87] border border-[#E7E5E4] dark:border-[#2E2822] rounded-lg hover:bg-[#FAF9F7] dark:hover:bg-[#221E1B] transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                수정
              </button>
            )}
            <button
              onClick={() => setInputPanelCollapsed(true)}
              className="compact:hidden h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] hover:bg-[#EDE8E1] dark:hover:bg-[#221E1B] transition-colors"
              title="입력 패널 접기"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-start gap-2">
            <div>
              <h2 className="text-base font-bold text-[#1C1917] dark:text-[#F0EBE6]">{tool.name}</h2>
              {tool.description && (
                <p className="text-xs text-[#78716C] dark:text-[#9C8F87] mt-0.5 leading-relaxed">{tool.description}</p>
              )}
              <span className={`inline-block mt-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ${categoryColor[tool.category]}`}>
                {categoryLabel[tool.category]}
              </span>
            </div>
          </div>
        </div>

        {showApiKeyNotice && (
          <div className="mx-4 mt-3 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 rounded-lg flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                {apiKeyAvailability === 'wait' ? 'API가 일시적으로 제한되었습니다' : 'API 키를 설정해 주세요'}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5 leading-relaxed">
                {apiKeyAvailability === 'wait'
                  ? '잠시 후 다시 시도하거나 설정에서 API 키를 변경해 주세요.'
                  : '저장된 Gemini API 키가 없습니다. 설정에서 API 키를 입력해 주세요.'}
              </p>
              <button
                onClick={() => window.dispatchEvent(new CustomEvent('edunote-goto-settings'))}
                className="mt-1.5 text-xs font-bold text-amber-600 dark:text-amber-400 underline underline-offset-2 hover:text-amber-800 dark:hover:text-amber-200 transition-colors"
              >
                설정 바로가기 →
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 p-4 space-y-4">
          {tool.inputs.map(input => (
            <div key={input.id}>
              {input.type !== 'file-upload' && (
                <label className="block text-sm font-semibold text-[#44403C] dark:text-[#C4B8B0] mb-1.5">
                  {input.label}
                  {input.required && <span className="text-red-500 ml-1">*</span>}
                </label>
              )}
              {input.type === 'file-upload' ? (
                <FileUpload
                  label={getFileUploadLabel(input.label)}
                  files={fileValues[input.id] ?? []}
                  onFilesChange={files => setFileValues(prev => ({ ...prev, [input.id]: files }))}
                  multiple={true}
                  maxFiles={fileUploadMaxFiles}
                  aiNotice
                />
              ) : input.type === 'textarea' ? (
                <textarea
                  autoFocus={tool.inputs.indexOf(input) === firstTextInputIdx}
                  value={fieldValues[input.id] ?? ''}
                  onChange={e => setFieldValues(prev => ({ ...prev, [input.id]: e.target.value }))}
                  placeholder={input.placeholder}
                  rows={4}
                  className="w-full px-3 py-2 text-sm border border-[#E7E5E4] dark:border-[#2E2822] rounded-lg bg-white dark:bg-[#221E1B] text-[#1C1917] dark:text-[#F0EBE6] placeholder-[#A8A29E] focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                />
              ) : (
                <input
                  type="text"
                  autoFocus={tool.inputs.indexOf(input) === firstTextInputIdx}
                  value={fieldValues[input.id] ?? ''}
                  onChange={e => setFieldValues(prev => ({ ...prev, [input.id]: e.target.value }))}
                  placeholder={input.placeholder}
                  className="w-full px-3 py-2 text-sm border border-[#E7E5E4] dark:border-[#2E2822] rounded-lg bg-white dark:bg-[#221E1B] text-[#1C1917] dark:text-[#F0EBE6] placeholder-[#A8A29E] focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              )}
            </div>
          ))}
        </div>

        <div className="p-4 border-t border-[#EDE8E1] dark:border-[#2E2822]">
          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 mb-2">{error}</p>
          )}
          {progress && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mb-2 font-medium">
              처리 중 {progress.current} / {progress.total}...
            </p>
          )}
          {isLoading ? (
            <div className="flex gap-2">
              <div className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-amber-300 dark:bg-amber-800 text-white font-bold rounded-lg text-sm">
                <Zap className="w-4 h-4 animate-pulse" />
                {progress ? `처리 중 ${progress.current}/${progress.total}` : 'AI 생성 중...'}
              </div>
              <button
                onClick={handleCancel}
                className="flex items-center justify-center gap-1 px-3 py-2.5 bg-[#EDE8E1] hover:bg-[#E7E5E4] dark:bg-[#2E2822] dark:hover:bg-[#3A332D] text-[#44403C] dark:text-[#C4B8B0] font-semibold rounded-lg text-sm transition-colors"
                title="생성 취소"
              >
                <X className="w-4 h-4" />
                취소
              </button>
            </div>
          ) : (
            <button
              onClick={handleGenerate}
              className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-lg text-sm transition-colors"
            >
              <Zap className="w-4 h-4" />
              생성
            </button>
          )}
        </div>
      </div>
      )}

      {/* 우측 결과 패널 */}
      <div data-mobile-result className="compact:min-h-[75vh] flex-1 overflow-hidden flex flex-col bg-[#FAF9F7] dark:bg-[#171210]">
        {result ? (
          <div className="flex-1 overflow-hidden p-4">
            <GeneratedDisplay content={result} title={tool.name} model={resultModel} reviewKind={reviewKindByCategory[tool.category] ?? 'document'} />
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-center p-8">
            <div>
              <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center mx-auto mb-4">
                <Zap className="w-7 h-7 text-amber-500" />
              </div>
              <p className="text-sm font-semibold text-[#44403C] dark:text-[#C4B8B0] mb-1">왼쪽에서 정보를 입력하고 생성을 눌러주세요</p>
              <p className="text-xs text-[#A8A29E] dark:text-[#6B5E57]">파일을 여러 개 올리면 순서대로 처리됩니다.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default MyToolRunner;
