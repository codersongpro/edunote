import { ToastMessage } from '../types';

// 생활기록부 기재요령상 기재 불가·주의 대상 표현 감지.
// 프롬프트에 "쓰지 마세요"라고 지시하는 것과 별개로, 입력·출력에 섞여 들어온
// 표현을 기계적으로 한 번 더 걸러 교사가 검토하도록 경고한다 (차단이 아닌 안내).

export interface GuidelineViolation {
  category: string;
  term: string;
}

interface PatternGroup {
  category: string;
  patterns: RegExp[];
}

// '대상(大賞)'은 일반 단어 '대상(對象)'과 구분이 안 되므로 제외한다.
// 근거: 2026학년도 학교생활기록부 기재요령 '작성 시 유의사항' 3항(모든 항목 기재 불가)과 교과 입력 불가 항목.
const PATTERN_GROUPS: PatternGroup[] = [
  {
    category: '교내·외 대회·수상',
    patterns: [
      /(?:전국|국제|교외|교내)\s?[가-힣A-Za-z·\s]{0,12}?(?:대회|공모전|경시대회)/g,
      /올림피아드/g,
      /경시대회|경진대회|공모전/g,
      /최우수상|우수상|금상|은상|동상|장려상|입상|수상함|수상하|수상한/g,
      /[가-힣]{1,10}대회(?:에서|에|를|을)?\s?(?:참가|출전|입상)/g,
    ],
  },
  {
    category: '교외상',
    patterns: [/표창장|감사장|공로상/g],
  },
  {
    category: '공인어학시험',
    patterns: [
      /토익|토플|텝스|아이엘츠|TOEIC|TOEFL|TEPS|IELTS|HSK|JLPT|JPT|DELF|DALF|DELE|TORFL|TESTDAF/gi,
      /상공회의소\s?한자|한자\s?능력\s?검정|실용\s?한자|한자\s?급수|상무한검|한자\s?자격\s?검정/g,
    ],
  },
  {
    category: '인증시험·자격증',
    patterns: [/인증\s?시험|자격증|자격\s?(?:을\s?)?취득/g],
  },
  {
    category: '모의고사 성적',
    patterns: [/모의고사|전국연합학력평가|학력평가\s?(?:성적|등급)/g],
  },
  {
    category: '특정 대학명',
    patterns: [
      /서울대|연세대|고려대|카이스트|KAIST|포스텍|POSTECH|성균관대|한양대|서강대|이화여대|중앙대|경희대|한국외대|서울시립대|건국대|동국대|홍익대|부산대|경북대|전남대|충남대|유니스트|UNIST|지스트|GIST|디지스트|DGIST/g,
      /[가-힣]{2,8}대학교(?!육)/g,
    ],
  },
  {
    category: '논문·출판·지식재산권',
    patterns: [/소논문|논문|학술지\s?게재|학회\s?발표|도서\s?출간|책을\s?출간|특허|실용신안|지식재산권/g],
  },
  {
    category: '해외 활동',
    patterns: [/어학연수|해외\s?(?:연수|봉사|캠프|체험|활동)/g],
  },
  {
    category: '부모 사회·경제적 지위',
    patterns: [
      /(?:아버지|어머니|부모님|아빠|엄마|부친|모친)[가-힣\s]{0,8}?(?:직업|직장|회사|의사|변호사|교수|판사|검사|사장|대표|공무원|군인|경찰|임원|원장|운영하|경영하|근무하|일하시|다니시)/g,
      /(?:의사|변호사|교수|판사|검사|사장|대표|공무원|군인|경찰|임원|원장|기자|약사|회계사|세무사|연구원|간호사|사업가)(?:이신|인|이며|이자|으로\s?일하시는|로\s?일하시는|으로\s?근무하시는|로\s?근무하시는)\s?(?:아버지|어머니|부모님|아빠|엄마|부친|모친|삼촌|이모|고모|할아버지|할머니)/g,
    ],
  },
  {
    category: '사교육·학교 밖 활동',
    patterns: [
      /(?:[가-힣]{1,6}\s)?(?<!대)학원(?!\s?폭력)/g,
      /(?<!교)과외(?=\s?(?:수업|선생|교사|를|에서|에|로))|학습지|공부방|교습소|인터넷\s?강의|인강(?![가-힣])/g,
      /(?:태권|합기|검|유)\s?도\s?장/g,
    ],
  },
  {
    category: '상호명·기관명',
    patterns: [
      /네이버|카카오(?:톡)?|구글|유튜브|유튜버|인스타그램|페이스북|틱톡|넷플릭스|쿠팡|배달의\s?민족|당근마켓|삼성전자|LG전자|SK하이닉스|현대자동차|마이크로소프트|아마존|테슬라|엔비디아|오픈AI|챗GPT|ChatGPT|스타벅스|맥도날드|롯데월드|에버랜드|디즈니|닌텐도|KBS|MBC|SBS|JTBC|tvN/g,
      /[가-힣A-Za-z]{2,10}\s?(?:본사|지사|주식회사)|㈜|\(주\)/g,
      /(?:텔레비전|티브이|TV|방송|라디오)\s?(?:[가-힣]+\s){0,2}(?:프로그램|프로)\s?['‘"“][^'’"”]{1,20}['’"”]/g,
    ],
  },
  {
    category: '교외 기관 주최 활동',
    // 학교교육계획 밖, 외부 기관이 주최·주관한 캠프·대회·행사는 기재할 수 없다(교육관련기관 주최로 학교장이 승인한 경우는 예외).
    patterns: [/[가-힣A-Za-z]{2,20}\s?(?:주최|주관)(?:의|로|하는|한)?\s?(?:[가-힣]+\s){0,2}[가-힣]*(?:캠프|대회|행사|프로그램|체험|강연|특강|교실|축제)/g],
  },
  {
    category: '장학금',
    patterns: [/장학금|장학생/g],
  },
  {
    category: '방과후학교·MOOC',
    // '방과후학교스포츠클럽'은 동아리활동의 클럽명 표기 형식이므로 제외한다.
    patterns: [/방과후\s?학교(?!\s?스포츠클럽)|방과후\s?수업|K-?MOOC|MOOC|KOCW/g],
  },
];

