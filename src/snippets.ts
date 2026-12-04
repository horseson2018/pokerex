// Reusable command snippets. Pure data helpers only: persistence lives in the store and the
// sheet only renders. Every helper returns a new array and never mutates its input, and returns
// the *same* array when nothing changed so callers can skip a protected write.

export type SnippetMode = 'run' | 'insert';

export interface Snippet {
  id: string;
  title: string;
  text: string;
  /** `run` types the text and presses Enter; `insert` only types or fills the draft. */
  mode: SnippetMode;
  /** Epoch ms of the last use, for "recently used" ordering. */
  usedAt?: number;
  /** Number of times the snippet was used. */
  uses?: number;
}

export interface SnippetInput {
  title: string;
  text: string;
  mode: SnippetMode;
}

export const MAX_SNIPPETS = 50;
export const MAX_SNIPPET_TITLE = 40;
export const MAX_SNIPPET_TEXT = 2000;

export type SnippetProblem =
  | 'snippetTitleRequired'
  | 'snippetTitleTooLong'
  | 'snippetTextRequired'
  | 'snippetTextTooLong'
  | 'snippetLimitReached'
  | 'snippetDuplicateTitle';

const isMode = (value: unknown): value is SnippetMode => value === 'run' || value === 'insert';

const finiteCount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** Title as stored: trimmed, internal whitespace runs collapsed so lookalike titles match. */
export function cleanTitle(title: string): string {
  return title.replace(/\s+/gu, ' ').trim();
}

/**
 * Text as stored. Line endings are normalised to LF (iOS paste can carry CRLF) and trailing
 * whitespace on the final line is dropped, but leading indentation is preserved because shell
 * heredocs and Python snippets depend on it.
 */
export function cleanText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\n]+$/u, '');
}

/** Counts user-perceived characters so CJK and emoji titles are not penalised. */
export function visibleLength(text: string): number {
  return Array.from(text).length;
}

/**
 * Validates a draft against the existing list. `editing` is the id being edited, which is
 * excluded from the duplicate-title and limit checks.
 */
export function validateSnippet(
  list: readonly Snippet[],
  input: SnippetInput,
  editing?: string,
): SnippetProblem | undefined {
  const title = cleanTitle(input.title);
  const text = cleanText(input.text);
  if (!title) return 'snippetTitleRequired';
  if (visibleLength(title) > MAX_SNIPPET_TITLE) return 'snippetTitleTooLong';
  if (!text.trim()) return 'snippetTextRequired';
  if (visibleLength(text) > MAX_SNIPPET_TEXT) return 'snippetTextTooLong';
  const folded = title.toLocaleLowerCase();
  if (list.some((s) => s.id !== editing && cleanTitle(s.title).toLocaleLowerCase() === folded))
    return 'snippetDuplicateTitle';
  if (!editing && list.length >= MAX_SNIPPETS) return 'snippetLimitReached';
  return undefined;
}

/**
 * Restores a list read from protected storage. Anything malformed is dropped rather than
 * crashing the sheet, duplicate ids keep their first occurrence, and the list is capped.
 */
export function normalizeSnippets(raw: unknown): Snippet[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Snippet[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const {id, title, text, mode, usedAt, uses} = row as Record<string, unknown>;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (typeof title !== 'string' || typeof text !== 'string') continue;
    const cleanedTitle = cleanTitle(title);
    const cleanedText = cleanText(text);
    if (!cleanedTitle || !cleanedText.trim()) continue;
    seen.add(id);
    const snippet: Snippet = {
      id,
      title: cleanedTitle,
      text: cleanedText,
      mode: isMode(mode) ? mode : 'run',
    };
    const used = finiteCount(usedAt);
    const count = finiteCount(uses);
    if (used !== undefined) snippet.usedAt = used;
    if (count !== undefined) snippet.uses = Math.floor(count);
    out.push(snippet);
    if (out.length >= MAX_SNIPPETS) break;
  }
  return out;
}

export function addSnippet(
  list: readonly Snippet[],
  input: SnippetInput,
  id: string,
): {list: Snippet[]; problem?: SnippetProblem} {
  const problem = validateSnippet(list, input);
  if (problem) return {list: list as Snippet[], problem};
  if (list.some((s) => s.id === id)) throw Error('Duplicate snippet id');
  return {
    list: [
      ...list,
      {id, title: cleanTitle(input.title), text: cleanText(input.text), mode: input.mode},
    ],
  };
}

