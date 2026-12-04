import assert from 'node:assert/strict';
import test from 'node:test';
import {reconcileMessages, sendBoundary, waitingForReply} from '../src/outbox.ts';

const key = (turn, item) => JSON.stringify([turn, item]);
const user = (id, text, extra = {}) => ({id, type: 'userMessage', text, ...extra});
const agent = (id, text = 'reply') => ({id, type: 'agentMessage', text});
const turn = (id, items, extra = {}) => ({id, items, ...extra});
const message = (op, text, extra = {}) => ({
  id: 'local-' + op,
  op,
  text,
  images: [],
  uploaded: {},
  at: 100,
  seen: [],
  status: 'confirming',
  dispatched: true,
  ...extra,
});

function reconcile(messages, turns) {
  const echoes = [];
  const left = reconcileMessages(messages, turns, (echo) => echoes.push(echo));
  return {left, echoes};
}

test('sendBoundary anchors to the tail turn and records every item already in it', () => {
  assert.deepEqual(sendBoundary([]), {anchor: undefined, seen: []});
  const turns = [turn('t1', [user('a', 'x')]), turn('t2', [user('b', 'y'), agent('c')])];
  assert.deepEqual(sendBoundary(turns), {anchor: 't2', seen: [key('t2', 'b'), key('t2', 'c')]});
  assert.deepEqual(sendBoundary([turn('empty', [])]), {anchor: 'empty', seen: []});
});

test('reconcileMessages keeps the same array when nothing can be matched', () => {
  const empty = [];
  assert.equal(reconcileMessages(empty, [turn('t', [user('u', 'hi')])]), empty);
  const pending = [message('op', 'not echoed')];
  const turns = [turn('t', [user('u', 'something else'), agent('a', 'not echoed')])];
  const {left, echoes} = reconcile(pending, turns);
  assert.equal(left, pending);
  assert.deepEqual(echoes, []);
});

test('definitive echoes match item ids and client ids case-insensitively', () => {
  const byId = message('OP-1', 'first');
  const byClient = message('client-2', 'second');
  const turns = [
    turn('t1', [user('op-1', 'rewritten by host')]),
    turn('t2', [user('server-id', 'also rewritten', {clientUserMessageId: 'CLIENT-2'})]),
  ];
  const {left, echoes} = reconcile([byId, byClient], turns);
  assert.deepEqual(left, []);
  assert.deepEqual(echoes, [
    {at: 100, turn: 't1', item: 'op-1'},
    {at: 100, turn: 't2', item: 'server-id'},
  ]);
});

test('a definitive echo is reserved before any legacy text match can claim it', () => {
  const legacy = message('legacy', 'same text', {at: 1});
  const definitive = message('cid', 'same text', {at: 2});
  const reserved = user('u1', 'same text', {clientUserMessageId: 'cid'});
  // Without another plain echo the legacy message must stay pending.
  let result = reconcile([legacy, definitive], [turn('t', [reserved])]);
  assert.deepEqual(result.echoes, [{at: 2, turn: 't', item: 'u1'}]);
  assert.equal(result.left.length, 1);
  assert.equal(result.left[0].op, 'legacy');
  assert.deepEqual(result.left[0].seen, [key('t', 'u1')]);
  // A later plain echo goes to the legacy message.
  result = reconcile([legacy, definitive], [turn('t', [reserved, user('u2', 'same text')])]);
  assert.deepEqual(result.left, []);
  assert.deepEqual(result.echoes, [
    {at: 1, turn: 't', item: 'u2'},
    {at: 2, turn: 't', item: 'u1'},
  ]);
});

test('legacy text matches normalize CRLF and outer whitespace but not inner text', () => {
  const sent = message('op', '  line one\r\nline two  ');
  assert.deepEqual(reconcile([sent], [turn('t', [user('u', 'line one\nline two')])]).left, []);
  assert.deepEqual(
    reconcile([sent], [turn('t', [user('u', '\nline one\r\nline two\n')])]).left,
    [],
  );
  const kept = reconcile([sent], [turn('t', [user('u', 'line one line two')])]).left;
  assert.equal(kept.length, 1);
});

