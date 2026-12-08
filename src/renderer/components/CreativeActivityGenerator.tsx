
import React, { useState, useRef, useEffect } from 'react';
import { notifyToast } from '../lib/toast';
import { HelpCircle, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTour } from '../TourContext';
import { SchoolLevel, LengthOption, LengthUnit, StudentCreativeActivityData, Student, AppMode } from '../types';
import { CREATIVE_ACTIVITY_TAGS } from '../constants';
import { generateCreativeActivityReport, parseAnnualPlanFromImages, parseAnnualPlanFromDocuments, parseStudentObservationFromFiles } from '../services/geminiService';
import { useGlobalState } from '../GlobalStateContext';
import { queueViolationWarning } from '../lib/guidelineCompliance';
import { useGenerationTracker } from '../hooks/useGenerationTracker';
import { playSuccessSound } from '../lib/soundEffect';
import { saveHistory, getHistoryGroupsForContext } from '../lib/generationHistory';
import { getStudentGenerationExtras } from '../lib/generationSafety';
import { prepareAndRunWithAbort } from '../lib/cancellation';
import { applyScopedRegenerationResult, RegenerationRequestRegistry } from '../lib/regenerationResult';
import { loadByteLimits, DEFAULT_BYTE_LIMITS, RecordKind } from '../lib/textLength';
import { toCsv } from '../lib/csv';
import { ByteCountBadge } from './ByteCountBadge';
import { ReviewChecklist } from './ReviewChecklist';
import { AiReviewButton } from './AiReviewButton';
import { describeRecordSource } from '../lib/recordRules';
import { nodesToText, textToNodes } from '../lib/aiReview';
import { loadStudentRoster, RosterEntry } from '../lib/studentRoster';
import { RosterNameHint } from './RosterNameHint';
import { useIsMobile } from '../lib/useIsMobile';
import { copyPlainTextToClipboard } from '../lib/clipboard';

interface Props {
  schoolLevel: SchoolLevel;
}

interface DuplicateResult {
  sentence: string;
  students: string[];
}

// 2022 개정 교육과정 창체 3개 영역(2026 기재요령). 봉사활동은 특기사항 없이 실적만 입력하므로 새로 고를 수 없게 했다.
const ACTIVITY_DOMAINS = ['자율·자치활동', '동아리활동', '진로활동'];
// 이전 버전에서 저장한 '자율활동'·'봉사활동' 활동도 그대로 열 수 있게 현재 값은 목록에 남긴다.
const domainOptions = (current: string) => (current && !ACTIVITY_DOMAINS.includes(current) ? [...ACTIVITY_DOMAINS, current] : ACTIVITY_DOMAINS);
const regenerationKey = (scope: string, studentId: string) => `${scope}\0${studentId}`;

