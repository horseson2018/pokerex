import type {Item, Turn} from './types';

export type ChatHit = {
  turn: string;
  anchor: string;
  start: number;
};

const assistantTypes = new Set(['agentMessage', '历史索引 · Agent']);

function visible(item: Item) {
  return !assistantTypes.has(item.type) || !!item.text?.trim() || !!item.images?.length;
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function splitMarks(text: string, query: string): {text: string; mark: boolean}[] {
  const needle = query.trim().toLowerCase();
  if (!needle || !text) return [{text, mark: false}];
  const lower = text.toLowerCase();
  let at = lower.indexOf(needle);
  if (at < 0) return [{text, mark: false}];
  const parts: {text: string; mark: boolean}[] = [];
  let from = 0;
  const step = needle.length;
  while (at >= 0) {
    if (at > from) parts.push({text: text.slice(from, at), mark: false});
    parts.push({text: text.slice(at, at + step), mark: true});
    from = at + step;
    at = lower.indexOf(needle, from);
  }
  if (from < text.length) parts.push({text: text.slice(from), mark: false});
  return parts;
}

function collect(turn: string, anchor: string, text: string, lowerNeedle: string, hits: ChatHit[]) {
  if (!text) return;
  const lower = text.toLowerCase();
  const step = lowerNeedle.length;
  let at = lower.indexOf(lowerNeedle);
  while (at >= 0) {
    hits.push({turn, anchor, start: at});
    at = lower.indexOf(lowerNeedle, at + step);
  }
}

function fields(item: Item) {
  const out: {anchor: string; text: string}[] = [];
  if (item.text) out.push({anchor: item.id, text: item.text});
  if (item.output) out.push({anchor: item.id + ':output', text: item.output});
  for (const file of item.files ?? []) {
    const anchor = item.id + ':file:' + file.path;
    if (file.path) out.push({anchor, text: file.path});
    if (file.diff) out.push({anchor, text: file.diff});
  }
  return out;
}

export function findChatHits(
  turns: readonly Turn[],
  query: string,
  formatError?: (raw: string) => string,
): ChatHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: ChatHit[] = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (!visible(item)) continue;
      for (const field of fields(item)) collect(turn.id, field.anchor, field.text, needle, hits);
    }
    if (turn.diff) collect(turn.id, ':diff', turn.diff, needle, hits);
    if (turn.error) {
      const errorText = formatError ? formatError(turn.error) : turn.error;
      collect(turn.id, ':error', errorText, needle, hits);
    }
  }
  return hits;
}

export function clampHit(index: number, count: number) {
  if (count <= 0) return 0;
  const mod = index % count;
  return mod < 0 ? mod + count : mod;
}

export function hitInItem(anchor: string | undefined, itemID: string) {
  return !!anchor && (anchor === itemID || anchor.startsWith(itemID + ':'));
}
