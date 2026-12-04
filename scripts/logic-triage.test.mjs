import assert from 'node:assert/strict';
import test from 'node:test';
import {syncLanguage} from '../src/i18n.ts';
import {
  appendDiagnostic,
  beginStartup,
  formatDiagnostics,
  groupByProject,
  groupByTime,
  isHandled,
  isMuted,
  isSnoozed,
  laterUntil,
  needsAttention,
  paneActivity,
  readyStartup,
} from '../src/triage.ts';

syncLanguage('zh');

// All wall-clock fixtures are built from local components so the suite is timezone independent.
const local = (...parts) => new Date(...parts).getTime();
const pane = (extra = {}) => ({window: 'w', requests: [], ...extra});
const session = (id, projects = [], extra = {}) => ({
  id,
  blocks: projects.map((project) => ({project})),
  ...extra,
});

test('laterUntil(hour) is exactly one hour later', () => {
  assert.equal(laterUntil('hour', 1000), 1000 + 3600000);
});

test('laterUntil(tonight) is 20:00 today, or tomorrow once 20:00 has arrived', () => {
  assert.equal(laterUntil('tonight', local(2026, 5, 10, 8, 30)), local(2026, 5, 10, 20));
  assert.equal(laterUntil('tonight', local(2026, 5, 10, 19, 59, 59)), local(2026, 5, 10, 20));
  assert.equal(laterUntil('tonight', local(2026, 5, 10, 20)), local(2026, 5, 11, 20));
  assert.equal(laterUntil('tonight', local(2026, 5, 10, 23, 15)), local(2026, 5, 11, 20));
});

test('laterUntil(tomorrow) is 09:00 on the next calendar day across month and year ends', () => {
  assert.equal(laterUntil('tomorrow', local(2026, 5, 10, 0, 30)), local(2026, 5, 11, 9));
  assert.equal(laterUntil('tomorrow', local(2026, 5, 10, 23, 59)), local(2026, 5, 11, 9));
  assert.equal(laterUntil('tomorrow', local(2026, 0, 31, 12)), local(2026, 1, 1, 9));
  assert.equal(laterUntil('tomorrow', local(2026, 11, 31, 12)), local(2027, 0, 1, 9));
  assert.equal(laterUntil('tonight', local(2028, 1, 28, 21)), local(2028, 1, 29, 20));
  // Around DST transitions the target stays at local wall-clock time, not a fixed 24h offset.
  assert.equal(laterUntil('tomorrow', local(2026, 2, 7, 12)), local(2026, 2, 8, 9));
  assert.equal(laterUntil('tomorrow', local(2026, 9, 24, 23)), local(2026, 9, 25, 9));
  assert.equal(new Date(laterUntil('tomorrow', local(2026, 2, 28, 22))).getHours(), 9);
});

test('triage metadata predicates use strict boundaries', () => {
  assert.equal(isSnoozed({}, 10), false);
  assert.equal(isSnoozed({laterUntil: 10}, 10), false);
  assert.equal(isSnoozed({laterUntil: 11}, 10), true);
  assert.equal(isHandled({}, 0), false);
  assert.equal(isHandled({handledAt: 0}, 0), true);
  assert.equal(isHandled({handledAt: 5}, 5), true);
  assert.equal(isHandled({handledAt: 4}, 5), false);
  assert.equal(isMuted({muted: true}), true);
  assert.equal(isMuted({muted: 'true'}), false);
  assert.equal(isMuted({}), false);
});

test('paneActivity is the newest of the activity timestamp and approval requests', () => {
  assert.equal(paneActivity(pane()), 0);
  assert.equal(paneActivity(pane({activity: 'not a date'})), 0);
  const iso = '2026-01-02T03:04:05.000Z';
  assert.equal(paneActivity(pane({activity: iso})), Date.parse(iso));
  assert.equal(paneActivity(pane({activity: iso, requests: [{at: 1}, {at: 9e15}]})), 9e15);
  assert.equal(paneActivity(pane({requests: [{at: 7}, {at: 3}]})), 7);
});

test('needsAttention requires a pending request or an unattended failure signal', () => {
  assert.equal(needsAttention(pane(), []), false);
  assert.equal(needsAttention(pane({requests: [{at: 1}]}), []), true);
  for (const signal of ['blocked', 'failed', 'error']) {
    assert.equal(needsAttention(pane({signal}), []), true, signal);
    assert.equal(needsAttention(pane({signal, run: 'job'}), []), false, signal + ' while running');
    assert.equal(needsAttention(pane({signal, run: 'job', manual: true}), []), true);
  }
  assert.equal(needsAttention(pane({signal: 'idle'}), []), false);
});

test('needsAttention is suppressed by snooze, mute, or handling newer than the activity', () => {
  const now = 1000;
  const p = pane({requests: [{at: 500}]});
  assert.equal(needsAttention(p, [{laterUntil: 2000}], now), false);
  assert.equal(needsAttention(p, [{laterUntil: 900}], now), true);
  assert.equal(needsAttention(p, [{muted: true}], now), false);
  assert.equal(needsAttention(p, [{handledAt: 500}], now), false);
  assert.equal(needsAttention(p, [{handledAt: 499}], now), true);
  // Any one of several metadata scopes is enough.
  assert.equal(needsAttention(p, [{}, {muted: true}], now), false);
  assert.equal(needsAttention(p, [{}, {handledAt: 10}], now), true);
});

