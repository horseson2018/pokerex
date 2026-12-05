import React from 'react';
import {act, create} from 'react-test-renderer';
import {Animated} from 'react-native';
import {contextMenu} from '../src/ContextMenu';
import {Sessions, Panes} from '../src/Pages';
import {Row, SymbolIcon} from '../src/ui';
import {AgentLogo, PaneIcon, PaneIconStack} from '../src/AgentLogo';
import {phone} from '../src/store';
import {key} from '../src/types';
import {t} from '../src/i18n';
import App from '../App';
import {NavStack} from '../src/NavStack';

jest.mock('../specs/NativeFerry', () => ({
  store: jest.fn(async () => true),
  haptic: jest.fn(),
  transition: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => {
  const {View} = require('react-native');
  return {
    SafeAreaProvider: View,
    SafeAreaView: View,
    useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
  };
});

const pane = (id, window, project = '') => ({
  id,
  window,
  name: id,
  tab: '同名标签',
  project,
  requests: [],
});

const sessions = [
  {
    id: 'a',
    name: 'A',
    blocks: [
      {
        ...pane('one', 'x', 'proj-z'),
        updatedAt: Date.now(),
        preview: 'Latest terminal output',
        agent: 'Codex',
      },
      {...pane('two', 'y', 'proj-a'), agent: 'Claude Code'},
      {...pane('three', 'x', 'proj-z'), agent: 'agy'},
    ],
  },
  {id: 'b', name: 'B', blocks: [pane('four', 'x', 'proj-m')]},
  {id: 'empty', name: 'Empty', blocks: []},
];

test('a detail opened inline has the expanded sessions screen immediately underneath', async () => {
  const mac = 'navigation';
  const initialize = jest.spyOn(phone, 'initialize').mockResolvedValue();
  const timing = Animated.timing;
  let finishSwipe;
  const animate = jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    if (config.duration !== 285) return timing(value, config);
    return {
      start: (done) => {
        finishSwipe = () => done({finished: true});
      },
      stop: jest.fn(),
    };
  });
  const wasInitialized = phone.initialized;
  phone.initialized = true;
  let screen;
  try {
    await phone.set('devices', [{id: mac, name: 'Mac'}]);
    await phone.set(key(mac, 'catalog'), {sessions, projects: []});
    await act(async () => {
      screen = create(<App />);
    });
    const stack = () => screen.root.findByType(NavStack).props.stack.map((e) => e.route.page);
    const press = (testID) =>
      act(async () => {
        const node = screen.root
          .findAllByProps({testID})
          .filter((n) => typeof n.props.onPress === 'function')
          .at(-1);
        node.props.onPress();
      });
    const title = () => screen.root.findAllByProps({testID: 'nav.title'}).at(-1).props.children;
    await press('mac.' + mac);
    expect(title()).toBe(t('sessions'));
    await press('session.tabs.a');
    await press('session.tab.a.x');
    await press('session.pane.a.three');
    expect(stack()).toEqual(['home', 'list', 'detail']);
    expect(title()).toBe('three');
    const titleIcon = () =>
      screen.root.findAllByType(PaneIcon).find(({props}) => props.size === 18);
    expect(titleIcon().findByType(AgentLogo).props.agent).toBe('agy');
    const updateIcon = (icon) =>
      act(async () => {
        const [session, ...rest] = sessions;
        const blocks = session.blocks.map((p) =>
          p.id === 'three' ? {...p, agent: undefined, icon} : p,
        );
        await phone.set(key(mac, 'catalog'), {
          sessions: [{...session, blocks}, ...rest],
          projects: [],
        });
      });
    await updateIcon('editor');
    expect(titleIcon().findByType(SymbolIcon).props.name).toBe('pencil');
    await updateIcon('terminal');
    expect(titleIcon().findByType(SymbolIcon).props.name).toBe('terminal');
    expect(screen.root.findAllByProps({testID: 'pane.switcher'})).toHaveLength(0);
    const top = () => screen.root.findByType(NavStack).props.stack.at(-1);
    const block = () => top().route.loc.block;
    async function swipe(from, to, vertical = 0) {
      const surface = screen.root
        .findAllByProps({testID: 'pane.content'})
        .find((node) => node.props.onTouchStart);
      await act(async () => {
        surface.props.onTouchStart({
          nativeEvent: {pageX: from, pageY: 380, timestamp: 100, touches: [{}]},
        });
        surface.props.onTouchEnd({
          nativeEvent: {pageX: to, pageY: 380 + vertical, timestamp: 280, touches: []},
        });
      });
    }
    await swipe(320, 74);
    expect(block()).toBe('three');
    await swipe(5, 220);
    expect(block()).toBe('three');
    await swipe(72, 190, 180);
    expect(block()).toBe('three');
    await swipe(72, 290);
    expect(block()).toBe('one');
    expect(top().slideFrom).toBe('left');
    const hasTitle = (name) =>
      screen.root
        .findAllByProps({testID: 'nav.title'})
        .some((node) => node.props.children === name);
    expect(hasTitle('three')).toBe(true);
    await act(async () => finishSwipe());
    expect(hasTitle('three')).toBe(false);
    await swipe(320, 74);
    expect(block()).toBe('three');
    expect(top().slideFrom).toBe('right');
    expect(stack()).toEqual(['home', 'list', 'detail']);
    await act(async () => finishSwipe());
    await press('nav.back');
    expect(stack()).toEqual(['home', 'list']);
    await press('session.tab.a.y');
    expect(stack()).toEqual(['home', 'list', 'detail']);
    await press('nav.back');
    await press('session.a');
    expect(stack()).toEqual(['home', 'list', 'panes']);
    expect(title()).toBe('A');
    const addTab = screen.root
      .findAllByProps({testID: 'panes.addTab'})
      .find((node) => typeof node.props.onPress === 'function');
    expect(addTab.props.accessibilityLabel).toBe(t('newWindow'));
    expect(addTab.props.disabled).toBe(true);
  } finally {
    await act(async () => {
      screen?.unmount();
    });
    phone.initialized = wasInitialized;
    initialize.mockRestore();
    animate.mockRestore();
  }
});

