import React from 'react';
import {Alert, AppState, Text, TextInput} from 'react-native';
import {act, create} from 'react-test-renderer';
import Native from '../specs/NativeFerry';
import {contextMenu} from '../src/ContextMenu';
import {DetailPage} from '../src/Detail';
import {syncLanguage} from '../src/i18n';
import {canStageAll, PaneDock} from '../src/PaneDock';
import {EXTRA_KEYS, isAllowedKey, TerminalControls} from '../src/RexControls';
import {SnippetSheet} from '../src/SnippetSheet';
import {phone} from '../src/store';
import {key, targetID, targetOf} from '../src/types';
import {Row} from '../src/ui';

jest.mock('../specs/FerryGridNativeComponent', () => 'FerryGrid');
jest.mock('../specs/NativeFerry', () => ({
  copy: jest.fn(),
  haptic: jest.fn(),
  markdown: jest.fn(async () => '[]'),
  store: jest.fn(async () => true),
  transition: jest.fn(),
  uuid: () => require('crypto').randomUUID(),
}));
jest.mock('../src/NavStack', () => ({useReduceMotion: () => true}));
jest.mock('react-native-safe-area-context', () => {
  const {View} = require('react-native');
  return {
    SafeAreaProvider: View,
    SafeAreaView: View,
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
  };
});

const han = /\p{Script=Han}/u;
const byID = (screen, id) =>
  screen.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
const press = async (node) =>
  act(async () => {
    await node.props.onPress();
  });
const lang = (locale) => act(async () => syncLanguage(locale));
const visibleText = (screen) =>
  JSON.stringify(screen.toJSON(), (k, v) => (k === 'testID' ? undefined : v));
const input = (screen, id) =>
  screen.root.findAllByType(TextInput).find((n) => n.props.testID === id);
const rowTitled = (screen, title) =>
  screen.root.findAllByType(Row).find((n) => n.props.title === title);
const pending = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return {promise, resolve};
};
const renderHeader = (opts) => opts?.right ?? null;
const snippet = (id, title, text = title, mode = 'run', extra = {}) => ({
  id,
  title,
  text,
  mode,
  ...extra,
});

afterEach(async () => {
  syncLanguage('system');
  jest.restoreAllMocks();
  contextMenu.close();
  await phone.saveSnippets([]);
});