export function updateSnippet(
  list: readonly Snippet[],
  id: string,
  input: SnippetInput,
): {list: Snippet[]; problem?: SnippetProblem} {
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return {list: list as Snippet[]};
  const problem = validateSnippet(list, input, id);
  if (problem) return {list: list as Snippet[], problem};
  const current = list[index];
  const title = cleanTitle(input.title);
  const text = cleanText(input.text);
  if (current.title === title && current.text === text && current.mode === input.mode)
    return {list: list as Snippet[]};
  const next = list.slice();
  next[index] = {...current, title, text, mode: input.mode};
  return {list: next};
}

export function removeSnippet(list: readonly Snippet[], id: string): Snippet[] {
  return list.some((s) => s.id === id) ? list.filter((s) => s.id !== id) : (list as Snippet[]);
}

/** Moves a snippet by `delta` places, clamped to the list bounds. */
export function moveSnippet(list: readonly Snippet[], id: string, delta: number): Snippet[] {
  const from = list.findIndex((s) => s.id === id);
  if (from < 0 || !Number.isInteger(delta) || delta === 0) return list as Snippet[];
  const to = Math.max(0, Math.min(list.length - 1, from + delta));
  if (to === from) return list as Snippet[];
  const next = list.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function markSnippetUsed(list: readonly Snippet[], id: string, at: number): Snippet[] {
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return list as Snippet[];
  const next = list.slice();
  next[index] = {...list[index], usedAt: at, uses: (list[index].uses ?? 0) + 1};
  return next;
}

/**
 * Case-insensitive literal match over title and text. Every whitespace-separated term must
 * match somewhere, so "git st" finds "git status". Title hits rank before text-only hits, and
 * the original (user-chosen) order is kept within each group.
 */
export function filterSnippets(list: readonly Snippet[], query: string): Snippet[] {
  const terms = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (!terms.length) return list.slice();
  const titleHits: Snippet[] = [];
  const textHits: Snippet[] = [];
  for (const snippet of list) {
    const title = snippet.title.toLocaleLowerCase();
    const haystack = title + '\n' + snippet.text.toLocaleLowerCase();
    if (!terms.every((term) => haystack.includes(term))) continue;
    (terms.some((term) => title.includes(term)) ? titleHits : textHits).push(snippet);
  }
  return [...titleHits, ...textHits];
}

/** Most recently used first, limited to `limit`, skipping never-used snippets. */
export function recentSnippets(list: readonly Snippet[], limit = 3): Snippet[] {
  return list
    .filter((s) => s.usedAt !== undefined)
    .slice()
    .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
    .slice(0, Math.max(0, limit));
}

/** First line of the text, shortened for a one-line row subtitle. */
export function snippetPreview(text: string, max = 60): string {
  const lines = cleanText(text).split('\n');
  const first = lines[0] ?? '';
  const chars = Array.from(first);
  const head = chars.length > max ? chars.slice(0, max - 1).join('') + '…' : first;
  return lines.length > 1 ? head + ' ⏎' : head;
}

/**
 * How a snippet should be delivered to the terminal. Multi-line `run` snippets are sent as one
 * line-mode submission so the PTY sees the exact text followed by a single Enter.
 */
export function terminalDelivery(snippet: Pick<Snippet, 'text' | 'mode'>): {
  text: string;
  enter: boolean;
} {
  return {text: cleanText(snippet.text), enter: snippet.mode === 'run'};
}

/** Appends a snippet to an existing chat draft, separating it from prior text with a space. */
export function insertIntoDraft(draft: string, text: string): string {
  const cleaned = cleanText(text);
  if (!draft) return cleaned;
  if (/\s$/u.test(draft)) return draft + cleaned;
  return draft + ' ' + cleaned;
}

/** Starter snippets offered when the list is empty. Ids are stable so seeding is idempotent. */
export const starterSnippets: readonly Snippet[] = [
  {id: 'starter.git-status', title: 'git status', text: 'git status -sb', mode: 'run'},
  {id: 'starter.git-log', title: 'git log', text: 'git log --oneline -15', mode: 'run'},
  {id: 'starter.npm-test', title: 'npm test', text: 'npm test', mode: 'run'},
  {id: 'starter.list', title: 'ls -la', text: 'ls -la', mode: 'run'},
];