test('single panes open directly and multi-pane tabs disclose their panes in place', async () => {
  const nav = jest.fn();
  const catalogKey = key('mac', 'catalog');
  await phone.set(catalogKey, {sessions, projects: []});
  let screen;
  await act(async () => {
    screen = create(<Sessions mac="mac" nav={nav} />);
  });
  const button = (testID) =>
    screen.root.findAllByProps({testID}).find((item) => typeof item.props.onPress === 'function');
  const press = async (id) =>
    act(async () => {
      button(id).props.onPress();
    });
  const rows = () => screen.root.findAllByType(Row).map((row) => row.props.title);
  const row = (id) => screen.root.findAllByType(Row).find((item) => item.props.id === id);
  const tabIconPanes = () =>
    row('session.tab.a.x')
      .findByType(PaneIconStack)
      .findAllByType(PaneIcon)
      .map(({props}) => props.pane.id);
  try {
    expect(rows()).toEqual(['A', 'B', 'Empty']);
    const sessionRow = screen.root.findAllByType(Row).find((row) => row.props.id === 'session.a');
    expect(sessionRow.props.preview).toBeUndefined();
    expect(sessionRow.props.time).toBeTruthy();
    expect(sessionRow.props.icon).toBeUndefined();
    expect(sessionRow.props.sub).toContain('Antigravity');
    expect(button('session.tabs.empty')).toBeUndefined();
    expect(button('session.tabs.a').props.accessibilityState.expanded).toBe(false);
    expect(button('session.tab.a.x')).toBeUndefined();
    await press('session.tabs.a');
    expect(button('session.tab.a.x').props.accessibilityLabel).toBe('同名标签');
    expect(button('session.tab.a.x').props.accessibilityValue.text).toBe(
      t('paneCount', {count: 2}),
    );
    expect(tabIconPanes()).toEqual(['one', 'three']);
    expect(button('session.tab.a.y')).toBeDefined();
    expect(button('session.tab.b.x')).toBeUndefined();
    await press('session.tabs.b');
    await press('session.tabs.a');
    expect(button('session.tab.a.x')).toBeUndefined();
    expect(button('session.tab.b.x')).toBeDefined();
    expect(nav).not.toHaveBeenCalled();
    await press('session.tabs.a');
    await press('session.a');
    const all = nav.mock.lastCall[0];
    expect(all).toMatchObject({page: 'panes', session: 'a'});
    nav.mockClear();
    await press('session.tab.a.x');
    expect(nav).not.toHaveBeenCalled();
    expect(rows()).toEqual(['A', '同名标签', 'one', 'three', '同名标签', 'B', '同名标签', 'Empty']);
    const icon = (id) => row(id).props.icon;
    expect(icon('session.pane.a.three').props.agent).toBe('agy');
    expect(button('session.pane.a.three').props.accessibilityValue.text).toBe('Antigravity');
    expect(icon('session.tab.a.y').props.agent).toBe('claude');
    expect(icon('session.tab.b.x')).toBe('terminal');
    expect(button('session.tab.a.x').props.accessibilityState.expanded).toBe(true);
    await press('session.pane.a.three');
    expect(nav.mock.lastCall[0]).toMatchObject({
      page: 'detail',
      loc: {mac: 'mac', session: 'a', block: 'three'},
    });
    await press('session.tab.a.y');
    expect(nav.mock.lastCall[0]).toMatchObject({page: 'detail', loc: {session: 'a', block: 'two'}});
    await press('session.tab.b.x');
    expect(nav.mock.lastCall[0]).toMatchObject({
      page: 'detail',
      loc: {session: 'b', block: 'four'},
    });
    await act(async () => {
      screen.update(<Panes {...all} nav={nav} header={(right) => right} />);
    });
    expect(rows()).toEqual(['one', 'three', 'two']);
    expect(screen.root.findAllByType(Row).map((row) => row.props.icon.props.agent)).toEqual([
      'codex',
      'agy',
      'claude',
    ]);
    for (const paneRow of screen.root.findAllByType(Row)) {
      expect(paneRow.props.preview).toBeUndefined();
      expect(paneRow.props.time).toBeUndefined();
      expect(paneRow.props.sub).toBeUndefined();
    }
    await act(async () => {
      screen.update(<Sessions mac="mac" nav={nav} />);
    });
    expect(button('session.tabs.a').props.accessibilityState.expanded).toBe(true);
    expect(button('session.pane.a.three')).toBeDefined();
    await press('session.tab.a.x');
    expect(button('session.pane.a.three')).toBeUndefined();
    await act(async () => {
      await phone.set(catalogKey, {
        sessions: [
          {...sessions[0], blocks: [...sessions[0].blocks, pane('five', 'x'), pane('six', 'x')]},
        ],
        projects: [],
      });
    });
    expect(tabIconPanes()).toEqual(['one', 'three', 'five']);
    expect(button('session.tab.a.x').props.accessibilityValue.text).toBe(
      t('paneCount', {count: 4}),
    );
    await press('session.tab.a.x');
    expect(button('session.pane.a.six')).toBeDefined();
    const remaining = {...pane('three', 'x'), stamp: 'new-stamp', run: 'run', thread: 'thread'};
    await act(async () => {
      await phone.set(catalogKey, {
        sessions: [{...sessions[0], blocks: [remaining]}],
        projects: [],
      });
    });
    expect(button('session.pane.a.one')).toBeUndefined();
    expect(button('session.tab.a.x').props.accessibilityValue.text).toBe(t('onePane', {count: 1}));
    await press('session.tab.a.x');
    expect(nav.mock.lastCall[0]).toMatchObject({
      page: 'detail',
      loc: {session: 'a', block: 'three', stamp: 'new-stamp', run: 'run', thread: 'thread'},
    });
  } finally {
    await act(async () => {
      screen.unmount();
    });
  }
});

