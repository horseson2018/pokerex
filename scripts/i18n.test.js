import React from 'react';
import {act, create} from 'react-test-renderer';
import {NativeModules, Text} from 'react-native';
import {contextMenu} from '../src/ContextMenu';
import Native from '../specs/NativeFerry';
import {RequestCard} from '../src/Conversation';
import {DetailPage} from '../src/Detail';
import {dictionaries, resolveLocale, useI18n} from '../src/i18n';
import {MessageActions, useMessageMenu} from '../src/MessageMenu';
import {Diagnostics, Home, Panes, Sessions} from '../src/Pages';
import {relativeTime} from '../src/pulse';
import {phone} from '../src/store';
import {appendDiagnostic} from '../src/triage';
import {key} from '../src/types';
import {Button} from '../src/ui';

jest.mock('../specs/FerryGridNativeComponent', () => 'FerryGrid');
jest.mock('../specs/NativeFerry', () => ({
  load: jest.fn(),
  store: jest.fn(async () => true),
  transition: jest.fn(),
  uuid: () => 'test-id',
  copy: jest.fn(),
  markdown: jest.fn(async () => JSON.stringify([{kind: 'code', body: 'ls'}])),
}));

const han = /\p{Script=Han}/u;
const tokens = (text) => [...text.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).sort();
const now = new Date(2026, 11, 3, 14).getTime();

test('dictionaries have matching keys and interpolation variables and English strings have no Han characters', () => {
  expect(Object.keys(dictionaries.en).sort()).toEqual(Object.keys(dictionaries.zh).sort());
  for (const [key, text] of Object.entries(dictionaries.en)) {
    expect(tokens(text)).toEqual(tokens(dictionaries.zh[key]));
    if (key === 'chineseLanguage') expect(text).toBe('中文');
    else expect(text).not.toMatch(han);
  }
});

test('system resolution prioritizes AppleLanguages, AppleLocale and then Intl', () => {
  expect(
    resolveLocale('system', {AppleLanguages: ['zh-Hant', 'en'], AppleLocale: 'en_US'}, 'en'),
  ).toBe('zh');
  expect(resolveLocale('system', {AppleLanguages: ['fr-FR'], AppleLocale: 'zh_CN'}, 'zh')).toBe(
    'en',
  );
  expect(resolveLocale('system', {AppleLanguages: [], AppleLocale: 'zh_CN'}, 'en')).toBe('zh');
  expect(resolveLocale('system', undefined, 'zh-CN')).toBe('zh');
  expect(resolveLocale('system', undefined, 'de-DE')).toBe('en');
  expect(resolveLocale('en', {AppleLanguages: ['zh-Hans']})).toBe('en');
});

function ExampleMenu() {
  const menu = useMessageMenu('` ` `\nls\n` ` `'.replaceAll(' ', ''));
  return <Button label="Menu" onPress={menu} />;
}
function Clock() {
  const {locale} = useI18n();
  return <Button label={relativeTime(now - 180000, now, locale)} />;
}
const tab = (screen, id) =>
  screen.root.findAll(
    (node) => node.props?.testID === 'tab.' + id && typeof node.props.onPress === 'function',
  )[0];
const visible = (screen) =>
  JSON.stringify(screen.toJSON(), (key, value) => (key === 'testID' ? undefined : value));

test('terminal menus preserve source text and keep distinct choices bound to their keys', async () => {
  const request = {
    id: 'menu',
    title: '等待终端确认',
    summary: '运行中',
    frameID: 'menu-frame',
    options: [
      {label: '运行中', key: '1', primary: true},
      {label: 'Running', key: '2'},
    ],
  };
  const answer = jest.fn();
  let screen;
  try {
    await act(async () => {
      await phone.setLanguagePreference('en');
      screen = create(
        <RequestCard request={request} enabled answer={answer} terminal={jest.fn()} />,
      );
    });
    expect(visible(screen)).toContain('Terminal confirmation');
    expect(
      screen.root.findAllByType(Text).find((node) => node.props.selectable)?.props.children,
    ).toBe('运行中');
    const buttons = screen.root.findAllByType(Button);
    expect(buttons.map((button) => button.props.label)).toEqual(['运行中', 'Running']);
    await act(async () => buttons[0].props.onPress());
    await act(async () => buttons[1].props.onPress());
    expect(answer.mock.calls).toEqual([
      [{frameID: 'menu-frame', key: '1', text: undefined}],
      [{frameID: 'menu-frame', key: '2', text: undefined}],
    ]);
  } finally {
    if (screen) await act(async () => screen.unmount());
    await phone.setLanguagePreference('system');
  }
});