const CreativeActivityGenerator: React.FC<Props> = ({ schoolLevel }) => {
  // 휴대폰에서는 학생 목록 접기를 쓰지 않는다(목록이 위, 입력이 아래로 쌓인다).
  const isMobile = useIsMobile();
  const { startTour } = useTour();
  const { state, setState, isGlobalGenerating, setIsGlobalGenerating, setGlobalProgress, globalProgress, showToast } = useGlobalState();
  const { startGeneration, endGeneration, updateProgress, isCancelRequested, callWithAbort } = useGenerationTracker(AppMode.CREATIVE_ACTIVITY_GENERATOR);
  const creativeState = state.creative;

  // Local UI State
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatingIds, setGeneratingIds] = useState<Set<string>>(new Set());
  const regenerationRequestsRef = useRef(new RegenerationRequestRegistry());
  const stateRef = useRef(state);
  stateRef.current = state;
  const wasGeneratingCreative = useRef(false);

  useEffect(() => {
    const isNow = generatingIds.size > 0;
    if (isNow && !wasGeneratingCreative.current) { startGeneration(); wasGeneratingCreative.current = true; }
    else if (!isNow && wasGeneratingCreative.current) { endGeneration(); wasGeneratingCreative.current = false; }
  }, [generatingIds.size]);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [duplicateResults, setDuplicateResults] = useState<DuplicateResult[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set());
  const [studentPanelCollapsed, setStudentPanelCollapsed] = useState(false);

  // UI State for Adding New Activity
  const [isAddingActivity, setIsAddingActivity] = useState(false);
  const [newActivityName, setNewActivityName] = useState('');
  const [newActivityDomain, setNewActivityDomain] = useState('자율·자치활동');

  // UI State for Annual Plan Image Parsing
  const [isAnalyzingPlan, setIsAnalyzingPlan] = useState(false);
  const planFileInputRef = useRef<HTMLInputElement>(null);

  // UI State for Individual Student Observation File Analysis
  const [isAnalyzingObservation, setIsAnalyzingObservation] = useState(false);
  const observationFileInputRef = useRef<HTMLInputElement>(null);

  // NEIS 입력 상한(설정에서 조정 가능). 조회 전에는 기본값으로 표시한다.
  const [byteLimits, setByteLimits] = useState<Record<RecordKind, number>>(DEFAULT_BYTE_LIMITS);
  useEffect(() => {
    let cancelled = false;
    loadByteLimits(schoolLevel).then(limits => { if (!cancelled) setByteLimits(limits); });
    return () => { cancelled = true; };
  }, [schoolLevel]);

  // 설정에 등록한 학생 번호-이름 명렬표(로컬 전용). 번호로 입력했을 때 실명 힌트를 보여주는 데만 쓴다.
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  useEffect(() => {
    let cancelled = false;
    loadStudentRoster().then(entries => { if (!cancelled) setRoster(entries); });
    return () => { cancelled = true; };
  }, []);

  // Helper to update creative state
  const updateCreativeState = (updates: Partial<typeof state.creative>) => {
    setState(prev => ({
      ...prev,
      creative: { ...prev.creative, ...updates }
    }));
  };

  // --- Persistence Logic ---
  useEffect(() => {
    if (creativeState.currentActivityName) {
      updateCreativeState({
        dataStore: {
          ...creativeState.dataStore,
          [creativeState.currentActivityName]: {
            type: creativeState.currentActivityType,
            annualPlan: creativeState.currentAnnualPlan,
            students: creativeState.activeStudents
          }
        }
      });
    }
  }, [creativeState.activeStudents, creativeState.currentAnnualPlan, creativeState.currentActivityType]);

  // Switch Activity handler
  const switchActivity = (activityName: string) => {
    if (isGenerating) {
        notifyToast({ type: 'warning', title: "생성 중에는 활동을 전환할 수 없습니다." });
        return;
    }

    if (activityName === creativeState.currentActivityName) return;

    const currentDataStore = { ...creativeState.dataStore };
    if (creativeState.currentActivityName) {
        currentDataStore[creativeState.currentActivityName] = {
            type: creativeState.currentActivityType,
            annualPlan: creativeState.currentAnnualPlan,
            students: creativeState.activeStudents
        };
    }

    const savedData = currentDataStore[activityName];

    if (savedData) {
        const hasGeneratedContent = savedData.students.some(s => s.generatedContent && s.generatedContent.trim().length > 0);
        const nextStep = hasGeneratedContent ? 'RESULT' : 'ACTIVITY_SETUP';

        updateCreativeState({
            dataStore: currentDataStore,
            currentActivityName: activityName,
            currentActivityType: savedData.type,
            currentAnnualPlan: savedData.annualPlan,
            activeStudents: savedData.students,
            currentStudentIndex: 0,
            step: nextStep
        });
    }
  };

  // Create new Activity
  const createNewActivity = () => {
      if (!newActivityName.trim()) {
          notifyToast({ type: 'warning', title: "활동명을 입력해주세요." });
          return;
      }
      if (creativeState.dataStore[newActivityName]) {
          notifyToast({ type: 'warning', title: "이미 존재하는 활동명입니다." });
          return;
      }

      const initializedStudents = creativeState.commonStudents.map(s => ({
          id: s.id,
          name: s.name,
          selectedTags: [],
          additionalContext: '',
          generatedContent: undefined,
          selected: false
      }));

      const currentDataStore = { ...creativeState.dataStore };
      
      if (creativeState.currentActivityName) {
          currentDataStore[creativeState.currentActivityName] = {
              type: creativeState.currentActivityType,
              annualPlan: creativeState.currentAnnualPlan,
              students: creativeState.activeStudents
          };
      }

      currentDataStore[newActivityName] = {
          type: newActivityDomain,
          annualPlan: '',
          students: initializedStudents
      };

      updateCreativeState({
          dataStore: currentDataStore,
          currentActivityName: newActivityName,
          currentActivityType: newActivityDomain,
          currentAnnualPlan: '',
          activeStudents: initializedStudents,
          currentStudentIndex: 0,
          step: 'ACTIVITY_SETUP'
      });

      setIsAddingActivity(false);
      setNewActivityName('');
      setNewActivityDomain('자율·자치활동');
  };

  const deleteActivity = (e: React.MouseEvent, activityName: string) => {
      e.stopPropagation();
      if (!window.confirm(`'${activityName}' 활동을 정말 삭제하시겠습니까? 입력된 모든 데이터가 사라집니다.`)) return;
      regenerationRequestsRef.current.invalidateScope(activityName);
      setGeneratingIds(prev => new Set([...prev].filter(id => !id.startsWith(`${activityName}\0`))));

      const newDataStore = { ...creativeState.dataStore };
      delete newDataStore[activityName];

      let nextActivity = '';
      let nextType = '자율·자치활동';
      let nextPlan = '';
      let nextStudents: StudentCreativeActivityData[] = [];
      let nextStep: any = 'ACTIVITY_SETUP';

      const remainingKeys = Object.keys(newDataStore);
      if (remainingKeys.length > 0) {
          nextActivity = remainingKeys[0];
          const saved = newDataStore[nextActivity];
          nextType = saved.type;
          nextPlan = saved.annualPlan;
          nextStudents = saved.students;
          
          const hasContent = nextStudents.some(s => s.generatedContent && s.generatedContent.trim().length > 0);
          nextStep = hasContent ? 'RESULT' : 'ACTIVITY_SETUP';
      } else {
           nextStudents = creativeState.commonStudents.map(s => ({
              id: s.id, name: s.name, selectedTags: [], additionalContext: '', selected: false
           }));
      }

      updateCreativeState({
          dataStore: newDataStore,
          currentActivityName: nextActivity,
          currentActivityType: nextType,
          currentAnnualPlan: nextPlan,
          activeStudents: nextStudents,
          step: nextStep
      });
  };

  const syncStudentsWithCommon = () => {
    if (!window.confirm("공통 학생 명단에 입력된 이름으로 현재 활동의 학생 이름을 업데이트하시겠습니까?\n(기존에 작성한 개별 기록은 유지됩니다.)")) {
      return;
    }
    regenerationRequestsRef.current.invalidateScope(creativeState.currentActivityName);
    setGeneratingIds(prev => new Set([...prev].filter(id => !id.startsWith(`${creativeState.currentActivityName}\0`))));

    const updatedActiveStudents = creativeState.commonStudents.map((commonStudent, index) => {
      const existingStudent = creativeState.activeStudents[index];
      if (existingStudent) {
        return { ...existingStudent, name: commonStudent.name }; 
      }
      return {
        id: commonStudent.id,
        name: commonStudent.name,
        selectedTags: [],
        additionalContext: '',
        selected: false
      };
    });

    updateCreativeState({ activeStudents: updatedActiveStudents });
  };

  const getCompletenessScore = (student: StudentCreativeActivityData): number => {
    let score = 0;
    score += student.selectedTags.length;
    score += Math.min(2, Math.floor((student.additionalContext?.length || 0) / 20));
    return score;
  };

  const renderCompletenessDots = (student: StudentCreativeActivityData) => {
    const score = getCompletenessScore(student);
    const maxDots = 5;
    const dotsToShow = Math.min(score, maxDots);
    
    if (dotsToShow === 0) return null;

    return (
      <div className="flex space-x-0.5">
        {Array.from({ length: dotsToShow }).map((_, i) => (
          <div key={i} className="w-1.5 h-1.5 rounded-full bg-orange-500 dark:bg-orange-400" />
        ))}
      </div>
    );
  };

  const handlePlanImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    setIsAnalyzingPlan(true);
    const base64Images: string[] = [];
    const textChunks: string[] = [];
    const pdfParts: Array<{ data: string; mimeType: string }> = [];

    try {
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const name = file.name.toLowerCase();

            if (file.type.startsWith('image/')) {
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve((reader.result as string).split(',')[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(file);
                });
                base64Images.push(base64);

            } else if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve((reader.result as string).split(',')[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(file);
                });
                pdfParts.push({ data: base64, mimeType: 'application/pdf' });

            } else if (name.endsWith('.hwpx')) {
                try {
                    const { extractTextFromHwpx } = await import('../lib/hwpx-parser');
                    const text = await extractTextFromHwpx(file);
                    if (text.trim()) textChunks.push(text.trim());
                } catch {
                    notifyToast({ type: 'error', title: `${file.name}: HWPX 텍스트 추출 실패. 다른 형식으로 시도해 주세요.` });
                }

            } else if (name.endsWith('.hwp')) {
                notifyToast({ type: 'warning', title: `${file.name}: HWP(구형) 파일은 직접 읽기가 어렵습니다. HWPX 또는 PDF로 변환 후 업로드해 주세요.` });
            }
        }

        let extractedText = '';

        if (base64Images.length > 0) {
            const t = await parseAnnualPlanFromImages(base64Images);
            if (t) extractedText += (extractedText ? '\n\n' : '') + t;
        }

        if (pdfParts.length > 0) {
            const t = await parseAnnualPlanFromDocuments(pdfParts);
            if (t) extractedText += (extractedText ? '\n\n' : '') + t;
        }

        if (textChunks.length > 0) {
            extractedText += (extractedText ? '\n\n' : '') + textChunks.join('\n\n');
        }

        if (extractedText) {
            const newPlan = creativeState.currentAnnualPlan
                ? creativeState.currentAnnualPlan + '\n\n' + extractedText
                : extractedText;
            updateCreativeState({ currentAnnualPlan: newPlan });
        } else {
            notifyToast({ type: 'error', title: '파일에서 내용을 추출하지 못했습니다.' });
        }

    } catch (err) {
        const error = err as any;
        console.error(error instanceof Error ? error.message : String(error));
        notifyToast({ type: 'error', title: '파일 분석 중 오류가 발생했습니다.' });
    } finally {
        setIsAnalyzingPlan(false);
        if (planFileInputRef.current) planFileInputRef.current.value = '';
    }
  };

  const handlePlanPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData.items;
    const files: File[] = [];

    for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
            const file = items[i].getAsFile();
            if (file) files.push(file);
        }
    }

    if (files.length > 0) {
        e.preventDefault();
        const dt = new DataTransfer();
        files.forEach(file => dt.items.add(file));
        await handlePlanImages(dt.files);
    }
  };

  const handleCountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value);
    if (!isNaN(val) && val > 0) {
      updateCreativeState({ studentCount: val });
    }
  };

  const handleNameInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    updateCreativeState({ nameInput: e.target.value });
  };

  const initializeCommonStudents = () => {
    regenerationRequestsRef.current.invalidateAll();
    setGeneratingIds(new Set());
    const names = creativeState.nameInput
      .split(/,|\n/)
      .map(s => s.trim())
      .filter(s => s.length > 0);

    let newCommonStudents: Student[] = [];
    const count = names.length > 0 ? names.length : creativeState.studentCount;

    if (names.length > 0) {
        newCommonStudents = names.map((name, i) => ({ id: String(Date.now() + i), name }));
    } else {
        newCommonStudents = Array.from({ length: count }, (_, i) => ({ id: String(Date.now() + i), name: `학생 ${i + 1}` }));
    }

    let newDataStore = { ...creativeState.dataStore };

    setState(prev => ({
        ...prev,
        creative: {
            ...prev.creative,
            studentCount: count,
            commonStudents: newCommonStudents,
            step: 'ACTIVITY_SETUP',
            dataStore: newDataStore,
        },
        opinion: { ...prev.opinion, nameInput: creativeState.nameInput, studentCount: count },
        subject: { ...prev.subject, nameInput: creativeState.nameInput, studentCount: count },
        sports: { ...prev.sports, nameInput: creativeState.nameInput, studentCount: count }
    }));
  };

  const toggleTag = (tag: string) => {
    if (isGlobalGenerating) return;
    const newStudents = [...creativeState.activeStudents];
    const student = newStudents[creativeState.currentStudentIndex];
    const selectedTags = student.selectedTags.includes(tag)
      ? student.selectedTags.filter(t => t !== tag)
      : [...student.selectedTags, tag];
    newStudents[creativeState.currentStudentIndex] = { ...student, selectedTags };
    updateCreativeState({ activeStudents: newStudents });
  };

  const handleIndividualContextChange = (text: string) => {
    const newStudents = [...creativeState.activeStudents];
    const idx = creativeState.currentStudentIndex;
    newStudents[idx] = { ...newStudents[idx], additionalContext: text };
    updateCreativeState({ activeStudents: newStudents });
  };

  const handleObservationFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const invalid = files.find(f => !f.type.startsWith('image/') && f.type !== 'application/pdf');
    if (invalid) {
      notifyToast({ type: 'warning', title: '이미지 파일 또는 PDF 파일만 업로드 가능합니다.' });
      if (observationFileInputRef.current) observationFileInputRef.current.value = '';
      return;
    }

    setIsAnalyzingObservation(true);
    try {
      const filesToAnalyze = await Promise.all(files.map(file => new Promise<{ data: string; mimeType: string }>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ data: (reader.result as string).split(',')[1], mimeType: file.type });
        reader.onerror = reject;
        reader.readAsDataURL(file);
      })));

      const extractedText = await parseStudentObservationFromFiles(filesToAnalyze, '창의적 체험활동 특기사항 - 개별 특이사항');
      if (!extractedText.trim()) {
        notifyToast({ type: 'warning', title: '파일에서 관찰 내용을 분석하지 못했습니다.' });
        return;
      }

      const current = creativeState.activeStudents[creativeState.currentStudentIndex]?.additionalContext || '';
      handleIndividualContextChange(current ? `${current}\n\n${extractedText.trim()}` : extractedText.trim());
      notifyToast({ type: 'success', title: '학생 기록물 분석이 완료되었습니다. 내용을 확인해주세요.' });
    } catch (err: any) {
      console.error('Observation File Analysis Error:', err);
      notifyToast({ type: 'error', title: '파일 분석 중 오류가 발생했습니다.' });
    } finally {
      setIsAnalyzingObservation(false);
      if (observationFileInputRef.current) observationFileInputRef.current.value = '';
    }
  };

  const toggleSelection = (index: number) => {
    if (isGlobalGenerating) return;
    const newStudents = [...creativeState.activeStudents];
    newStudents[index] = { ...newStudents[index], selected: !newStudents[index].selected };
    updateCreativeState({ activeStudents: newStudents });
  };

  const toggleAllSelection = (checked: boolean) => {
    if (isGlobalGenerating) return;
    const newStudents = creativeState.activeStudents.map(s => ({ ...s, selected: checked }));
    updateCreativeState({ activeStudents: newStudents });
  };

  const handleGenerateAll = async () => {
    if (!creativeState.currentActivityName) return;

    startGeneration(0);
    setIsGlobalGenerating(true);
    setIsGenerating(true);
    setGlobalProgress(0);
    const newStudents = [...creativeState.activeStudents];
    let completedCount = 0;

    try {
        for (let i = 0; i < newStudents.length; i++) {
            if (isCancelRequested()) break;
            const student = newStudents[i];
            try {
              const { text: result, model, privacyApplied } = await prepareAndRunWithAbort(
                callWithAbort,
                () => getStudentGenerationExtras(student.name),
                extras => generateCreativeActivityReport({
                  schoolLevel,
                  studentName: student.name,
                  activityName: creativeState.currentActivityName,
                  activityType: creativeState.currentActivityType,
                  annualPlan: creativeState.currentAnnualPlan || "특이사항 없음",
                  keywords: student.selectedTags,
                  additionalContext: student.additionalContext,
                  lengthOption: creativeState.lengthOption,
                  customLength: creativeState.customLength,
                  lengthUnit: creativeState.lengthUnit,
                  ...extras
                }),
              );
              newStudents[i] = { ...newStudents[i], generatedContent: result, generatedModel: model, privacyApplied };
              queueViolationWarning(showToast, newStudents[i].name, result);
              saveHistory('creative', student.name, result, creativeState.currentActivityName);
              completedCount++;
              const pct = Math.round((completedCount / newStudents.length) * 100);
              updateProgress(pct);
              setGlobalProgress(pct);
            } catch (err) {
              if (err instanceof Error && err.message === 'CANCELLED') break;
              throw err;
            }
        }

        if (!isCancelRequested()) playSuccessSound();
        updateCreativeState({ activeStudents: newStudents, step: 'RESULT' });
    } catch (err: any) {
        if (!(err instanceof Error && err.message === 'CANCELLED')) {
          console.error(err instanceof Error ? err.message : String(err));
          notifyToast({ type: 'error', title: "생성 중 오류가 발생했습니다." });
        }
        updateCreativeState({ activeStudents: newStudents, step: 'RESULT' });
    } finally {
        endGeneration();
        setIsGlobalGenerating(false);
        setIsGenerating(false);
        setGlobalProgress(0);
    }
  };

  const handleGenerateSelected = async () => {
    const selectedIndices = creativeState.activeStudents
        .map((s, i) => s.selected ? i : -1)
        .filter(i => i !== -1);

    if (selectedIndices.length === 0) {
        notifyToast({ type: 'warning', title: "선택된 학생이 없습니다." });
        return;
    }

    if (!creativeState.currentActivityName) return;

    startGeneration(0);
    setIsGlobalGenerating(true);
    setIsGenerating(true);
    setGlobalProgress(0);
    const newStudents = [...creativeState.activeStudents];
    let completedCount = 0;

    try {
        for (let i = 0; i < selectedIndices.length; i++) {
            if (isCancelRequested()) break;
            const index = selectedIndices[i];
            const student = newStudents[index];
            try {
              const { text: result, model, privacyApplied } = await prepareAndRunWithAbort(
                callWithAbort,
                () => getStudentGenerationExtras(student.name),
                extras => generateCreativeActivityReport({
                  schoolLevel,
                  studentName: student.name,
                  activityName: creativeState.currentActivityName,
                  activityType: creativeState.currentActivityType,
                  annualPlan: creativeState.currentAnnualPlan || "특이사항 없음",
                  keywords: student.selectedTags,
                  additionalContext: student.additionalContext,
                  lengthOption: creativeState.lengthOption,
                  customLength: creativeState.customLength,
                  lengthUnit: creativeState.lengthUnit,
                  ...extras
                }),
              );
              newStudents[index] = { ...newStudents[index], generatedContent: result, generatedModel: model, privacyApplied };
              queueViolationWarning(showToast, newStudents[index].name, result);
              saveHistory('creative', student.name, result, creativeState.currentActivityName);
              completedCount++;
              const pct = Math.round((completedCount / selectedIndices.length) * 100);
              updateProgress(pct);
              setGlobalProgress(pct);
            } catch (err) {
              if (err instanceof Error && err.message === 'CANCELLED') break;
              throw err;
            }
        }

        if (!isCancelRequested()) playSuccessSound();
        updateCreativeState({ activeStudents: newStudents, step: 'RESULT' });
    } catch (err: any) {
        if (!(err instanceof Error && err.message === 'CANCELLED')) {
          console.error(err instanceof Error ? err.message : String(err));
          notifyToast({ type: 'error', title: "생성 중 오류가 발생했습니다." });
        }
        updateCreativeState({ activeStudents: newStudents, step: 'RESULT' });
    } finally {
        endGeneration();
        setIsGlobalGenerating(false);
        setIsGenerating(false);
        setGlobalProgress(0);
    }
  };

  const handleRegenerateOne = async (index: number) => {
    const student = creativeState.activeStudents[index];
    const activityName = creativeState.currentActivityName;
    const generationId = regenerationKey(activityName, student.id);
    const request = regenerationRequestsRef.current.begin({
      scope: activityName,
      studentId: student.id,
      expectedContent: student.generatedContent,
    });
    setGeneratingIds((prev: Set<string>) => new Set(prev).add(generationId));
    
    const avoidPhrases = student.generatedContent 
        ? student.generatedContent.split(/(?<=[.?!])\s+/).map(s => s.trim()).filter(s => s.length > 10)
        : [];

    try {
      const { text: result, model, privacyApplied } = await prepareAndRunWithAbort(
        callWithAbort,
        () => getStudentGenerationExtras(student.name),
        extras => generateCreativeActivityReport({
        schoolLevel,
        studentName: student.name,
        activityName,
        activityType: creativeState.currentActivityType,
        annualPlan: creativeState.currentAnnualPlan || "특이사항 없음",
        keywords: student.selectedTags,
        additionalContext: student.additionalContext,
        lengthOption: creativeState.lengthOption,
        customLength: creativeState.customLength,
        lengthUnit: creativeState.lengthUnit,
        avoidPhrases,
        ...extras
        }),
      );

      const generatedResult = { generatedContent: result, generatedModel: model, privacyApplied };
      const latestCreative = stateRef.current.creative;
      const preview = applyScopedRegenerationResult(
        regenerationRequestsRef.current,
        {
          currentScope: latestCreative.currentActivityName,
          activeStudents: latestCreative.activeStudents,
          dataStore: latestCreative.dataStore,
        },
        request,
        generatedResult,
      );
      if (!preview.applied) return;

      setState(prev => {
        const applied = applyScopedRegenerationResult(
          regenerationRequestsRef.current,
          {
            currentScope: prev.creative.currentActivityName,
            activeStudents: prev.creative.activeStudents,
            dataStore: prev.creative.dataStore,
          },
          request,
          generatedResult,
        );
        if (!applied.applied) return prev;
        return {
          ...prev,
          creative: {
            ...prev.creative,
            activeStudents: applied.activeStudents,
            dataStore: applied.dataStore,
          },
        };
      });
      queueViolationWarning(showToast, student.name, result);
      saveHistory('creative', student.name, result, activityName);
      playSuccessSound();
    } catch (err: any) {
      const error = err;
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (errorMessage !== 'CANCELLED') {
        console.error(errorMessage);
        notifyToast({ type: 'error', title: "재생성 중 오류가 발생했습니다." });
      }
    } finally {
      if (regenerationRequestsRef.current.isCurrent(request)) {
        setGeneratingIds((prev: Set<string>) => {
          const next = new Set(prev);
          next.delete(generationId);
          return next;
        });
      }
    }
  };

  const handleResultChange = (index: number, text: string) => {
    const studentId = creativeState.activeStudents[index].id;
    const generationId = regenerationKey(creativeState.currentActivityName, studentId);
    regenerationRequestsRef.current.invalidate({ scope: creativeState.currentActivityName, studentId });
    setGeneratingIds(prev => {
      const next = new Set(prev);
      next.delete(generationId);
      return next;
    });
    const newStudents = [...creativeState.activeStudents];
    newStudents[index] = { ...newStudents[index], generatedContent: text };
    updateCreativeState({ activeStudents: newStudents });
  };

  const handleCopy = async (text: string, id: string) => {
    if (!text) return;
    if (!await copyPlainTextToClipboard(text)) {
      notifyToast({ type: 'error', title: '클립보드 복사에 실패했습니다.' });
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // 현재 활동의 모든 학생 결과를 한 번에 클립보드에 복사
  const handleCopyAll = async () => {
    const text = creativeState.activeStudents
      .filter(s => s.generatedContent)
      .map(s => `[${s.name}]\n${s.generatedContent}`)
      .join('\n\n');
    if (!text) return;
    if (!await copyPlainTextToClipboard(text)) {
      notifyToast({ type: 'error', title: '클립보드 복사에 실패했습니다.' });
      return;
    }
    setCopiedId('__ALL__');
    setTimeout(() => setCopiedId(null), 2000);
  };

  const checkDuplicates = () => {
    try {
      const sentenceMap = new Map<string, string[]>();
      
      creativeState.activeStudents.forEach(student => {
        if (!student.generatedContent) return;
        const sentences = student.generatedContent
          .replace(/([.?!])\s+/g, "$1|")
          .split("|")
          .map(s => s.trim())
          .filter(s => s.length > 10);

        const uniqueSentences = new Set(sentences);
        
        uniqueSentences.forEach(sentence => {
          if (!sentenceMap.has(sentence)) {
            sentenceMap.set(sentence, []);
          }
          sentenceMap.get(sentence)!.push(student.name);
        });
      });

      const duplicates: DuplicateResult[] = [];
      sentenceMap.forEach((names, sentence) => {
        if (names.length > 1) {
          duplicates.push({ sentence, students: names });
        }
      });

      setDuplicateResults(duplicates);
      setShowDuplicateModal(true);
    } catch (error) {
      console.error("Duplicate check error:", String(error));
      notifyToast({ type: 'error', title: "중복 검사 중 오류가 발생했습니다." });
    }
  };

  const downloadExcel = async () => {
    try {
        const rows: string[][] = [];
        const header = ['활동유형', '활동명', '학생명', '생성된 특기사항', '연간계획', '선택된 키워드', '개별 활동내용'];
        Object.keys(creativeState.dataStore).forEach(actName => {
            const data = creativeState.dataStore[actName];
            const type = data.type || '기타';
            data.students.forEach(s => {
                rows.push([type, actName, s.name, s.generatedContent || '', data.annualPlan || '', (s.selectedTags || []).join(', '), s.additionalContext || '']);
            });
        });
        if (rows.length === 0) { notifyToast({ type: 'warning', title: "다운로드할 데이터가 없습니다." }); return; }
        await window.electronAPI.saveCsv(toCsv([header, ...rows]), `창체특기사항_전체_${new Date().toISOString().slice(0,10)}.csv`);
    } catch (e) {
        console.error("CSV download error:", e);
        notifyToast({ type: 'error', title: "파일 생성 중 오류가 발생했습니다." });
    }
  };

  const renderActivityTabs = () => {
      const tabs = Object.keys(creativeState.dataStore);
      if (tabs.length === 0 && !creativeState.currentActivityName) return null;
      const allTabs = [...tabs];
      if (creativeState.currentActivityName && !allTabs.includes(creativeState.currentActivityName)) {
          allTabs.push(creativeState.currentActivityName);
      }
      return (
        <div className="flex items-center space-x-2 overflow-x-auto pb-2 mb-4 scrollbar-hide">
            {allTabs.map((act) => (
                <div key={act} className="relative group">
                    <button
                        onClick={() => switchActivity(act)}
                        disabled={isGenerating}
                        className={`px-4 py-2 pr-8 rounded-lg text-sm font-bold whitespace-nowrap transition-all border ${
                            creativeState.currentActivityName === act
                                ? 'bg-orange-500 text-white border-orange-500 shadow-md'
                                : 'bg-white dark:bg-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#EDE8E1] dark:hover:bg-[#3A332D]'
                        } ${isGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                        {act}
                    </button>
                    <button
                        onClick={(e) => deleteActivity(e, act)}
                        disabled={isGlobalGenerating}
                        className={`absolute right-1 top-1/2 transform -translate-y-1/2 p-1 rounded-full text-[#A8A29E] hover:text-white hover:bg-red-500/50 transition-colors ${isGlobalGenerating ? 'hidden' : ''}`}
                        title="활동 삭제"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3">
                            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                        </svg>
                    </button>
                </div>
            ))}
            {!isAddingActivity ? (
                <button
                    onClick={() => {
                        if (isGlobalGenerating) return;
                        setIsAddingActivity(true);
                    }}
                    disabled={isGlobalGenerating}
                    className={`px-3 py-2 rounded-lg bg-[#EDE8E1] dark:bg-[#221E1B] text-[#78716C] dark:text-[#9C8F87] border border-dashed border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#EDE8E1] dark:hover:bg-[#2E2822] transition-colors flex items-center whitespace-nowrap ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-4 h-4 mr-1">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                    </svg>
                    활동 추가
                </button>
            ) : (
                <div className="flex items-center space-x-2 bg-white dark:bg-[#221E1B] border border-orange-500/50 rounded-lg p-1 animate-in fade-in zoom-in duration-200 shadow-lg">
                    <select
                        value={newActivityDomain}
                        onChange={(e) => setNewActivityDomain(e.target.value)}
                        className="text-xs py-1 pl-2 pr-6 border-none bg-[#EDE8E1] dark:bg-[#2E2822] rounded focus:ring-0 text-[#1C1917] dark:text-[#F0EBE6] cursor-pointer"
                    >
                        {ACTIVITY_DOMAINS.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <input 
                        type="text" 
                        value={newActivityName}
                        onChange={(e) => setNewActivityName(e.target.value)}
                        placeholder="새 활동명"
                        className="text-xs py-1 px-2 w-24 border-none focus:ring-0 bg-transparent text-[#1C1917] dark:text-[#F0EBE6]"
                        autoFocus
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') createNewActivity();
                            if (e.key === 'Escape') setIsAddingActivity(false);
                        }}
                    />
                    <button onClick={createNewActivity} className="p-1 text-emerald-600 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-900/30 rounded">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" /></svg>
                    </button>
                    <button onClick={() => setIsAddingActivity(false)} className="p-1 text-rose-600 hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-900/30 rounded">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4"><path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" /></svg>
                    </button>
                </div>
            )}
        </div>
      );
  };

  const nextStep = () => {
    if (creativeState.step === 'STUDENT_SETUP') {
        initializeCommonStudents();
    } else if (creativeState.step === 'ACTIVITY_SETUP') {
        const actName = creativeState.currentActivityName.trim();
        if (!actName) {
            notifyToast({ type: 'warning', title: "활동명을 입력해주세요." });
            return;
        }
        
        // Ensure activeStudents is automatically populated from commonStudents if it's empty
        let studentsToUse = creativeState.activeStudents;
        if (studentsToUse.length === 0 || (creativeState.commonStudents.length > 0 && studentsToUse.length !== creativeState.commonStudents.length)) {
            studentsToUse = creativeState.commonStudents.map(s => ({
                id: s.id,
                name: s.name,
                selectedTags: [],
                additionalContext: '',
                selected: false
            }));
        }

        updateCreativeState({ 
            step: 'INDIVIDUAL_CONTEXT', 
            currentStudentIndex: 0,
            activeStudents: studentsToUse
        });
    }
  };

  return (
    <div className="bg-white dark:bg-[#221E1B] h-full flex flex-col transition-colors relative">
      <div data-tour="creative-gen-header" className="bg-white/80 dark:bg-[#221E1B]/80 backdrop-blur-sm p-4 border-b border-[#EDE8E1] dark:border-[#2E2822] sticky top-0 z-10">
        <div className="flex justify-between items-center">
            <div className="flex items-center">
                <div className="w-10 h-10 bg-orange-100 dark:bg-orange-900/30 rounded-xl flex items-center justify-center text-orange-600 dark:text-orange-400 mr-3 shadow-sm">
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-6 h-6">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" />
                    </svg>
                </div>
                <div>
                    <h2 className="font-bold text-[#1C1917] dark:text-[#F0EBE6] text-lg">창의적 체험활동 특기사항</h2>
                    <div className="flex items-center space-x-2 text-xs text-[#78716C] dark:text-[#9C8F87] font-medium hidden sm:flex">
                        <span className={creativeState.step === 'STUDENT_SETUP' ? 'text-orange-600 dark:text-orange-400 font-bold' : ''}>1. 인원 설정</span>
                        <span>&gt;</span>
                        <span className={creativeState.step === 'ACTIVITY_SETUP' ? 'text-orange-600 dark:text-orange-400 font-bold' : ''}>2. 활동 설정</span>
                        <span>&gt;</span>
                        <span className={creativeState.step === 'INDIVIDUAL_CONTEXT' ? 'text-orange-600 dark:text-orange-400 font-bold' : ''}>3. 개별 기록</span>
                        <span>&gt;</span>
                        <span className={creativeState.step === 'RESULT' ? 'text-orange-600 dark:text-orange-400 font-bold' : ''}>4. 결과</span>
                    </div>
                </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => startTour('creative-gen')}
                className="flex items-center gap-1 text-xs text-orange-600 hover:text-orange-800 dark:text-orange-400 px-2 py-1 rounded hover:bg-orange-50 dark:hover:bg-orange-900/20 transition-colors compact:whitespace-nowrap compact:shrink-0"
              >
                <HelpCircle className="w-3 h-3" />튜토리얼
              </button>
              {creativeState.step === 'RESULT' && (
                <button
                  onClick={() => updateCreativeState({ step: 'INDIVIDUAL_CONTEXT' })}
                  disabled={isGlobalGenerating}
                  className={`compact:whitespace-nowrap text-sm text-[#78716C] underline hover:text-orange-600 ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                    수정하기
                </button>
              )}
            </div>
        </div>
      </div>

      <div className="flex-1 overflow-hidden flex flex-col">
         {creativeState.step === 'STUDENT_SETUP' && (
             <div data-tour="creative-gen-setup" className="flex-1 overflow-y-auto p-8">
                <div className="max-w-2xl mx-auto space-y-8">
                    <div>
                        <label className="block text-lg font-bold text-[#44403C] dark:text-[#C4B8B0] mb-4">
                            생성할 전체 학생 수는 몇 명인가요?
                        </label>
                        <div className="flex items-center space-x-4 bg-[#FAF9F7] dark:bg-[#221E1B] p-6 rounded-2xl border border-dashed border-[#E7E5E4] dark:border-[#2E2822] justify-center">
                            <button onClick={() => updateCreativeState({ studentCount: Math.max(1, creativeState.studentCount - 1) })} className="w-12 h-12 flex items-center justify-center bg-white dark:bg-[#2E2822] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl shadow-sm text-xl">-</button>
                            <input
                                type="number"
                                value={creativeState.studentCount}
                                onChange={handleCountChange}
                                className="w-32 text-center text-3xl font-bold bg-white dark:bg-[#2E2822] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl p-3 focus:outline-none focus:ring-2 focus:ring-orange-500 text-[#1C1917] dark:text-[#F0EBE6]"
                            />
                            <button onClick={() => updateCreativeState({ studentCount: creativeState.studentCount + 1 })} className="w-12 h-12 flex items-center justify-center bg-white dark:bg-[#2E2822] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl shadow-sm text-xl">+</button>
                        </div>
                    </div>
                    
                    <div>
                        <div className="mb-4">
                             <label className="block text-lg font-bold text-[#44403C] dark:text-[#C4B8B0] mb-1">
                                학생 이름을 입력해주세요
                            </label>
                            <p className="text-sm text-[#78716C] dark:text-[#9C8F87]">
                                학생 이름을 쉼표(,)로 구분하거나, <strong>엑셀/스프레드시트에서 복사해 붙여넣기</strong>할 수 있습니다.<br/>
                                <span className="text-orange-600 dark:text-orange-400 font-medium">(예: 김철수, 이영희, 박민수)</span>
                            </p>
                            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                                🔒 개인정보 보호를 위해 실명 대신 <strong>학생 번호나 별명(가명)</strong> 입력을 권장합니다. (예: 1, 2, 3 또는 학생A, 학생B) — 설정의 "학생 번호-이름 명렬표"에 등록해두면 화면에서만 실명을 확인할 수 있습니다.
                            </p>
                        </div>
                        <button
                            onClick={async () => {
                                const raw = await window.electronAPI.getConfig('studentNames') as string;
                                if (!raw) return;
                                const names = raw.split('\n').map((l: string) => l.replace(/^\d+[.\s)]+/, '').trim()).filter((l: string) => l.length > 0);
                                if (names.length === 0) return;
                                updateCreativeState({ nameInput: names.join(', '), studentCount: names.length });
                            }}
                            className="mb-2 px-4 py-2 text-sm font-bold bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 border border-orange-300 dark:border-orange-700 rounded-lg hover:bg-orange-100 transition-colors"
                        >
                            우리반 학생 이름 자동 입력
                        </button>
                        <textarea
                            value={creativeState.nameInput}
                            onChange={handleNameInput}
                            placeholder="학생 1, 학생 2, 학생 3..."
                            className="w-full h-32 px-4 py-3 bg-[#FAF9F7] dark:bg-[#2E2822] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl text-[#1C1917] dark:text-[#F0EBE6] focus:ring-2 focus:ring-orange-500 focus:outline-none resize-none shadow-inner"
                        />
                    </div>

                    <button 
                        onClick={initializeCommonStudents}
                        className="w-full py-4 bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-xl shadow-lg transition-colors text-lg mt-8"
                    >
                        다음: 활동 정보 입력
                    </button>
                </div>
            </div>
        )}

        {creativeState.step === 'ACTIVITY_SETUP' && (
             <div data-tour="creative-gen-config" className="flex-1 overflow-y-auto p-6">
                 <div className="max-w-4xl mx-auto space-y-6">
                     <div className="mb-4">
                         <label className="block text-xs font-bold text-[#78716C] dark:text-[#9C8F87] mb-2">작업 중인 활동</label>
                         {renderActivityTabs()}
                     </div>

                     <div className="p-6 bg-orange-50 dark:bg-orange-900/10 rounded-2xl border border-orange-100 dark:border-orange-800/30">
                         <h3 className="font-bold text-[#1C1917] dark:text-[#F0EBE6] text-lg mb-4">활동 기본 정보 설정</h3>
                         
                         <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                             <div>
                                 <label className="block text-sm font-bold text-[#44403C] dark:text-[#C4B8B0] mb-2">활동명</label>
                                 <input
                                     type="text"
                                     value={creativeState.currentActivityName}
                                     onChange={(e) => updateCreativeState({ currentActivityName: e.target.value })}
                                     className="w-full px-4 py-3 bg-white dark:bg-[#221E1B] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 text-[#1C1917] dark:text-[#F0EBE6]"
                                     placeholder="예: 1학기 자율·자치활동"
                                 />
                             </div>
                             <div>
                                 <label className="block text-sm font-bold text-[#44403C] dark:text-[#C4B8B0] mb-2">활동 유형</label>
                                 <select
                                     value={creativeState.currentActivityType}
                                     onChange={(e) => updateCreativeState({ currentActivityType: e.target.value })}
                                     className="w-full px-4 py-3 bg-white dark:bg-[#221E1B] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 text-[#1C1917] dark:text-[#F0EBE6] cursor-pointer"
                                 >
                                     {domainOptions(creativeState.currentActivityType).map(d => <option key={d} value={d}>{d === '봉사활동' ? '봉사활동(이전 기준)' : d}</option>)}
                                 </select>
                             </div>
                         </div>

                         <div className="mb-4">
                             <div className="flex justify-between items-center mb-2">
                                 <label className="block text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">연간 지도 계획 (공통 활동 내용)</label>
                                 <div className="flex gap-2">
                                     <input 
                                         type="file" 
                                         ref={planFileInputRef}
                                         className="hidden" 
                                         accept="image/*,.pdf,.hwpx,.hwp"
                                         multiple
                                         onChange={(e) => handlePlanImages(e.target.files)}
                                     />
                                     <button 
                                         onClick={() => planFileInputRef.current?.click()}
                                         disabled={isAnalyzingPlan}
                                         className="px-3 py-1 bg-white dark:bg-[#2E2822] text-orange-600 dark:text-orange-400 rounded-lg text-xs font-bold shadow-sm border border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D] flex items-center"
                                     >
                                         {isAnalyzingPlan ? (
                                            <>
                                                <svg className="animate-spin -ml-1 mr-1.5 h-3 w-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                </svg>
                                                분석 중...
                                            </>
                                         ) : '📂 파일에서 추출 (이미지/PDF/HWPX)'}
                                     </button>
                                 </div>
                             </div>
                             <textarea
                                 value={creativeState.currentAnnualPlan}
                                 onChange={(e) => updateCreativeState({ currentAnnualPlan: e.target.value })}
                                 onPaste={handlePlanPaste}
                                 placeholder="활동의 연간 계획이나 주요 활동 내용을 입력하세요. (이미지를 붙여넣기 하거나 업로드하여 텍스트를 추출할 수 있습니다.)"
                                 className="w-full h-48 px-4 py-3 bg-white dark:bg-[#221E1B] border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 text-[#1C1917] dark:text-[#F0EBE6] resize-y text-sm"
                             />
                         </div>
                     </div>
                     
                     <div className="flex gap-4">
                        <button onClick={() => updateCreativeState({ step: 'STUDENT_SETUP' })} className="flex-1 py-4 bg-[#EDE8E1] dark:bg-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] font-bold rounded-xl hover:bg-[#EDE8E1] dark:hover:bg-[#3A332D] transition-colors">이전</button>
                        <button onClick={nextStep} className="flex-[2] py-4 bg-orange-500 text-white font-bold rounded-xl shadow-lg hover:bg-orange-600 transition-all">
                            다음: 학생별 특기사항 입력
                        </button>
                     </div>
                 </div>
             </div>
        )}

        {creativeState.step === 'INDIVIDUAL_CONTEXT' && (
             <div className="flex-1 flex overflow-hidden flex-col">
                <div className="bg-[#FAF9F7] dark:bg-[#171210] border-b border-[#E7E5E4] dark:border-[#2E2822] px-4 pt-3 pb-0">
                    <label className="block text-xs font-bold text-[#78716C] dark:text-[#9C8F87] mb-2">활동 전환</label>
                    {renderActivityTabs()}
                </div>

                <div className="flex-1 flex overflow-hidden m-stack">
                    {studentPanelCollapsed && (
                        <div className="w-11 shrink-0 compact:hidden bg-[#FAF9F7] dark:bg-[#171210] border-r border-[#E7E5E4] dark:border-[#2E2822] flex justify-center py-3">
                            <button
                                onClick={() => setStudentPanelCollapsed(false)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] hover:bg-[#EDE8E1] dark:hover:bg-[#221E1B] transition-colors"
                                title="학생 목록 펼치기"
                            >
                                <PanelLeftOpen className="w-4 h-4" />
                            </button>
                        </div>
                    )}
                    {(!studentPanelCollapsed || isMobile) && (
                    <div className={`w-1/4 min-w-[200px] compact:max-h-56 compact:border-r-0 compact:border-b bg-[#FAF9F7] dark:bg-[#171210] border-r border-[#E7E5E4] dark:border-[#2E2822] overflow-y-auto ${isGenerating ? 'opacity-50 pointer-events-none' : ''}`}>
                        <div className="p-4 border-b border-[#EDE8E1] dark:border-[#221E1B]">
                            <button
                                onClick={syncStudentsWithCommon}
                                disabled={isGlobalGenerating}
                                className={`w-full py-2 px-3 bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 text-xs font-bold rounded-lg hover:bg-orange-200 dark:hover:bg-orange-800 transition-colors flex items-center justify-center gap-1.5 ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-3.5 h-3.5">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                                </svg>
                                공통 명단 불러오기
                            </button>
                        </div>
                        
                        <div className="p-4">
                            <div className="flex items-center justify-between mb-3">
                                <h3 className="text-xs font-bold text-[#A8A29E] uppercase tracking-wider">학생 목록</h3>
                                <div className="flex items-center gap-2">
                                    <label className="flex items-center space-x-1 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={creativeState.activeStudents.length > 0 && creativeState.activeStudents.every(s => s.selected)}
                                            onChange={(e) => toggleAllSelection(e.target.checked)}
                                            className="w-3 h-3 text-orange-600 rounded border-[#E7E5E4] focus:ring-orange-500"
                                        />
                                        <span className="text-[10px] text-[#78716C]">전체</span>
                                    </label>
                                    <button
                                        onClick={() => setStudentPanelCollapsed(true)}
                                        className="compact:hidden h-7 w-7 inline-flex items-center justify-center rounded-md border border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] hover:bg-[#EDE8E1] dark:hover:bg-[#221E1B] transition-colors"
                                        title="학생 목록 접기"
                                    >
                                        <PanelLeftClose className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                            <div className="space-y-1">
                                {creativeState.activeStudents.map((student, idx) => (
                                    <div key={student.id} className="flex items-center space-x-2">
                                        <input 
                                            type="checkbox" 
                                            checked={student.selected || false}
                                            onChange={() => toggleSelection(idx)}
                                            className="w-4 h-4 text-orange-600 rounded border-[#E7E5E4] focus:ring-orange-500"
                                        />
                                        <button
                                            onClick={() => updateCreativeState({ currentStudentIndex: idx })}
                                            className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                                creativeState.currentStudentIndex === idx
                                                ? 'bg-white dark:bg-[#221E1B] text-orange-600 dark:text-orange-400 shadow-sm ring-1 ring-[#E7E5E4] dark:ring-[#2E2822]'
                                                : 'text-[#78716C] dark:text-[#9C8F87] hover:bg-[#EDE8E1]/50 dark:hover:bg-[#221E1B]'
                                            }`}
                                        >
                                            <div className="flex justify-between items-center">
                                                <span>{student.name}<RosterNameHint roster={roster} identifier={student.name} /></span>
                                                {renderCompletenessDots(student)}
                                            </div>
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                    )}

                    <div className="flex-1 overflow-y-auto p-6 bg-white dark:bg-[#221E1B]">
                        <div className="max-w-4xl mx-auto space-y-8">
                            <div className="flex justify-between items-center pb-2 border-b border-[#EDE8E1] dark:border-[#2E2822]">
                                <h3 className="text-xl font-bold text-[#1C1917] dark:text-[#F0EBE6]">
                                    <span className="text-orange-600 dark:text-orange-400">{creativeState.activeStudents[creativeState.currentStudentIndex].name}</span> 활동 내용 입력
                                </h3>
                                <div className="text-sm text-[#78716C]">{creativeState.currentStudentIndex + 1} / {creativeState.activeStudents.length}</div>
                            </div>
                            
                            {/* Tags Selection */}
                            <div className="space-y-6">
                                {/* Roles */}
                                <div>
                                    <h4 className="font-bold text-[#44403C] dark:text-[#C4B8B0] mb-3 text-sm">임원 및 역할 (Roles)</h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                        {CREATIVE_ACTIVITY_TAGS.filter(t => t.category === 'role').map(tag => (
                                            <button
                                                key={tag.id}
                                                onClick={() => toggleTag(tag.label)}
                                                disabled={isGlobalGenerating}
                                                className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-all text-left truncate disabled:cursor-not-allowed ${
                                                    creativeState.activeStudents[creativeState.currentStudentIndex].selectedTags.includes(tag.label)
                                                    ? 'bg-orange-100 dark:bg-orange-900/40 border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 ring-1 ring-orange-500 dark:ring-orange-400'
                                                    : 'bg-white dark:bg-[#2E2822] border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#9C8F87] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D]'
                                                }`}
                                            >
                                                {tag.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                
                                {/* Activities */}
                                <div>
                                    <h4 className="font-bold text-[#44403C] dark:text-[#C4B8B0] mb-3 text-sm">주요 활동 (Activities)</h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                                        {CREATIVE_ACTIVITY_TAGS.filter(t => t.category === 'activity').map(tag => (
                                            <button
                                                key={tag.id}
                                                onClick={() => toggleTag(tag.label)}
                                                disabled={isGlobalGenerating}
                                                className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-all text-left truncate disabled:cursor-not-allowed ${
                                                    creativeState.activeStudents[creativeState.currentStudentIndex].selectedTags.includes(tag.label)
                                                    ? 'bg-orange-100 dark:bg-orange-900/40 border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 ring-1 ring-orange-500 dark:ring-orange-400'
                                                    : 'bg-white dark:bg-[#2E2822] border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#9C8F87] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D]'
                                                }`}
                                            >
                                                {tag.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Competencies */}
                                <div>
                                    <h4 className="font-bold text-[#44403C] dark:text-[#C4B8B0] mb-3 text-sm">역량 및 태도 (Competencies)</h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                        {CREATIVE_ACTIVITY_TAGS.filter(t => t.category === 'competency').map(tag => (
                                            <button
                                                key={tag.id}
                                                onClick={() => toggleTag(tag.label)}
                                                disabled={isGlobalGenerating}
                                                className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-all text-left truncate disabled:cursor-not-allowed ${
                                                    creativeState.activeStudents[creativeState.currentStudentIndex].selectedTags.includes(tag.label)
                                                    ? 'bg-orange-100 dark:bg-orange-900/40 border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300 ring-1 ring-orange-500 dark:ring-orange-400'
                                                    : 'bg-white dark:bg-[#2E2822] border-[#E7E5E4] dark:border-[#2E2822] text-[#78716C] dark:text-[#9C8F87] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D]'
                                                }`}
                                            >
                                                {tag.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* Additional Context */}
                            <div>
                                <div className="flex justify-between items-center mb-2">
                                    <label className="block text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">개별 관찰 내용 (선택)</label>
                                    <input
                                        type="file"
                                        ref={observationFileInputRef}
                                        className="hidden"
                                        accept="image/*,.pdf"
                                        multiple
                                        onChange={handleObservationFileUpload}
                                    />
                                    <button
                                        onClick={() => observationFileInputRef.current?.click()}
                                        disabled={isAnalyzingObservation || isGlobalGenerating}
                                        className="px-3 py-1 bg-white dark:bg-[#2E2822] text-orange-600 dark:text-orange-400 rounded-lg text-xs font-bold shadow-sm border border-[#E7E5E4] dark:border-[#2E2822] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D] flex items-center disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {isAnalyzingObservation ? (
                                            <>
                                                <svg className="animate-spin -ml-1 mr-1.5 h-3 w-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                </svg>
                                                분석 중...
                                            </>
                                        ) : '📷 학생 기록물 업로드 (사진/스캔 자동 분석)'}
                                    </button>
                                </div>
                                <p className="text-xs text-[#A8A29E] mb-2">※ 학생의 활동지·결과물을 스캔하거나 촬영해 업로드하면 AI가 내용을 분석해 채워줍니다. 업로드된 파일은 분석에만 사용되며 저장되지 않지만, 개인정보 보호 모드와 무관하게 원본이 그대로 AI에 전송됩니다.</p>
                                <textarea
                                    value={creativeState.activeStudents[creativeState.currentStudentIndex].additionalContext}
                                    onChange={(e) => handleIndividualContextChange(e.target.value)}
                                    disabled={isGlobalGenerating}
                                    placeholder="학생의 구체적인 역할, 기여도, 변화 등 개별적인 특이사항을 입력하세요."
                                    className="w-full h-32 px-4 py-3 border border-[#E7E5E4] dark:border-[#2E2822] rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 bg-[#FAF9F7] dark:bg-[#2E2822] resize-none disabled:opacity-50 text-sm"
                                />
                            </div>

                            {/* Length Settings */}
                            <div className={`p-4 bg-[#FAF9F7] dark:bg-[#2E2822]/30 rounded-xl border border-dashed border-[#E7E5E4] dark:border-[#2E2822] ${isGenerating ? 'opacity-50 pointer-events-none' : ''}`}>
                                 <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                    <label className="text-sm font-bold text-[#78716C] dark:text-[#C4B8B0]">생성 길이 설정 (전체 적용)</label>
                                    <div className="flex items-center gap-4">
                                        <div className="flex space-x-3">
                                            {(['100', '200', '300', '400', '500', 'custom'] as LengthOption[]).map((opt) => (
                                                <label key={opt} className="flex items-center cursor-pointer">
                                                    <input 
                                                        type="radio" 
                                                        name="creativeLength" 
                                                        value={opt} 
                                                        checked={creativeState.lengthOption === opt} 
                                                        onChange={() => updateCreativeState({ lengthOption: opt })}
                                                        className="w-4 h-4 text-orange-600 focus:ring-orange-500 border-[#E7E5E4]"
                                                    />
                                                    <span className="ml-1.5 text-sm text-[#78716C] dark:text-[#9C8F87]">
                                                        {opt === 'custom' ? '직접' : opt}
                                                    </span>
                                                </label>
                                            ))}
                                        </div>
                                        {creativeState.lengthOption === 'custom' && (
                                            <input 
                                                type="number"
                                                value={creativeState.customLength}
                                                onChange={(e) => updateCreativeState({ customLength: Number(e.target.value) })}
                                                className="w-20 px-2 py-1 text-sm border rounded bg-white dark:bg-[#2E2822] dark:text-white"
                                            />
                                        )}
                                        <div className="flex bg-white dark:bg-[#2E2822] rounded-lg p-0.5 border border-[#E7E5E4] dark:border-[#6B5E57]">
                                             <button onClick={() => updateCreativeState({ lengthUnit: '자' })} className={`px-2 py-0.5 text-xs rounded ${creativeState.lengthUnit === '자' ? 'bg-orange-100 text-orange-700' : 'text-[#78716C]'}`}>자</button>
                                             <button onClick={() => updateCreativeState({ lengthUnit: 'byte' })} className={`px-2 py-0.5 text-xs rounded ${creativeState.lengthUnit === 'byte' ? 'bg-orange-100 text-orange-700' : 'text-[#78716C]'}`}>byte</button>
                                        </div>
                                    </div>
                                 </div>
                            </div>

                            <div className="flex flex-col gap-3">
                                <div className="flex gap-3">
                                    <button 
                                        onClick={() => updateCreativeState({ step: 'ACTIVITY_SETUP' })}
                                        disabled={isGlobalGenerating}
                                        className="flex-1 py-4 bg-[#EDE8E1] dark:bg-[#2E2822] text-[#78716C] dark:text-[#C4B8B0] font-bold rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[#EDE8E1] dark:hover:bg-[#3A332D] transition-colors"
                                    >
                                        이전 (활동 설정)
                                    </button>
                                    <button
                                        onClick={handleGenerateSelected}
                                        disabled={isGlobalGenerating}
                                        className="flex-1 bg-cyan-600 hover:bg-cyan-700 text-white py-4 rounded-xl font-bold shadow-lg hover:shadow-xl transition-all disabled:opacity-70 disabled:cursor-not-allowed flex justify-center items-center whitespace-nowrap px-1 text-sm sm:text-base"
                                    >
                                        {isGlobalGenerating ? '생성 중...' : `선택 학생(${creativeState.activeStudents.filter(s => s.selected).length}명) 생성`}
                                    </button>
                                    <button
                                        onClick={handleGenerateAll}
                                        disabled={isGlobalGenerating}
                                        className="flex-[2] bg-gradient-to-r from-orange-600 to-amber-600 text-white py-4 rounded-xl font-bold shadow-lg hover:shadow-xl transition-all disabled:opacity-70 disabled:cursor-not-allowed flex justify-center items-center whitespace-nowrap px-1 text-sm sm:text-base"
                                    >
                                        {isGlobalGenerating ? (
                                            '생성 중...'
                                        ) : (
                                            `전체 학생(${creativeState.activeStudents.length}명) 생성`
                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
             </div>
        )}

        {creativeState.step === 'RESULT' && (
             <div data-tour="creative-gen-result" className="flex-1 overflow-hidden flex flex-col">
                <div className="bg-[#FAF9F7] dark:bg-[#171210] border-b border-[#E7E5E4] dark:border-[#2E2822] px-4 pt-3 pb-0">
                    <label className="block text-xs font-bold text-[#78716C] dark:text-[#9C8F87] mb-2">활동 전환 (결과 화면)</label>
                    {renderActivityTabs()}
                </div>

                <div className="p-4 bg-white dark:bg-[#221E1B] border-b border-[#E7E5E4] dark:border-[#2E2822] flex justify-between items-center flex-wrap gap-2">
                    <h3 className="font-bold text-[#44403C] dark:text-[#C4B8B0]">
                        <span className="text-orange-600 dark:text-orange-400">[{creativeState.currentActivityName}]</span> 생성 결과
                    </h3>
                    <div className="flex items-center gap-2">
                         <button
                            onClick={handleCopyAll}
                            disabled={isGlobalGenerating}
                            className={`px-4 py-2 text-sm font-bold rounded-lg transition-colors flex items-center shadow-md ${
                                copiedId === '__ALL__'
                                ? 'bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-400'
                                : 'bg-[#78716C] text-white hover:bg-[#44403C]'
                            } ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0013.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 01-.75.75H9a.75.75 0 01-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 01-2.25 2.25H6.75A2.25 2.25 0 014.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 011.927-.184" />
                            </svg>
                            {copiedId === '__ALL__' ? '전체 복사 완료!' : '전체 복사'}
                        </button>
                         <button
                            onClick={checkDuplicates}
                            disabled={isGlobalGenerating}
                            className={`px-4 py-2 bg-amber-500 text-white text-sm font-bold rounded-lg hover:bg-amber-600 transition-colors flex items-center shadow-md ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            중복 표현 검사
                        </button>
                        <button
                            onClick={downloadExcel}
                            disabled={isGlobalGenerating}
                            className={`px-4 py-2 bg-orange-600 text-white text-sm font-bold rounded-lg hover:bg-orange-700 transition-colors flex items-center shadow-md ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                            </svg>
                            전체 엑셀 다운로드
                        </button>
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    {creativeState.activeStudents.map((student, idx) => (
                        <div key={student.id} className="bg-[#FAF9F7] dark:bg-[#221E1B]/50 p-6 compact:p-4 rounded-2xl border border-[#E7E5E4] dark:border-[#2E2822] shadow-sm">
                             <div className="flex justify-between mb-4 compact:flex-col compact:gap-3">
                                <h4 className="font-bold text-lg text-[#1C1917] dark:text-[#F0EBE6] flex items-center compact:flex-wrap compact:gap-y-1">
                                    <span className="w-8 h-8 rounded-full bg-orange-100 dark:bg-orange-900/50 text-orange-600 dark:text-orange-400 flex items-center justify-center mr-3 text-sm">
                                        {idx + 1}
                                    </span>
                                    {student.name}
                                    {student.generatedModel && (
                                        <span className="ml-3 text-xs font-normal text-[#A8A29E] bg-[#EDE8E1] dark:bg-[#2E2822] px-2 py-0.5 rounded-full" title="이 결과를 생성한 AI 모델">
                                            {student.generatedModel}
                                        </span>
                                    )}
                                    {student.generatedModel && (
                                        <span
                                            className={`ml-2 text-xs font-normal px-2 py-0.5 rounded-full ${
                                                student.privacyApplied
                                                    ? 'text-emerald-700 bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-900/40'
                                                    : 'text-amber-700 bg-amber-100 dark:text-amber-300 dark:bg-amber-900/40'
                                            }`}
                                            title={student.privacyApplied ? '개인정보 보호 모드로 이름을 가려 전송했습니다.' : '개인정보 보호 모드가 꺼져 있거나 적용되지 않아 이름이 그대로 전송되었습니다.'}
                                        >
                                            {student.privacyApplied ? '🔒 이름 가림' : '이름 그대로 전송'}
                                        </span>
                                    )}
                                </h4>
                                <div className="flex items-center gap-2 compact:flex-wrap">
                                    <button
                                        onClick={() => handleCopy(student.generatedContent || '', student.id)}
                                        disabled={isGlobalGenerating}
                                        className={`text-sm font-medium flex items-center px-3 py-1.5 rounded-lg transition-colors border ${
                                            copiedId === student.id
                                            ? 'bg-orange-50 border-orange-200 text-orange-700 dark:bg-orange-900/30 dark:border-orange-700 dark:text-orange-400'
                                            : 'bg-white border-[#E7E5E4] text-[#78716C] hover:bg-[#FAF9F7] dark:bg-[#2E2822] dark:border-[#2E2822] dark:text-[#C4B8B0] dark:hover:bg-[#3A332D]'
                                        } ${isGlobalGenerating ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {copiedId === student.id ? (
                                            <>
                                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-1.5 text-orange-600 dark:text-orange-400">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                                                </svg>
                                                복사 완료!
                                            </>
                                        ) : (
                                            <>
                                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-1.5">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0013.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 01-.75.75H9a.75.75 0 01-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 01-2.25 2.25H6.75A2.25 2.25 0 014.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 011.927-.184" />
                                                </svg>
                                                복사
                                            </>
                                        )}
                                    </button>
                                    {(() => {
                                      const groups = getHistoryGroupsForContext('creative', student.name, creativeState.currentActivityName);
                                      const count = groups.reduce((sum, group) => sum + group.entries.length, 0);
                                      return count > 0 ? (
                                        <button
                                          onClick={() => setExpandedHistory(prev => {
                                            const next = new Set(prev);
                                            next.has(student.id) ? next.delete(student.id) : next.add(student.id);
                                            return next;
                                          })}
                                          className="text-sm font-medium flex items-center px-3 py-1.5 rounded-lg border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#2E2822] text-[#78716C] dark:text-[#9C8F87] hover:bg-[#FAF9F7] dark:hover:bg-[#3A332D] transition-colors"
                                        >
                                          이전 기록 ({count})
                                        </button>
                                      ) : null;
                                    })()}
                                    <button
                                        onClick={() => handleRegenerateOne(idx)}
                                        disabled={generatingIds.has(regenerationKey(creativeState.currentActivityName, student.id)) || isGenerating}
                                        className={`text-sm text-orange-600 hover:text-orange-700 dark:text-orange-400 dark:hover:text-orange-300 font-medium flex items-center px-3 py-1.5 rounded-lg hover:bg-orange-50 dark:hover:bg-orange-900/30 transition-colors ${(generatingIds.has(regenerationKey(creativeState.currentActivityName, student.id)) || isGenerating) ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {generatingIds.has(regenerationKey(creativeState.currentActivityName, student.id)) ? (
                                            <>
                                                <svg className="animate-spin -ml-1 mr-2 h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                </svg>
                                                재생성 중...
                                            </>
                                        ) : (
                                            <>
                                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 mr-1.5">
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                                                </svg>
                                                재생성
                                            </>
                                        )}
                                    </button>
                                </div>
                             </div>
                             <div className="relative">
                                 <textarea
                                    value={student.generatedContent || ''}
                                    onChange={(e) => handleResultChange(idx, e.target.value)}
                                    className="w-full min-h-[120px] p-4 rounded-xl border border-[#E7E5E4] dark:border-[#2E2822] bg-white dark:bg-[#221E1B] text-[#1C1917] dark:text-[#F0EBE6] focus:ring-2 focus:ring-emerald-500 focus:outline-none resize-y text-sm leading-relaxed"
                                 />
                                 <ByteCountBadge text={student.generatedContent || ''} limit={byteLimits.creative} />
                             </div>
                             <ReviewChecklist kind="student" content={student.generatedContent || ''} resetKey={`${creativeState.currentActivityName}:${student.id}:${student.generatedContent || ''}:${generatingIds.has(regenerationKey(creativeState.currentActivityName, student.id)) || isGlobalGenerating}`} />
                             <div className="mt-2 flex justify-end">
                               <AiReviewButton
                                 target="record"
                                 schoolLevel={schoolLevel}
                                 recordKind="creative"
                                 studentName={student.name}
                                 sourceNotes={describeRecordSource(student)}
                                 byteLimit={byteLimits.creative}
                                 disabled={!student.generatedContent || generatingIds.has(regenerationKey(creativeState.currentActivityName, student.id)) || isGlobalGenerating}
                                 getSnapshot={() => ({
                                   nodes: textToNodes(student.generatedContent || ''),
                                   commit: updated => { handleResultChange(idx, nodesToText(updated)); return undefined; },
                                 })}
                               />
                             </div>
                             {expandedHistory.has(student.id) && (() => {
                               const groups = getHistoryGroupsForContext('creative', student.name, creativeState.currentActivityName);
                               return groups.length > 0 ? (
                                 <div className="mt-3 space-y-2">
                                   <p className="text-xs font-bold text-[#A8A29E] dark:text-[#6B5E57] uppercase tracking-wide">이전 생성 기록</p>
                                   {groups.flatMap(group => group.entries.map((entry, hi) => (
                                     <div key={`${group.label}-${hi}`} className="rounded-xl border border-[#E7E5E4] dark:border-[#2E2822] bg-[#FAF9F7] dark:bg-[#171210]/40 p-3 text-sm text-[#78716C] dark:text-[#9C8F87]">
                                       <div className="flex justify-between items-center mb-1">
                                         <span className="text-xs text-[#A8A29E]">{group.label} · {new Date(entry.date).toLocaleString('ko-KR')}</span>
                                         <button
                                           onClick={() => { handleResultChange(idx, entry.content); setExpandedHistory(prev => { const next = new Set(prev); next.delete(student.id); return next; }); }}
                                           className="text-xs text-orange-600 dark:text-orange-400 hover:underline"
                                         >복원</button>
                                       </div>
                                       <p className="leading-relaxed line-clamp-3">{entry.content}</p>
                                     </div>
                                   ))) }
                                 </div>
                               ) : null;
                             })()}
                        </div>
                    ))}
                </div>
             </div>
        )}

        {/* Duplicate Check Modal */}
        {showDuplicateModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                <div className="bg-white dark:bg-[#221E1B] rounded-2xl shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col">
                    <div className="p-6 border-b border-[#EDE8E1] dark:border-[#2E2822] flex justify-between items-center">
                        <h3 className="text-xl font-bold text-[#1C1917] dark:text-[#F0EBE6] flex items-center">
                            <span className="w-8 h-8 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mr-2">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                                </svg>
                            </span>
                            중복 표현 검사 결과
                        </h3>
                        <button onClick={() => setShowDuplicateModal(false)} className="text-[#A8A29E] hover:text-[#78716C] dark:hover:text-[#C4B8B0]">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                    <div className="p-6 overflow-y-auto flex-1">
                        {duplicateResults.length === 0 ? (
                            <div className="text-center py-8 text-[#78716C] dark:text-[#9C8F87]">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-12 h-12 mx-auto mb-4 text-orange-500">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                <p className="text-lg font-bold text-[#44403C] dark:text-[#C4B8B0]">중복된 표현이 발견되지 않았습니다!</p>
                                <p className="text-sm mt-1">모든 학생의 내용이 다양하게 작성되었습니다.</p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                <p className="text-sm text-[#78716C] dark:text-[#9C8F87] mb-4">
                                    다음 문장들이 2명 이상의 학생에게서 발견되었습니다. 내용을 수정하여 다양성을 높여주세요.
                                </p>
                                {duplicateResults.map((result, idx) => (
                                    <div key={idx} className="bg-amber-50 dark:bg-amber-900/20 p-4 rounded-xl border border-amber-100 dark:border-amber-800/30">
                                        <p className="font-bold text-[#1C1917] dark:text-[#C4B8B0] mb-2">"{result.sentence}"</p>
                                        <div className="flex flex-wrap gap-2">
                                            {result.students.map(name => (
                                                <span key={name} className="px-2 py-1 bg-white dark:bg-[#2E2822] text-xs rounded border border-amber-200 dark:border-amber-800 text-[#78716C] dark:text-[#C4B8B0]">
                                                    {name}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="p-4 border-t border-[#EDE8E1] dark:border-[#2E2822] bg-[#FAF9F7] dark:bg-[#221E1B]/50 rounded-b-2xl flex justify-end">
                        <button
                            onClick={() => setShowDuplicateModal(false)}
                            className="px-6 py-2 bg-[#1C1917] dark:bg-[#2E2822] text-white font-bold rounded-lg hover:bg-[#171210] dark:hover:bg-[#3A332D] transition-colors"
                        >
                            확인
                        </button>
                    </div>
                </div>
            </div>
        )}
      </div>
    </div>
  );
};

export default CreativeActivityGenerator;