async function withPaneList(session, run) {
  const mac = 'pane-creation';
  const catalogKey = key(mac, 'catalog');
  const setBlocks = (blocks) =>
    phone.set(catalogKey, {sessions: [{...session, blocks}], projects: []});
  const nav = jest.fn();
  const rpc = jest.spyOn(phone, 'rpc');
  const refresh = jest.spyOn(phone, 'refresh').mockResolvedValue();
  await setBlocks(session.blocks);
  phone.connections.set(mac, {ready: true});
  let screen;
  try {
    await act(async () => {
      screen = create(<Panes mac={mac} session={session.id} nav={nav} header={(right) => right} />);
    });
    const control = (testID, event = 'onPress') =>
      screen.root
        .findAllByProps({testID})
        .filter((n) => typeof n.props[event] === 'function')
        .at(-1);
    const press = (testID) => act(async () => control(testID).props.onPress());
    const name = (value) =>
      act(async () => control('panes.create.name', 'onChangeText').props.onChangeText(value));
    await run({control, press, name, rpc, refresh, setBlocks, nav});
  } finally {
    await act(async () => screen?.unmount());
    phone.connections.delete(mac);
    rpc.mockRestore();
    refresh.mockRestore();
  }
}

test('the header adds a tab and opens its first pane while keeping all groups in the list', async () => {
  await withPaneList(sessions[1], async ({control, press, name, rpc, refresh, setBlocks, nav}) => {
    const created = {...pane('created', 'new-window'), tab: 'Work'};
    rpc.mockResolvedValue({window_id: created.window, block_ids: [created.id]});
    refresh.mockImplementation(() => setBlocks([...sessions[1].blocks, created]));
    expect(control('pane.chip.x')).toBeUndefined();
    expect(control('pane.chip.add')).toBeUndefined();
    expect(control('panes.addTab').props.accessibilityLabel).toBe(t('newWindow'));
    await press('panes.addTab');
    await name(' Work ');
    await press('panes.create.program.codex');
    await press('panes.create.submit');
    expect(rpc).toHaveBeenCalledWith('pane-creation', 'rexNewWindow', {
      session: 'b',
      block: 'four',
      label: 'Work',
      command: 'codex',
    });
    expect(refresh).toHaveBeenCalledWith('pane-creation');
    expect(control('panes.addPanel.new-window')).toBeDefined();
    expect(control('panes.addPanel.x')).toBeDefined();
    expect(nav).toHaveBeenCalledWith(
      {page: 'detail', loc: expect.objectContaining({session: 'b', block: created.id})},
      false,
    );
  });
});