test('legacy matching ignores items seen at send time, items before the anchor, and non-user items', () => {
  const turns = [
    turn('old', [user('u0', 'hello')]),
    turn('anchor', [user('u1', 'hello'), agent('a1', 'hello')]),
  ];
  const beforeAnchor = message('m', 'hello', {anchor: 'anchor', seen: [key('anchor', 'u1')]});
  const pending = [beforeAnchor];
  const {left, echoes} = reconcile(pending, turns);
  assert.deepEqual(echoes, []);
  assert.equal(left, pending);
  // The anchor turn itself is eligible once its existing items are not in `seen`.
  const atAnchor = message('m', 'hello', {anchor: 'anchor'});
  assert.deepEqual(reconcile([atAnchor], turns).echoes, [{at: 100, turn: 'anchor', item: 'u1'}]);
});

test('an anchor that has scrolled out of the window leaves the whole transcript eligible', () => {
  const sent = message('m', 'hello', {anchor: 'gone'});
  assert.deepEqual(reconcile([sent], [turn('t', [user('u', 'hello')])]).echoes, [
    {at: 100, turn: 't', item: 'u'},
  ]);
});

test('legacy matches skip items that carry a client id even if the text matches', () => {
  const sent = message('mine', 'hello');
  const turns = [turn('t', [user('u', 'hello', {clientUserMessageId: 'someone-else'})])];
  assert.equal(reconcile([sent], turns).left.length, 1);
});

test('history projection and localImage rows count as user echoes', () => {
  const a = message('a', 'from history');
  const b = message('b', '', {images: ['local'], uploaded: {local: 'IMG1'}});
  const turns = [
    turn('t', [
      {id: 'h', type: '历史索引 · 用户', text: 'from history'},
      {id: 'img', type: 'localImage', text: '[图片] img1.png\n请查看以上图片'},
    ]),
  ];
  assert.deepEqual(reconcile([a, b], turns).echoes, [
    {at: 100, turn: 't', item: 'h'},
    {at: 100, turn: 't', item: 'img'},
  ]);
});

test('each echo is claimed at most once and claimed keys are added to remaining messages', () => {
  const first = message('1', 'dup', {at: 1});
  const second = message('2', 'dup', {at: 2});
  const one = reconcile([first, second], [turn('t', [user('u1', 'dup')])]);
  assert.deepEqual(one.echoes, [{at: 1, turn: 't', item: 'u1'}]);
  assert.deepEqual(
    one.left.map((m) => [m.op, m.seen]),
    [['2', [key('t', 'u1')]]],
  );
  const two = reconcile([first, second], [turn('t', [user('u1', 'dup'), user('u2', 'dup')])]);
  assert.deepEqual(two.echoes, [
    {at: 1, turn: 't', item: 'u1'},
    {at: 2, turn: 't', item: 'u2'},
  ]);
  assert.deepEqual(two.left, []);
});

test('undispatched messages are never matched but still learn the claimed keys', () => {
  const draft = message('d', 'hello', {dispatched: false, seen: ['x']});
  const sent = message('s', 'other');
  const {left} = reconcile([draft, sent], [turn('t', [user('u1', 'hello'), user('u2', 'other')])]);
  assert.deepEqual(
    left.map((m) => [m.op, m.seen]),
    [['d', ['x', key('t', 'u2')]]],
  );
  // Undispatched messages cannot claim a definitive id either.
  const byId = message('u1', 'zzz', {dispatched: false});
  assert.equal(reconcile([byId], [turn('t', [user('u1', 'hello')])]).left.length, 1);
});

test('reconcileMessages does not mutate inputs and does not duplicate seen keys', () => {
  const messages = [message('1', 'hit'), message('2', 'miss', {seen: [key('t', 'u1')]})];
  const turns = [turn('t', [user('u1', 'hit')])];
  const before = structuredClone({messages, turns});
  const {left} = reconcile(messages, turns);
  assert.deepEqual({messages, turns}, before);
  assert.deepEqual(left[0].seen, [key('t', 'u1')]);
  assert.notEqual(left[0], messages[1]);
});

