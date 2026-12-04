// 학생기록(교과세특·창체·행동특성·스포츠클럽) 공용 '중복·유사 문장 검사'.
//
// 예전에는 네 생성기에 같은 코드가 복사돼 있었고, 다음 한계가 있었다.
//   - 완전히 같은 문장만 찾아서 "발표하며 → 발표하고"처럼 한두 단어만 다른 문장을 놓쳤다.
//   - 학생을 이름으로 구분해 동명이인 두 학생이 한 사람으로 합쳐졌다.
// 여기서는 학생을 id(key)로 구분하고, 띄어쓰기·문장부호를 뺀 글자 2-gram의 Dice 계수로
// 다른 학생 사이의 비슷한 문장을 묶는다.

export interface SentenceSource {
  key: string;    // 학생 id. 같은 이름이어도 key가 다르면 다른 학생이다.
  label: string;  // 화면에 보일 이름
  text: string;
}

export interface DuplicateOccurrence {
  studentKey: string;
  studentLabel: string;
  sentence: string;
}

export interface DuplicateResult {
  kind: 'exact' | 'similar';
  sentence: string;        // 대표 문장
  students: string[];      // 학생 이름(동명이인이면 같은 이름이 두 번 들어간다)
  occurrences: DuplicateOccurrence[];
  similarity: number;      // exact는 1, similar는 묶인 문장 쌍 가운데 가장 높은 값
}

export const DEFAULT_SIMILARITY_THRESHOLD = 0.6;
const MIN_NORMALIZED_LENGTH = 10;
// 한 반 기준 충분한 상한. 넘으면 비슷한 문장 비교는 건너뛰고 같은 문장만 찾는다.
const MAX_SIMILARITY_NODES = 1500;

export function splitSentences(text: string): string[] {
  return String(text ?? '')
    .split(/(?<=[.?!。])\s+|\n+/)
    .map(sentence => sentence.trim())
    .filter(Boolean);
}

export function normalizeSentence(sentence: string): string {
  return sentence.normalize('NFC').replace(/[\s.,!?·~…"'“”‘’()[\]{}<>「」『』:;-]/g, '');
}

function bigrams(normalized: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i + 2 <= normalized.length; i++) set.add(normalized.slice(i, i + 2));
  return set;
}

export function sentenceSimilarity(a: string, b: string): number {
  const ga = bigrams(normalizeSentence(a));
  const gb = bigrams(normalizeSentence(b));
  if (ga.size === 0 || gb.size === 0) return 0;
  let shared = 0;
  for (const gram of ga) if (gb.has(gram)) shared++;
  return (2 * shared) / (ga.size + gb.size);
}

interface Node {
  normalized: string;
  grams: Set<string>;
  occurrences: DuplicateOccurrence[];
}

function distinctStudents(occurrences: DuplicateOccurrence[]): DuplicateOccurrence[] {
  const seen = new Set<string>();
  return occurrences.filter(o => (seen.has(o.studentKey) ? false : (seen.add(o.studentKey), true)));
}

export function findDuplicateSentences(
  sources: SentenceSource[],
  options: { threshold?: number } = {},
): DuplicateResult[] {
  const threshold = options.threshold ?? DEFAULT_SIMILARITY_THRESHOLD;
  const nodes = new Map<string, Node>();

  for (const source of sources) {
    const seenInStudent = new Set<string>();
    for (const sentence of splitSentences(source.text)) {
      const normalized = normalizeSentence(sentence);
      if (normalized.length < MIN_NORMALIZED_LENGTH || seenInStudent.has(normalized)) continue;
      seenInStudent.add(normalized);
      let node = nodes.get(normalized);
      if (!node) {
        node = { normalized, grams: bigrams(normalized), occurrences: [] };
        nodes.set(normalized, node);
      }
      node.occurrences.push({ studentKey: source.key, studentLabel: source.label, sentence });
    }
  }

  const list = Array.from(nodes.values());
  const results: DuplicateResult[] = [];

  for (const node of list) {
    const students = distinctStudents(node.occurrences);
    if (students.length > 1) {
      results.push({
        kind: 'exact',
        sentence: node.occurrences[0].sentence,
        students: students.map(o => o.studentLabel),
        occurrences: node.occurrences,
        similarity: 1,
      });
    }
  }

  if (list.length > MAX_SIMILARITY_NODES) return results;

  // 비슷한 문장끼리 묶는다(union-find). 같은 문장은 이미 한 노드로 합쳐져 있다.
  const parent = list.map((_, index) => index);
  const best = list.map(() => 0);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i].grams;
      const b = list[j].grams;
      // 크기 차이만으로 기준을 못 넘는 쌍은 계산하지 않는다.
      if ((2 * Math.min(a.size, b.size)) / (a.size + b.size) < threshold) continue;
      let shared = 0;
      for (const gram of a) if (b.has(gram)) shared++;
      const score = (2 * shared) / (a.size + b.size);
      if (score < threshold) continue;
      const ri = find(i);
      const rj = find(j);
      const merged = Math.max(best[ri], best[rj], score);
      if (ri !== rj) parent[rj] = ri;
      best[find(i)] = merged;
    }
  }

  const clusters = new Map<number, number[]>();
  list.forEach((_, index) => {
    const root = find(index);
    clusters.set(root, [...(clusters.get(root) ?? []), index]);
  });

  for (const [root, members] of clusters) {
    if (members.length < 2) continue;
    const occurrences = members.flatMap(index => list[index].occurrences);
    const students = distinctStudents(occurrences);
    if (students.length < 2) continue; // 한 학생 안에서만 비슷한 문장은 학생 간 중복이 아니다.
    results.push({
      kind: 'similar',
      sentence: occurrences[0].sentence,
      students: students.map(o => o.studentLabel),
      occurrences,
      similarity: Math.round(best[root] * 100) / 100,
    });
  }

  return results;
}
