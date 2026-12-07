import React from 'react';
import {act, create} from 'react-test-renderer';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Image,
  Modal,
  Text,
  TextInput,
  ScrollView,
} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {ContextMenuHost, contextMenu} from '../src/ContextMenu';
import Native from '../specs/NativeFerry';
import {DetailPage, NoticePage} from '../src/Detail';
import {Panes} from '../src/Pages';
import {Row} from '../src/ui';
import {phone} from '../src/store';
import {key, targetID, targetOf} from '../src/types';
import {Timeline} from '../src/Conversation';
import {LocalBubble, ThinkingIndicator} from '../src/SendFeedback';
import {syncLanguage, t} from '../src/i18n';
import {LaunchAnimation} from '../src/LaunchAnimation';

jest.mock('../specs/FerryGridNativeComponent', () => 'FerryGrid');
jest.mock('../specs/NativeFerry', () => ({
  store: jest.fn(async () => true),
  transition: jest.fn(),
  uuid: () => require('crypto').randomUUID(),
  copy: jest.fn(),
  markdown: jest.fn(async () =>
    JSON.stringify([{id: 1, kind: 'code', body: 'a'.repeat(240), language: 'sh', depth: 0}]),
  ),
}));
const pending = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return {promise, resolve, reject};
};
const pane = (id, window) => ({
  id,
  name: id,
  window,
  tab: '同名',
  agent: 'Codex',
  mode: 'live',
  run: 'r',
  thread: 't',
  stamp: id + 'stamp',
  requests: [],
  updatedAt: 10,
});
const button = (screen, label) =>
  screen.root.findAll(
    (n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  )[0];
const byID = (screen, id) =>
  screen.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
const press = async (node) =>
  act(async () => {
    node.props.onPress();
  });
const texts = (screen) => screen.root.findAllByType(Text).map((n) => n.props.children);
beforeEach(() => syncLanguage('zh'));

test.each([
  [true, false, 180],
  [false, true, 300],
])(
  'launch uses only its exit for reduced motion %s and restored detail %s',
  async (reduced, restoreDetail, duration) => {
    jest.useFakeTimers();
    const timing = jest
      .spyOn(Animated, 'timing')
      .mockReturnValue({start: jest.fn(), stop: jest.fn()});
    const spring = jest.spyOn(Animated, 'spring');
    let screen;
    try {
      await act(async () => {
        screen = create(
          <LaunchAnimation
            exit={new Animated.Value(0)}
            reduced={reduced}
            restoreDetail={restoreDetail}
            onFinish={jest.fn()}
          />,
        );
      });
      await act(async () => {
        screen.root.findAll((node) => node.props.testID === 'launch.skip')[0].props.onLayout();
        screen.root
          .findAllByType(Image)
          .find((node) => node.props.onLoadEnd)
          .props.onLoadEnd();
      });
      expect(timing).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(120));
      expect(timing).toHaveBeenCalledTimes(1);
      expect(timing).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({duration, useNativeDriver: true}),
      );
      expect(spring).not.toHaveBeenCalled();
    } finally {
      if (screen) await act(async () => screen.unmount());
      timing.mockRestore();
      spring.mockRestore();
      jest.useRealTimers();
    }
  },
);

test('a completion notification skips other Macs and opens its original pane once', async () => {
  const macs = ['notice-other', 'notice-owner'];
  const devices = jest.spyOn(phone, 'devices').mockReturnValue(macs.map((id) => ({id})));
  const rpc = jest
    .spyOn(phone, 'rpc')
    .mockImplementation(async (mac) =>
      mac === macs[0]
        ? {}
        : {disposition: 'completed', session: 's', block: 'b', run: 'r', thread: 't'},
    );
  for (const mac of macs) phone.connections.set(mac, {ready: true, lease: mac});
  const nav = jest.fn();
  let screen;
  try {
    await act(async () => {
      screen = create(<NoticePage mac="" event="completed-event" nav={nav} />);
    });
    expect(rpc.mock.calls).toEqual(
      macs.map((mac) => [mac, 'openEvent', {event: 'completed-event'}]),
    );
    expect(nav).toHaveBeenCalledTimes(1);
    expect(nav).toHaveBeenCalledWith(
      {page: 'detail', loc: {mac: macs[1], session: 's', block: 'b', run: 'r', thread: 't'}},
      true,
    );
  } finally {
    if (screen) await act(async () => screen.unmount());
    for (const mac of macs) phone.connections.delete(mac);
    rpc.mockRestore();
    devices.mockRestore();
  }
});

