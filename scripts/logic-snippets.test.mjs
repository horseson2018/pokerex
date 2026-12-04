import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSnippet,
  cleanText,
  cleanTitle,
  filterSnippets,
  insertIntoDraft,
  markSnippetUsed,
  MAX_SNIPPETS,
  MAX_SNIPPET_TEXT,
  MAX_SNIPPET_TITLE,
  moveSnippet,
  normalizeSnippets,
  recentSnippets,
  removeSnippet,
  snippetPreview,
  starterSnippets,
  terminalDelivery,
  updateSnippet,
  validateSnippet,
  visibleLength,
} from '../src/snippets.ts';

const snip = (id, title, text = title, mode = 'run', extra = {}) => ({
  id,
  title,
  text,
  mode,
  ...extra,
});
const many = (count) =>
  Array.from({length: count}, (_, i) => snip('s' + i, 'title ' + i, 'echo ' + i));

test('cleanTitle collapses whitespace runs and trims, including CJK full-width context', () => {
  assert.equal(cleanTitle('  git   status \t'), 'git status');
  assert.equal(cleanTitle('\n部署\u3000 预览\n'), '部署 预览');
  assert.equal(cleanTitle('   '), '');
});

test('cleanText normalizes CRLF and lone CR, strips trailing blank space but keeps indentation', () => {
  assert.equal(cleanText('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(cleanText('  indented\n    more  \n\n\t'), '  indented\n    more');
  assert.equal(cleanText('cat <<EOF\n  x\nEOF\n'), 'cat <<EOF\n  x\nEOF');
  assert.equal(cleanText(''), '');
});

test('visibleLength counts code points so emoji and CJK are one character each', () => {
  assert.equal(visibleLength('abc'), 3);
  assert.equal(visibleLength('部署'), 2);
  assert.equal(visibleLength('🚀🚀'), 2);
  assert.equal('🚀🚀'.length, 4);
});

test('validateSnippet reports the first problem in a stable order', () => {
  const list = [snip('a', 'Deploy')];
  assert.equal(validateSnippet(list, {title: ' ', text: 'x', mode: 'run'}), 'snippetTitleRequired');
  assert.equal(
    validateSnippet(list, {title: 'x'.repeat(MAX_SNIPPET_TITLE + 1), text: 'x', mode: 'run'}),
    'snippetTitleTooLong',
  );
  assert.equal(
    validateSnippet(list, {title: '🚀'.repeat(MAX_SNIPPET_TITLE), text: 'x', mode: 'run'}),
    undefined,
    'emoji titles at the limit are accepted because length is counted in code points',
  );
  assert.equal(
    validateSnippet(list, {title: 'ok', text: ' \n\t', mode: 'run'}),
    'snippetTextRequired',
  );
  assert.equal(
    validateSnippet(list, {title: 'ok', text: 'x'.repeat(MAX_SNIPPET_TEXT + 1), mode: 'run'}),
    'snippetTextTooLong',
  );
  assert.equal(
    validateSnippet(list, {title: '  deploy ', text: 'y', mode: 'insert'}),
    'snippetDuplicateTitle',
    'duplicate check folds case and whitespace',
  );
  assert.equal(validateSnippet(list, {title: 'Deploy', text: 'y', mode: 'run'}, 'a'), undefined);
  assert.equal(
    validateSnippet(many(MAX_SNIPPETS), {title: 'new', text: 'y', mode: 'run'}),
    'snippetLimitReached',
  );
  assert.equal(
    validateSnippet(many(MAX_SNIPPETS), {title: 'title 3', text: 'changed', mode: 'run'}, 's3'),
    undefined,
    'editing an existing row is allowed even when the list is full',
  );
});

test('normalizeSnippets drops malformed rows, dedupes ids, defaults mode, and caps the list', () => {
  assert.deepEqual(normalizeSnippets(undefined), []);
  assert.deepEqual(normalizeSnippets({id: 'x'}), []);
  const raw = [
    null,
    'text',
    {id: '', title: 't', text: 'x'},
    {id: 'a', title: '  A  ', text: 'one\r\n', mode: 'weird', usedAt: 5, uses: 2.7},
    {id: 'a', title: 'dup', text: 'dup'},
    {id: 'b', title: 'B', text: '   '},
    {id: 'c', title: 7, text: 'x'},
    {id: 'd', title: 'D', text: 'two', mode: 'insert', usedAt: -1, uses: Number.NaN},
  ];
  assert.deepEqual(normalizeSnippets(raw), [
    {id: 'a', title: 'A', text: 'one', mode: 'run', usedAt: 5, uses: 2},
    {id: 'd', title: 'D', text: 'two', mode: 'insert'},
  ]);
  assert.equal(normalizeSnippets(many(MAX_SNIPPETS + 10)).length, MAX_SNIPPETS);
});

test('addSnippet appends a cleaned row, returns the same list on validation failure', () => {
  const list = [snip('a', 'A')];
  const ok = addSnippet(list, {title: ' B ', text: 'echo b\r\n', mode: 'insert'}, 'b');
  assert.equal(ok.problem, undefined);
  assert.deepEqual(ok.list.at(-1), {id: 'b', title: 'B', text: 'echo b', mode: 'insert'});
  assert.equal(list.length, 1, 'input is not mutated');
  const bad = addSnippet(list, {title: 'a', text: 'x', mode: 'run'}, 'c');
  assert.equal(bad.problem, 'snippetDuplicateTitle');
  assert.equal(bad.list, list);
  assert.throws(() => addSnippet(list, {title: 'Z', text: 'z', mode: 'run'}, 'a'), /Duplicate/);
});

test('updateSnippet replaces in place, keeps usage stats, and preserves identity when unchanged', () => {
  const list = [snip('a', 'A', 'x', 'run', {uses: 3, usedAt: 9}), snip('b', 'B')];
  const same = updateSnippet(list, 'a', {title: ' A ', text: 'x\n', mode: 'run'});
  assert.equal(same.list, list, 'cleaned-equal input is not a change');
  const changed = updateSnippet(list, 'a', {title: 'A2', text: 'y', mode: 'insert'});
  assert.deepEqual(changed.list[0], {
    id: 'a',
    title: 'A2',
    text: 'y',
    mode: 'insert',
    uses: 3,
    usedAt: 9,
  });
  assert.equal(changed.list[1], list[1]);
  assert.equal(updateSnippet(list, 'missing', {title: 'q', text: 'q', mode: 'run'}).list, list);
  assert.equal(
    updateSnippet(list, 'a', {title: 'b', text: 'q', mode: 'run'}).problem,
    'snippetDuplicateTitle',
  );
});

test('removeSnippet and moveSnippet are pure and identity-preserving on no-ops', () => {
  const list = [snip('a', 'A'), snip('b', 'B'), snip('c', 'C')];
  assert.equal(removeSnippet(list, 'zz'), list);
  assert.deepEqual(
    removeSnippet(list, 'b').map((s) => s.id),
    ['a', 'c'],
  );
  assert.deepEqual(
    moveSnippet(list, 'c', -1).map((s) => s.id),
    ['a', 'c', 'b'],
  );
  assert.deepEqual(
    moveSnippet(list, 'a', 10).map((s) => s.id),
    ['b', 'c', 'a'],
    'moves clamp to the end',
  );
  assert.equal(moveSnippet(list, 'a', -1), list, 'already first');
  assert.equal(moveSnippet(list, 'c', 1), list, 'already last');
  assert.equal(moveSnippet(list, 'b', 0), list);
  assert.equal(moveSnippet(list, 'b', 0.5), list, 'fractional deltas are ignored');
  assert.equal(moveSnippet(list, 'nope', 1), list);
  assert.deepEqual(
    list.map((s) => s.id),
    ['a', 'b', 'c'],
  );
});

test('markSnippetUsed increments uses and stamps time without touching other rows', () => {
  const list = [snip('a', 'A'), snip('b', 'B', 'b', 'run', {uses: 4})];
  const once = markSnippetUsed(list, 'a', 100);
  assert.deepEqual(once[0], {...list[0], usedAt: 100, uses: 1});
  assert.equal(once[1], list[1]);
  assert.equal(markSnippetUsed(once, 'b', 200)[1].uses, 5);
  assert.equal(markSnippetUsed(list, 'zz', 1), list);
});

test('filterSnippets matches every term literally, ranks title hits first, keeps user order', () => {
  const list = [
    snip('1', 'deploy', 'npm run build && git push'),
    snip('2', 'status', 'git status -sb'),
    snip('3', 'git log', 'git log --oneline'),
    snip('4', 'regex', 'grep "a.*b"'),
  ];
  assert.deepEqual(
    filterSnippets(list, 'git').map((s) => s.id),
    ['3', '1', '2'],
    'title hit (3) first, then text hits in list order',
  );
  assert.deepEqual(
    filterSnippets(list, 'GIT  status').map((s) => s.id),
    ['2'],
  );
  assert.deepEqual(
    filterSnippets(list, '.*').map((s) => s.id),
    ['4'],
    'regex metacharacters are literal',
  );
  assert.deepEqual(
    filterSnippets(list, '   ').map((s) => s.id),
    ['1', '2', '3', '4'],
  );
  assert.notEqual(filterSnippets(list, ''), list, 'returns a copy callers may sort');
  assert.deepEqual(filterSnippets(list, 'nothing'), []);
});

test('recentSnippets orders by last use, skips never-used rows, and honours the limit', () => {
  const list = [
    snip('a', 'A', 'a', 'run', {usedAt: 10}),
    snip('b', 'B'),
    snip('c', 'C', 'c', 'run', {usedAt: 30}),
    snip('d', 'D', 'd', 'run', {usedAt: 20}),
  ];
  assert.deepEqual(
    recentSnippets(list, 2).map((s) => s.id),
    ['c', 'd'],
  );
  assert.deepEqual(
    recentSnippets(list).map((s) => s.id),
    ['c', 'd', 'a'],
  );
  assert.deepEqual(recentSnippets(list, -1), []);
  assert.deepEqual(
    list.map((s) => s.id),
    ['a', 'b', 'c', 'd'],
    'input order untouched',
  );
});

test('snippetPreview shows the first line, marks multi-line text, and truncates by code point', () => {
  assert.equal(snippetPreview('git status'), 'git status');
  assert.equal(snippetPreview('first\r\nsecond'), 'first ⏎');
  assert.equal(snippetPreview('abcdef', 4), 'abc…');
  assert.equal(snippetPreview('🚀🚀🚀🚀', 3), '🚀🚀…');
  assert.equal(
    snippetPreview('trailing\n\n'),
    'trailing',
    'trailing blank lines are not "multi-line"',
  );
});

test('terminalDelivery sends cleaned text and presses Enter only for run snippets', () => {
  assert.deepEqual(terminalDelivery({text: 'ls -la\r\n', mode: 'run'}), {
    text: 'ls -la',
    enter: true,
  });
  assert.deepEqual(terminalDelivery({text: 'git commit -m "', mode: 'insert'}), {
    text: 'git commit -m "',
    enter: false,
  });
});

test('insertIntoDraft separates from previous text exactly once', () => {
  assert.equal(insertIntoDraft('', 'hi'), 'hi');
  assert.equal(insertIntoDraft('please', 'review'), 'please review');
  assert.equal(insertIntoDraft('please ', 'review'), 'please review');
  assert.equal(insertIntoDraft('line\n', 'next'), 'line\nnext');
  assert.equal(insertIntoDraft('a', 'b\r\n'), 'a b');
});

test('starter snippets are valid, unique, and round-trip through normalize unchanged', () => {
  assert.deepEqual(normalizeSnippets(starterSnippets), starterSnippets);
  const ids = new Set(starterSnippets.map((s) => s.id));
  assert.equal(ids.size, starterSnippets.length);
  for (const s of starterSnippets)
    assert.equal(
      validateSnippet(
        starterSnippets.filter((o) => o.id !== s.id),
        s,
      ),
      undefined,
    );
});
