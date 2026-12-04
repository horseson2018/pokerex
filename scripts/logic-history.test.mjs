import assert from 'node:assert/strict';
import test from 'node:test';
import {addOlderTurns, refreshTurns} from '../src/history.ts';

const turn = (id, label = id) => ({id, items: [{id: id + '-i', type: 'userMessage', text: label}]});
const ids = (turns) => turns.map((t) => t.id);

test('addOlderTurns prepends a disjoint page when no cursor is given', () => {
  const displayed = [turn('c'), turn('d')];
  assert.deepEqual(ids(addOlderTurns(displayed, [turn('a'), turn('b')])), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(addOlderTurns([], [turn('a'), turn('b')])), ['a', 'b']);
});

test('addOlderTurns returns the displayed array itself when the page adds nothing', () => {
  const displayed = [turn('a'), turn('b')];
  assert.equal(addOlderTurns(displayed, []), displayed);
  assert.equal(addOlderTurns(displayed, [turn('b'), turn('a')]), displayed);
  assert.equal(addOlderTurns(displayed, [turn('a'), turn('a')], 'b'), displayed);
});

test('a disjoint page is placed directly before the cursor turn', () => {
  const displayed = [turn('a'), turn('live1'), turn('live2')];
  const result = addOlderTurns(displayed, [turn('g1'), turn('g2')], 'live1');
  assert.deepEqual(ids(result), ['a', 'g1', 'g2', 'live1', 'live2']);
  // An unknown cursor falls back to the start.
  assert.deepEqual(ids(addOlderTurns(displayed, [turn('g')], 'nope')), [
    'g',
    'a',
    'live1',
    'live2',
  ]);
});

test('overlapping pages keep displayed contents and slot missing runs beside shared turns', () => {
  const shared = turn('c', 'displayed copy');
  const displayed = [shared, turn('d')];
  const result = addOlderTurns(displayed, [turn('a'), turn('b'), turn('c', 'stale page copy')]);
  assert.deepEqual(ids(result), ['a', 'b', 'c', 'd']);
  assert.equal(result[2], shared);
  // Rows missing between two shared turns go right before the next shared turn.
  const gap = addOlderTurns([turn('b'), turn('c'), turn('d')], [turn('b'), turn('x'), turn('d')]);
  assert.deepEqual(ids(gap), ['b', 'c', 'x', 'd']);
  // Rows after the last shared turn follow it.
  const tail = addOlderTurns([turn('a'), turn('b')], [turn('a'), turn('y'), turn('z')]);
  assert.deepEqual(ids(tail), ['a', 'y', 'z', 'b']);
});

test('duplicate page entries are inserted once, in first-seen order', () => {
  const result = addOlderTurns([turn('z')], [turn('a'), turn('b'), turn('a'), turn('b')]);
  assert.deepEqual(ids(result), ['a', 'b', 'z']);
});

test('addOlderTurns does not mutate its inputs', () => {
  const displayed = [turn('c')];
  const page = [turn('a'), turn('c')];
  const snapshot = structuredClone({displayed, page});
  addOlderTurns(displayed, page, 'c');
  assert.deepEqual({displayed, page}, snapshot);
});

test('refreshTurns returns the snapshot itself when it covers every displayed turn', () => {
  const snapshot = [turn('a', 'new'), turn('b')];
  assert.equal(refreshTurns([turn('a', 'old'), turn('b')], snapshot), snapshot);
  assert.equal(refreshTurns([], snapshot), snapshot);
});

test('refreshTurns keeps older rows outside the live window ahead of the snapshot', () => {
  const displayed = [turn('old1'), turn('old2'), turn('a', 'stale'), turn('b')];
  const snapshot = [turn('a', 'fresh'), turn('b'), turn('c')];
  const result = refreshTurns(displayed, snapshot);
  assert.deepEqual(ids(result), ['old1', 'old2', 'a', 'b', 'c']);
  assert.equal(result[2], snapshot[0]);
  assert.equal(result[0], displayed[0]);
  assert.deepEqual(ids(displayed), ['old1', 'old2', 'a', 'b']);
});

test('an empty snapshot keeps the displayed rows', () => {
  const displayed = [turn('a')];
  assert.deepEqual(ids(refreshTurns(displayed, [])), ['a']);
});