export function findGuidelineViolations(text: string): GuidelineViolation[] {
  const source = String(text ?? '');
  if (!source) return [];
  const found: GuidelineViolation[] = [];
  const seen = new Set<string>();
  for (const group of PATTERN_GROUPS) {
    for (const pattern of group.patterns) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const term = match[0].trim();
        if (!term || seen.has(term)) continue;
        seen.add(term);
        found.push({ category: group.category, term });
      }
    }
  }
  return found;
}

// 일괄 생성 시 학생마다 토스트가 쏟아지지 않도록 1.5초 동안 모아 한 번에 알린다.
type ShowToast = (toast: Omit<ToastMessage, 'id'>) => void;

let pendingWarnings: Array<{ label: string; terms: string[] }> = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function queueViolationWarning(showToast: ShowToast, label: string, text: string): void {
  const violations = findGuidelineViolations(text);
  if (violations.length === 0) return;
  pendingWarnings.push({ label, terms: violations.map(v => v.term) });

  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    const summary = pendingWarnings
      .slice(0, 6)
      .map(w => `${w.label}(${w.terms.slice(0, 3).join('·')})`)
      .join(', ');
    const extra = pendingWarnings.length > 6 ? ` 외 ${pendingWarnings.length - 6}명` : '';
    showToast({
      type: 'warning',
      title: '기재요령 주의 표현 감지',
      description: `${summary}${extra} — 생활기록부에 기재할 수 없는 표현일 수 있으니 검토 후 사용하세요.`,
    });
    pendingWarnings = [];
    flushTimer = null;
  }, 1500);
}
