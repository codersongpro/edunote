import React from 'react';
import type { EvidenceLink, GenerationItemStatus, ReviewStatus } from './lib/workflowFeatures';

// ─── School Level ──────────────────────────────────────────────────
export enum SchoolLevel {
  ELEMENTARY = '초등학교',
  MIDDLE = '중학교',
  HIGH = '고등학교',
}

// ─── App Mode ─────────────────────────────────────────────────────
export enum AppMode {
  // System
  HOME = 'HOME',
  USAGE_GUIDE = 'USAGE_GUIDE',
  SETTINGS = 'SETTINGS',
  ABOUT = 'ABOUT',
  // 학생기록 AI
  RECORD_CHATBOT = 'RECORD_CHATBOT',
  GUIDELINE_QA = 'GUIDELINE_QA',
  GENERATOR = 'GENERATOR',
  SUBJECT_GENERATOR = 'SUBJECT_GENERATOR',
  SPORTS_CLUB_GENERATOR = 'SPORTS_CLUB_GENERATOR',
  CREATIVE_ACTIVITY_GENERATOR = 'CREATIVE_ACTIVITY_GENERATOR',
  // 교무 AI
  EDUCATION_QA = 'EDUCATION_QA',
  OFFICIAL_DOC_ANALYZER = 'OFFICIAL_DOC_ANALYZER',
  SCHOOL_DOC = 'SCHOOL_DOC',
  LESSON_OBSERVATION = 'LESSON_OBSERVATION',
  COUNSELING_LOG = 'COUNSELING_LOG',
  CLASS_LOG = 'CLASS_LOG',
  STUDENT_MEMO = 'STUDENT_MEMO',
  STUDENT_CARD = 'STUDENT_CARD',
  // 수업 AI
  LESSON_MATERIAL = 'LESSON_MATERIAL',
  QR_MAKER = 'QR_MAKER',
  MY_RESOURCES = 'MY_RESOURCES',
  LUCKY_DRAW = 'LUCKY_DRAW',
  // 통합 패널
  TEACHER_RECORD = 'TEACHER_RECORD',
  CLASS_TOOLS = 'CLASS_TOOLS',
  // 그룹 노드 (패널 없음 — 사이드바 트리 부모용)
  STUDENT_RECORD_GROUP = 'STUDENT_RECORD_GROUP',
  // 유틸리티
  DEMO_SAMPLES = 'DEMO_SAMPLES',
  // 나만의AI
  MY_AI_TOOLS = 'MY_AI_TOOLS',
  MY_AI_TOOLS_SHARED = 'MY_AI_TOOLS_SHARED',
  // 예산사용계획
  BUDGET_PLANNER = 'BUDGET_PLANNER',
  // 공문 보관함
  DOC_ARCHIVE = 'DOC_ARCHIVE',
  // 공문 할일
  DOC_TODO = 'DOC_TODO',
  // 전년도 공문 현행화
  DOC_REFRESH = 'DOC_REFRESH',
  // 공문·계획서 오류 검토
  DOC_REVIEW = 'DOC_REVIEW',
  // 양식 인쇄
  PRINT_FORM = 'PRINT_FORM',
  // 간단 번역
  TRANSLATOR = 'TRANSLATOR',
  // 반편성 (교무행정)
  CLASS_ASSIGNMENT = 'CLASS_ASSIGNMENT',
}

// ─── Custom Tool ───────────────────────────────────────────────────
export interface CustomToolInput {
  id: string;
  label: string;
  placeholder?: string;
  type: 'text' | 'textarea' | 'file-upload';
  required?: boolean;
}

export interface CustomTool {
  id: string;
  name: string;
  description: string;
  category: 'admin' | 'lesson' | 'student' | 'other';
  toolType?: 'prompt' | 'html-app';
  inputs: CustomToolInput[];
  promptTemplate: string;
  htmlContent?: string;
  author?: string;
  createdAt: string;
  updatedAt: string;
  pinned?: boolean;
  pinnedAt?: number;
  // 스킬마켓(제3자 등록)에서 가져온 도구인지 여부. html-app 실행 시 브라우저에서
  // 제한 없이 스크립트가 돌아가므로, 실행 전 출처를 사용자에게 알리는 데 사용한다.
  importedFromMarket?: boolean;
}

