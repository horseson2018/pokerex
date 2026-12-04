import React from 'react';
import {Linking, Text, TextInput} from 'react-native';
import {act, create} from 'react-test-renderer';
import Native from '../specs/NativeFerry';
import {contextMenu} from '../src/ContextMenu';
import {DetailPage} from '../src/Detail';
import {syncLanguage} from '../src/i18n';
import {formatFileSize, insertPathMention, PaneDock} from '../src/PaneDock';
import {phone} from '../src/store';
import {key, targetOf} from '../src/types';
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
jest.mock('react-native-safe-area-context', () => {
  const {View} = require('react-native');
  return {SafeAreaProvider: View, SafeAreaView: View};
});

const han = /\p{Script=Han}/u;
const target = {session: 's1', block: 'b1', run: 'r1', thread: 't1', stamp: 'st1'};
const byID = (screen, id) =>
  screen.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
const press = async (node) =>
  act(async () => {
    await node.props.onPress();
  });
const visibleText = (screen) =>
  JSON.stringify(screen.toJSON(), (k, v) => (k === 'testID' ? undefined : v));

afterEach(() => {
  syncLanguage('system');
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('formatFileSize and insertPathMention handle units, whitespace, and duplicate mentions', () => {
  expect(formatFileSize(0)).toBe('0 B');
  expect(formatFileSize(-12)).toBe('0 B');
  expect(formatFileSize(512)).toBe('512 B');
  expect(formatFileSize(1536)).toBe('1.5 KB');
  expect(formatFileSize(1024)).toBe('1 KB');
  expect(formatFileSize(25 * 1024)).toBe('25 KB');
  expect(formatFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');

  expect(insertPathMention('', 'src/PaneDock.tsx')).toBe('@src/PaneDock.tsx ');
  expect(insertPathMention('', './src/PaneDock.tsx')).toBe('@src/PaneDock.tsx ');
  expect(insertPathMention('Check', 'src/PaneDock.tsx')).toBe('Check @src/PaneDock.tsx ');
  expect(insertPathMention('Check\n', 'src/PaneDock.tsx')).toBe('Check\n@src/PaneDock.tsx ');
  expect(insertPathMention('@src/PaneDock.tsx ', 'src/PaneDock.tsx')).toBe('@src/PaneDock.tsx ');
  expect(insertPathMention('', 'docs/my plan.md')).toBe('@"docs/my plan.md" ');
  expect(insertPathMention('keep', '.')).toBe('keep');
});

test('workbench files support hidden toggle, directory filtering, content copy, and @path mention', async () => {
  jest.useFakeTimers();
  const mac = 'dock-files';
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  const dockCalls = [];
  jest.spyOn(phone, 'dockRpc').mockImplementation(async (_mac, kind, args) => {
    dockCalls.push([kind, args]);
    if (kind === 'dockStatus') {
      return {
        cwd: '/repo',
        isGit: true,
        branch: 'main',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
        untracked: [],
        conflicts: [],
      };
    }
    if (kind === 'dockFiles') {
      if (args.relPath === 'src') {
        return {
          entries: [{name: 'App.tsx', path: 'src/App.tsx', kind: 'file', size: 2048}],
        };
      }
      const base = [
        {name: 'src', path: 'src', kind: 'dir', size: 0},
        {name: 'package-lock.json', path: 'package-lock.json', kind: 'file', size: 450560},
      ];
      return {
        entries: args.showHidden
          ? [...base, {name: '.eslintrc.cjs', path: '.eslintrc.cjs', kind: 'file', size: 120}]
          : base,
      };
    }
    if (kind === 'dockFileRead') {
      return {binary: false, truncated: false, content: 'export const answer = 42;\n'};
    }
    throw new Error('unexpected ' + kind);
  });

  const close = jest.fn();
  const mention = jest.fn();
  let screen;
  try {
    syncLanguage('zh');
    await act(async () => {
      screen = create(
        <PaneDock
          mac={mac}
          target={target}
          close={close}
          writable
          mention={mention}
          send={async () => true}
        />,
      );
    });

    await press(byID(screen, 'tab.文件'));
    expect(dockCalls.find(([k]) => k === 'dockFiles')[1]).toEqual({...target, relPath: ''});
    expect(screen.root.findAllByType(Row).map((r) => [r.props.title, r.props.sub])).toEqual([
      ['src', '目录'],
      ['package-lock.json', '440 KB'],
    ]);

    // Toggle hidden files
    await press(byID(screen, 'dock.hidden'));
    expect(dockCalls.filter(([k]) => k === 'dockFiles').at(-1)[1]).toEqual({
      ...target,
      relPath: '',
      showHidden: true,
    });
    expect(screen.root.findAllByType(Row).map((r) => r.props.title)).toContain('.eslintrc.cjs');

    // Filter files in directory
    const search = screen.root
      .findAllByType(TextInput)
      .find((n) => n.props.testID === 'dock.files.search');
    expect(search.props.placeholder).toBe('筛选当前目录文件');
    await act(async () => search.props.onChangeText('eslint'));
    expect(screen.root.findAllByType(Row).map((r) => r.props.title)).toEqual(['.eslintrc.cjs']);

    await act(async () => search.props.onChangeText('nonexistent'));
    expect(screen.root.findAllByType(Row)).toHaveLength(0);
    expect(visibleText(screen)).toContain('没有匹配的文件');

    // Clear filter and enter subdirectory (filter resets automatically)
    await act(async () => search.props.onChangeText('src'));
    await act(async () => {
      screen.root
        .findAllByType(Row)
        .find((r) => r.props.title === 'src')
        .props.action();
    });
    expect(
      screen.root.findAllByType(TextInput).find((n) => n.props.testID === 'dock.files.search').props
        .value,
    ).toBe('');
    expect(screen.root.findAllByType(Row).map((r) => [r.props.title, r.props.sub])).toEqual([
      ['App.tsx', '2 KB'],
    ]);

    // Open file, copy content with feedback, and mention @path
    await act(async () => {
      screen.root.findByType(Row).props.action();
    });
    expect(screen.root.findAllByProps({testID: 'dock.file.scroll'}).length).toBeGreaterThan(0);
    await press(byID(screen, 'dock.file.copy'));
    expect(Native.copy).toHaveBeenLastCalledWith('export const answer = 42;\n');
    expect(byID(screen, 'dock.file.copy').props.accessibilityLabel).toBe('已复制');
    await act(async () => jest.advanceTimersByTime(1400));
    expect(byID(screen, 'dock.file.copy').props.accessibilityLabel).toBe('复制内容');

    await press(byID(screen, 'dock.mention'));
    expect(mention).toHaveBeenCalledWith('src/App.tsx');
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
  }
});

test('workbench file filtering describes the listed scope when the host returns 300 entries', async () => {
  const mac = 'dock-files-limit';
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  const names = Array.from({length: 301}, (_, i) => 'file-' + (i + 1).toString().padStart(3, '0'));
  const dockRpc = jest.spyOn(phone, 'dockRpc').mockImplementation(async (_mac, kind) => {
    if (kind === 'dockStatus') return {isGit: false};
    if (kind === 'dockFiles') {
      return {
        entries: names.slice(0, 300).map((name) => ({name, path: name, kind: 'file', size: 0})),
      };
    }
    throw new Error('unexpected ' + kind);
  });

  let screen;
  try {
    syncLanguage('zh');
    await act(async () => {
      screen = create(
        <PaneDock mac={mac} target={target} close={jest.fn()} writable send={async () => true} />,
      );
    });
    await press(byID(screen, 'tab.文件'));
    const search = () =>
      screen.root.findAllByType(TextInput).find((n) => n.props.testID === 'dock.files.search');
    expect(search().props.placeholder).toBe('筛选已列出的条目');
    expect(visibleText(screen)).toContain('Host 最多返回 300 项，当前目录可能还有其他条目。');

    await act(async () => search().props.onChangeText(names[300]));
    expect(screen.root.findAllByType(Row)).toHaveLength(0);
    expect(visibleText(screen)).toContain('已列出的条目中没有匹配项');
    expect(visibleText(screen)).not.toContain('没有匹配的文件');

    await act(async () => syncLanguage('en'));
    expect(search().props.placeholder).toBe('Filter listed entries');
    expect(visibleText(screen)).toContain(
      'The host returns up to 300 entries. This directory may contain more.',
    );
    expect(visibleText(screen)).toContain('No matches in the listed entries');
    expect(visibleText(screen)).not.toContain('No matching files');

    await act(async () => search().props.onChangeText(' FILE-300 '));
    expect(screen.root.findAllByType(Row).map((r) => r.props.title)).toEqual(['file-300']);
    expect(visibleText(screen)).toContain('This directory may contain more.');
    expect(visibleText(screen)).not.toContain('No matches in the listed entries');
    expect(dockRpc.mock.calls.filter(([, kind]) => kind === 'dockFiles')).toEqual([
      [mac, 'dockFiles', {...target, relPath: ''}],
    ]);
  } finally {
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
  }
});

test('workbench diff copy and PR card localize cleanly in zh and en and open PR links', async () => {
  const mac = 'dock-pr';
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const lines = [
    {kind: 'meta', text: 'diff --git a/src/PaneDock.tsx b/src/PaneDock.tsx'},
    {kind: 'meta', text: '--- a/src/PaneDock.tsx'},
    {kind: 'meta', text: '+++ b/src/PaneDock.tsx'},
    {kind: 'hunk', text: '@@ -1 +1 @@'},
    {kind: 'del', text: '-export function PaneDock() {}'},
    {kind: 'meta', text: '\\ No newline at end of file'},
    {kind: 'add', text: '+export function PaneDock() { return null; }'},
  ];
  const truncatedLines = lines.slice(0, -2);
  let truncated = false;
  jest.spyOn(phone, 'dockRpc').mockImplementation(async (_mac, kind) => {
    if (kind === 'dockStatus') {
      return {
        cwd: '/repo',
        isGit: true,
        branch: 'feat/workbench',
        ahead: 1,
        behind: 0,
        staged: [],
        unstaged: [{path: 'src/PaneDock.tsx', status: 'M'}],
        untracked: [],
        conflicts: [],
      };
    }
    if (kind === 'dockDiff') {
      return {lines: truncated ? truncatedLines : lines, truncated};
    }
    if (kind === 'dockPrStatus') {
      return {
        available: true,
        number: 42,
        title: 'Upgrade workbench tools',
        url: 'https://github.com/horseson2018/pokerex/pull/42',
        headRefName: 'feat/workbench',
        baseRefName: 'main',
        state: 'OPEN',
        isDraft: false,
        checks: 'success',
      };
    }
    throw new Error('unexpected ' + kind);
  });

  const mention = jest.fn();
  const close = jest.fn();
  let screen;
  try {
    syncLanguage('zh');
    await act(async () => {
      screen = create(
        <PaneDock
          mac={mac}
          target={target}
          close={close}
          writable
          mention={mention}
          send={async () => true}
        />,
      );
    });

    // Open unstaged file diff, copy diff, and mention path
    await act(async () => {
      screen.root.findByType(Row).props.action();
    });
    expect(screen.root.findAllByProps({testID: 'dock.diff.scroll'}).length).toBeGreaterThan(0);
    await press(byID(screen, 'dock.diff.copy'));
    expect(Native.copy).toHaveBeenLastCalledWith(
      [...lines.map((line) => line.text), ''].join('\n'),
    );
    await press(byID(screen, 'dock.diff.mention'));
    expect(mention).toHaveBeenCalledWith('src/PaneDock.tsx');

    truncated = true;
    await press(
      screen.root.findAll(
        (n) =>
          n.props.accessibilityLabel === '返回改动列表' && typeof n.props.onPress === 'function',
      )[0],
    );
    await act(async () => screen.root.findByType(Row).props.action());
    expect(visibleText(screen)).toContain('差异已截断');
    await press(byID(screen, 'dock.diff.copy'));
    expect(Native.copy).toHaveBeenLastCalledWith(
      truncatedLines.map((line) => line.text).join('\n'),
    );

    // Switch to PR tab and verify both zh and en rendering + URL actions
    await press(byID(screen, 'tab.PR'));
    expect(visibleText(screen)).toContain('#42 Upgrade workbench tools');
    expect(visibleText(screen)).toContain('开启中 · CI 通过');

    await act(async () => syncLanguage('en'));
    const enView = visibleText(screen);
    expect(enView).toContain('#42 Upgrade workbench tools');
    expect(enView).toContain('Open · CI Passing');
    expect(enView).not.toMatch(han);

    await press(byID(screen, 'dock.pr.open'));
    expect(openURL).toHaveBeenCalledWith('https://github.com/horseson2018/pokerex/pull/42');
    await press(byID(screen, 'dock.pr.copy'));
    expect(Native.copy).toHaveBeenLastCalledWith('https://github.com/horseson2018/pokerex/pull/42');
  } finally {
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
  }
});

test('mentioning a workbench file from DetailPage inserts @path into draft and switches to chat', async () => {
  const mac = 'detail-mention',
    session = 's',
    pane = {
      id: 'p1',
      name: 'Pane',
      window: 'w',
      tab: 'Main',
      agent: 'Codex',
      mode: 'live',
      run: 'r',
      thread: 't',
      stamp: 'st',
      requests: [],
    },
    t = targetOf(session, pane);
  await phone.set(key(mac, 'catalog'), {
    sessions: [{id: session, name: 'Session', blocks: [pane]}],
    projects: [],
  });
  await phone.set(key(mac, 'view', session, pane.id), '终端');
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  jest.spyOn(phone, 'paneSync').mockImplementation(() => new Promise(() => {}));
  jest.spyOn(phone, 'slashCommands').mockResolvedValue({commands: []});
  jest.spyOn(phone, 'dockRpc').mockImplementation(async (_mac, kind) => {
    if (kind === 'dockStatus') {
      return {
        cwd: '/repo',
        isGit: true,
        branch: 'main',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [{path: 'src/Detail.tsx', status: 'M'}],
        untracked: [],
        conflicts: [],
      };
    }
    if (kind === 'dockDiff') return {lines: [{kind: 'add', text: '+line'}]};
    return {};
  });

  let screen;
  try {
    syncLanguage('zh');
    await act(async () => {
      screen = create(
        <DetailPage
          focused
          loc={{mac, session, block: pane.id}}
          nav={jest.fn()}
          header={(opts) => opts?.right}
        />,
      );
    });
    await act(async () =>
      byID(screen, 'detail.menu').props.onPress({nativeEvent: {pageX: 360, pageY: 80}}),
    );
    const workbench = contextMenu.current.items.find((item) => item.id === 'detail.workbench');
    expect(workbench).toBeDefined();
    await act(async () => {
      contextMenu.close();
      workbench.onPress();
    });
    await act(async () => {
      screen.root.findByType(Row).props.action();
    });
    await press(byID(screen, 'dock.diff.mention'));

    expect(phone.draft(phone.draftKey(mac, t)).text).toBe('@src/Detail.tsx ');
    expect(phone.get(key(mac, 'view', session, pane.id), '终端')).toBe('会话');
    expect(byID(screen, 'dock.diff.mention')).toBeUndefined();
  } finally {
    await act(async () => contextMenu.close());
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
  }
});
