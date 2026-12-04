import React from 'react';
import type { DuplicateResult } from '../lib/sentenceSimilarity';

// 학생기록 생성기 공용 '중복·유사 문장 검사' 결과 목록.
// 같은 문장은 문장 하나와 학생 이름을, 비슷한 문장은 학생별 실제 문장을 나란히 보여 준다.
export const DuplicateResultList: React.FC<{ results: DuplicateResult[] }> = ({ results }) => {
  const exact = results.filter(r => r.kind === 'exact');
  const similar = results.filter(r => r.kind === 'similar');

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200 p-3 rounded-lg text-sm" role="status">
        ⚠️ 같은 문장 {exact.length}개, 비슷한 문장 {similar.length}묶음을 찾았습니다. 학생마다 다르게 고쳐 주세요.
      </div>

      {exact.length > 0 && (
        <section className="space-y-3" aria-label="같은 문장">
          <h4 className="text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">같은 문장</h4>
          {exact.map((result, idx) => (
            <div key={`exact-${idx}`} className="bg-[#FAF9F7] dark:bg-[#2E2822]/50 p-4 rounded-xl border border-[#E7E5E4] dark:border-[#2E2822]">
              <p className="text-[#1C1917] dark:text-[#F0EBE6] font-medium mb-2 text-sm break-keep">"{result.sentence}"</p>
              <div className="flex flex-wrap gap-2">
                {result.students.map((name, i) => (
                  <span key={i} className="px-2 py-1 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 text-xs rounded-md font-bold">
                    {name}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {similar.length > 0 && (
        <section className="space-y-3" aria-label="비슷한 문장">
          <h4 className="text-sm font-bold text-[#44403C] dark:text-[#C4B8B0]">
            비슷한 문장 <span className="font-normal text-xs text-[#A8A29E]">(한두 단어만 다른 문장)</span>
          </h4>
          {similar.map((result, idx) => (
            <div key={`similar-${idx}`} className="bg-amber-50/60 dark:bg-amber-900/10 p-4 rounded-xl border border-amber-100 dark:border-amber-800/30">
              <p className="text-xs text-amber-700 dark:text-amber-300 mb-2">유사도 {Math.round(result.similarity * 100)}%</p>
              <ul className="space-y-1.5">
                {result.occurrences.map((occurrence, i) => (
                  <li key={i} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-2 text-sm">
                    <span className="shrink-0 px-2 py-0.5 bg-white dark:bg-[#2E2822] text-xs rounded border border-amber-200 dark:border-amber-800 text-[#78716C] dark:text-[#C4B8B0] font-bold self-start">
                      {occurrence.studentLabel}
                    </span>
                    <span className="text-[#1C1917] dark:text-[#F0EBE6] break-keep">{occurrence.sentence}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
