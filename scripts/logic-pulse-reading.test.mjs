import assert from 'node:assert/strict';
import test from 'node:test';
import {syncLanguage} from '../src/i18n.ts';
import {
  awaitingApproval,
  isPaneRunning,
  latestPane,
  panesByTab,
  relativeTime,
} from '../src/pulse.ts';
import {atLatest, locateRow, restoreY} from '../src/reading.ts';

syncLanguage('zh');

const local = (...parts) => new Date(...parts).getTime();
const pane = (extra = {}) => ({window: 'w', requests: [], ...extra});

test('panesByTab groups by window id in first-seen order without reordering panes', () => {
  const a = pane({id: 'a', window: '2'});
  const b = pane({id: 'b', window: '1'});
  const c = pane({id: 'c', window: '2'});
  assert.deepEqual(panesByTab([a, b, c]), [
    ['2', [a, c]],
    ['1', [b]],
  ]);
  assert.deepEqual(panesByTab([]), []);
});

test('isPaneRunning accepts active panes and busy-like signals case-insensitively', () => {
  assert.equal(isPaneRunning(pane({active: true})), true);
  for (const signal of ['busy', 'Working', 'RUNNING', 'thinking', 'in_progress', 'inprogress']) {
    assert.equal(isPaneRunning(pane({signal})), true, signal);
  }
  for (const signal of [undefined, '', 'idle', 'running-ish', 'blocked', 'in progress']) {
    assert.equal(isPaneRunning(pane({signal})), false, String(signal));
  }
});

test('awaitingApproval is driven by requests or a blocked signal', () => {
  assert.equal(awaitingApproval(pane()), false);
  assert.equal(awaitingApproval(pane({requests: [{at: 1}]})), true);
  assert.equal(awaitingApproval(pane({signal: 'blocked'})), true);
  assert.equal(awaitingApproval(pane({signal: 'failed'})), false);
});

test('relativeTime is empty for missing timestamps and "just now" for the last minute', () => {
  const now = local(2026, 5, 10, 12);
  assert.equal(relativeTime(undefined, now, 'zh'), '');
  assert.equal(relativeTime(0, now, 'zh'), '');
  assert.equal(relativeTime(now, now, 'zh'), '刚刚');
  assert.equal(relativeTime(now - 59999, now, 'en'), 'Just now');
  // Clock skew must not render negative ages.
  assert.equal(relativeTime(now + 3600000, now, 'en'), 'Just now');
});

test('relativeTime counts minutes and hours with singular English forms', () => {
  const now = local(2026, 5, 10, 12);
  assert.equal(relativeTime(now - 60000, now, 'en'), '1 minute ago');
  assert.equal(relativeTime(now - 119999, now, 'en'), '1 minute ago');
  assert.equal(relativeTime(now - 120000, now, 'en'), '2 minutes ago');
  assert.equal(relativeTime(now - 3599999, now, 'zh'), '59 分钟前');
  assert.equal(relativeTime(now - 3600000, now, 'en'), '1 hour ago');
  assert.equal(relativeTime(now - 2 * 3600000, now, 'zh'), '2 小时前');
  assert.equal(relativeTime(local(2026, 5, 10, 0), now, 'en'), '12 hours ago');
});

test('relativeTime switches to "yesterday" at local midnight, even across month ends', () => {
  const justAfterMidnight = local(2026, 6, 1, 0, 30); // 1 July 00:30
  // Under an hour ago still reads as minutes even though it was yesterday.
  assert.equal(relativeTime(local(2026, 5, 30, 23, 50), justAfterMidnight, 'en'), '40 minutes ago');
  assert.equal(relativeTime(local(2026, 5, 30, 23, 0), justAfterMidnight, 'en'), 'Yesterday');
  assert.equal(relativeTime(local(2026, 5, 30, 0, 0), justAfterMidnight, 'zh'), '昨天');
  assert.equal(relativeTime(local(2026, 5, 29, 23, 59), justAfterMidnight, 'en'), 'Jun 29');
  assert.equal(relativeTime(local(2026, 0, 5, 9), justAfterMidnight, 'zh'), '1月5日');
});

test('latestPane picks the most recently updated pane that has a preview', () => {
  const a = pane({id: 'a', preview: 'x', updatedAt: 5});
  const b = pane({id: 'b', preview: 'y', updatedAt: 9});
  const c = pane({id: 'c', updatedAt: 99});
  const d = pane({id: 'd', preview: 'z', updatedAt: 9});
  assert.equal(latestPane([]), undefined);
  assert.equal(latestPane([c]), undefined);
  assert.equal(latestPane([a, b, c]), b);
  assert.equal(latestPane([a, b, d]), b, 'ties keep the first pane');
  assert.equal(latestPane([pane({id: 'e', preview: 'p'}), a]), a);
  const noTime = pane({id: 'f', preview: 'p'});
  assert.equal(latestPane([noTime]), noTime);
});

const boxes = (entries) => new Map(entries.map(([id, y, height]) => [id, {y, height}]));

test('locateRow anchors to the topmost row still visible at the offset', () => {
  const rows = boxes([
    ['b', 100, 50],
    ['a', 0, 100],
    ['c', 150, 200],
  ]);
  assert.deepEqual(locateRow(0, rows), {follow: false, y: 0, turn: 'a', within: 0});
  assert.deepEqual(locateRow(99, rows), {follow: false, y: 99, turn: 'a', within: 99});
  assert.deepEqual(locateRow(100, rows), {follow: false, y: 100, turn: 'b', within: 0});
  assert.deepEqual(locateRow(320, rows), {follow: false, y: 320, turn: 'c', within: 170});
  assert.deepEqual(locateRow(350, rows), {follow: false, y: 350});
});

test('locateRow ignores unmeasured rows and handles gaps above the first row', () => {
  const rows = boxes([
    ['zero', 0, 0],
    ['first', 40, 10],
  ]);
  assert.deepEqual(locateRow(0, rows), {follow: false, y: 0, turn: 'first', within: -40});
  assert.deepEqual(locateRow(10, new Map()), {follow: false, y: 10});
});

test('restoreY follows the anchored row after layout changes and falls back to raw y', () => {
  const before = boxes([
    ['a', 0, 100],
    ['b', 100, 80],
  ]);
  const position = locateRow(130, before);
  const after = boxes([
    ['new', 0, 400],
    ['a', 400, 100],
    ['b', 500, 80],
  ]);
  assert.equal(restoreY(position, after), 530);
  assert.equal(restoreY(position, boxes([['a', 0, 10]])), 130);
  assert.equal(restoreY({follow: false, y: 7, turn: 'b'}, after), 500);
  assert.equal(restoreY(atLatest, after), 0);
  assert.deepEqual(atLatest, {follow: true, y: 0});
});
