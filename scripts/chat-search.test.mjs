import assert from 'node:assert/strict';
import test from 'node:test';
import {clampHit, findChatHits, splitMarks} from '../src/chatSearch.ts';

const item = (id, text, extra = {}) => ({id, type: 'agentMessage', text, ...extra});
const turn = (id, ...items) => ({id, items});

test('blank queries and empty transcripts produce no hits', () => {
  const turns = [turn('t', item('a', 'Hello'))];
  assert.deepEqual(findChatHits(turns, ''), []);
  assert.deepEqual(findChatHits(turns, '   '), []);
  assert.deepEqual(findChatHits([], 'hello'), []);
});

test('matches are case-insensitive, literal, and ordered across text, output, files, diffs, and errors', () => {
  const turns = [
    turn('hidden', item('blank', '   ')),
    turn('first', item('msg', 'See Path.A and path.a again')),
    turn(
      'tools',
      item('tool', 'note', {
        type: 'command',
        output: 'path.a in output',
        files: [{path: 'src/path.a.ts', diff: 'path.a diff'}],
      }),
    ),
    {...turn('tail', item('ok', 'done')), diff: 'path.a patch', error: 'path.a failed'},
  ];
  const hits = findChatHits(turns, 'Path.A');
  assert.deepEqual(
    hits.map((hit) => [hit.turn, hit.anchor, hit.start]),
    [
      ['first', 'msg', 4],
      ['first', 'msg', 15],
      ['tools', 'tool:output', 0],
      ['tools', 'tool:file:src/path.a.ts', 4],
      ['tools', 'tool:file:src/path.a.ts', 0],
      ['tail', ':diff', 0],
      ['tail', ':error', 0],
    ],
  );
  assert.deepEqual(findChatHits(turns, 'path.x'), []);
  assert.deepEqual(findChatHits([turn('dot', item('d', 'axb'))], 'a.b'), []);
});

test('splitMarks keeps the original casing around each match', () => {
  assert.deepEqual(splitMarks('No hit', 'zzz'), [{text: 'No hit', mark: false}]);
  assert.deepEqual(splitMarks('Aa bb AA', 'aa'), [
    {text: 'Aa', mark: true},
    {text: ' bb ', mark: false},
    {text: 'AA', mark: true},
  ]);
});

test('hit index wraps in both directions and stays at zero when empty', () => {
  assert.equal(clampHit(0, 0), 0);
  assert.equal(clampHit(-1, 3), 2);
  assert.equal(clampHit(3, 3), 0);
  assert.equal(clampHit(1, 3), 1);
});