// ─── Chat ─────────────────────────────────────────────────────────
export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  timestamp: number;
}

// ─── Tag ──────────────────────────────────────────────────────────
export interface TagOption {
  id: string;
  label: string;
  category: 'positive' | 'negative' | 'role' | 'activity' | 'competency';
}

// ─── Length ───────────────────────────────────────────────────────
export type LengthOption = '100' | '200' | '300' | '400' | '500' | 'custom';
export type LengthUnit = '자' | 'byte';

// ─── Assessment ───────────────────────────────────────────────────
export interface AssessmentTask {
  id: string;
  task: string;
  level: '상' | '중' | '하';
  requiresStudentEvaluation?: boolean;
}

export interface ParsedTaskData {
  subject?: string;
  tasks: AssessmentTask[];
}

export interface NeisAnalyzedData {
  semester: string;
  subject: string;
  tasks: string[];
  students: {
    name: string;
    evaluations: ('상' | '중' | '하')[];
  }[];
}

// ─── Student Data ─────────────────────────────────────────────────
export interface Student {
  id: string;
  name: string;
}

export interface StudentOpinionData extends Student {
  positiveTags: string[];
  negativeTags: string[];
  additionalContext: string;
  generatedContent?: string;
  generatedModel?: string;
  privacyApplied?: boolean;
  selected?: boolean;
}

export interface StudentEvaluation {
  id: string;
  level: '상' | '중' | '하';
}

export interface ObservationDetails {
  process: string;
  attitude: string;
  skill: string;
  example: string;
}

export interface StudentSubjectData extends Student {
  additionalContext: string;
  observationDetails?: ObservationDetails;
  evaluations?: StudentEvaluation[];
  generatedContent?: string;
  generatedModel?: string;
  privacyApplied?: boolean;
  selected?: boolean;
  reviewStatus?: ReviewStatus;
  finalizedAt?: string;
  evidenceLinks?: EvidenceLink[];
  generationStatus?: GenerationItemStatus;
  generationError?: string;
}

export interface StudentSportsData extends Student {
  additionalContext: string;
  generatedContent?: string;
  generatedModel?: string;
  privacyApplied?: boolean;
  selected?: boolean;
}

export interface StudentCreativeActivityData extends Student {
  selectedTags: string[];
  additionalContext: string;
  generatedContent?: string;
  generatedModel?: string;
  privacyApplied?: boolean;
  selected?: boolean;
}

// ─── Generation Requests ──────────────────────────────────────────
export interface GenerationRequest {
  schoolLevel: SchoolLevel;
  studentName: string;
  positiveTags: string[];
  negativeTags: string[];
  additionalContext: string;
  lengthOption: LengthOption;
  customLength?: number;
  lengthUnit: LengthUnit;
  avoidPhrases?: string[];
  privacyModeEnabled?: boolean;
  studentMemos?: string[];
  avoidTerms?: string[];
}

export interface SubjectGenerationRequest {
  schoolLevel: SchoolLevel;
  studentName: string;
  subject: string;
  tasks: AssessmentTask[];
  additionalContext: string;
  lengthOption: LengthOption;
  customLength?: number;
  lengthUnit: LengthUnit;
  avoidPhrases?: string[];
  privacyModeEnabled?: boolean;
  studentMemos?: string[];
  avoidTerms?: string[];
}

export interface SportsGenerationRequest {
  schoolLevel: SchoolLevel;
  studentName: string;
  sportName: string;
  clubName: string;
  additionalContext: string;
  lengthOption: LengthOption;
  customLength?: number;
  lengthUnit: LengthUnit;
  avoidPhrases?: string[];
  privacyModeEnabled?: boolean;
  studentMemos?: string[];
  avoidTerms?: string[];
}

export interface CreativeActivityGenerationRequest {
  schoolLevel: SchoolLevel;
  studentName: string;
  activityName: string;
  activityType: string;
  annualPlan: string;
  keywords: string[];
  additionalContext: string;
  lengthOption: LengthOption;
  customLength?: number;
  lengthUnit: LengthUnit;
  avoidPhrases?: string[];
  privacyModeEnabled?: boolean;
  studentMemos?: string[];
  avoidTerms?: string[];
}

