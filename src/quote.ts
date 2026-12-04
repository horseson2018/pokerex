export const MAX_QUOTE_CONTEXT_CHARS = 1800;

export interface DraftQuote {
  text: string;
  author?: 'assistant' | 'user';
}

export function normalizeQuote(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
}

export function quotePreview(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function formatQuotedMessage(quote: string, body: string): string {
  const normalized = normalizeQuote(quote);
  if (!normalized) return body;
  const context =
    normalized.length > MAX_QUOTE_CONTEXT_CHARS
      ? normalized
          .slice(0, MAX_QUOTE_CONTEXT_CHARS - 1)
          .replace(/[\uD800-\uDBFF]$/u, '')
          .trimEnd() + '…'
      : normalized;
  const quotedBlock = context
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
  return body.trim() ? `${quotedBlock}\n\n${body}` : quotedBlock;
}

export function parseQuotedMessage(text: string): {quote?: string; body: string} {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('>')) return {body: normalized};
  const separator = normalized.indexOf('\n\n');
  if (separator === -1) return {body: normalized};
  const body = normalized.slice(separator + 2);
  const lines = normalized.slice(0, separator).split('\n');
  if (!body.trim() || !lines.every((line) => line.startsWith('>'))) return {body: normalized};
  return {
    quote: lines
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n')
      .trim(),
    body,
  };
}