async function detailMenu(screen) {
  expect(byID(screen, 'chat.search')).toBeUndefined();
  expect(byID(screen, 'detail.addPane')).toBeUndefined();
  await act(async () =>
    byID(screen, 'detail.menu').props.onPress({nativeEvent: {pageX: 360, pageY: 80}}),
  );
  expect(contextMenu.current.anchor).toEqual({x: 360, y: 80, align: 'right'});
  return contextMenu.current.items;
}

async function selectMenuItem(screen, id) {
  await press(byID(screen, 'contextMenu.item.' + id));
  await act(async () =>
    screen.root
      .findAllByType(Modal)
      .find((modal) => modal.props.onDismiss)
      .props.onDismiss(),
  );
}

test('tapping outside a menu preserves the transparent modal presentation during dismissal', async () => {
  AccessibilityInfo.isReduceMotionEnabled.mockResolvedValueOnce(true);
  let screen;
  try {
    await act(async () => {
      screen = create(
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, right: 0, bottom: 34, left: 0},
          }}
        >
          <ContextMenuHost />
        </SafeAreaProvider>,
      );
    });
    await act(async () => contextMenu.open({items: [{id: 'rename', label: 'Rename'}]}));
    expect(screen.root.findByType(Modal).props).toMatchObject({visible: true, transparent: true});
    await press(byID(screen, 'contextMenu.backdrop'));
    expect(screen.root.findByType(Modal).props).toMatchObject({visible: false, transparent: true});
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
  }
});

