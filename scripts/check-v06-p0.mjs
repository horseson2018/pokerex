import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {sendBoundary, reconcileMessages, waitingForReply} from '../src/outbox.ts';
import {panesByTab, latestPane, relativeTime} from '../src/pulse.ts';
import {syncLanguage} from '../src/i18n.ts';

// Expectations below are written in Chinese. Pin the locale so the suite does not depend on the
// developer machine's ICU default (an English macOS reports `en-US` through Intl).
const pinnedLocale = 'zh_CN.UTF-8';
syncLanguage('zh');

const user = (id, text) => ({id, type: 'userMessage', text});
const turn = (id, ...items) => ({id, items});
const message = (op, text, turns = []) => ({
  id: op,
  op,
  text,
  at: 10,
  status: 'sent',
  dispatched: true,
  images: [],
  uploaded: {},
  ...sendBoundary(turns),
});

test('identical text, new turns and steers claim each authoritative user item exactly once', () => {
  const initial = [turn('old', user('first', 'again'))];
  const a = message('a', 'again', initial),
    b = message('b', 'again', initial);
  assert.deepEqual(reconcileMessages([a], initial), [a]);
  const after = [turn('old', ...initial[0].items, user('u2', 'again'))];
  const one = reconcileMessages([a, b], after);
  assert.deepEqual(
    one.map((r) => r.id),
    ['b'],
  );
  assert.equal(reconcileMessages(one, after), one);
  const final = [...after, turn('next', user('u3', 'again'))];
  assert.deepEqual(reconcileMessages(one, final), []);
  assert.deepEqual(reconcileMessages([{...a, dispatched: false}], final).length, 1);
  assert.deepEqual(reconcileMessages([a], [turn('other', user('a', 'canonical formatting'))]), []);
});

test('legacy echoes match multiline messages across LF and CRLF line endings', () => {
  const local = message('op', 'first\r\n\r\nlast');
  const photo = {...local, images: ['p'], uploaded: {p: 'file-id'}};
  for (const newline of ['\n', '\r\n']) {
    const body = ['first', '', 'last'].join(newline);
    assert.deepEqual(reconcileMessages([local], [turn('t', user('server', body))]), []);
    const caption = body + newline + '[图片] file-id.jpg';
    assert.deepEqual(reconcileMessages([photo], [turn('t', user('server', caption))]), []);
  }
  assert.deepEqual(reconcileMessages([local], [turn('t', user('server', 'first\nlast'))]), [local]);
});

test('pure and mixed images reconcile against both managed markers and original PTY paths', () => {
  for (const text of ['', 'look', '[图片] 第一张截图', '[图片]', '/path/attachments/note']) {
    const m = {...message('op', text), images: ['photo'], uploaded: {photo: 'uploaded-id'}};
    for (const body of [
      '[图片] uploaded-id.jpg\n' + text,
      '/private/test/attachments/day/uploaded-id.jpg\n' + (text ? '\n' + text : '请查看以上图片'),
    ]) {
      assert.deepEqual(reconcileMessages([m], [turn('t', user('x', body))]), []);
    }
    assert.deepEqual(
      reconcileMessages([m], [turn('t', user('x', '[图片] different.jpg\n' + text))]),
      [m],
    );
  }
});

test('explicit op outranks an identical older uncertain send; rejected sends cannot claim legacy echoes', () => {
  const a = {...message('a', '重复'), status: 'failed'};
  const b = message('b', '重复');
  for (const item of [
    user('b', '重复'),
    {...user('server-id', '重复'), clientUserMessageId: 'b'},
  ]) {
    assert.deepEqual(
      reconcileMessages([a, b], [turn('t', item)]).map((m) => m.id),
      ['a'],
    );
  }
  assert.deepEqual(
    reconcileMessages([{...a, dispatched: false}, b], [turn('t', user('server-id', '重复'))]).map(
      (m) => m.id,
    ),
    ['a'],
  );
  const m = {...b, text: '[图片] 第一张截图', images: ['p'], uploaded: {p: 'file-id'}};
  const projected = user('server', '[图片] file-id.png\n' + m.text);
  assert.deepEqual(reconcileMessages([m], [turn('t', projected)]), []);
});

test('waiting survives a user echo until the assistant answers or the turn closes', () => {
  const m = message('op', 'hello'),
    turns = [turn('t', user('u', 'hello'))];
  let echo;
  assert.deepEqual(
    reconcileMessages([m], turns, (match) => {
      echo = match;
    }),
    [],
  );
  assert.equal(waitingForReply(echo, turns), true);
  assert.equal(waitingForReply(echo, [{...turns[0], status: 'completed'}]), false);
  turns[0].items.push({type: 'agentMessage', id: 'reply', text: 'hi'});
  assert.equal(waitingForReply(echo, turns), false);
});

test('tabs retain first-seen window IDs even with duplicate names; list time and preview select actual activity', () => {
  const a = {window: '2', preview: 'a', updatedAt: 1},
    b = {window: '1', preview: 'b', updatedAt: 2};
  assert.deepEqual(panesByTab([a, b, a]), [
    ['2', [a, a]],
    ['1', [b]],
  ]);
  assert.equal(latestPane([a, b, {updatedAt: 99}]), b);
  const now = new Date(2026, 0, 10, 15).getTime();
  for (const [delta, label] of [
    [0, '刚刚'],
    [180000, '3 分钟前'],
    [7200000, '2 小时前'],
    [86400000, '昨天'],
  ])
    assert.equal(relativeTime(now - delta, now, 'zh'), label);
  assert.equal(relativeTime(undefined, now, 'zh'), '');
});

test('React Native interaction, i18n, bubbles, and navigation regressions', () => {
  const config = {
    preset: '@react-native/jest-preset',
    watchman: false,
    roots: ['<rootDir>/src', '<rootDir>/scripts', '<rootDir>/specs'],
  };
  execFileSync(
    process.execPath,
    [
      'node_modules/jest/bin/jest.js',
      '--config',
      JSON.stringify(config),
      '--runInBand',
      '--runTestsByPath',
      'scripts/v06-interactions.test.js',
      'scripts/session-tabs.test.js',
      'scripts/i18n.test.js',
      'scripts/chat-bubbles.test.js',
      'scripts/media-display.test.js',
      'scripts/pane-dock.test.js',
      'scripts/terminal-controls.test.js',
      'scripts/power-tools.test.js',
    ],
    {stdio: 'inherit', env: {...process.env, LANG: pinnedLocale, LC_ALL: pinnedLocale}},
  );
});
