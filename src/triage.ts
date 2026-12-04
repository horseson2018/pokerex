import {localizeMessage, t, type MessageKey} from './i18n.ts';
import type {DiagEntry, Pane, Session, TriageMeta} from './types';

export function laterUntil(when: 'hour' | 'tonight' | 'tomorrow', now = Date.now()) {
  if (when === 'hour') return now + 3600000;
  const date = new Date(now);
  date.setHours(when === 'tonight' ? 20 : 9, 0, 0, 0);
  if (when === 'tomorrow' || date.getTime() <= now) date.setDate(date.getDate() + 1);
  return date.getTime();
}
export const isSnoozed = (m: TriageMeta, now = Date.now()) => (m.laterUntil ?? 0) > now;
export const isHandled = (m: TriageMeta, at: number) => m.handledAt != null && m.handledAt >= at;
export const isMuted = (m: TriageMeta) => m.muted === true;
export const paneActivity = (p: Pane) =>
  Math.max(Date.parse(p.activity || '') || 0, ...p.requests.map((r) => r.at));
export function needsAttention(p: Pane, metadata: TriageMeta[], now = Date.now()) {
  const pending =
    p.requests.length > 0 ||
    ((p.manual || !p.run) && ['blocked', 'failed', 'error'].includes(p.signal || ''));
  const activity = paneActivity(p);
  return (
    !!pending && !metadata.some((m) => isSnoozed(m, now) || isHandled(m, activity) || isMuted(m))
  );
}
export function groupByTime(
  sessions: Session[],
  activity: (session: Session) => number,
  now = Date.now(),
) {
  const date = new Date(now);
  const today = date.setHours(0, 0, 0, 0);
  const yesterday = date.setDate(date.getDate() - 1);
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    const at = activity(session);
    const label =
      at >= today
        ? t('today')
        : at >= yesterday
        ? t('yesterday')
        : at
        ? t('older')
        : t('noActivityTime');
    const rows = groups.get(label) ?? [];
    rows.push(session);
    groups.set(label, rows);
  }
  return [...groups];
}
export function groupByProject(sessions: Session[]) {
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    const names = new Set(session.blocks.map((p) => p.project || t('noProject')));
    if (!names.size) names.add(t('noProject'));
    for (const name of names) {
      const rows = groups.get(name) ?? [];
      rows.push(session);
      groups.set(name, rows);
    }
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

// Only event codes and a locally generated device alias enter diagnostics.
const events = {
  direct: 'directConnected',
  relay: 'relayConnected',
  switching: 'switchingRoutes',
  offline: 'connectionClosed',
  unavailable: 'connectionUnavailable',
  reconnect: 'reconnecting',
  completed: 'completionReceived',
  rejected: 'actionRejected',
  unknown: 'deliveryUnconfirmed',
  absent: 'receiptNotFound',
  legacy: 'legacyPolling',
} as const satisfies Record<string, MessageKey>;

function formatDiagnosticEvent(event: string) {
  return Object.prototype.hasOwnProperty.call(events, event)
    ? t(events[event as keyof typeof events])
    : localizeMessage(event);
}
export function appendDiagnostic(
  log: DiagEntry[],
  deviceNumber: number,
  code: keyof typeof events,
  at = Date.now(),
): DiagEntry[] {
  const level = ['offline', 'unavailable', 'rejected', 'unknown', 'absent'].includes(code)
    ? 'warn'
    : 'info';
  return [...log.slice(-119), {at, level, device: 'Mac ' + deviceNumber, event: code}];
}
export const formatDiagnostics = (log: DiagEntry[]) =>
  log
    .map((e) =>
      [
        Number.isNaN(new Date(e.at).getTime()) ? '-' : new Date(e.at).toISOString(),
        t(e.level === 'warn' ? 'diagnosticWarning' : 'diagnosticInfo'),
        e.device,
        formatDiagnosticEvent(e.event),
      ].join(' · '),
    )
    .join('\n');
export function beginStartup(unfinished: number) {
  const previous = Number.isSafeInteger(unfinished) && unfinished > 0 ? unfinished : 0;
  return {safeMode: previous >= 2, unfinished: Math.min(3, previous + 1)};
}
export const readyStartup = () => 0;
