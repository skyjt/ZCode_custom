import type { TraceContext } from "@aibuddy/contracts";

interface RecallInput {
  query: string;
  trace: TraceContext;
  signal: AbortSignal;
}

/** 无状态、只读。排序返回 documents 的序号，外部库只返回文本，禁止把响应当作文件路径。 */
export interface BuddyRetrievalPort {
  rankCases?(input: RecallInput & { documents: readonly string[] }): Promise<readonly number[]>;
  recallLocalCases?(
    input: RecallInput & {
      documents: readonly { id: string; text: string }[];
    },
  ): Promise<readonly string[]>;
  recallBank?(input: RecallInput): Promise<readonly string[]>;
}

export const TRANSIENT_OR_PRIVATE =
  /仅这次|这次|只此次|仅本次|临时|暂时|不用记|不要记|别记|忘[掉记]|不要保存|删除记忆|不再记|\b(?:forget|do not save|once only|just this time)\b/iu;
export const SECRET =
  /口令|密码|密钥|验证码|令牌|私钥|\b(?:passw(?:or)?d|private key|bearer|authorization|api[-_ ]?key|secret|token|cookie)\b|(?:access|refresh)[-_ ]?token|[_-](?:key|password|token|secret)\s*[=：:]|\bsk-[a-z\d_-]{10,}/iu;

const BUDDY_QUERY_LIMIT = 512;
const BUDDY_POINTER_LIMIT = 200;
const BUDDY_MATCHES_PER_KIND = 2;
const POINTER = /^\s*[-*]\s+\[([^\]]+)\]\(([^()]+)\)(.*)$/u;

function buddyTerms(value: string): Set<string> {
  const terms = new Set<string>();
  // 中文输入经常没有空格，按双字相邻片段匹配标题与索引说明，不把正文先读进内存。
  for (const part of value.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(part)) {
      for (let i = 1; i < part.length; ++i) terms.add(part.slice(i - 1, i + 1));
    } else if (part.length > 1) {
      terms.add(part);
    }
  }
  return terms;
}

const BUDDY_REVISE =
  /忘[掉记]|别记|不再记|不要记|删除记忆|清[除空]记忆|纠正|改为|改按|更正|\b(?:forget|correct|replace|erase)\b/iu;

const MAX_CANDIDATES = 16;
const MAX_DESCRIPTION_CHARS = 256;
const MAX_BANK_TEXT_CHARS = 512;

export function isBuddyRevision(query: string): boolean {
  return BUDDY_REVISE.test(query);
}

export function canQueryBuddyServices(query: string): boolean {
  return (
    Boolean(query.trim()) &&
    query.length <= BUDDY_QUERY_LIMIT &&
    !isBuddyRevision(query) &&
    !TRANSIENT_OR_PRIVATE.test(query) &&
    !SECRET.test(query) &&
    !/[<>]|```|https?:\/\/[^\s/]+@/iu.test(query)
  );
}

interface Pointer {
  file: string;
  title: string;
  score: number;
}

export function buddyCandidates(query: string, index: string, available: ReadonlySet<string>) {
  const terms = buddyTerms(query.slice(0, BUDDY_QUERY_LIMIT));
  const pointers = new Map<string, Pointer>();
  for (const line of index.split(/\r?\n/u, BUDDY_POINTER_LIMIT)) {
    const match = POINTER.exec(line);
    const file = match?.[2];
    if (!file || !available.has(file) || SECRET.test(line)) continue;
    const title = (match[1] + " " + match[3].trim()).trim();
    let score = 0;
    for (const keyword of buddyTerms(title)) if (terms.has(keyword)) ++score;
    pointers.set(file, { file, title, score });
  }
  const ranked = [...pointers.values()].sort((a, b) => b.score - a.score);
  const core = ranked
    .filter((item) => item.file.startsWith("core-"))
    .slice(0, BUDDY_MATCHES_PER_KIND);
  const cases = ranked.filter((item) => !item.file.startsWith("core-"));
  const lexical = cases.filter((item) => item.score > 0);
  const localCases = cases.filter(
    (item) => item.file.startsWith("case-") && item.title && !TRANSIENT_OR_PRIVATE.test(item.title),
  );
  const candidates = localCases.slice(0, MAX_CANDIDATES);
  return {
    signature: JSON.stringify(candidates.map(({ file, title }) => [file, title])),
    localFiles: localCases.map((item) => item.file),
    documents: candidates.map((item) => item.title.slice(0, MAX_DESCRIPTION_CHARS)),
    files(indices: readonly number[], localHits: readonly string[] = []) {
      const semantic = indices.flatMap((i) =>
        Number.isInteger(i) && candidates[i] ? [candidates[i].file] : [],
      );
      const valid = new Set(localCases.map((item) => item.file));
      const selected = new Set([
        ...localHits.filter((file) => valid.has(file)),
        ...semantic,
        ...lexical.map((item) => item.file),
      ]);
      return [...core.map((item) => item.file), ...[...selected].slice(0, BUDDY_MATCHES_PER_KIND)];
    },
  };
}

export function bankReferences(results: readonly string[]) {
  return results
    .filter((value) => value.trim() && !SECRET.test(value) && !TRANSIENT_OR_PRIVATE.test(value))
    .slice(0, BUDDY_MATCHES_PER_KIND)
    .map((value) => ({ source: "Hindsight", content: value.slice(0, MAX_BANK_TEXT_CHARS) }));
}
