import { describe, expect, it } from 'vitest';
import { layoutPdfPages } from '../recordPdfLayout';
import type { PdfOutLine, PdfRawLine } from '../recordPdfLayout';
import { joinPdfRow } from '../recordSource';

// 시연 파일과 다른 좌표·과목·학교로 만든 가상 나이스 출력 쪽(너비 600pt).
let item = 0;
const part = (x: number, s: string, w = s.length * 8) => ({ x, w, s, item: item++ });
const line = (y: number, ...parts: ReturnType<typeof part>[]): PdfRawLine => ({ y, parts });
const WIDE = 'ㅁ'.repeat(40); // 내용 칸을 꽉 채운 줄(320pt)
const text = (l: PdfOutLine) => joinPdfRow(l.parts, l.labelCount).text;
const run = (lines: PdfRawLine[]) => layoutPdfPages([{ width: 600, lines }])[0];

describe('layoutPdfPages — 글 기록 표', () => {
  it('칸 가운데에 찍힌 영역 이름을 그 행 첫 줄 앞으로 옮기고, 빈 행은 이름표만 남긴다', () => {
    const out = run([
      line(700, part(60, '학년'), part(110, '영역'), part(300, '특기사항')),
      // 2학년 자율·자치활동: 내용 3줄(13pt 간격), 영역 이름은 둘째 줄 높이
      line(670, part(170, `${WIDE} 첫째`)),
      line(657, part(100, '자율·자치활동', 50), part(170, `${WIDE} 둘째`)),
      line(644, part(170, '마지막 줄임.')),
      // 학년 숫자는 학년 묶음 가운데(행 사이 틈)에 찍힌다
      line(634, part(60, '2')),
      // 동아리활동: 한 줄
      line(624, part(105, '동아리활동'), part(170, `(독서반)(20시간) ${WIDE}`)),
      // 진로활동: 특기사항이 빈 행
      line(604, part(108, '진로활동')),
    ]);
    const texts = out.map(text);
    expect(texts).toContain(`자율·자치활동\t${WIDE} 첫째`);
    expect(texts).toContain(`${WIDE} 둘째`);
    expect(texts).toContain(`동아리활동\t(독서반)(20시간) ${WIDE}`);
    expect(texts).toContain('진로활동\t');
    expect(texts.indexOf('진로활동\t')).toBeGreaterThan(texts.indexOf(`동아리활동\t(독서반)(20시간) ${WIDE}`));
  });

  it('행 안에 학년이 찍히면 학년·영역 순서로 이름표를 붙인다', () => {
    const out = run([
      line(500, part(170, `${WIDE} 가`)),
      line(487, part(60, '1'), part(105, '진로활동'), part(170, `${WIDE} 나`)),
      line(474, part(170, '끝.')),
    ]);
    expect(out.map(text)[0]).toBe(`1 진로활동\t${WIDE} 가`);
  });
});

describe('layoutPdfPages — 칸이 나뉜 표', () => {
  it('출결: 수업일수 빈칸과 사유 없는 미인정 지각을 찾는다', () => {
    const counts = (vals: string[]) => vals.map((v, k) => part(120 + k * 25, v, 5));
    const header = [
      line(420, part(140, '결석일수', 32), part(220, '지각', 16), part(300, '조퇴', 16), part(380, '결과', 16)),
      line(410, part(50, '학년', 16), part(80, '수업일수', 32), part(470, '특기사항', 32)),
      line(400, ...['질병', '미인정', '기타', '질병', '미인정', '기타', '질병', '미인정', '기타', '질병', '미인정', '기타'].map((s, k) => part(118 + k * 25, s, s.length * 6))),
    ];
    const out = run([
      ...header,
      line(380, part(52, '1', 5), part(85, '192', 12), ...counts(['.', '.', '.', '.', '2', '.', '.', '.', '.', '.', '.', '.'])),
      line(361, part(52, '2', 5), ...counts(['1', '.', '.', '.', '.', '.', '.', '.', '.', '.', '.', '.'])),
      line(342, part(52, '3', 5)),
    ]);
    const rows = out.filter(l => l.table && !l.table.header).map(l => l.table!);
    expect(rows[0].notes).toEqual(['미인정 지각 2회의 사유를 특기사항에 적지 않았습니다.']);
    expect(rows[1].blanks).toEqual(['수업일수']);
    expect(rows[2].blanks).toEqual([]); // 아직 지나지 않은 학년
  });

  it('수상경력: 왼쪽에 붙어 찍힌 수상명이 옆 칸으로 밀리지 않고, 빈 수상연월일을 찾는다', () => {
    const out = run([
      line(300, part(50, '구분', 16), part(150, '수상명', 24), part(250, '등급(위)', 32), part(320, '수상연월일', 40), part(410, '수여기관', 32), part(500, '참가대상', 32)),
      line(290, part(495, '(참가인원)', 40)),
      line(270, part(50, '교내', 16), part(80, '과학글쓰기대회', 56), part(250, '대상(1위)', 36), part(318, '2026.05.20.', 44), part(400, '한빛고등학교장', 56), part(495, '2학년(80명)', 44)),
      line(250, part(50, '교내', 16), part(80, '수학탐구발표대회', 64), part(250, '우수(2위)', 36), part(400, '한빛고등학교장', 56), part(495, '1학년(30명)', 44)),
    ]);
    const rows = out.filter(l => l.table && !l.table.header).map(l => l.table!);
    expect(rows[0]).toMatchObject({ label: '과학글쓰기대회', blanks: [] });
    expect(rows[1]).toMatchObject({ label: '수학탐구발표대회', blanks: ['수상연월일'] });
  });

  it('성적: 원점수가 있는데 빈 석차등급만 알리고, 원점수 없는 과목은 넘어간다', () => {
    const out = run([
      line(640, part(40, '[2학년]', 30)),
      line(610, part(320, '원점수/과목평균', 60), part(440, '성취도', 24), part(495, '석차', 16)),
      line(604, part(45, '학기', 16), part(100, '교과', 16), part(185, '과목', 16), part(235, '학점수', 24), part(530, '비고', 16)),
      line(598, part(325, '(표준편차)', 40), part(436, '(수강자수)', 40), part(495, '등급', 16)),
      line(580, part(100, '국어', 16), part(180, '문학', 16), part(244, '4', 4), part(318, '80/70.1(12.0)', 52), part(443, 'B(120)', 24), part(499, '3', 4)),
      line(561, part(100, '수학', 16), part(180, '대수', 16), part(244, '4', 4), part(318, '91/60.2(20.3)', 52), part(443, 'A(120)', 24)),
      line(542, part(100, '과학', 16), part(170, '과학탐구실험', 48), part(244, '1', 4), part(453, 'A', 4)),
    ]);
    const rows = out.filter(l => l.table && !l.table.header).map(l => l.table!);
    expect(rows.map(r => [r.label, r.blanks])).toEqual([['2학년 문학', []], ['2학년 대수', ['석차등급']], ['2학년 과학탐구실험', []]]);
  });
});
