import React from 'react';
import {TextInput} from 'react-native';
import {act, create} from 'react-test-renderer';
import Native from '../specs/NativeFerry';
import {DetailPage} from '../src/Detail';
import {syncLanguage} from '../src/i18n';
import {
  clampFontScale,
  FONT_SCALES,
  MAX_LINE_HISTORY,
  navigateLineHistory,
  pushLineHistory,
  stepFontScale,
} from '../src/RexControls';
import {phone} from '../src/store';
import {key} from '../src/types';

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
  return {SafeAreaProvider: View, SafeAreaView: View};
});

const han = /\p{Script=Han}/u;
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
});

test('font scale clamping/stepping and line history navigation preserve drafts and bounds', () => {
  expect(clampFontScale(NaN)).toBe(1);
  expect(clampFontScale(0.1)).toBe(FONT_SCALES[0]);
  expect(clampFontScale(9)).toBe(FONT_SCALES[FONT_SCALES.length - 1]);
  expect(stepFontScale(1, 1)).toBe(1.15);
  expect(stepFontScale(1, -1)).toBe(0.85);
  expect(stepFontScale(FONT_SCALES[0], -1)).toBe(FONT_SCALES[0]);
  expect(stepFontScale(FONT_SCALES[FONT_SCALES.length - 1], 1)).toBe(
    FONT_SCALES[FONT_SCALES.length - 1],
  );

  let history = [];
  history = pushLineHistory(history, '   ');
  expect(history).toEqual([]);
  history = pushLineHistory(history, 'git status');
  history = pushLineHistory(history, 'git status');
  expect(history).toEqual(['git status']);
  for (let i = 1; i <= MAX_LINE_HISTORY + 5; i++) {
    history = pushLineHistory(history, `cmd-${i}`);
  }
  expect(history).toHaveLength(MAX_LINE_HISTORY);
  expect(history[0]).toBe('cmd-6');
  expect(history.at(-1)).toBe(`cmd-${MAX_LINE_HISTORY + 5}`);

  const sample = ['ls -la', 'npm test'];
  const step1 = navigateLineHistory(sample, 2, 'draft cmd', '', 'prev');
  expect(step1).toEqual({cursor: 1, text: 'npm test', savedDraft: 'draft cmd'});
  const step2 = navigateLineHistory(sample, step1.cursor, step1.text, step1.savedDraft, 'prev');
  expect(step2).toEqual({cursor: 0, text: 'ls -la', savedDraft: 'draft cmd'});
  expect(
    navigateLineHistory(sample, step2.cursor, step2.text, step2.savedDraft, 'prev'),
  ).toBeNull();
  const back1 = navigateLineHistory(sample, step2.cursor, step2.text, step2.savedDraft, 'next');
  expect(back1).toEqual({cursor: 1, text: 'npm test', savedDraft: 'draft cmd'});
  const back2 = navigateLineHistory(sample, back1.cursor, back1.text, back1.savedDraft, 'next');
  expect(back2).toEqual({cursor: 2, text: 'draft cmd', savedDraft: 'draft cmd'});
  expect(
    navigateLineHistory(sample, back2.cursor, back2.text, back2.savedDraft, 'next'),
  ).toBeNull();
});

test('DetailPage wires terminal font zoom to FerryGrid, sends ^C keycap, and recalls line history', async () => {
  const mac = 'tty-controls',
    session = 's1',
    pane = {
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
  await phone.set(key(mac, 'catalog'), {
    sessions: [{id: session, name: 'Work', blocks: [pane]}],
    projects: [],
  });
  const connection = {ready: true, lease: 'l1', handle: 'h1', seq: 0};
  phone.connections.set(mac, connection);

  let resolveNextPoll;
  jest
    .spyOn(phone, 'paneSync')
    .mockResolvedValueOnce({
      stamp: pane.stamp,
      run: '',
      thread: '',
      mode: 'terminal',
      screenHash: 'h1',
      screen: {stamp: pane.stamp, run: '', thread: '', columns: 80, rows: 24, frameID: 'f1'},
    })
    .mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveNextPoll = resolve;
        }),
    );
  const sendKey = jest.spyOn(phone, 'sendKey').mockResolvedValue({sent: true});

  let screen;
  try {
    syncLanguage('zh');
    await act(async () => {
      screen = create(
        <DetailPage
          focused
          loc={{mac, session, block: pane.id}}
          nav={jest.fn()}
          header={(toggle) => toggle ?? null}
        />,
      );
    });

    const grid = () => screen.root.findByType('FerryGrid');
    expect(grid().props.fontScale).toBe(1);
    expect(byID(screen, 'tty.fontReset').props.disabled).toBe(true);

    // Zoom in, verify FerryGrid prop & durable store persistence, then reset and zoom out
    await press(byID(screen, 'tty.fontIn'));
    expect(grid().props.fontScale).toBe(1.15);
    expect(Native.store).toHaveBeenCalledWith(key(mac, 'fontScale'), '1.15', true);
    expect(visibleText(screen)).toContain('115%');
    expect(byID(screen, 'tty.fontReset').props.disabled).toBe(false);

    await press(byID(screen, 'tty.fontReset'));
    expect(grid().props.fontScale).toBe(1);
    await press(byID(screen, 'tty.fontOut'));
    expect(grid().props.fontScale).toBe(0.85);
    expect(visibleText(screen)).toContain('85%');

    // One-tap ^C keycap in key mode
    await press(byID(screen, 'key.ctrl+c'));
    expect(sendKey).toHaveBeenLastCalledWith(
      mac,
      expect.objectContaining({session, block: pane.id}),
      connection,
      expect.objectContaining({key: 'ctrl+c'}),
      expect.any(Function),
    );

    // Switch to line mode, send two commands, and recall history while preserving draft
    await press(byID(screen, 'tab.整行'));
    const lineInput = () =>
      screen.root.findAllByType(TextInput).find((n) => n.props.testID === 'tty.line');
    expect(byID(screen, 'tty.historyPrev')).toBeUndefined();

    await act(async () => lineInput().props.onChangeText('git status'));
    await press(byID(screen, 'tty.submit'));
    await act(async () => lineInput().props.onChangeText('npm test'));
    await press(byID(screen, 'tty.submit'));

    expect(byID(screen, 'tty.historyPrev')).toBeDefined();
    await act(async () => lineInput().props.onChangeText('wip command'));

    await press(byID(screen, 'tty.historyPrev'));
    expect(lineInput().props.value).toBe('npm test');
    await press(byID(screen, 'tty.historyPrev'));
    expect(lineInput().props.value).toBe('git status');
    expect(byID(screen, 'tty.historyPrev').props.disabled).toBe(true);

    await press(byID(screen, 'tty.historyNext'));
    expect(lineInput().props.value).toBe('npm test');
    await press(byID(screen, 'tty.historyNext'));
    expect(lineInput().props.value).toBe('wip command');
    expect(byID(screen, 'tty.historyNext').props.disabled).toBe(true);

    // Verify clean English localization without Han characters
    await act(async () => syncLanguage('en'));
    expect(visibleText(screen)).not.toMatch(han);
  } finally {
    resolveNextPoll?.({
      stamp: pane.stamp,
      run: '',
      thread: '',
      unchanged: true,
    });
    if (screen) await act(async () => screen.unmount());
    phone.connections.delete(mac);
  }
});