// ─── Global State ─────────────────────────────────────────────────
export interface GlobalState {
  recordChatbot: { messages: ChatMessage[] };
  opinion: {
    step: 'SETUP' | 'CONFIG' | 'RESULT';
    studentCount: number;
    nameInput: string;
    students: StudentOpinionData[];
    currentStudentIndex: number;
    lengthOption: LengthOption;
    customLength: number;
    lengthUnit: LengthUnit;
  };
  subject: {
    step: 'STUDENT_SETUP' | 'GLOBAL_SETUP' | 'INDIVIDUAL_CONTEXT' | 'RESULT';
    commonStudents: Student[];
    studentCount: number;
    nameInput: string;
    dataStore: Record<string, { tasks: AssessmentTask[]; students: StudentSubjectData[] }>;
    currentSubject: string;
    activeTasks: AssessmentTask[];
    activeStudents: StudentSubjectData[];
    currentStudentIndex: number;
    isDirectInput: boolean;
    lengthOption: LengthOption;
    customLength: number;
    lengthUnit: LengthUnit;
  };
  sports: {
    step: 'SETUP' | 'CONFIG' | 'RESULT';
    studentCount: number;
    nameInput: string;
    students: StudentSportsData[];
    sportName: string;
    clubName: string;
    currentStudentIndex: number;
    lengthOption: LengthOption;
    customLength: number;
    lengthUnit: LengthUnit;
  };
  creative: {
    step: 'STUDENT_SETUP' | 'ACTIVITY_SETUP' | 'INDIVIDUAL_CONTEXT' | 'RESULT';
    studentCount: number;
    nameInput: string;
    commonStudents: Student[];
    dataStore: Record<string, { type: string; annualPlan: string; students: StudentCreativeActivityData[] }>;
    currentActivityName: string;
    currentActivityType: string;
    currentAnnualPlan: string;
    activeStudents: StudentCreativeActivityData[];
    currentStudentIndex: number;
    lengthOption: LengthOption;
    customLength: number;
    lengthUnit: LengthUnit;
  };
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description?: string;
}

export type ApiKeyAvailability = 'unknown' | 'usable' | 'wait';

export interface GlobalStateContextType {
  state: GlobalState;
  setState: React.Dispatch<React.SetStateAction<GlobalState>>;
  isGlobalGenerating: boolean;
  setIsGlobalGenerating: (v: boolean) => void;
  globalProgress: number;
  setGlobalProgress: (v: number) => void;
  generatingModes: Map<string, number>;       // AppMode string → progress (-1=indeterminate, 0-100)
  setGeneratingMode: (mode: string, progress: number | null) => void;  // null = done
  // 생성 중단 요청 관리 — modeKey별로 사용자 중단 요청 플래그
  requestCancel: (modeKey: string) => void;
  isCancelled: (modeKey: string) => boolean;
  clearCancel: (modeKey: string) => void;
  // AI 호출 즉시 중단을 위한 AbortSignal 공급 — 화면(modeKey)별로 분리된 신호를 돌려준다
  getCancelSignal: (modeKey: string) => AbortSignal;
  // API 키 저장 여부 (실제 호출 성공 확인과는 별개)
  hasApiKey: boolean;
  // API 키 실제 사용 가능 여부 (단순 저장 여부와 구분)
  apiKeyAvailability: ApiKeyAvailability;
  setApiKeyAvailability: (v: ApiKeyAvailability) => void;
  // API 키 활성화 성공 팝업
  showActivationModal: () => void;
  // 토스트 알림
  showToast: (toast: Omit<ToastMessage, 'id'>) => void;
  // 새 API 키 확인 시 모든 생성 잠금 강제 해제
  resetGenerationState: () => void;
  // 학생 데이터 삭제 시 예약 저장·메모리 상태·진행 중 생성을 함께 정리
  clearStudentData: () => Promise<void>;
}