test('panel creation keeps the form on failure and opens the resulting split after refresh', async () => {
  await withPaneList(sessions[0], async ({control, press, name, rpc, refresh, setBlocks, nav}) => {
    const created = {...pane('split', 'y'), stamp: 'new-stamp'};
    rpc
      .mockRejectedValueOnce(Error('Split failed'))
      .mockResolvedValueOnce({block_ids: [created.id]});
    refresh.mockImplementation(() => setBlocks([...sessions[0].blocks, created]));
    await press('panes.addPanel.y');
    await name('Review');
    await press('tab.below');
    await press('panes.create.program.claude');
    await press('panes.create.submit');
    expect(control('panes.create.name', 'onChangeText').props.value).toBe('Review');
    expect(refresh).not.toHaveBeenCalled();
    expect(nav).not.toHaveBeenCalled();
    await press('panes.create.submit');
    expect(rpc.mock.calls).toEqual(
      Array.from({length: 2}, () => [
        'pane-creation',
        'rexSplitPane',
        {
          session: 'a',
          block: 'two',
          direction: 'below',
          label: 'Review',
          command: 'claude',
        },
      ]),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(control('panes.create.submit')).toBeUndefined();
    expect(nav).toHaveBeenCalledWith(
      {
        page: 'detail',
        loc: expect.objectContaining({session: 'a', block: 'split', stamp: 'new-stamp'}),
      },
      false,
    );
  });
});

test.each([
  ['panes.addTab', 'rexNewWindow', {}],
  ['panes.addPanel.empty', 'rexSplitPane', {direction: 'right'}],
])('empty sessions can create a first pane through %s', async (button, kind, extra) => {
  await withPaneList(sessions[2], async ({press, rpc, refresh, nav}) => {
    rpc.mockResolvedValue({window_id: 'first-window', block_ids: ['first-pane']});
    await press(button);
    await press('panes.create.submit');
    expect(rpc).toHaveBeenCalledWith('pane-creation', kind, {
      session: 'empty',
      block: undefined,
      label: '',
      command: undefined,
      ...extra,
    });
    expect(refresh).toHaveBeenCalledWith('pane-creation');
    expect(nav).toHaveBeenCalledWith(
      {
        page: 'detail',
        loc: expect.objectContaining({session: 'empty', block: 'first-pane'}),
      },
      false,
    );
  });
});

test('list pages omit edit buttons and delete via long-press context menu confirmation', async () => {
  const mac = 'deletion';
  const catalogKey = key(mac, 'catalog');
  await phone.set(catalogKey, {sessions, projects: []});
  phone.connections.set(mac, {ready: true});
  const operation = jest.spyOn(phone, 'operation').mockResolvedValue({ok: true});
  const refresh = jest.spyOn(phone, 'refresh').mockResolvedValue();
  let deleteFromMenu = true;
  const openMenu = jest.spyOn(contextMenu, 'open').mockImplementation((req) => {
    if (deleteFromMenu) req.items.find((item) => item.destructive)?.onPress?.();
  });
  const nav = jest.fn();
  let screen;
  const control = (testID, event = 'onPress') =>
    screen.root
      .findAllByProps({testID})
      .filter((n) => typeof n.props[event] === 'function')
      .at(-1);
  const press = (testID) => act(async () => control(testID).props.onPress());
  const longPress = (testID) => act(async () => control(testID, 'onLongPress').props.onLongPress());
  try {
    await act(async () => {
      screen = create(<Sessions mac={mac} nav={nav} />);
    });
    expect(control('list.edit')).toBeUndefined();
    expect(control('session.delete.a')).toBeUndefined();
    await press('session.tabs.a');
    await press('session.tab.a.x');
    await longPress('session.pane.a.three');
    await longPress('session.tab.a.y');
    await longPress('session.b');
    expect(operation).toHaveBeenNthCalledWith(1, mac, 'rexClosePane', {
      session: 'a',
      block: 'three',
    });
    expect(operation).toHaveBeenNthCalledWith(2, mac, 'rexCloseWindow', {
      session: 'a',
      window: 'y',
    });
    expect(operation).toHaveBeenNthCalledWith(3, mac, 'rexCloseSession', {
      session: 'b',
    });

    await act(async () => {
      screen.update(<Panes mac={mac} session="a" nav={nav} header={(right) => right} />);
    });
    expect(control('panes.edit')).toBeUndefined();
    expect(control('panes.deleteSession')).toBeUndefined();
    expect(control('panes.addPanel.x')).toBeDefined();
    const paneRow = screen.root.findAllByType(Row).find((row) => row.props.title === 'two');
    await act(async () => {
      paneRow.props.long();
    });
    await longPress('panes.tab.x');
    expect(operation).toHaveBeenNthCalledWith(4, mac, 'rexClosePane', {
      session: 'a',
      block: 'two',
    });
    expect(operation).toHaveBeenNthCalledWith(5, mac, 'rexCloseWindow', {
      session: 'a',
      window: 'x',
    });
    expect(openMenu).toHaveBeenCalledTimes(10);
    expect(refresh).toHaveBeenCalledTimes(5);

    deleteFromMenu = false;
    async function renameFromMenu(title, currentName, newName) {
      const [menu] = openMenu.mock.lastCall;
      expect(menu.title).toBe(title);
      expect(menu.subtitle).toBeUndefined();
      expect(menu.items.map((item) => item.id)).toEqual(['rename', 'delete']);
      expect(menu.dismissBeforeAction).toBe(true);
      await act(async () => menu.items[0].onPress());
      const field = control('rename.name', 'onChangeText');
      expect(field.props.value).toBe(currentName);
      await act(async () => field.props.onChangeText(newName));
      await press('rename.save');
    }
    await longPress('panes.tab.x');
    await renameFromMenu('同名标签', '同名标签', ' Review tab ');
    expect(operation).toHaveBeenNthCalledWith(6, mac, 'rexRenameWindow', {
      session: 'a',
      window: 'x',
      name: 'Review tab',
    });
    await act(async () => paneRow.props.long());
    await renameFromMenu('two', 'two', ' Runner ');
    expect(operation).toHaveBeenNthCalledWith(7, mac, 'rexRenamePane', {
      session: 'a',
      block: 'two',
      name: 'Runner',
    });
  } finally {
    await act(async () => screen?.unmount());
    contextMenu.close();
    phone.connections.delete(mac);
    operation.mockRestore();
    refresh.mockRestore();
    openMenu.mockRestore();
  }
});