test('open details, filter by window identity, replace within/across tabs and honor muted read markers', async () => {
  const mac = 'nav',
    session = 's',
    blocks = [pane('one', 'x'), pane('two', 'x'), pane('three', 'y')];
  await phone.set(key(mac, 'catalog'), {
    sessions: [{id: session, name: 'Session', blocks}],
    projects: [],
  });
  const nav = jest.fn();
  const detail = (block) => (
    <SafeAreaProvider
      initialMetrics={{
        frame: {x: 0, y: 0, width: 390, height: 844},
        insets: {top: 47, right: 0, bottom: 34, left: 0},
      }}
    >
      <DetailPage focused loc={{mac, session, block}} nav={nav} header={(opts) => opts?.right} />
      <ContextMenuHost />
    </SafeAreaProvider>
  );
  let screen;
  try {
    await act(async () => {
      screen = create(<Panes mac={mac} session={session} nav={nav} header={(right) => right} />);
    });
    expect(byID(screen, 'pane.chip.y')).toBeUndefined();
    expect(byID(screen, 'pane.chip.add')).toBeUndefined();
    expect(byID(screen, 'panes.addTab')).toBeDefined();
    expect(texts(screen)).not.toContain(
      `${t('tabCount', {count: 2})} · ${t('paneCount', {count: 3})}`,
    );
    expect(screen.root.findAllByType(Row).map((n) => n.props.title)).toEqual([
      'one',
      'two',
      'three',
    ]);
    await act(async () => {
      screen.update(detail('one'));
    });
    expect(byID(screen, 'chat.search')).toBeUndefined();
    expect(byID(screen, 'pane.chip.add')).toBeUndefined();
    expect(phone.unread(mac, session, blocks[0])).toBe(false);
    expect(phone.unread(mac, session, blocks[1])).toBe(true);
    await press(button(screen, 'two，未读'));
    expect(nav).toHaveBeenLastCalledWith(
      {page: 'detail', loc: expect.objectContaining({block: 'two'})},
      true,
    );
    expect(screen.root.findAllByProps({testID: 'pane.switcher'})).toHaveLength(0);
    expect((await detailMenu(screen)).map((item) => item.id)).toEqual([
      'chat.search',
      'detail.panes',
      'detail.workbench',
      'detail.addPane',
      'detail.snippets',
      'detail.zoom',
      'detail.focusMac',
    ]);
    expect(texts(screen)).toContain(`Codex · ${t('reconnectingPausedBadge')}`);
    await selectMenuItem(screen, 'detail.panes');
    const drawerRows = screen.root.findAllByType(Row);
    expect(drawerRows.map((n) => n.props.title)).toEqual(['one', 'two']);
    nav.mockClear();
    await act(async () => drawerRows[1].props.action());
    expect(nav).toHaveBeenLastCalledWith(
      {page: 'detail', loc: expect.objectContaining({block: 'two'})},
      true,
    );
    await act(async () => {
      screen.update(detail('three'));
    });
    expect(byID(screen, 'pane.chip.one')).toBeUndefined();
    expect(byID(screen, 'pane.chip.two')).toBeUndefined();
    expect(byID(screen, 'pane.chip.three')).toBeUndefined();
    expect(byID(screen, 'pane.chip.add')).toBeUndefined();
    expect(screen.root.findAllByProps({testID: 'pane.switcher'})).toHaveLength(0);
    expect((await detailMenu(screen)).map((item) => item.id)).toEqual([
      'chat.search',
      'detail.workbench',
      'detail.addPane',
      'detail.snippets',
      'detail.zoom',
      'detail.focusMac',
    ]);
    expect(byID(screen, 'contextMenu.item.detail.panes')).toBeUndefined();
    expect(byID(screen, 'contextMenu.item.detail.addPane').props.disabled).toBe(true);
    await selectMenuItem(screen, 'chat.search');
    expect(screen.root.findAllByProps({testID: 'chat.search.field'}).length).toBeGreaterThan(0);
    expect((await detailMenu(screen))[0].label).toBe('关闭搜索');
    await selectMenuItem(screen, 'chat.search');
    await act(async () => phone.set(key(mac, 'triage', session), {muted: true}));
    expect(phone.unread(mac, session, blocks[1])).toBe(false);

    const added = pane('four', 'y');
    const rpc = jest.spyOn(phone, 'rpc').mockResolvedValue({block_ids: [added.id]});
    const refresh = jest
      .spyOn(phone, 'refresh')
      .mockRejectedValueOnce(Error('刷新失败'))
      .mockImplementation(async () => {
        await phone.set(key(mac, 'catalog'), {
          sessions: [{id: session, name: 'Session', blocks: [...blocks, added]}],
          projects: [],
        });
      });
    jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
    jest.spyOn(phone, 'paneSync').mockImplementation(() => pending().promise);
    phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
    await act(async () => {
      screen.update(detail('three'));
    });
    expect(byID(screen, 'pane.chip.one')).toBeUndefined();
    expect(byID(screen, 'pane.chip.two')).toBeUndefined();
    await detailMenu(screen);
    expect(byID(screen, 'contextMenu.item.detail.addPane').props.disabled).toBe(false);
    await selectMenuItem(screen, 'detail.addPane');
    const name = screen.root
      .findAllByType(TextInput)
      .find((n) => n.props.testID === 'pane.split.name');
    await act(async () => name.props.onChangeText('  My pane  '));
    await press(byID(screen, 'tab.below'));
    await press(byID(screen, 'tab.claude'));
    await press(byID(screen, 'pane.split.submit'));
    expect(rpc).toHaveBeenCalledWith(mac, 'rexSplitPane', {
      session,
      block: 'three',
      direction: 'below',
      label: 'My pane',
      command: 'claude',
    });
    expect(texts(screen)).toContain('刷新失败');
    await press(byID(screen, 'pane.split.submit'));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(nav).toHaveBeenLastCalledWith(
      {page: 'detail', loc: expect.objectContaining({block: added.id, stamp: added.stamp})},
      true,
    );
    expect(byID(screen, 'pane.split.submit')).toBeUndefined();
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
    jest.restoreAllMocks();
  }
});

