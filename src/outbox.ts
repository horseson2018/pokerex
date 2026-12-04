import type {Turn} from './types';

export interface LocalMessage {
  id: string;
  op: string;
  text: string;
  images: string[];
  uploaded: Record<string, string>;
  at: number;
  anchor?: string;
  seen: string[];
  status: 'sending' | 'confirming' | 'sent' | 'failed';
  dispatched?: boolean;
  error?: string;
}

export function sendBoundary(turns: Turn[]) {
  const tail = turns.at(-1);
  return {
    anchor: tail?.id,
    seen: tail?.items.map((item) => JSON.stringify([tail.id, item.id])) ?? [],
  };
}

function echoMatches(message: LocalMessage, text: string) {
  const value = text.replace(/\r\n/g, '\n').trim();
  const submitted = message.text.replace(/\r\n/g, '\n').trim();
  if (!message.images.length) return value === submitted;
  const ids = message.images.map((id) => message.uploaded[id]?.toLowerCase());
  if (ids.some((id) => !id)) return false;
  const lines = value.split('\n');
  const count = ids.length;
  function isPhoto(line: string | undefined, index: number) {
    if (!line) return false;
    if (line === '[图片]') return true;
    const filename = line.startsWith('[图片] ')
      ? line.slice(5)
      : /^\/.*\/attachments\//.test(line)
      ? line.split('/').at(-1)
      : undefined;
    return filename?.toLowerCase().replace(/\.(jpg|jpeg|png|gif|webp)$/, '') === ids[index];
  }
  // The managed projection may put text before or after the images. Only
  // remove the submitted slots; a literal "[图片]" in the body is user text.
  return [0, lines.length - count].some((start) => {
    if (start < 0 || !ids.every((_, i) => isPhoto(lines[start + i], i))) return false;
    const rest = [...lines.slice(0, start), ...lines.slice(start + count)].join('\n').trim();
    return rest === submitted || (!message.text && rest === '请查看以上图片');
  });
}

export type Echo = {at: number; turn: string; item: string};
export function waitingForReply(echo: Echo | undefined, turns: Turn[]) {
  if (!echo) return false;
  const turn = turns.find((t) => t.id === echo.turn);
  if (!turn || /^(completed|failed|interrupted|cancell?ed)$/i.test(turn.status || '')) return false;
  return !turn.items
    .slice(turn.items.findIndex((i) => i.id === echo.item) + 1)
    .some((i) => i.type === 'agentMessage' || i.type === '历史索引 · Agent');
}
export function reconcileMessages(
  messages: LocalMessage[],
  turns: Turn[],
  matched?: (echo: Echo) => void,
) {
  if (!messages.length) return messages;
  const users = turns.flatMap((turn, index) =>
    turn.items
      .filter((item) => ['userMessage', '历史索引 · 用户', 'localImage'].includes(item.type))
      .map((item) => ({turn: turn.id, index, item, key: JSON.stringify([turn.id, item.id])})),
  );
  const claimed = new Set<string>();
  const matches = new Map<LocalMessage, (typeof users)[number]>();
  // Reserve every definitive echo before attempting any legacy text match.
  for (const message of messages) {
    if (!message.dispatched) continue;
    const op = message.op.toLowerCase();
    const hit = users.find(
      ({item, key}) =>
        !claimed.has(key) &&
        (item.id.toLowerCase() === op || item.clientUserMessageId?.toLowerCase() === op),
    );
    if (hit) {
      claimed.add(hit.key);
      matches.set(message, hit);
    }
  }
  for (const message of messages) {
    if (!message.dispatched || matches.has(message)) continue;
    const anchor = message.anchor ? turns.findIndex((t) => t.id === message.anchor) : 0;
    const hit = users.find(
      (u) =>
        u.index >= anchor &&
        !claimed.has(u.key) &&
        !message.seen.includes(u.key) &&
        !u.item.clientUserMessageId &&
        echoMatches(message, u.item.text),
    );
    if (hit) {
      claimed.add(hit.key);
      matches.set(message, hit);
    }
  }
  if (!claimed.size) return messages;
  for (const message of messages) {
    const hit = matches.get(message);
    if (hit) matched?.({at: message.at, turn: hit.turn, item: hit.item.id});
  }
  return messages
    .filter((m) => !matches.has(m))
    .map((m) => ({...m, seen: [...new Set([...m.seen, ...claimed])]}));
}
