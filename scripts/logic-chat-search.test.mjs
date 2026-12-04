import assert from 'node:assert/strict';
import test from 'node:test';
import {clampHit, escapeRegExp, findChatHits, hitInItem, splitMarks} from '../src/chatSearch.ts';

const item = (id, text, extra = {}) => ({id, type: 'agentMessage', text, ...extra});
const turn = (id, items, extra = {}) => ({id, items, ...extra});
const joined = (parts) => parts.map((p) => p.text).join('');
const marked = (parts) => parts.filter((p) => p.mark).map((p) => p.text);

test('splitMarks always reconstructs the original text', () => {
  const samples = [
    ['Hello hello HELLO', 'hello'],
    ['aaaa', 'aa'],
    ['no match here', 'zzz'],
    ['中文搜索，搜索结果', '搜索'],
    ['🙂 ok 🙂 OK', 'ok'],
    ['İstanbul istanbul', 'STANBUL'],
    ['line\r\nline', 'line'],
    ['', 'x'],
  ];
  for (const [text, query] of samples) assert.equal(joined(splitMarks(text, query)), text, text);
});

test('splitMarks marks non-overlapping case-insensitive matches with original casing', () => {
  assert.deepEqual(splitMarks('Foo foo FOO', 'foo'), [
    {text: 'Foo', mark: true},
    {text: ' ', mark: false},
    {text: 'foo', mark: true},
    {text: ' ', mark: false},
    {text: 'FOO', mark: true},
  ]);
  assert.deepEqual(marked(splitMarks('aaaaa', 'aa')), ['aa', 'aa']);
  assert.deepEqual(splitMarks('abc', '  b  '), [
    {text: 'a', mark: false},
    {text: 'b', mark: true},
    {text: 'c', mark: false},
  ]);
});

test('splitMarks treats blank queries, empty text, and regex characters literally', () => {
  assert.deepEqual(splitMarks('abc', ''), [{text: 'abc', mark: false}]);
  assert.deepEqual(splitMarks('abc', '   '), [{text: 'abc', mark: false}]);
  assert.deepEqual(splitMarks('', 'a'), [{text: '', mark: false}]);
  assert.deepEqual(marked(splitMarks('a.b a*b (x)', '(x)')), ['(x)']);
  assert.deepEqual(marked(splitMarks('a.b axb', 'a.b')), ['a.b']);
});

test('splitMarks keeps offsets aligned when lowercasing would change string length', () => {
  // "İ".toLowerCase() is two code units; a naive lowercase shifts every later offset.
  assert.deepEqual(splitMarks('İstanbul and istanbul', 'istanbul'), [
    {text: 'İstanbul and ', mark: false},
    {text: 'istanbul', mark: true},
  ]);
  assert.deepEqual(marked(splitMarks('İstanbul and istanbul', 'STANBUL')), ['stanbul', 'stanbul']);
  assert.deepEqual(marked(splitMarks('xİx', 'İ')), ['İ']);
});

test('findChatHits reports UTF-16 offsets into the original text', () => {
  const hits = findChatHits([turn('t', [item('a', 'İstanbul and istanbul')])], 'STANBUL');
  assert.deepEqual(
    hits.map((h) => h.start),
    [1, 14],
  );
  const text = '🙂 ok 中文 OK';
  const emoji = findChatHits([turn('t', [item('a', text)])], 'ok');
  assert.deepEqual(
    emoji.map((h) => text.slice(h.start, h.start + 2)),
    ['ok', 'OK'],
  );
});

test('findChatHits searches every field with distinct anchors in document order', () => {
  const turns = [
    turn(
      't1',
      [
        item('u', 'needle in user', {type: 'userMessage'}),
        item('c', 'needle cmd', {
          type: 'command',
          output: 'NEEDLE out',
          files: [
            {path: 'src/needle.ts', diff: '+needle'},
            {path: '', diff: 'needle only diff'},
          ],
        }),
      ],
      {diff: 'turn needle diff', error: 'raw needle error'},
    ),
  ];
  const hits = findChatHits(turns, 'needle');
  assert.deepEqual(
    hits.map((h) => [h.turn, h.anchor, h.start]),
    [
      ['t1', 'u', 0],
      ['t1', 'c', 0],
      ['t1', 'c:output', 0],
      ['t1', 'c:file:src/needle.ts', 4],
      ['t1', 'c:file:src/needle.ts', 1],
      ['t1', 'c:file:', 0],
      ['t1', ':diff', 5],
      ['t1', ':error', 4],
    ],
  );
});