test('only synthesized terminal confirmation buttons localize when the language changes', async () => {
  const request = {
    id: 'confirm',
    title: '等待终端确认',
    summary: '继续运行？ (y/n)',
    frameID: 'confirmation-frame',
    options: [
      {label: 'Yes', key: 'y'},
      {label: 'No', key: 'n'},
    ],
  };
  const answer = jest.fn();
  const terminal = jest.fn();
  const card = (prompt) => (
    <RequestCard request={prompt} enabled answer={answer} terminal={terminal} />
  );
  let screen;
  const labels = () => screen.root.findAllByType(Button).map((button) => button.props.label);
  try {
    await act(async () => {
      await phone.setLanguagePreference('en');
      screen = create(card({...request, kind: 'yesNo'}));
    });
    expect(visible(screen)).toContain('Terminal confirmation');
    expect(visible(screen)).toContain(request.summary);
    expect(labels()).toEqual(['Yes', 'No']);
    await act(async () => phone.setLanguagePreference('zh'));
    expect(visible(screen)).toContain('等待终端确认');
    expect(visible(screen)).toContain(request.summary);
    expect(labels()).toEqual(['是', '否']);
    await act(async () => screen.root.findAllByType(Button)[1].props.onPress());
    expect(answer).toHaveBeenCalledWith({frameID: 'confirmation-frame', key: 'n', text: undefined});

    await act(async () => screen.update(card(request)));
    expect(labels()).toEqual(['Yes', 'No']);
  } finally {
    if (screen) await act(async () => screen.unmount());
    await phone.setLanguagePreference('system');
  }
});

test('loading the phone restores the persisted preference', async () => {
  Native.load.mockResolvedValue(JSON.stringify({'language.preference': JSON.stringify('en')}));
  await phone.initialize();
  expect(phone.languagePreference).toBe('en');
  expect(relativeTime(now - 60000, now)).toBe('1 minute ago');
  await phone.setLanguagePreference('system');
});

test('language selection updates mounted pages, diagnostics history, relative times and the message menu', async () => {
  const device = 'test-mac';
  const session = 's';
  const pane = {
    id: 'p',
    name: 'My Pane',
    window: 'w',
    tab: '',
    mode: 'live',
    agent: 'Codex',
    run: 'r',
    stamp: 's1',
    thread: 't',
    requests: [],
  };
  await phone.set('devices', [{id: device, name: 'Office Mac'}]);
  await phone.set(key(device, 'catalog'), {
    sessions: [{id: session, name: 'Project X', blocks: [pane]}],
    projects: [],
  });
  await phone.set(
    'diagnostics',
    appendDiagnostic(
      [{at: now, level: 'info', device: 'Mac 1', event: '已建立直连'}],
      1,
      'relay',
      now,
    ),
  );
  NativeModules.SettingsManager = {settings: {AppleLanguages: ['zh-Hans']}};
  const nav = jest.fn();
  const noop = () => {};
  const openMenu = jest.spyOn(contextMenu, 'open');
  let screen;
  try {
    await act(async () => {
      await phone.setLanguagePreference('zh');
      screen = create(
        <>
          <Home nav={nav} />
          <Sessions mac={device} nav={nav} />
          <Panes mac={device} session={session} nav={nav} header={(right) => right} />
          <DetailPage
            focused
            loc={{mac: device, session, block: pane.id}}
            nav={nav}
            header={() => null}
          />
          <Diagnostics initialMac={device} close={noop} />
          <MessageActions.Provider value={{macHost: '', quote: noop, terminal: noop}}>
            <ExampleMenu />
          </MessageActions.Provider>
          <Clock />
        </>,
      );
    });
    expect(visible(screen)).toContain('我的 Mac');
    await act(async () => tab(screen, 'en').props.onPress());
    expect(Native.store).toHaveBeenCalledWith('language.preference', '"en"', true);
    // The language selector intentionally displays the Chinese endonym in both languages.
    const english = visible(screen).replaceAll('中文', '');
    for (const text of [
      'My Macs',
      'Search sessions, tabs, or panes',
      '1 pane',
      'New Tab',
      'New Panel',
      'Conversation Draft',
      'Connection Diagnostics & Settings',
      'System',
      '3 minutes ago',
      'Direct connection established',
      'Relay connection established',
    ])
      expect(english).toContain(text);
    expect(english).not.toMatch(han);
    await act(async () =>
      screen.root
        .findAllByType(Button)
        .find((button) => button.props.label === 'Menu')
        .props.onPress(),
    );
    expect(openMenu.mock.lastCall[0].items.map((item) => item.label)).toEqual([
      'Copy Full Text',
      'Quote Reply',
      'Copy Code Block',
      'Switch to Terminal',
    ]);
    contextMenu.close();
    expect(relativeTime(now - 7200000, now)).toBe('2 hours ago');

    await act(async () => tab(screen, 'zh').props.onPress());
    expect(visible(screen)).toContain('3 分钟前');
    expect(phone.languagePreference).toBe('zh');
    await act(async () => tab(screen, 'system').props.onPress());
    expect(phone.languagePreference).toBe('system');
    expect(visible(screen)).toContain('跟随系统');
    expect(visible(screen)).toContain('连接日志');
  } finally {
    openMenu.mockRestore();
    if (screen) await act(async () => screen.unmount());
    delete NativeModules.SettingsManager;
    await phone.setLanguagePreference('system');
  }
});