test('image echoes accept placeholder, filename, and attachment-path projections in order', () => {
  const sent = message('m', 'caption', {images: ['a', 'b'], uploaded: {a: 'AAA', b: 'BbB'}});
  const accepts = [
    '[图片] aaa.png\n[图片] bbb.JPG\ncaption',
    'caption\n[图片] AAA.jpeg\n[图片] bbb.webp',
    '/Users/me/.app/attachments/AAA.png\n/tmp/x/attachments/bbb\ncaption',
    '[图片]\n[图片]\ncaption',
    '[图片] aaa\n[图片] bbb.gif\r\n\r\ncaption\r\n',
  ];
  for (const text of accepts) {
    assert.equal(reconcile([sent], [turn('t', [user('u', text)])]).left.length, 0, text);
  }
  const rejects = [
    '[图片] bbb.png\n[图片] aaa.png\ncaption', // order swapped
    '[图片] aaa.png\ncaption', // one image missing
    '[图片] aaa.png\n[图片] bbb.png\nother caption',
    'cap\n[图片] aaa.png\n[图片] bbb.png\ntion', // images in the middle
    '[图片] aaa.tiff\n[图片] bbb.png\ncaption', // unsupported extension is part of the name
    'caption',
  ];
  for (const text of rejects) {
    assert.equal(reconcile([sent], [turn('t', [user('u', text)])]).left.length, 1, text);
  }
});

test('image echoes require every image to have an upload id', () => {
  const sent = message('m', 'caption', {images: ['a', 'b'], uploaded: {a: 'AAA'}});
  const text = '[图片]\n[图片]\ncaption';
  assert.equal(reconcile([sent], [turn('t', [user('u', text)])]).left.length, 1);
});

test('image-only sends match the host placeholder text, and literal [图片] stays user text', () => {
  const imageOnly = message('m', '', {images: ['a'], uploaded: {a: 'id1'}});
  assert.equal(reconcile([imageOnly], [turn('t', [user('u', '[图片] id1.png')])]).left.length, 0);
  assert.equal(
    reconcile([imageOnly], [turn('t', [user('u', '[图片] id1.png\n请查看以上图片')])]).left.length,
    0,
  );
  assert.equal(
    reconcile([imageOnly], [turn('t', [user('u', '[图片] id1.png\nsomething')])]).left.length,
    1,
  );
  const literal = message('m', '[图片] is literal', {images: ['a'], uploaded: {a: 'id1'}});
  assert.equal(
    reconcile([literal], [turn('t', [user('u', '[图片] id1.png\n[图片] is literal')])]).left.length,
    0,
  );
  assert.equal(reconcile([literal], [turn('t', [user('u', '[图片] is literal')])]).left.length, 1);
  // A text-only send must not match an echo that merely contains a photo line.
  const textOnly = message('m', 'hi');
  assert.equal(reconcile([textOnly], [turn('t', [user('u', '[图片]\nhi')])]).left.length, 1);
});

test('waitingForReply is false without an echo, a turn, or once the turn is terminal', () => {
  const turns = [turn('t', [user('u', 'hi')])];
  assert.equal(waitingForReply(undefined, turns), false);
  assert.equal(waitingForReply({at: 1, turn: 'missing', item: 'u'}, turns), false);
  for (const status of ['completed', 'FAILED', 'Interrupted', 'cancelled', 'canceled']) {
    assert.equal(
      waitingForReply({at: 1, turn: 't', item: 'u'}, [turn('t', [user('u', 'hi')], {status})]),
      false,
      status,
    );
  }
  for (const status of [undefined, '', 'inProgress', 'completedish']) {
    assert.equal(
      waitingForReply({at: 1, turn: 't', item: 'u'}, [turn('t', [user('u', 'hi')], {status})]),
      true,
      String(status),
    );
  }
});

test('waitingForReply only counts assistant rows after the echoed item', () => {
  const echo = {at: 1, turn: 't', item: 'u2'};
  const earlierReply = [turn('t', [user('u1', 'a'), agent('a1'), user('u2', 'b')])];
  assert.equal(waitingForReply(echo, earlierReply), true);
  const toolsOnly = [turn('t', [user('u2', 'b'), {id: 'c', type: 'command', text: 'ls'}])];
  assert.equal(waitingForReply(echo, toolsOnly), true);
  const replied = [turn('t', [user('u2', 'b'), agent('a2')])];
  assert.equal(waitingForReply(echo, replied), false);
  const history = [turn('t', [user('u2', 'b'), {id: 'h', type: '历史索引 · Agent', text: 'x'}])];
  assert.equal(waitingForReply(echo, history), false);
  // If the echoed row vanished, any assistant row in the turn ends the wait.
  assert.equal(waitingForReply(echo, [turn('t', [agent('a0')])]), false);
  assert.equal(waitingForReply(echo, [turn('t', [])]), true);
});