test('findChatHits skips blank assistant rows but keeps assistant rows with images', () => {
  const turns = [
    turn('t', [
      item('blank', '  ', {output: 'needle hidden'}),
      item('pic', '', {images: [{id: 'i'}], output: 'needle shown'}),
      item('hist', '', {type: '历史索引 · Agent', output: 'needle hidden too'}),
      item('tool', '', {type: 'command', output: 'needle tool'}),
    ]),
  ];
  assert.deepEqual(
    findChatHits(turns, 'needle').map((h) => h.anchor),
    ['pic:output', 'tool:output'],
  );
});

test('findChatHits searches the formatted error instead of the raw one when provided', () => {
  const turns = [turn('t', [], {error: 'E_RAW'})];
  assert.deepEqual(findChatHits(turns, 'raw').length, 1);
  const format = (raw) => (raw === 'E_RAW' ? 'Friendly message' : raw);
  assert.deepEqual(findChatHits(turns, 'raw', format), []);
  assert.deepEqual(findChatHits(turns, 'friendly', format), [
    {turn: 't', anchor: ':error', start: 0},
  ]);
});

test('findChatHits counts the same non-overlapping matches that splitMarks highlights', () => {
  const text = 'abababab ABAB';
  const hits = findChatHits([turn('t', [item('a', text)])], 'abab');
  assert.equal(hits.length, marked(splitMarks(text, 'abab')).length);
  assert.deepEqual(
    hits.map((h) => h.start),
    [0, 4, 9],
  );
});

test('findChatHits handles a large transcript without pathological slowdown', () => {
  const big = Array.from({length: 2000}, (_, i) =>
    turn('t' + i, [item('a' + i, 'lorem ipsum '.repeat(20) + (i % 10 ? '' : 'needle'))]),
  );
  const started = performance.now();
  const hits = findChatHits(big, 'needle');
  assert.equal(hits.length, 200);
  assert.ok(performance.now() - started < 1000);
});

test('clampHit wraps any integer cursor into range', () => {
  assert.equal(clampHit(0, 0), 0);
  assert.equal(clampHit(5, 0), 0);
  assert.equal(clampHit(-3, -1), 0);
  assert.equal(clampHit(0, 3), 0);
  assert.equal(clampHit(3, 3), 0);
  assert.equal(clampHit(7, 3), 1);
  assert.equal(clampHit(-1, 3), 2);
  assert.equal(clampHit(-3, 3), 0);
  assert.equal(clampHit(-4, 3), 2);
  assert.equal(clampHit(-6, 3), 0);
});

test('clampHit never returns NaN or a fractional index', () => {
  assert.equal(clampHit(Number.NaN, 3), 0);
  assert.equal(clampHit(Infinity, 3), 0);
  assert.equal(clampHit(1.7, 3), 1);
  assert.equal(clampHit(-0.5, 3), 0);
});

test('hitInItem matches the item anchor and its sub-anchors only', () => {
  assert.equal(hitInItem(undefined, 'a'), false);
  assert.equal(hitInItem('', 'a'), false);
  assert.equal(hitInItem('a', 'a'), true);
  assert.equal(hitInItem('a:output', 'a'), true);
  assert.equal(hitInItem('a:file:x.ts', 'a'), true);
  assert.equal(hitInItem('ab', 'a'), false);
  assert.equal(hitInItem('ab:output', 'a'), false);
  assert.equal(hitInItem(':diff', 'a'), false);
});

test('escapeRegExp produces a pattern that matches the input literally', () => {
  const raw = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o';
  assert.ok(new RegExp('^' + escapeRegExp(raw) + '$').test(raw));
  assert.equal(new RegExp(escapeRegExp('a.c')).test('abc'), false);
});
