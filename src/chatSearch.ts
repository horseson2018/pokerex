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
  const needle = query.trim();
  if (!needle || !text) return [{text, mark: false}];
  const parts: {text: string; mark: boolean}[] = [];
  let from = 0;
  for (const match of text.matchAll(new RegExp(escapeRegExp(needle), 'giu'))) {
    const raw = match[0];
    const at = match.index ?? 0;
    if (!raw) continue;
    if (at > from) parts.push({text: text.slice(from, at), mark: false});
    parts.push({text: raw, mark: true});
    from = at + raw.length;
  }
  if (from < text.length) parts.push({text: text.slice(from), mark: false});
  return parts.length ? parts : [{text, mark: false}];
}

function collect(turn: string, anchor: string, text: string, query: string, hits: ChatHit[]) {
  if (!text) return;
  for (const match of text.matchAll(new RegExp(escapeRegExp(query), 'giu'))) {
    if (!match[0]) continue;
    hits.push({turn, anchor, start: match.index ?? 0});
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

export function findChatHits(turns: readonly Turn[], query: string): ChatHit[] {
  const needle = query.trim();
  if (!needle) return [];
  const hits: ChatHit[] = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (!visible(item)) continue;
      for (const field of fields(item)) collect(turn.id, field.anchor, field.text, needle, hits);
    }
    if (turn.diff) collect(turn.id, ':diff', turn.diff, needle, hits);
    if (turn.error) collect(turn.id, ':error', turn.error, needle, hits);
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