describe('terminal key bar', () => {
  const baseProps = () => ({
    inputRef: React.createRef(),
    agent: false,
    line: false,
    setLine: jest.fn(),
    ready: true,
    submit: jest.fn(async () => {}),
    sendKey: jest.fn(),
    ctrl: false,
    toggleCtrl: jest.fn(),
    keyboard: false,
    toggleKeyboard: jest.fn(),
  });

  test('every extra key stays inside the companion allowlist', () => {
    for (const {key: name} of EXTRA_KEYS) expect(isAllowedKey(name)).toBe(true);
    for (const name of ['enter', 'escape', 'tab', 'backspace', 'up', 'ctrl+z'])
      expect(isAllowedKey(name)).toBe(true);
    for (const name of ['ctrl+1', 'ctrl+', 'pageup', 'f1', 'shift+tab', 'ctrl+ab', 'ENTER', ''])
      expect(isAllowedKey(name)).toBe(false);
    expect(new Set(EXTRA_KEYS.map((k) => k.key)).size).toBe(EXTRA_KEYS.length);
  });

  test('the more-keys toggle reveals a second row that sends each named key', async () => {
    const props = baseProps();
    let screen;
    await act(async () => {
      screen = create(<TerminalControls {...props} />);
    });
    try {
      expect(screen.root.findAll((n) => n.props.testID === 'tty.extraKeys')).toHaveLength(0);
      await press(byID(screen, 'tty.moreKeys'));
      expect(byID(screen, 'tty.moreKeys').props.accessibilityState.selected).toBe(true);
      for (const {key: name} of EXTRA_KEYS) await press(byID(screen, 'key.' + name));
      expect(props.sendKey.mock.calls.map(([name]) => name)).toEqual(EXTRA_KEYS.map((k) => k.key));
      await press(byID(screen, 'tty.moreKeys'));
      expect(screen.root.findAll((n) => n.props.testID === 'tty.extraKeys')).toHaveLength(0);
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('extra keys are disabled until the screen is ready and have spoken labels', async () => {
    const props = {...baseProps(), ready: false};
    let screen;
    await act(async () => {
      screen = create(<TerminalControls {...props} />);
    });
    try {
      expect(byID(screen, 'tty.moreKeys').props.disabled).toBe(true);
      await act(async () => screen.update(<TerminalControls {...props} ready />));
      await press(byID(screen, 'tty.moreKeys'));
      await lang('en');
      await act(async () => screen.update(<TerminalControls {...props} ready />));
      expect(byID(screen, 'key.ctrl+d').props.accessibilityLabel).toBe('Send Ctrl+D');
      await act(async () => screen.update(<TerminalControls {...props} ready={false} />));
      expect(byID(screen, 'key.ctrl+d').props.disabled).toBe(true);
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('the snippets pill only appears when a handler is provided', async () => {
    const props = baseProps();
    let screen;
    await act(async () => {
      screen = create(<TerminalControls {...props} />);
    });
    try {
      expect(byID(screen, 'tty.snippets')).toBeUndefined();
      const openSnippets = jest.fn();
      await act(async () =>
        screen.update(<TerminalControls {...props} openSnippets={openSnippets} />),
      );
      await press(byID(screen, 'tty.snippets'));
      expect(openSnippets).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => screen.unmount());
    }
  });
});

describe('detail page power tools', () => {
  const mac = 'power-tools',
    session = 's1';
  const terminalPane = {
    id: 'p1',
    name: 'Shell',
    window: 'w1',
    tab: 'Main',
    mode: 'terminal',
    run: '',
    thread: '',
    stamp: 'st1',
    requests: [],
  };
  async function mountTerminal() {
    await phone.set(key(mac, 'catalog'), {
      sessions: [{id: session, name: 'Work', blocks: [terminalPane]}],
      projects: [],
    });
    const connection = {ready: true, lease: 'l1', handle: 'h1', seq: 0};
    phone.connections.set(mac, connection);
    const poll = pending();
    jest
      .spyOn(phone, 'paneSync')
      .mockResolvedValueOnce({
        stamp: terminalPane.stamp,
        run: '',
        thread: '',
        mode: 'terminal',
        screenHash: 'h1',
        screen: {
          stamp: terminalPane.stamp,
          run: '',
          thread: '',
          columns: 80,
          rows: 24,
          frameID: 'f1',
        },
      })
      .mockImplementation(() => poll.promise);
    let screen;
    await act(async () => {
      screen = create(
        <DetailPage
          focused
          loc={{mac, session, block: terminalPane.id}}
          nav={jest.fn()}
          header={renderHeader}
        />,
      );
    });
    const cleanup = async () => {
      poll.resolve({stamp: terminalPane.stamp, run: '', thread: '', unchanged: true});
      if (screen) await act(async () => screen.unmount());
      phone.connections.delete(mac);
      await phone.set(phone.zoomKey(mac, {session, block: terminalPane.id}), undefined);
      await phone.set(key(mac, 'ttyHistory', session, terminalPane.id), undefined);
    };
    return {screen, connection, cleanup};
  }
  const menuItems = (spy) => spy.mock.lastCall[0].items;
  const menuItem = (spy, id) => menuItems(spy).find((item) => item.id === id);

  test('more menu toggles pane zoom on the Mac and remembers the state per pane', async () => {
    const rpc = jest
      .spyOn(phone, 'rpc')
      .mockImplementation(async (_mac, kind, args) =>
        kind === 'rexZoomPane' ? {ok: true, on: args.on} : {},
      );
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, connection, cleanup} = await mountTerminal();
    try {
      await lang('zh');
      await press(byID(screen, 'detail.menu'));
      // Power tools follow upstream's workbench / new-panel entries in the single header menu.
      expect(menuItems(open).map((item) => item.id)).toEqual([
        'detail.workbench',
        'detail.addPane',
        'detail.snippets',
        'detail.zoom',
        'detail.focusMac',
      ]);
      expect(menuItem(open, 'detail.zoom').label).toBe('最大化窗格');
      await act(async () => menuItem(open, 'detail.zoom').onPress());
      expect(rpc).toHaveBeenCalledWith(
        mac,
        'rexZoomPane',
        expect.objectContaining({session, block: terminalPane.id, on: true}),
        connection,
      );
      expect(phone.zoomed(mac, {session, block: terminalPane.id})).toBe(true);
      await press(byID(screen, 'detail.menu'));
      expect(menuItem(open, 'detail.zoom').label).toBe('还原窗格布局');
      await act(async () => menuItem(open, 'detail.zoom').onPress());
      expect(rpc).toHaveBeenLastCalledWith(
        mac,
        'rexZoomPane',
        expect.objectContaining({on: false}),
        connection,
      );
      expect(phone.zoomed(mac, {session, block: terminalPane.id})).toBe(false);
    } finally {
      await cleanup();
    }
  });

  test('show on Mac reports the companion error in the current language and succeeds on retry', async () => {
    const rpc = jest
      .spyOn(phone, 'rpc')
      .mockImplementation(async () => ({}))
      .mockImplementationOnce(async () => {
        throw Error('未找到已连接的 Mac Rex 客户端，请在 Mac 打开 Rex 后重试');
      });
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, connection, cleanup} = await mountTerminal();
    try {
      await lang('en');
      await press(byID(screen, 'detail.menu'));
      await act(async () => menuItem(open, 'detail.focusMac').onPress());
      expect(rpc).toHaveBeenCalledWith(
        mac,
        'rexFocusMac',
        expect.objectContaining({session, block: terminalPane.id}),
        connection,
      );
      // Upstream surfaces pane problems through the header menu (subtitle + status item).
      await press(byID(screen, 'detail.menu'));
      expect(open.mock.lastCall[0].subtitle).toContain('No connected Rex app was found on the Mac');
      expect(open.mock.lastCall[0].subtitle).not.toMatch(han);
      expect(menuItem(open, 'detail.status')).toBeDefined();
      await press(byID(screen, 'detail.menu'));
      await act(async () => menuItem(open, 'detail.focusMac').onPress());
      expect(rpc.mock.calls.filter(([, kind]) => kind === 'rexFocusMac')).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  test('layout actions are disabled while the Mac is unreachable', async () => {
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, connection, cleanup} = await mountTerminal();
    try {
      await act(async () => {
        connection.ready = false;
        phone.changed();
      });
      await press(byID(screen, 'detail.menu'));
      expect(menuItem(open, 'detail.zoom').disabled).toBe(true);
      expect(menuItem(open, 'detail.focusMac').disabled).toBe(true);
      expect(menuItem(open, 'detail.snippets').disabled).toBeFalsy();
    } finally {
      await cleanup();
    }
  });

  test('terminal snippets type the text then press Enter, record history, and support insert-only', async () => {
    await phone.saveSnippets([
      snippet('a', 'status', 'git status -sb'),
      snippet('b', 'commit', 'git commit -m "', 'insert'),
    ]);
    const sendKey = jest.spyOn(phone, 'sendKey').mockResolvedValue({sent: true});
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, connection, cleanup} = await mountTerminal();
    try {
      await lang('zh');
      await press(byID(screen, 'tty.snippets'));
      expect(visibleText(screen)).toContain('点按发送到终端');
      await press(byID(screen, 'snippet.a'));
      expect(sendKey).toHaveBeenNthCalledWith(
        1,
        mac,
        expect.objectContaining({session, block: terminalPane.id}),
        connection,
        expect.objectContaining({text: 'git status -sb', lineInput: true}),
        expect.any(Function),
      );
      expect(sendKey).toHaveBeenNthCalledWith(
        2,
        mac,
        expect.anything(),
        connection,
        expect.objectContaining({key: 'enter'}),
        expect.any(Function),
      );
      expect(phone.get(key(mac, 'ttyHistory', session, terminalPane.id), [])).toEqual([
        'git status -sb',
      ]);
      expect(phone.snippets.find((s) => s.id === 'a')).toEqual(
        expect.objectContaining({uses: 1, usedAt: expect.any(Number)}),
      );
      expect(screen.root.findAll((n) => n.props.testID === 'snippet.sheet')).toHaveLength(0);

      // Insert-only snippets paste without Enter and stay out of the command history.
      await press(byID(screen, 'tty.snippets'));
      await press(byID(screen, 'snippet.b'));
      expect(sendKey).toHaveBeenCalledTimes(3);
      expect(sendKey.mock.lastCall[3]).toEqual(
        expect.objectContaining({text: 'git commit -m "', lineInput: true}),
      );
      expect(phone.get(key(mac, 'ttyHistory', session, terminalPane.id), [])).toHaveLength(1);

      // A run snippet can be inserted without Enter from its long-press menu.
      await press(byID(screen, 'tty.snippets'));
      await act(async () =>
        rowTitled(screen, 'status').props.long({nativeEvent: {pageX: 5, pageY: 9}}),
      );
      const insert = menuItem(open, 'snippet.menu.insert');
      expect(insert.label).toBe('插入而不发送');
      await act(async () => insert.onPress());
      expect(sendKey).toHaveBeenCalledTimes(4);
      expect(sendKey.mock.lastCall[3]).toEqual(expect.objectContaining({lineInput: true}));
      expect(sendKey.mock.lastCall[3].key).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  test('a failed terminal snippet keeps the sheet open with the localized error', async () => {
    await phone.saveSnippets([snippet('a', 'status', 'git status')]);
    const sendKey = jest
      .spyOn(phone, 'sendKey')
      .mockRejectedValueOnce(Error('原终端画面已变化，请核对后重试'))
      .mockResolvedValue({sent: true});
    const {screen, cleanup} = await mountTerminal();
    try {
      await lang('zh');
      await press(byID(screen, 'tty.snippets'));
      await press(byID(screen, 'snippet.a'));
      expect(screen.root.findAll((n) => n.props.testID === 'snippet.sheet').length).toBeGreaterThan(
        0,
      );
      expect(
        screen.root.findAll((n) => n.props.testID === 'snippet.error' && n.type === Text)[0].props
          .children,
      ).toContain('原终端画面已变化');
      expect(phone.snippets[0].uses).toBeUndefined();

      await press(byID(screen, 'snippet.a'));
      expect(sendKey).toHaveBeenCalledTimes(3);
      expect(phone.snippets[0].uses).toBe(1);
      expect(screen.root.findAll((n) => n.props.testID === 'snippet.sheet')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  test('terminal snippet taps and a queued long-press insert share the same delivery lock', async () => {
    await phone.saveSnippets([snippet('a', 'status', 'git status'), snippet('b', 'logs')]);
    const paste = pending();
    const enter = pending();
    const sendKey = jest
      .spyOn(phone, 'sendKey')
      .mockReturnValueOnce(paste.promise)
      .mockReturnValueOnce(enter.promise)
      .mockResolvedValue({sent: true});
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, cleanup} = await mountTerminal();
    try {
      await press(byID(screen, 'tty.snippets'));
      await act(async () => rowTitled(screen, 'status').props.long({}));
      const insert = menuItem(open, 'snippet.menu.insert').onPress;
      const run = byID(screen, 'snippet.a').props.onPress;
      const other = byID(screen, 'snippet.b').props.onPress;

      await act(async () => {
        run();
        run();
        insert();
      });
      expect(sendKey.mock.calls.map((call) => call[3])).toEqual([
        expect.objectContaining({text: 'git status', lineInput: true}),
      ]);

      await act(async () => paste.resolve({sent: true}));
      await act(async () => {
        run();
        other();
        insert();
      });
      expect(sendKey).toHaveBeenCalledTimes(2);
      expect(sendKey.mock.lastCall[3]).toEqual(expect.objectContaining({key: 'enter'}));
      expect(phone.snippets[0].uses).toBeUndefined();

      await act(async () => enter.resolve({sent: true}));
      expect(phone.get(key(mac, 'ttyHistory', session, terminalPane.id), [])).toEqual([
        'git status',
      ]);
      expect(phone.snippets[0].uses).toBe(1);
      expect(phone.snippets[1].uses).toBeUndefined();
      expect(screen.root.findAll((n) => n.props.testID === 'snippet.sheet')).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  test('a pasted terminal snippet with a failed Enter stays open and cannot paste again', async () => {
    await phone.saveSnippets([snippet('a', 'status', 'git status')]);
    const sendKey = jest
      .spyOn(phone, 'sendKey')
      .mockResolvedValueOnce({sent: true})
      .mockRejectedValueOnce(Error('Enter failed'))
      .mockResolvedValue({sent: true});
    const open = jest.spyOn(contextMenu, 'open');
    const {screen, cleanup} = await mountTerminal();
    try {
      await lang('zh');
      await press(byID(screen, 'tty.snippets'));
      await act(async () => rowTitled(screen, 'status').props.long({}));
      const insert = menuItem(open, 'snippet.menu.insert').onPress;
      const run = byID(screen, 'snippet.a').props.onPress;
      await act(async () => run());
      const error = () =>
        screen.root.findAllByType(Text).find((node) => node.props.testID === 'snippet.error');
      expect(error()?.props.children).toContain('已粘贴，未确认执行');
      expect(phone.get(key(mac, 'ttyHistory', session, terminalPane.id), [])).toEqual([]);
      expect(phone.snippets[0].uses).toBeUndefined();

      await lang('en');
      expect(error()?.props.children).toContain('Pasted. Execution could not be confirmed.');
      expect(byID(screen, 'snippet.a').props.disabled).toBe(true);
      await act(async () => {
        run();
        insert();
      });
      expect(sendKey).toHaveBeenCalledTimes(2);

      const close = screen.root.findAll(
        (node) =>
          node.props.accessibilityLabel === 'Close' && typeof node.props.onPress === 'function',
      )[0];
      await press(close);
      await press(byID(screen, 'key.enter'));
      expect(sendKey).toHaveBeenCalledTimes(3);
      expect(sendKey.mock.lastCall[3]).toEqual({key: 'enter'});
    } finally {
      await cleanup();
    }
  });

  test('manual line input keeps its pasted draft handling when Enter fails', async () => {
    jest
      .spyOn(phone, 'sendKey')
      .mockResolvedValueOnce({sent: true})
      .mockRejectedValueOnce(Error('Enter failed'));
    const report = jest.spyOn(phone, 'report');
    const {screen, cleanup} = await mountTerminal();
    try {
      await lang('zh');
      await press(byID(screen, 'tab.整行'));
      await act(async () => input(screen, 'tty.line').props.onChangeText('git status'));
      await press(byID(screen, 'tty.submit'));
      expect(report).toHaveBeenCalledWith('内容已送入终端，请核对画面后手动回车');
      expect(input(screen, 'tty.line').props.value).toBe('');
      expect(phone.get(key(mac, 'ttyHistory', session, terminalPane.id), [])).toEqual([
        'git status',
      ]);
    } finally {
      await cleanup();
    }
  });

  test('chat snippets insert into the draft or send through the normal outbox path', async () => {
    const chatPane = {
      id: 'c1',
      name: 'Agent',
      window: 'w1',
      tab: 'Main',
      agent: 'Codex',
      mode: 'live',
      run: 'r',
      thread: 't',
      stamp: 'cs',
      requests: [],
      updatedAt: 10,
    };
    const t = targetOf(session, chatPane);
    const id = targetID(mac, t);
    const draftKey = phone.draftKey(mac, t);
    const quoteKey = key(mac, 'quote', id);
    const imageKey = key(mac, 'draftPhotos', id);
    const outboxKey = key(mac, 'outbox', id);
    const quote = {text: 'An existing quote'};
    const photo = {
      localId: 'draft-photo',
      name: 'pic.jpg',
      mime: 'image/jpeg',
      base64: 'YQ==',
      status: 'ready',
    };
    await phone.set(key(mac, 'catalog'), {
      sessions: [{id: session, name: 'Work', blocks: [chatPane]}],
      projects: [],
    });
    await phone.saveSnippets([
      snippet('r', 'review', 'Please review the diff', 'run'),
      snippet('i', 'tests', 'and add tests', 'insert'),
    ]);
    phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
    const poll = pending();
    jest
      .spyOn(phone, 'paneSync')
      .mockResolvedValueOnce({
        ...t,
        chat: {...t, turns: [], requests: [], active: '', mode: 'live'},
        screen: {...t, frameID: 'v'},
      })
      .mockImplementation(() => poll.promise);
    jest.spyOn(phone, 'refresh').mockResolvedValue();
    jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
    const rpc = jest.spyOn(phone, 'rpc').mockResolvedValue({status: 'completed', result: {}});
    const open = jest.spyOn(contextMenu, 'open');
    let screen;
    try {
      await act(async () => {
        screen = create(
          <DetailPage
            focused
            loc={{mac, session, block: chatPane.id}}
            nav={jest.fn()}
            header={renderHeader}
          />,
        );
      });
      await lang('zh');
      await act(async () => {
        await phone.set(key(mac, 'photo', photo.localId), photo);
        await phone.set(imageKey, [photo.localId]);
        await phone.set(quoteKey, quote);
        phone.edit(draftKey, 'Please check');
      });
      const upload = jest.spyOn(phone, 'uploadImage').mockResolvedValue({id: 'uploaded'});
      await press(byID(screen, 'detail.menu'));
      await act(async () => menuItem(open, 'detail.snippets').onPress());
      expect(visibleText(screen)).toContain('点按发送到会话');
      await press(byID(screen, 'snippet.i'));
      const draft = phone.draft(draftKey);
      expect(draft.text).toBe('Please check and add tests');
      expect(phone.get(quoteKey, undefined)).toEqual(quote);
      expect(phone.get(imageKey, [])).toEqual([photo.localId]);
      expect(rpc.mock.calls.filter(([, kind]) => kind === 'send')).toHaveLength(0);

      await press(byID(screen, 'detail.menu'));
      await act(async () => menuItem(open, 'detail.snippets').onPress());
      await press(byID(screen, 'snippet.r'));
      const sends = rpc.mock.calls.filter(([, kind]) => kind === 'send');
      expect(sends).toHaveLength(1);
      expect(sends[0][2]).toEqual(expect.objectContaining({text: 'Please review the diff'}));
      expect(sends[0][2].images).toBeUndefined();
      expect(upload).not.toHaveBeenCalled();
      expect(phone.outbox(outboxKey)).toEqual([
        expect.objectContaining({
          text: 'Please review the diff',
          op: sends[0][2].op,
          dispatched: true,
          images: [],
          status: 'sent',
        }),
      ]);
      expect(phone.draft(draftKey)).toEqual(draft);
      expect(phone.get(quoteKey, undefined)).toEqual(quote);
      expect(phone.get(imageKey, [])).toEqual([photo.localId]);
      expect(phone.photo(mac, photo.localId)).toEqual(photo);

      rpc.mockResolvedValueOnce({status: 'rejected', result: {message: 'Cannot send'}});
      await press(byID(screen, 'detail.menu'));
      await act(async () => menuItem(open, 'detail.snippets').onPress());
      await press(byID(screen, 'snippet.r'));
      expect(phone.outbox(outboxKey).at(-1)).toMatchObject({
        text: 'Please review the diff',
        images: [],
        status: 'failed',
        error: 'Cannot send',
      });
      expect(phone.snippets.find((s) => s.id === 'r').uses).toBe(1);
      expect(phone.draft(draftKey)).toEqual(draft);
      expect(phone.get(quoteKey, undefined)).toEqual(quote);
      expect(phone.get(imageKey, [])).toEqual([photo.localId]);
    } finally {
      poll.resolve({...t, unchanged: true});
      if (screen) await act(async () => screen.unmount());
      phone.connections.delete(mac);
      await Promise.all(
        [draftKey, quoteKey, imageKey, outboxKey, key(mac, 'photo', photo.localId)].map((k) =>
          phone.set(k, undefined),
        ),
      );
    }
  });
});

describe('snippet sheet', () => {
  async function mountSheet(props = {}) {
    const onUse = props.onUse ?? jest.fn(async () => {});
    const onClose = props.onClose ?? jest.fn();
    let screen;
    await act(async () => {
      screen = create(
        <SnippetSheet
          context="terminal"
          enabled={props.enabled ?? true}
          onClose={onClose}
          onUse={onUse}
        />,
      );
    });
    return {screen, onUse, onClose};
  }

  test('empty state offers starter snippets', async () => {
    const {screen} = await mountSheet();
    try {
      await lang('zh');
      await act(async () => phone.changed());
      expect(visibleText(screen)).toContain('还没有片段');
      await press(byID(screen, 'snippet.starters'));
      expect(phone.snippets.map((s) => s.title)).toEqual([
        'git status',
        'git log',
        'npm test',
        'ls -la',
      ]);
      expect(Native.store).toHaveBeenCalledWith('snippets', expect.any(String), true);
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('the editor validates, saves, and edits snippets', async () => {
    await phone.saveSnippets([snippet('x', 'Deploy', 'npm run deploy')]);
    const {screen} = await mountSheet();
    try {
      await lang('zh');
      await press(byID(screen, 'snippet.add'));
      expect(
        screen.root.findAll((n) => n.props.testID === 'snippet.editor').length,
      ).toBeGreaterThan(0);
      await press(byID(screen, 'snippet.save'));
      expect(visibleText(screen)).toContain('请填写名称');
      await act(async () => input(screen, 'snippet.title').props.onChangeText(' deploy '));
      await act(async () => input(screen, 'snippet.text').props.onChangeText('x'));
      await press(byID(screen, 'snippet.save'));
      expect(visibleText(screen)).toContain('已有同名片段');
      await act(async () => input(screen, 'snippet.title').props.onChangeText('Tail logs'));
      await act(async () =>
        input(screen, 'snippet.text').props.onChangeText('tail -f log.txt\r\n'),
      );
      await press(byID(screen, 'tab.insert'));
      await press(byID(screen, 'snippet.save'));
      expect(phone.snippets.at(-1)).toEqual(
        expect.objectContaining({title: 'Tail logs', text: 'tail -f log.txt', mode: 'insert'}),
      );
      expect(screen.root.findAll((n) => n.props.testID === 'snippet.editor')).toHaveLength(0);

      const open = jest.spyOn(contextMenu, 'open');
      await act(async () =>
        rowTitled(screen, 'Deploy').props.long({nativeEvent: {pageX: 1, pageY: 1}}),
      );
      await act(async () =>
        menuItems(open)
          .find((i) => i.id === 'snippet.menu.edit')
          .onPress(),
      );
      expect(input(screen, 'snippet.title').props.value).toBe('Deploy');
      await act(async () =>
        input(screen, 'snippet.text').props.onChangeText('npm run deploy -- --prod'),
      );
      await press(byID(screen, 'snippet.save'));
      expect(phone.snippets[0]).toEqual(
        expect.objectContaining({id: 'x', text: 'npm run deploy -- --prod'}),
      );
    } finally {
      await act(async () => screen.unmount());
    }
  });
  const menuItems = (spy) => spy.mock.lastCall[0].items;

  test('long-press menu reorders and deletes with confirmation; moves are disabled at the ends', async () => {
    await phone.saveSnippets([snippet('a', 'A'), snippet('b', 'B'), snippet('c', 'C')]);
    const open = jest.spyOn(contextMenu, 'open');
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _message, buttons) =>
        buttons.find((b) => b.style === 'destructive').onPress(),
      );
    const {screen} = await mountSheet();
    try {
      await lang('zh');
      await act(async () => rowTitled(screen, 'A').props.long({}));
      expect(menuItems(open).find((i) => i.id === 'snippet.menu.up').disabled).toBe(true);
      await act(async () =>
        menuItems(open)
          .find((i) => i.id === 'snippet.menu.down')
          .onPress(),
      );
      expect(phone.snippets.map((s) => s.id)).toEqual(['b', 'a', 'c']);
      await act(async () => rowTitled(screen, 'C').props.long({}));
      expect(menuItems(open).find((i) => i.id === 'snippet.menu.down').disabled).toBe(true);
      await act(async () =>
        menuItems(open)
          .find((i) => i.id === 'snippet.menu.up')
          .onPress(),
      );
      expect(phone.snippets.map((s) => s.id)).toEqual(['b', 'c', 'a']);
      await act(async () => rowTitled(screen, 'B').props.long({}));
      await act(async () =>
        menuItems(open)
          .find((i) => i.id === 'snippet.menu.delete')
          .onPress(),
      );
      expect(alert).toHaveBeenCalledWith('删除片段', '确定删除“B”？', expect.any(Array));
      expect(phone.snippets.map((s) => s.id)).toEqual(['c', 'a']);
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('search filters rows and disables reordering while filtered', async () => {
    await phone.saveSnippets([
      snippet('a', 'git status', 'git status -sb'),
      snippet('b', 'tests', 'npm test'),
      snippet('c', 'push', 'git push'),
    ]);
    const open = jest.spyOn(contextMenu, 'open');
    const {screen} = await mountSheet();
    try {
      await lang('zh');
      await act(async () => input(screen, 'snippet.search').props.onChangeText('git'));
      expect(screen.root.findAllByType(Row).map((r) => r.props.title)).toEqual([
        'git status',
        'push',
      ]);
      await act(async () => rowTitled(screen, 'push').props.long({}));
      expect(menuItems(open).find((i) => i.id === 'snippet.menu.up').disabled).toBe(true);
      await act(async () => input(screen, 'snippet.search').props.onChangeText('nothing'));
      expect(visibleText(screen)).toContain('没有匹配的片段');
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('recently used section appears for longer lists', async () => {
    await phone.saveSnippets([
      ...Array.from({length: 6}, (_, i) => snippet('s' + i, 'cmd ' + i)),
      snippet('hot', 'hot', 'hot', 'run', {usedAt: 50}),
    ]);
    const {screen} = await mountSheet();
    try {
      await lang('zh');
      await act(async () => phone.changed());
      expect(visibleText(screen)).toContain('最近使用');
      expect(byID(screen, 'snippet.recent.hot')).toBeDefined();
      expect(byID(screen, 'snippet.hot')).toBeDefined();
    } finally {
      await act(async () => screen.unmount());
    }
  });

  test('a disabled sheet explains why and never calls onUse', async () => {
    await phone.saveSnippets([snippet('a', 'A')]);
    const {screen, onUse, onClose} = await mountSheet({enabled: false});
    try {
      await lang('en');
      await press(byID(screen, 'snippet.a'));
      expect(onUse).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(visibleText(screen)).toContain('Cannot send right now');
      expect(visibleText(screen)).not.toMatch(han);
    } finally {
      await act(async () => screen.unmount());
    }
  });
});

describe('workbench git actions', () => {
  const mac = 'dock-mac',
    session = 's',
    p = {
      id: 'p',
      name: 'p',
      window: 'w',
      tab: 't',
      mode: 'live',
      run: 'r',
      thread: 't',
      stamp: 'x',
      requests: [],
    };
  const target = targetOf(session, p);
  const baseStatus = {
    cwd: '/repo',
    isGit: true,
    branch: 'main',
    ahead: 1,
    behind: 2,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicts: [],
  };

  test('canStageAll only when something can be added', () => {
    expect(canStageAll(baseStatus)).toBe(false);
    expect(canStageAll({...baseStatus, unstaged: [{path: 'a', status: 'M'}]})).toBe(true);
    expect(canStageAll({...baseStatus, untracked: [{path: 'b', status: '?'}]})).toBe(true);
    expect(canStageAll({...baseStatus, conflicts: [{path: 'c', status: 'U'}]})).toBe(true);
    expect(canStageAll({...baseStatus, staged: [{path: 'd', status: 'A'}]})).toBe(false);
  });

  test('fetch and unstage all go through the replay-safe git action RPC', async () => {
    await phone.set(key(mac, 'catalog'), {
      sessions: [{id: session, name: 'S', blocks: [p]}],
      projects: [],
    });
    phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
    let status = {...baseStatus, staged: [{path: 'a.txt', status: 'M'}]};
    const dock = jest.spyOn(phone, 'dockRpc').mockImplementation(async (_mac, kind, args) => {
      if (kind === 'dockStatus') return status;
      if (kind === 'dockGitAction' && args.action === 'unstageAll')
        status = {...status, staged: [], unstaged: [{path: 'a.txt', status: 'M'}]};
      return {ok: true};
    });
    let screen;
    try {
      await lang('zh');
      await act(async () => {
        screen = create(
          <PaneDock mac={mac} target={target} close={jest.fn()} send={jest.fn()} writable />,
        );
      });
      await press(byID(screen, 'tab.Git'));
      expect(byID(screen, 'dock.stageAll').props.disabled).toBe(true);
      await press(byID(screen, 'dock.fetch'));
      expect(dock).toHaveBeenCalledWith(
        mac,
        'dockGitAction',
        expect.objectContaining({...target, action: 'fetch'}),
      );
      await press(byID(screen, 'dock.unstageAll'));
      expect(dock).toHaveBeenCalledWith(
        mac,
        'dockGitAction',
        expect.objectContaining({action: 'unstageAll'}),
      );
      expect(byID(screen, 'dock.unstageAll')).toBeUndefined();
      expect(byID(screen, 'dock.stageAll').props.disabled).toBe(false);
      await lang('en');
      await act(async () => phone.changed());
      expect(visibleText(screen)).toContain('Fetch');
    } finally {
      if (screen) await act(async () => screen.unmount());
      phone.connections.delete(mac);
    }
  });
});

describe('app lock', () => {
  const {AppLockScreen, changeAppLock, useAppLockLifecycle, authMessage, methodName} =
    jest.requireActual('../src/AppLock');
  let appStateListener;
  beforeEach(async () => {
    appStateListener = undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      appStateListener = listener;
      return {remove: jest.fn()};
    });
    await phone.setLockSetting({enabled: false, grace: 60});
    phone.sessionUnlocked = false;
    delete Native.authenticate;
    delete Native.biometry;
  });
  afterEach(async () => {
    await phone.setLockSetting({enabled: false, grace: 60});
    phone.sessionUnlocked = false;
    delete Native.authenticate;
    delete Native.biometry;
  });

  test('messages and method names are localized', async () => {
    await lang('en');
    expect(authMessage(undefined)).toBe('');
    expect(authMessage('cancel')).toBe('');
    expect(authMessage('lockout')).toMatch(/Too many attempts/);
    expect(authMessage('unavailable')).toMatch(/passcode/);
    expect(authMessage('failed')).toMatch(/failed/);
    expect(methodName('faceID')).toBe('Face ID');
    expect(methodName('passcode')).toBe('Passcode');
    await lang('zh');
    expect(methodName('none')).toBe('密码');
  });

  test('enabling requires device authentication and leaves the current session unlocked', async () => {
    Native.biometry = jest.fn(async () => 'faceID');
    Native.authenticate = jest.fn(async () => 'success');
    phone.initialized = true;
    await lang('zh');
    expect(await changeAppLock(true, 300)).toBe('');
    expect(Native.authenticate).toHaveBeenCalledWith('验证身份以开启应用锁');
    expect(phone.lockSetting).toEqual({enabled: true, grace: 300});
    expect(phone.locked).toBe(false);
    expect(Native.store).toHaveBeenCalledWith(
      'appLock',
      JSON.stringify({enabled: true, grace: 300}),
      true,
    );

    // Changing only the grace period of an active lock does not prompt again.
    expect(await changeAppLock(true, 0)).toBe('');
    expect(Native.authenticate).toHaveBeenCalledTimes(1);
    expect(phone.lockSetting.grace).toBe(0);

    // Disabling prompts; a cancel keeps the lock on and reports nothing.
    Native.authenticate.mockResolvedValueOnce('cancel');
    expect(await changeAppLock(false)).toBe('');
    expect(phone.lockSetting.enabled).toBe(true);
    Native.authenticate.mockResolvedValueOnce('success');
    expect(await changeAppLock(false)).toBe('');
    expect(phone.lockSetting.enabled).toBe(false);
  });

  test('enabling is refused on devices without owner authentication or old native shells', async () => {
    await lang('en');
    expect(await changeAppLock(true)).toMatch(/Set up Face ID/);
    Native.biometry = jest.fn(async () => 'none');
    Native.authenticate = jest.fn(async () => 'success');
    expect(await changeAppLock(true)).toMatch(/Set up Face ID/);
    expect(Native.authenticate).not.toHaveBeenCalled();
    Native.biometry = jest.fn(async () => {
      throw Error('boom');
    });
    expect(await changeAppLock(true)).toMatch(/Set up Face ID/);
    expect(phone.lockSetting.enabled).toBe(false);
  });

  test('the lock screen prompts once on appearance and unlocks on success', async () => {
    await phone.setLockSetting({enabled: true, grace: 60});
    phone.initialized = true;
    expect(phone.locked).toBe(true);
    Native.biometry = jest.fn(async () => 'touchID');
    Native.authenticate = jest.fn(async () => 'failed');
    let screen;
    try {
      await lang('zh');
      await act(async () => {
        screen = create(<AppLockScreen />);
      });
      expect(Native.authenticate).toHaveBeenCalledTimes(1);
      expect(Native.authenticate).toHaveBeenCalledWith('解锁 Pokerex 以访问你的 Mac 终端');
      expect(visibleText(screen)).toContain('使用 Touch ID 解锁');
      expect(visibleText(screen)).toContain('验证未通过');
      expect(phone.locked).toBe(true);
      Native.authenticate.mockResolvedValueOnce('lockout');
      await press(byID(screen, 'appLock.unlock'));
      expect(visibleText(screen)).toContain('尝试次数过多');
      Native.authenticate.mockResolvedValueOnce('success');
      await press(byID(screen, 'appLock.unlock'));
      expect(phone.locked).toBe(false);
    } finally {
      if (screen) await act(async () => screen.unmount());
    }
  });

  test('a device that lost its passcode is not stranded behind the lock', async () => {
    await phone.setLockSetting({enabled: true, grace: 60});
    phone.initialized = true;
    let screen;
    try {
      await act(async () => {
        screen = create(<AppLockScreen />);
      });
      expect(phone.locked).toBe(false);
    } finally {
      if (screen) await act(async () => screen.unmount());
    }
  });

  test('lifecycle shields when inactive and relocks only after the grace period in background', async () => {
    await phone.setLockSetting({enabled: true, grace: 60});
    phone.initialized = true;
    phone.sessionUnlocked = true;
    let now = 1_000_000;
    let shield;
    function Probe() {
      shield = useAppLockLifecycle(() => now);
      return null;
    }
    let screen;
    try {
      await act(async () => {
        screen = create(<Probe />);
      });
      expect(shield).toBe(false);
      await act(async () => appStateListener('inactive'));
      expect(shield).toBe(true);
      await act(async () => appStateListener('active'));
      expect(shield).toBe(false);
      expect(phone.locked).toBe(false);

      await act(async () => appStateListener('background'));
      now += 30_000;
      await act(async () => appStateListener('inactive'));
      await act(async () => appStateListener('background'));
      now += 29_000;
      await act(async () => appStateListener('active'));
      expect(phone.locked).toBe(false);

      await act(async () => appStateListener('background'));
      now += 30_000;
      await act(async () => appStateListener('inactive'));
      await act(async () => appStateListener('background'));
      now += 30_000;
      await act(async () => appStateListener('active'));
      expect(phone.locked).toBe(true);
    } finally {
      if (screen) await act(async () => screen.unmount());
    }
  });

  test('lifecycle does nothing while the lock is off', async () => {
    phone.initialized = true;
    let shield;
    function Probe() {
      shield = useAppLockLifecycle(() => 0);
      return null;
    }
    let screen;
    try {
      await act(async () => {
        screen = create(<Probe />);
      });
      await act(async () => appStateListener('background'));
      expect(shield).toBe(false);
      await act(async () => appStateListener('active'));
      expect(phone.locked).toBe(false);
    } finally {
      if (screen) await act(async () => screen.unmount());
    }
  });
});