test('an unlinked terminal keeps its link action and exposes sync errors from the menu', async () => {
  const mac = 'unlinked-terminal';
  const session = 's';
  const p = {...pane('one', 'w'), manual: true, mode: 'terminal', agent: '', thread: ''};
  const problem = 'Failed to sync the terminal frame';
  await phone.set(key(mac, 'catalog'), {sessions: [{id: session, blocks: [p]}], projects: []});
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  jest.spyOn(phone, 'paneSync').mockRejectedValueOnce(Error(problem));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let screen;
  try {
    await act(async () => {
      screen = create(
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, right: 0, bottom: 34, left: 0},
          }}
        >
          <DetailPage
            focused
            loc={{mac, session, block: p.id}}
            nav={jest.fn()}
            header={(opts) => opts?.right}
          />
          <ContextMenuHost />
        </SafeAreaProvider>,
      );
    });
    const hint = screen.root.findAllByProps({testID: 'chat.unlinked'})[0];
    expect(hint.parent.findAllByProps({testID: 'agent.associate'}).length).toBeGreaterThan(0);
    expect((await detailMenu(screen)).map((item) => item.id)).toEqual([
      'detail.workbench',
      'detail.addPane',
      'detail.snippets',
      'detail.zoom',
      'detail.focusMac',
      'detail.status',
    ]);
    await selectMenuItem(screen, 'detail.status');
    expect(alert).toHaveBeenCalledWith(t('paneStatus'), problem, [{text: t('ok')}]);
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
    jest.restoreAllMocks();
  }
});

test('a disconnected terminal shows the reconnecting status only inside the more menu', async () => {
  syncLanguage('en');
  const mac = 'terminal-status',
    session = 's',
    p = pane('one', 'w');
  const status = `Codex · ${t('reconnectingPausedBadge')}`;
  await phone.set(key(mac, 'catalog'), {
    sessions: [{id: session, blocks: [p, pane('two', 'w')]}],
    projects: [],
  });
  await phone.set(key(mac, 'view', session, p.id), '终端');
  let screen;
  try {
    await act(async () => {
      screen = create(
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, right: 0, bottom: 34, left: 0},
          }}
        >
          <DetailPage
            focused
            loc={{mac, session, block: p.id}}
            nav={jest.fn()}
            header={(opts) => opts?.right}
          />
          <ContextMenuHost />
        </SafeAreaProvider>,
      );
    });
    expect(byID(screen, 'pane.chip.two')).toBeDefined();
    expect(texts(screen)).not.toContain(status);
    expect(screen.root.findAllByProps({testID: 'pane.switcher'})).toHaveLength(0);

    expect((await detailMenu(screen)).map((item) => item.id)).toContain('detail.panes');
    expect(texts(screen)).toContain(status);
    expect(byID(screen, 'contextMenu.item.detail.addPane').props.disabled).toBe(true);
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
  }
});

