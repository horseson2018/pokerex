import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

// MessageMenu pulls in React, the native module and theme helpers. Swap those for small stubs
// that record calls, so the menu-building logic can run under plain Node.
const stubs = {
  react: `export const createContext = (value) => ({value});
    export const useContext = (ctx) => globalThis.__menu.context ?? ctx.value;
    export const useSyncExternalStore = (_subscribe, get) => get();
    export default {};`,
  '../specs/NativeFerry': `export default {
      markdown: (text) => globalThis.__menu.markdown(text),
      copy: (text) => globalThis.__menu.copied.push(text),
    };`,
  './ContextMenu': `export const anchorFromEvent = (event, align) => ({event, align});
    export const contextMenu = {open: (options) => globalThis.__menu.opened.push(options)};`,
  './theme': `export const haptic = (kind) => globalThis.__menu.haptics.push(kind);`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) {
      return {
        url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]),
        shortCircuit: true,
      };
    }
    if (specifier === './i18n') return next('./i18n.ts', context);
    return next(specifier, context);
  },
});

const {syncLanguage} = await import('../src/i18n.ts');
const {useMessageMenu} = await import('../src/MessageMenu.ts');
syncLanguage('zh');

function setup({context, markdown} = {}) {
  const state = {
    context,
    copied: [],
    opened: [],
    haptics: [],
    parsed: [],
    markdown: async (text) => {
      state.parsed.push(text);
      if (!markdown) throw new Error('markdown should not be called');
      return markdown(text);
    },
  };
  globalThis.__menu = state;
  return state;
}

async function open(text, options = {}, align) {
  const state = setup(options);
  await useMessageMenu(text, align)('event');
  assert.equal(state.opened.length, 1);
  return {state, menu: state.opened[0]};
}

test('plain text gets copy, disabled quote, and disabled terminal without parsing markdown', async () => {
  const {state, menu} = await open('just words');
  assert.deepEqual(state.parsed, []);
  assert.deepEqual(state.haptics, ['medium']);
  assert.deepEqual(menu.anchor, {event: 'event', align: 'left'});
  assert.deepEqual(
    menu.items.map((i) => [i.id, i.label, !!i.disabled]),
    [
      ['copy', '复制全文', false],
      ['quote', '引用回复', true],
      ['terminal', '切换到终端', true],
    ],
  );
  assert.equal(menu.items[1].onPress, undefined);
  menu.items[0].onPress();
  assert.deepEqual(state.copied, ['just words']);
});

test('quote and terminal actions are wired when the context provides them', async () => {
  const quoted = [];
  let switched = 0;
  const context = {macHost: '', quote: (t) => quoted.push(t), terminal: () => switched++};
  const {menu} = await open('hello', {context}, 'right');
  assert.deepEqual(menu.anchor, {event: 'event', align: 'right'});
  const quote = menu.items.find((i) => i.id === 'quote');
  const terminal = menu.items.find((i) => i.id === 'terminal');
  assert.equal(quote.disabled, false);
  assert.equal(terminal.disabled, false);
  quote.onPress();
  terminal.onPress();
  assert.deepEqual(quoted, ['hello']);
  assert.equal(switched, 1);
});

test('fenced code adds a copy-code action that joins non-empty code blocks', async () => {
  const text = 'intro\n```js\na()\n```\n~~~\nb()\n~~~';
  const blocks = [
    {kind: 'paragraph', body: 'intro'},
    {kind: 'code', body: 'a()'},
    {kind: 'code'},
    {kind: 'code', body: ''},
    {kind: 'code', body: 'b()'},
  ];
  const {state, menu} = await open(text, {markdown: async () => JSON.stringify(blocks)});
  assert.deepEqual(state.parsed, [text]);
  assert.deepEqual(
    menu.items.map((i) => i.id),
    ['copy', 'quote', 'copyCode', 'terminal'],
  );
  const copyCode = menu.items[2];
  assert.equal(copyCode.label, '复制代码块');
  copyCode.onPress();
  assert.deepEqual(state.copied, ['a()\n\nb()']);
});

test('space- and tab-indented code blocks trigger markdown parsing', async () => {
  for (const text of ['run:\n    npm test', 'run:\n\tnpm test']) {
    const {state, menu} = await open(text, {
      markdown: async () => JSON.stringify([{kind: 'code', body: 'npm test'}]),
    });
    assert.deepEqual(state.parsed, [text], JSON.stringify(text));
    assert.ok(menu.items.some((i) => i.id === 'copyCode'));
  }
  // Inline backticks and short indents do not.
  for (const text of ['use `npm test`', '   three spaces', 'a ``b`` c']) {
    const {state} = await open(text);
    assert.deepEqual(state.parsed, [], text);
  }
});

test('markdown failures or code-free results still open the basic menu', async () => {
  const cases = [
    async () => {
      throw new Error('native failure');
    },
    async () => 'not json',
    async () => JSON.stringify([{kind: 'paragraph', body: '```'}]),
    async () => JSON.stringify([{kind: 'code', body: ''}]),
  ];
  for (const markdown of cases) {
    const {menu} = await open('```\n```', {markdown});
    assert.deepEqual(
      menu.items.map((i) => i.id),
      ['copy', 'quote', 'terminal'],
    );
  }
});