test('groupByTime buckets by local calendar day and keeps first-seen group order', () => {
  syncLanguage('zh');
  const now = local(2026, 2, 1, 8); // 1 March, 08:00
  const at = {
    today: local(2026, 2, 1, 0, 0, 0),
    late: local(2026, 1, 28, 23, 59), // previous calendar day across a month boundary
    yesterdayStart: local(2026, 1, 28, 0, 0),
    older: local(2026, 1, 27, 23, 59, 59),
    future: local(2026, 2, 2, 9),
  };
  const sessions = [
    session('late'),
    session('today'),
    session('none'),
    session('older'),
    session('yesterdayStart'),
    session('future'),
  ];
  const groups = groupByTime(sessions, (s) => at[s.id] ?? 0, now);
  assert.deepEqual(
    groups.map(([label, rows]) => [label, rows.map((s) => s.id)]),
    [
      ['昨天', ['late', 'yesterdayStart']],
      ['今天', ['today', 'future']],
      ['暂无活动时间', ['none']],
      ['更早', ['older']],
    ],
  );
  assert.deepEqual(
    groupByTime([], () => 0, now),
    [],
  );
});

test('groupByProject lists a session once per distinct project, sorted by name', () => {
  syncLanguage('zh');
  const a = session('a', ['zeta', 'alpha', 'alpha']);
  const b = session('b', [undefined, '']);
  const c = session('c', []);
  const d = session('d', ['alpha']);
  const groups = groupByProject([a, b, c, d]);
  const collator = new Intl.Collator();
  assert.deepEqual(
    groups.map(([name, rows]) => [name, rows.map((s) => s.id)]),
    [
      ['alpha', ['a', 'd']],
      ['zeta', ['a']],
      ['未指定项目', ['b', 'c']],
    ].sort(([a], [b]) => collator.compare(a, b)),
  );
});

test('appendDiagnostic keeps the newest 120 entries without mutating the log', () => {
  const log = Array.from({length: 120}, (_, i) => ({
    at: i,
    level: 'info',
    device: 'Mac 1',
    event: 'direct',
  }));
  const copy = structuredClone(log);
  const next = appendDiagnostic(log, 2, 'offline', 999);
  assert.deepEqual(log, copy);
  assert.equal(next.length, 120);
  assert.equal(next[0].at, 1);
  assert.deepEqual(next.at(-1), {at: 999, level: 'warn', device: 'Mac 2', event: 'offline'});
  assert.equal(appendDiagnostic([], 1, 'direct', 1).length, 1);
});

test('appendDiagnostic classifies failure codes as warnings', () => {
  const warn = ['offline', 'unavailable', 'rejected', 'unknown', 'absent'];
  const info = ['direct', 'relay', 'switching', 'reconnect', 'completed', 'legacy'];
  for (const code of warn) assert.equal(appendDiagnostic([], 1, code, 0)[0].level, 'warn', code);
  for (const code of info) assert.equal(appendDiagnostic([], 1, code, 0)[0].level, 'info', code);
});

test('formatDiagnostics renders ISO time, level, device and localized event per line', () => {
  syncLanguage('zh');
  assert.equal(formatDiagnostics([]), '');
  const text = formatDiagnostics([
    {at: 0, level: 'info', device: 'Mac 1', event: 'direct'},
    {at: 1000, level: 'warn', device: 'Mac 2', event: 'offline'},
  ]);
  assert.equal(
    text,
    [
      '1970-01-01T00:00:00.000Z · 信息 · Mac 1 · 已建立直连',
      '1970-01-01T00:00:01.000Z · 警告 · Mac 2 · 连接已断开',
    ].join('\n'),
  );
});

test('formatDiagnostics passes through unknown events and survives corrupt timestamps', () => {
  syncLanguage('zh');
  const line = formatDiagnostics([
    {at: Number.NaN, level: 'info', device: 'Mac 1', event: 'custom event'},
  ]);
  assert.equal(line, '- · 信息 · Mac 1 · custom event');
  // Finite but outside the Date range (±8.64e15 ms) also makes toISOString throw.
  for (const at of [9e15, -9e15, Number.POSITIVE_INFINITY, undefined])
    assert.match(formatDiagnostics([{at, level: 'warn', device: 'Mac 2', event: 'x'}]), /^- · /);
  // Prototype keys must not be mistaken for known event codes.
  assert.match(
    formatDiagnostics([{at: 0, level: 'info', device: 'Mac 1', event: 'toString'}]),
    /toString$/,
  );
});

test('beginStartup counts unfinished launches, caps at 3, and enters safe mode from the 2nd', () => {
  assert.deepEqual(beginStartup(0), {safeMode: false, unfinished: 1});
  assert.deepEqual(beginStartup(1), {safeMode: false, unfinished: 2});
  assert.deepEqual(beginStartup(2), {safeMode: true, unfinished: 3});
  assert.deepEqual(beginStartup(3), {safeMode: true, unfinished: 3});
  assert.deepEqual(beginStartup(99), {safeMode: true, unfinished: 3});
  for (const corrupt of [-1, 1.5, Number.NaN, Infinity, '2', undefined, null]) {
    assert.deepEqual(beginStartup(corrupt), {safeMode: false, unfinished: 1}, String(corrupt));
  }
  assert.equal(readyStartup(), 0);
});