test('terminal auto mode claims the first layout and releases across view switches and unmount', async () => {
  jest.useFakeTimers();
  const mac = 'viewport',
    session = 's',
    p = pane('one', 'w'),
    loc = {mac, session, block: p.id},
    target = targetOf(session, p);
  await phone.set(key(mac, 'catalog'), {sessions: [{id: session, blocks: [p]}], projects: []});
  await phone.set(key(mac, 'widthMode', session, p.id), 'original');
  const connection = {ready: true, lease: 'l', handle: 'h', terminalViewport: true};
  phone.connections.set(mac, connection);
  jest.spyOn(phone, 'paneSync').mockImplementation(() => pending().promise);
  jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
  const rpc = jest.spyOn(phone, 'rpc').mockResolvedValue({});
  let screen;
  try {
    await act(async () => {
      screen = create(
        <DetailPage focused loc={loc} nav={jest.fn()} header={(opts) => opts?.right} />,
      );
    });
    expect((await detailMenu(screen)).map((item) => item.id)).toContain('chat.search');
    await act(async () => contextMenu.close());
    const grid = screen.root.findByType('FerryGrid');
    expect(grid.props.widthMode).toBe('auto');
    const layout = (rows) =>
      act(async () =>
        grid.props.onViewport({nativeEvent: {owner: grid.props.target, columns: 53, rows}}),
      );
    const expectViewport = (seq, size) =>
      expect(rpc).toHaveBeenLastCalledWith(
        mac,
        'terminalViewport',
        expect.objectContaining({...target, seq, size}),
        connection,
      );
    await layout(49);
    expect(rpc).not.toHaveBeenCalled();
    await press(byID(screen, 'tab.终端'));
    expect((await detailMenu(screen)).map((item) => item.id)).toEqual([
      'detail.workbench',
      'detail.addPane',
      'detail.snippets',
      'detail.zoom',
      'detail.focusMac',
    ]);
    await act(async () => contextMenu.close());
    expect(texts(screen)).toContain('自动 · 随屏');
    expectViewport(1, {columns: 53, rows: 49, take: true});

    await layout(28);
    await act(async () => jest.advanceTimersByTime(100));
    expectViewport(2, {columns: 53, rows: 28, take: false});
    await press(byID(screen, 'tab.会话'));
    expectViewport(3, null);
    await press(byID(screen, 'tab.终端'));
    expectViewport(4, {columns: 53, rows: 28, take: true});
    await act(async () => screen.unmount());
    screen = undefined;
    expectViewport(5, null);
    expect(rpc).toHaveBeenCalledTimes(5);
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

test('a busy pane only offers to queue a text draft it can accept', async () => {
  const mac = 'queue-draft';
  const session = 's';
  const p = {...pane('one', 'w'), active: 'turn'};
  const target = targetOf(session, p);
  const id = targetID(mac, target);
  const draftKey = phone.draftKey(mac, target);
  const imageKey = key(mac, 'draftPhotos', id);
  const quoteKey = key(mac, 'quote', id);
  const queueKey = key(mac, 'queue', id);
  await phone.set(key(mac, 'catalog'), {sessions: [{id: session, blocks: [p]}], projects: []});
  await phone.set(quoteKey, {text: 'Earlier\n\ncontext', author: 'assistant'});
  let screen;
  try {
    await act(async () => {
      screen = create(
        <DetailPage
          focused
          loc={{mac, session, block: p.id}}
          nav={jest.fn()}
          header={() => null}
        />,
      );
    });
    expect(byID(screen, 'chat.queue')).toBeUndefined();
    await act(async () => {
      phone.edit(draftKey, '  next message  ');
      await phone.set(key(mac, 'photo', 'attachment'), {
        localId: 'attachment',
        name: 'photo.png',
        mime: 'image/png',
        base64: 'YQ==',
        size: 1,
        width: 1,
        height: 1,
        status: 'ready',
      });
      await phone.set(imageKey, ['attachment']);
    });
    expect(byID(screen, 'chat.queue')).toBeUndefined();
    await act(async () => phone.set(imageKey, undefined));
    expect(byID(screen, 'chat.queue').props.disabled).toBe(false);
    await press(byID(screen, 'chat.queue'));
    expect(phone.get(queueKey, undefined)).toMatchObject({
      text: '> Earlier\n>\n> context\n\n  next message  ',
      automatic: true,
    });
    expect(phone.draft(draftKey).text).toBe('');
    expect(phone.get(quoteKey, undefined)).toBeUndefined();
    expect(screen.root.findAllByProps({testID: 'chat.quote.bar'})).toHaveLength(0);
    expect(byID(screen, 'chat.queue')).toBeUndefined();
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('a quoted reply stays outside the draft through send, restore, and the canonical echo', async () => {
  jest.useFakeTimers();
  const mac = 'send-quote',
    session = 's',
    p = pane('one', 'w'),
    target = targetOf(session, p);
  const context = '> older context\n\n  first line\r\n\r\nsecond line';
  const outgoing = '> first line\n>\n> second line\n\n  reply  ';
  const sync = {
    ...target,
    chat: {
      ...target,
      mode: 'live',
      requests: [],
      turns: [{id: 'previous', items: [{id: 'user', type: 'userMessage', text: context}]}],
    },
    screen: {...target, frameID: 'v'},
  };
  const connection = {ready: true, lease: 'l', handle: 'h'};
  const echo = pending();
  await phone.set(key(mac, 'catalog'), {sessions: [{id: session, blocks: [p]}], projects: []});
  phone.connections.set(mac, connection);
  jest
    .spyOn(phone, 'paneSync')
    .mockResolvedValueOnce(sync)
    .mockImplementation(() => echo.promise);
  jest.spyOn(phone, 'refresh').mockResolvedValue();
  jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
  const rpc = jest
    .spyOn(phone, 'rpc')
    .mockResolvedValueOnce({status: 'rejected', result: {message: '不可写'}})
    .mockResolvedValueOnce({status: 'completed', result: {}});
  const draft = () =>
    screen.root.findAllByType(TextInput).find((n) => n.props.testID === 'chat.draft');
  const bar = () => screen.root.findAllByProps({testID: 'chat.quote.bar'})[0];
  const edit = (value) => act(async () => draft().props.onChangeText(value));
  const quoteMessage = async () => {
    const bubble = screen.root.findAllByProps({testID: 'chat.bubble.user'})[0];
    const menu = bubble.findAll((n) => !!n.props.accessibilityActions && !!n.props.onLongPress)[0];
    await act(async () => menu.props.onLongPress());
    await selectMenuItem(screen, 'quote');
  };
  let screen;
  try {
    await act(async () => {
      screen = create(
        <SafeAreaProvider
          initialMetrics={{
            frame: {x: 0, y: 0, width: 390, height: 844},
            insets: {top: 47, right: 0, bottom: 34, left: 0},
          }}
        >
          <DetailPage
            focused
            loc={{mac, session, block: p.id}}
            nav={jest.fn()}
            header={() => null}
          />
          <ContextMenuHost />
        </SafeAreaProvider>,
      );
    });
    expect(byID(screen, 'chat.send').props.disabled).toBe(true);
    await quoteMessage();
    expect(draft().props.value).toBe('');
    expect(
      bar()
        .findAllByType(Text)
        .map((n) => n.props.children),
    ).toEqual(['引用', 'first line second line']);
    expect(byID(screen, 'chat.send').props.disabled).toBe(true);
    await edit('  reply  ');
    await press(byID(screen, 'chat.quote.clear'));
    expect(bar()).toBeUndefined();
    expect(draft().props.value).toBe('  reply  ');

    await quoteMessage();
    expect(draft().props.value).toBe('  reply  ');
    expect(phone.get(key(mac, 'quote', targetID(mac, target)), undefined)).toEqual({
      text: 'first line\n\nsecond line',
      author: 'user',
    });
    expect(byID(screen, 'chat.send').props.disabled).toBe(false);
    await press(byID(screen, 'chat.send'));
    expect(rpc).toHaveBeenCalledWith(
      mac,
      'send',
      expect.objectContaining({text: outgoing}),
      connection,
    );
    expect(bar()).toBeUndefined();
    expect(draft().props.value).toBe('');

    const local = screen.root.findByType(LocalBubble);
    expect(local.props.message).toMatchObject({status: 'failed', text: outgoing});
    expect(local.findAllByProps({testID: 'chat.bubble.quote'}).length).toBeGreaterThan(0);
    await edit('new draft');
    await press(button(screen, '放回输入框'));
    expect(
      bar()
        .findAllByType(Text)
        .map((n) => n.props.children),
    ).toContain('first line second line');
    expect(draft().props.value).toBe('new draft\n\n  reply  ');
    expect(screen.root.findAllByType(LocalBubble)).toHaveLength(0);

    await press(byID(screen, 'chat.send'));
    const message = screen.root.findByType(LocalBubble).props.message;
    expect(message).toMatchObject({
      status: 'sent',
      text: '> first line\n>\n> second line\n\nnew draft\n\n  reply  ',
    });
    await act(async () => {
      jest.advanceTimersByTime(41);
      echo.resolve({
        ...sync,
        chat: {
          ...sync.chat,
          turns: [
            ...sync.chat.turns,
            {id: 'reply', items: [{id: message.op, type: 'userMessage', text: message.text}]},
          ],
        },
      });
    });
    expect(phone.outbox(key(mac, 'outbox', targetID(mac, target)))).toEqual([]);
    expect(screen.root.findAllByType(LocalBubble)).toHaveLength(0);
    const quotes = screen.root.findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'chat.bubble.quote',
    );
    expect(quotes.map((quote) => quote.findByType(Text).props.children)).toEqual([
      'older context',
      'first line\n\nsecond line',
    ]);
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

test('submit moves text and photos before upload returns; retry/restoration retain edits; echo and blur retire feedback', async () => {
  jest.useFakeTimers();
  const mac = 'send',
    session = 's',
    p = pane('one', 'w'),
    t = targetOf(session, p);
  const loc = {mac, session, block: p.id},
    k = key(mac, 'outbox', targetID(mac, t));
  const sync = {
    ...t,
    chat: {...t, turns: [], requests: [], active: '', mode: 'live'},
    screen: {...t, frameID: 'v'},
  };
  await phone.set(key(mac, 'catalog'), {
    sessions: [{id: session, name: 'S', blocks: [p]}],
    projects: [],
  });
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  const reply = pending(),
    upload1 = pending(),
    upload2 = pending();
  jest
    .spyOn(phone, 'paneSync')
    .mockResolvedValueOnce(sync)
    .mockImplementation(() => reply.promise);
  jest.spyOn(phone, 'refresh').mockResolvedValue();
  jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
  jest
    .spyOn(phone, 'pickImages')
    .mockResolvedValue([
      {name: 'pic.jpg', mime: 'image/jpeg', base64: 'YQ==', width: 1, height: 1, size: 1},
    ]);
  jest
    .spyOn(phone, 'uploadImage')
    .mockImplementationOnce(() => upload1.promise)
    .mockRejectedValueOnce(Error('再次断开'))
    .mockImplementationOnce(() => upload2.promise);
  const rpc = jest.spyOn(phone, 'rpc').mockResolvedValue({status: 'completed', result: {}});
  const nav = jest.fn(),
    header = () => null;
  const detail = (focused = true) => (
    <DetailPage focused={focused} loc={loc} nav={nav} header={header} />
  );
  let screen;
  try {
    await act(async () => {
      screen = create(detail());
    });
    await press(byID(screen, 'chat.images'));
    await act(async () => phone.edit(phone.draftKey(mac, t), 'look'));
    await press(byID(screen, 'chat.send'));
    expect(phone.draft(phone.draftKey(mac, t)).text).toBe('');
    expect(screen.root.findByType(LocalBubble).props.message.text).toBe('look');
    expect(screen.root.findByType(LocalBubble).props.message.images).toHaveLength(1);
    expect(screen.root.findAllByType(ThinkingIndicator)).toHaveLength(1);
    await act(async () => {
      upload1.reject(Error('断开'));
    });
    expect(texts(screen).join('')).toContain('断开');
    await press(button(screen, '重试'));
    await act(async () => phone.edit(phone.draftKey(mac, t), 'new draft'));
    await press(button(screen, '放回输入框'));
    expect(phone.draft(phone.draftKey(mac, t)).text).toBe('new draft\n\nlook');
    expect(screen.root.findAllByType(LocalBubble)).toHaveLength(0);
    await press(byID(screen, 'chat.send'));
    await act(async () => {
      upload2.resolve({id: 'img'});
    });
    expect(rpc.mock.calls.filter(([, kind]) => kind === 'send')).toHaveLength(1);
    const op = phone.outbox(k)[0].op;
    const canonical = {
      ...sync,
      chat: {
        ...sync.chat,
        turns: [
          {
            id: 'r0',
            items: [{id: op, type: 'userMessage', text: '[图片] img.jpg\nnew draft\n\nlook'}],
          },
        ],
      },
    };
    await act(async () => {
      jest.advanceTimersByTime(41);
      reply.resolve(canonical);
    });
    expect(phone.outbox(k)).toEqual([]);
    expect(screen.root.findAllByType(LocalBubble)).toHaveLength(0);
    expect(screen.root.findByType(Timeline).props.turns[0].items).toHaveLength(1);
    expect(screen.root.findAllByType(ThinkingIndicator)).toHaveLength(1);
    await act(async () => screen.update(detail(false)));
    expect(screen.root.findAllByType(ThinkingIndicator)).toHaveLength(0);
  } finally {
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});
test('failed uploads report inline while explicit rejection preserves the failed bubble', async () => {
  const mac = 'receipts',
    session = 's',
    p = pane('one', 'w'),
    t = targetOf(session, p),
    k = key(mac, 'outbox', targetID(mac, t));
  await phone.set(key(mac, 'catalog'), {sessions: [{id: session, blocks: [p]}], projects: []});
  const connection = {ready: true, lease: 'l', handle: 'h'};
  phone.connections.set(mac, connection);
  const request = jest
    .spyOn(phone, 'rpc')
    .mockResolvedValueOnce({status: 'unknown', result: {message: '上传失败'}})
    .mockResolvedValueOnce({status: 'rejected', result: {message: '不可写'}});
  try {
    const alert = phone.alert;
    await expect(
      phone.uploadImage(
        mac,
        t,
        {name: 'photo.jpg', mime: 'image/jpeg', base64: 'YQ=='},
        connection,
        () => true,
        true,
      ),
    ).rejects.toThrow('上传失败');
    expect(phone.alert).toBe(alert);
    await phone.saveOutbox(k, [
      {
        id: 'a',
        op: 'a',
        text: '重复',
        dispatched: true,
        images: [],
        seen: [],
        uploaded: {},
        status: 'sending',
      },
    ]);
    await expect(
      phone.operation(mac, 'send', {text: '重复'}, {op: 'a', target: t, outbox: k, connection}),
    ).rejects.toThrow('不可写');
    expect(phone.outbox(k)[0]).toMatchObject({
      dispatched: false,
      status: 'failed',
      error: '不可写',
    });
    expect(phone.alert).toBe(alert);
  } finally {
    phone.connections.delete(mac);
    request.mockRestore();
  }
});
test('long press exposes real actions, code scrolls horizontally and copied feedback resets', async () => {
  jest.useFakeTimers();
  const {MessageActions} = require('../src/MessageMenu');
  const {IconButton} = require('../src/ui');
  const quote = jest.fn(),
    terminal = jest.fn();
  const openMenu = jest.spyOn(contextMenu, 'open');
  const source = '~~~sh\n' + 'a'.repeat(240) + '\n~~~';
  let screen;
  try {
    await act(async () => {
      screen = create(
        <MessageActions.Provider value={{macHost: '', quote, terminal}}>
          <Timeline
            mac="menu"
            storageKey="reading-test"
            focused
            canLoad={false}
            activity=""
            turns={[
              {
                id: 't',
                items: [
                  {id: 'm', type: 'agentMessage', text: source},
                  {id: 'h', type: '历史索引 · Agent', text: 'Codex 是这句正文的一部分'},
                ],
              },
            ]}
          />
        </MessageActions.Provider>,
      );
    });
    expect(texts(screen)).not.toContain('引用');
    expect(texts(screen)).not.toContain('Agent');
    expect(texts(screen)).not.toContain('Codex');
    expect(texts(screen)).toContain('Codex 是这句正文的一部分');
    const bubble = screen.root
      .findAllByType(Text)
      .find((n) => n.props.children === 'a'.repeat(240));
    await act(async () => bubble.props.onLongPress({nativeEvent: {pageX: 120, pageY: 220}}));
    const [{items, anchor}] = openMenu.mock.lastCall;
    expect(anchor).toEqual({x: 120, y: 220, align: 'left'});
    expect(items.map((item) => item.label)).toEqual([
      '复制全文',
      '引用回复',
      '复制代码块',
      '切换到终端',
    ]);
    items[0].onPress();
    expect(Native.copy).toHaveBeenLastCalledWith(source);
    items[1].onPress();
    expect(quote).toHaveBeenLastCalledWith(source, 'assistant');
    items[2].onPress();
    expect(Native.copy).toHaveBeenLastCalledWith('a'.repeat(240));
    items[3].onPress();
    expect(terminal).toHaveBeenCalledTimes(1);
    contextMenu.close();
    expect(screen.root.findAllByType(ScrollView).some((n) => n.props.horizontal)).toBe(true);
    await press(button(screen, '复制代码'));
    expect(screen.root.findAllByType(IconButton).some((n) => n.props.icon === 'checkmark')).toBe(
      true,
    );
    await act(async () => jest.advanceTimersByTime(1400));
    expect(button(screen, '复制代码')).toBeDefined();
    const timeline = screen.root.findByType(ScrollView);
    await act(async () => {
      timeline.props.onScrollBeginDrag();
      timeline.props.onScrollEndDrag({
        nativeEvent: {
          contentOffset: {y: 20},
          contentSize: {height: 1200},
          layoutMeasurement: {height: 500},
        },
      });
    });
    expect(byID(screen, 'chat.latest')).toBeDefined();
    await press(byID(screen, 'chat.latest'));
    expect(byID(screen, 'chat.latest')).toBeUndefined();
  } finally {
    if (screen) await act(async () => screen.unmount());
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});
