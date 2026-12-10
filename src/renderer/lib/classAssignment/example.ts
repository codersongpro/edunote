import type { ClassStudent } from './types';

const NAMES = [
  '강하늘', '고유나', '구도윤', '권서아', '김시우', '김예린', '나준서', '문지유',
  '박서준', '박하은', '배이든', '서나윤', '송민준', '신수아', '오주원', '유지아',
  '윤건우', '이서윤', '임현우', '장채원', '정우진', '조지민', '최선우', '한예원',
];

export function createExampleRoster(): ClassStudent[] {
  return NAMES.map((name, index) => {
    const prevClass = Math.floor(index / 8) + 1;
    const prevNumber = index % 8 + 1;
    const rank = (index * 3) % 8 + 1;
    const average = 100 - rank * 4 - prevClass;
    return {
      id: `${prevClass}-${prevNumber}`,
      prevClass,
      prevNumber,
      name,
      gender: index % 2 === 0 ? '남' : '여',
      korean: average + (prevNumber % 3),
      math: average - (prevNumber % 3),
      average,
      rank,
      behavior: index % 7 === 0 ? 2 : index % 4 === 0 ? 1 : 0,
      basicAcademic: index === 5 || index === 14 || index === 23,
      specialNeeds: index === 6,
      separationRaw: index === 0 ? '1-2' : index === 8 ? '3-1' : '',
      togetherRaw: index === 3 ? '2-4' : '',
      twinsRaw: index === 12 ? '3-5' : '',
      fixedClass: index === 10 ? 1 : null,
      excludedClasses: index === 18 ? [1] : [],
      notes: '',
      extra: {},
      importedClass: null,
    };
  });
}