// ─── School Doc Types ─────────────────────────────────────────────
export enum DocType {
  GONGMUN = 'GONGMUN',
  PLAN = 'PLAN',
  TRAINING_MATERIAL = 'TRAINING_MATERIAL',
  REPORT = 'REPORT',
  NEWSLETTER = 'NEWSLETTER',
  MESSAGE = 'MESSAGE',
  PUMUI = 'PUMUI',
  MEETING_MINUTES = 'MEETING_MINUTES',
  PROMOTION = 'PROMOTION',
  GONGGO = 'GONGGO',
}

export enum GongmunType {
  INTERNAL = 'INTERNAL',
  EXTERNAL = 'EXTERNAL',
}

export enum GongmunComplexity {
  SIMPLE = 'SIMPLE',
  MEDIUM = 'MEDIUM',
  DETAILED = 'DETAILED',
}

export enum MessageType {
  SMS = 'SMS',
  LMS = 'LMS',
}

export enum MessageTarget {
  TEACHER = '교직원',
  PARENT = '학부모',
  STUDENT = '학생',
}

export enum MessageRelationship {
  ALL = '전체메시지',
  PARENT = '학부모',
  SUPERIOR = '상급자',
  COLLEAGUE = '동료교직원',
  STUDENT = '학생',
  FRIEND = '친구',
}

export enum PumuiType {
  GOODS = 'GOODS',
  ALLOWANCE = 'ALLOWANCE',
  BIZ_PROMOTION = 'BIZ_PROMOTION',
}

export interface FileData {
  file: File;
  base64: string;
  mimeType: string;
}

export interface GlobalSettings {
  pageCount: number;
}

export interface GonggoInputs {
  title: string;
  number: string;
  content: string;
  deadline: string;
  contact: string;
  extraInfo: string;
}

export interface GongmunInputs {
  type: GongmunType;
  complexity: GongmunComplexity;
  recipient: string;
  title: string;
  bodyContext: string;
}

export interface PlanInputs {
  topic: string;
  target: string;
  budget: string;
  extraInfo: string;
}

// 연수자료 제작 — 제목·기관명·연수 내용은 항상 포함하고,
// 아래 네 항목은 사용자가 체크한 경우에만 추가한다.
export interface TrainingMaterialSections {
  cases: boolean;
  responseProcedure: boolean;
  checklist: boolean;
  references: boolean;
}

export interface TrainingMaterialInputs {
  topic: string;
  target: string;
  extraInfo: string;
  sections: TrainingMaterialSections;
}

export interface ReportInputs {
  topic: string;
  target: string;
  budget: string;
  extraInfo: string;
  summary: string;
}

export interface NewsletterInputs {
  title: string;
  target: string;
  context: string;
}

export interface MessageInputs {
  target: MessageTarget;
  type: MessageType;
  context: string;
  isReply: boolean;
  receivedMessage: string;
  relationship: MessageRelationship;
}

export interface PumuiInputs {
  type: PumuiType;
  title: string;
  relatedDoc: string;
  budget: string;
  calcDetails: string;
  details?: string;
  purpose?: string;
  target?: string;
  datetime?: string;
  place?: string;
  agenda?: string;
  attendees?: string;
}

export interface MeetingMinutesInputs {
  title: string;
  schoolName: string;
  datetime: string;
  place: string;
  attendees: string;
  topic: string;
  context: string;
}

export interface PromotionInputs {
  title: string;
  schoolName: string;
  datetime: string;
  target: string;
  content: string;
  purpose: string;
  interview: string;
}

// ─── Budget Planner ───────────────────────────────────────────────
export type BudgetCategory = '교육운영비' | '일반운영비' | '업무추진비';

export interface BudgetItem {
  id: string;
  budgetCategory: BudgetCategory;
  thngNm: string;
  parentId?: string;
  thngCd?: string;
  spec?: string;
  unitPrice: number;
  quantity: number;
  minQuantity?: number;
  maxQuantity?: number;
  subtotal: number;
  memo?: string;
  priceSource?: string;
  priceSourceUrl?: string;
  quantityLocked?: boolean;
  unitPriceLocked?: boolean;
  quantityAdjusted?: boolean;
  actualExpenses?: import('./lib/workflowFeatures').ActualExpense[];
}

export interface BudgetPlan {
  id: string;
  title: string;
  totalBudget: number;
  items: BudgetItem[];
  createdAt: number;
  updatedAt: number;
}
