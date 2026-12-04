import React from 'react';
import {act, create} from 'react-test-renderer';
import {Animated, Image, Keyboard, Linking, ScrollView, StyleSheet, Text} from 'react-native';
import Native from '../specs/NativeFerry';
import {contextMenu} from '../src/ContextMenu';
import {ChatBubble, ChatReduceMotion} from '../src/ChatBubble';
import {replyIdentities, StreamReply, Timeline} from '../src/Conversation';
import {syncLanguage} from '../src/i18n';
import {useReduceMotion} from '../src/NavStack';
import {LocalBubble, ThinkingIndicator} from '../src/SendFeedback';
import {
  formatQuotedMessage,
  MAX_QUOTE_CONTEXT_CHARS,
  normalizeQuote,
  parseQuotedMessage,
  quotePreview,
} from '../src/quote';
import {phone} from '../src/store';
import {SymbolIcon} from '../src/ui';
import * as theme from '../src/theme';

jest.mock('../specs/NativeFerry', () => ({
  copy: jest.fn(),
  markdown: jest.fn(),
  store: jest.fn(async () => true),
}));
jest.mock('../src/NavStack', () => ({useReduceMotion: jest.fn()}));

const noop = () => {};
const user = (id) => ({id, type: 'userMessage', text: id});
const ai = (id, text = id) => ({id, type: 'agentMessage', text});
const turn = (id, ...items) => ({id, items});
const hostWithID = (screen, id) =>
  screen.root.findAll((node) => typeof node.type === 'string' && node.props?.testID === id);
const timeline = (props) => (
  <Timeline
    mac="bubble-tests"
    storageKey="bubble-tests"
    focused
    canLoad={false}
    activity=""
    older={noop}
    requests={null}
    {...props}
  />
);

beforeEach(() => {
  useReduceMotion.mockReturnValue(true);
  syncLanguage('zh');
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('quote formatting normalizes context, preserves reply whitespace and supports attached-only replies', () => {
  const context = ' \r\nfirst\r\n\r\n\r\nsecond\tline \r\n';
  expect(normalizeQuote(context)).toBe('first\n\nsecond\tline');
  expect(quotePreview(context)).toBe('first second line');
  expect(formatQuotedMessage(' \r\n', ' untouched ')).toBe(' untouched ');
  expect(formatQuotedMessage(context, '   ')).toBe('> first\n>\n> second\tline');
  expect(parseQuotedMessage(formatQuotedMessage(context, '  reply  '))).toEqual({
    quote: 'first\n\nsecond\tline',
    body: '  reply  ',
  });
});

test('quote context truncation fits the limit including the ellipsis and keeps valid Unicode', () => {
  const full = '界'.repeat(MAX_QUOTE_CONTEXT_CHARS);
  expect(parseQuotedMessage(formatQuotedMessage(full, 'reply')).quote).toBe(full);
  expect(parseQuotedMessage(formatQuotedMessage(full + ' trailing', 'reply')).quote).toBe(
    full.slice(0, -1) + '…',
  );
  const prefix = full.slice(0, -2);
  expect(parseQuotedMessage(formatQuotedMessage(prefix + '😀 tail', 'reply')).quote).toBe(
    prefix + '…',
  );
});

test('quote parsing requires a leading block separated from a non-empty reply', () => {
  expect(parseQuotedMessage('>first\r\n>\r\n> second\r\n\r\nreply')).toEqual({
    quote: 'first\n\nsecond',
    body: 'reply',
  });
  for (const body of [
    '> standalone',
    '> standalone\n\n  ',
    '> first\nnot quoted\n\nreply',
    'body\n\n> later',
  ])
    expect(parseQuotedMessage(body)).toEqual({body});
  expect(parseQuotedMessage('not quoted\r\nsecond line')).toEqual({
    body: 'not quoted\nsecond line',
  });
});

test.each([theme.lightPalette, theme.darkPalette])(
  'the quote and its reply keep the same layout when optimism hands off to the timeline ($dark)',
  async (palette) => {
    jest.spyOn(theme, 'useTheme').mockReturnValue({palette, dark: palette.dark});
    const text = '> Earlier token\n> Second line\n\nReply [图片] tail';
    const canonical = (query) => timeline({turns: [turn('quoted', {...user('u'), text})], query});
    const contents = (screen) =>
      hostWithID(screen, 'chat.bubble.user')[0]
        .findAllByType(Text)
        .map(({props}) => ({
          text: props.children,
          style: StyleSheet.flatten(props.style),
          lines: props.numberOfLines,
        }));
    let screen;
    try {
      await act(async () => {
        screen = create(
          <LocalBubble
            mac="bubble-tests"
            message={{id: 'local', text, images: [], status: 'sending'}}
            enabled
            retry={noop}
            restore={noop}
          />,
        );
      });
      const optimistic = contents(screen);
      expect(optimistic.map(({text: value}) => value)).toEqual([
        'Earlier token\nSecond line',
        'Reply ',
        ['[', '图片', ']'],
        ' tail',
      ]);
      expect(optimistic[0]).toMatchObject({lines: 3, style: {color: palette.chatUserInk}});
      const [preview] = hostWithID(screen, 'chat.bubble.quote');
      expect(StyleSheet.flatten(preview.props.style).backgroundColor).toBe(
        palette.dark ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)',
      );

      await act(async () => screen.update(canonical('')));
      expect(contents(screen)).toEqual(optimistic);
      expect(hostWithID(screen, 'chat.bubble.quote')).toHaveLength(1);

      await act(async () => screen.update(canonical('token')));
      const [quote] = hostWithID(screen, 'chat.bubble.quote');
      expect(quote.findAllByType(Text).some(({props}) => props.children === 'token')).toBe(true);
    } finally {
      if (screen) await act(async () => screen.unmount());
    }
  },
);

test('chat timestamps follow WeChat grouping (5 min / cross-day) and date formatting in zh and en', async () => {
  jest.useFakeTimers();
  // Friday, Dec 4, 2026 18:00
  jest.setSystemTime(new Date(2026, 11, 4, 18, 0));
  const lastYear = new Date(2025, 11, 2, 18, 15);
  const earlierThisYear = new Date(2026, 10, 20, 14, 30);
  const withinWeek = new Date(2026, 11, 2, 6, 5); // Wednesday (2 days ago)
  const yesterday = new Date(2026, 11, 3, 23, 58);
  const todayMidnight = new Date(2026, 11, 4, 0, 1); // 3 min later, but crossed day -> shown!
  const todayLater = new Date(2026, 11, 4, 9, 4);
  const todayWithin5Min = new Date(2026, 11, 4, 9, 7); // +3 min -> hidden!
  const todayAfter5Min = new Date(2026, 11, 4, 9, 10); // +6 min from 09:04 -> shown!
  const turns = [
    {...turn('last-year', ai('Last year')), endedAt: lastYear.getTime()},
    {...turn('this-year', ai('Earlier this year')), endedAt: earlierThisYear.getTime()},
    {...turn('weekday', ai('Within week')), endedAt: withinWeek.getTime()},
    {...turn('yesterday', ai('Yesterday')), endedAt: yesterday.getTime()},
    {...turn('midnight', ai('Cross day')), endedAt: todayMidnight.getTime()},
    {...turn('today-1', ai('First today')), status: 'completed', endedAt: todayLater.getTime()},
    {...turn('today-2', ai('Within 5m')), status: 'completed', endedAt: todayWithin5Min.getTime()},
    {...turn('today-3', ai('After 5m')), status: 'completed', endedAt: todayAfter5Min.getTime()},
    {
      ...turn('in-flight', user('Still running')),
      status: 'in_progress',
      endedAt: todayAfter5Min.getTime() + 600_000,
    },
    {...turn('invalid', user('Unknown time')), status: 'completed', endedAt: Infinity},
    {...turn('missing', user('No time')), status: 'completed'},
  ];
  let screen;
  const palette = theme.lightPalette;
  jest.spyOn(theme, 'useTheme').mockReturnValue({palette, dark: false});
  try {
    await act(async () => {
      syncLanguage('zh');
      screen = create(timeline({turns}));
    });
    const zhLabels = hostWithID(screen, 'chat.turn.endedAt');
    expect(zhLabels.map(({props}) => props.children)).toEqual([
      '2025年12月2日 18:15',
      '11月20日 14:30',
      '星期三 06:05',
      '昨天 23:58',
      '00:01',
      '09:04',
      '09:10',
    ]);
    for (const {props} of zhLabels)
      expect(StyleSheet.flatten(props.style)).toMatchObject({fontSize: 11.5, color: palette.muted});

    await act(async () => syncLanguage('en'));
    const enLabels = hostWithID(screen, 'chat.turn.endedAt');
    expect(enLabels.map(({props}) => props.children)).toEqual([
      'Dec 2, 2025 18:15',
      'Nov 20 14:30',
      'Wed 06:05',
      'Yesterday 23:58',
      '00:01',
      '09:04',
      '09:10',
    ]);
  } finally {
    if (screen) await act(async () => screen.unmount());
    syncLanguage('system');
  }
});

test('the active search hit outlines its turn', async () => {
  const palette = theme.lightPalette;
  jest.spyOn(theme, 'useTheme').mockReturnValue({palette, dark: false});
  let screen;
  try {
    await act(async () => {
      screen = create(
        timeline({
          turns: [turn('earlier', user('u', 'alpha')), turn('match', ai('m', 'beta token'))],
          focusTurn: 'match',
          query: 'token',
          activeAnchor: 'm',
        }),
      );
    });
    const hits = hostWithID(screen, 'chat.search.hit');
    expect(hits).toHaveLength(1);
    expect(StyleSheet.flatten(hits[0].props.style)).toMatchObject({
      borderLeftColor: palette.ink,
      borderLeftWidth: 2,
    });
    const underlined = screen.root.findAll(
      (node) =>
        node.type === 'Text' &&
        StyleSheet.flatten(node.props.style)?.textDecorationLine === 'underline',
    );
    expect(underlined.map((node) => node.props.children)).toEqual(['token']);
    expect(StyleSheet.flatten(underlined[0].props.style)).toMatchObject({
      backgroundColor: palette.ink,
      color: palette.canvas,
    });
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('tool failures keep collapsed and expanded controls neutral with secondary failure counts', async () => {
  const palette = theme.lightPalette;
  jest.spyOn(theme, 'useTheme').mockReturnValue({palette, dark: false});
  const command = (id, fields) => ({id, type: 'commandExecution', text: id, ...fields});
  const turns = [
    turn('single', command('solo', {status: 'failed'})),
    turn('group', command('first', {exitCode: 2}), command('second', {status: 'failed'})),
  ];
  let screen;
  try {
    await act(async () => {
      syncLanguage('en');
      screen = create(timeline({turns}));
    });
    const failureLabels = (label) =>
      screen.root.findAllByType(Text).filter((node) => node.props.children === label);
    const checkTone = () => {
      for (const label of [...failureLabels(' · 1 failed'), ...failureLabels(' · 2 failed')])
        expect(StyleSheet.flatten(label.props.style).color).toBe(palette.muted);
      for (const icon of screen.root.findAllByType(SymbolIcon))
        expect(icon.props.color).toBe(palette.muted);
    };
    expect(failureLabels(' · 1 failed')).toHaveLength(1);
    expect(failureLabels(' · 2 failed')).toHaveLength(1);
    checkTone();
    const group = screen.root.findAll(
      (node) =>
        node.props?.accessibilityLabel?.includes('2 failed') &&
        typeof node.props.onPress === 'function',
    )[0];
    await act(async () => group.props.onPress());
    expect(failureLabels(' · 1 failed')).toHaveLength(3);
    checkTone();
  } finally {
    if (screen) await act(async () => screen.unmount());
    syncLanguage('system');
  }
});

test('the five-by-five matrix stops its native loop and timer on all 40 remounts', async () => {
  jest.useFakeTimers();
  useReduceMotion.mockReturnValue(false);
  const loops = [];
  const timing = jest.spyOn(Animated, 'timing');
  const timers = jest.spyOn(global, 'setInterval');
  const clearTimer = jest.spyOn(global, 'clearInterval');
  jest.spyOn(Animated, 'loop').mockImplementation(() => {
    const loop = {start: jest.fn(), stop: jest.fn()};
    loops.push(loop);
    return loop;
  });
  for (let i = 0; i < 40; i++) {
    let screen;
    await act(async () => {
      screen = create(<ThinkingIndicator since={Date.now()} />);
    });
    const dots = hostWithID(screen, 'chat.thinking.dot').map((node) =>
      StyleSheet.flatten(node.props.style),
    );
    expect(dots).toHaveLength(25);
    expect(new Set(dots.map(({left}) => left)).size).toBe(5);
    expect(new Set(dots.map(({top}) => top)).size).toBe(5);
    expect(dots.every(({backgroundColor}) => backgroundColor === theme.lightPalette.ink)).toBe(
      true,
    );
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hostWithID(screen, 'chat.thinking')).toHaveLength(1);
    expect(
      screen.root.findAllByType(Text).some((node) => node.props.children.endsWith('0:01')),
    ).toBe(true);
    await act(async () => screen.unmount());
    expect(clearTimer).toHaveBeenCalledWith(timers.mock.results[i].value);
  }
  expect(timers).toHaveBeenCalledTimes(40);
  expect(loops).toHaveLength(40);
  expect(
    loops.every(({start, stop}) => start.mock.calls.length === 1 && stop.mock.calls.length === 1),
  ).toBe(true);
  expect(timing).toHaveBeenCalledTimes(40);
  for (const [, config] of timing.mock.calls) {
    expect(config).toMatchObject({useNativeDriver: true, isInteraction: false});
  }
});

test('Reduce Motion keeps the standing wave visible without starting a loop', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  let screen;
  try {
    await act(async () => {
      screen = create(<ThinkingIndicator />);
    });
    const dots = hostWithID(screen, 'chat.thinking.dot').map((node) =>
      StyleSheet.flatten(node.props.style),
    );
    expect(dots).toHaveLength(25);
    expect(new Set(dots.map(({opacity}) => opacity)).size).toBeGreaterThan(2);
    expect(loop).not.toHaveBeenCalled();
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('dark and light bubbles use side-specific surfaces and group across adjacent turns', async () => {
  const palette = jest
    .spyOn(theme, 'useTheme')
    .mockReturnValue({palette: theme.lightPalette, dark: false});
  const pending = {
    messages: [{id: 'sending', text: 'sending', status: 'sending', images: []}],
    render: (message, position) => (
      <LocalBubble
        mac="bubble-tests"
        message={message}
        position={position}
        enabled
        retry={noop}
        restore={noop}
      />
    ),
  };
  const render = () =>
    timeline({
      turns: [
        turn('a', user('single'), ai('reply'), user('first'), user('middle')),
        turn(
          'b',
          user('last'),
          {id: 'tool', type: 'commandExecution', text: 'echo ok'},
          user('withPending'),
        ),
      ],
      pending,
    });
  let screen;
  try {
    await act(async () => {
      screen = create(render());
    });
    const userStyles = () =>
      hostWithID(screen, 'chat.bubble.user').map((node) => StyleSheet.flatten(node.props.style));
    const assistant = () =>
      StyleSheet.flatten(hostWithID(screen, 'chat.bubble.assistant')[0].props.style);
    expect(
      screen.root
        .findAllByType(ChatBubble)
        .filter(({props}) => props.side === 'user')
        .map(({props}) => props.position),
    ).toEqual(['single', 'first', 'middle', 'last', 'first', 'last']);
    expect(
      userStyles().map(({borderTopRightRadius, borderBottomRightRadius}) => [
        borderTopRightRadius,
        borderBottomRightRadius,
      ]),
    ).toEqual([
      [undefined, 7],
      [undefined, 7],
      [7, 7],
      [7, undefined],
      [undefined, 7],
      [7, undefined],
    ]);
    for (const style of userStyles()) {
      expect(style).toMatchObject({
        alignSelf: 'flex-end',
        maxWidth: '84%',
        backgroundColor: '#17181B',
        borderRadius: 20,
      });
    }
    expect(assistant()).toMatchObject({
      alignSelf: 'flex-start',
      maxWidth: '92%',
      backgroundColor: '#FFFFFF',
      borderBottomLeftRadius: 7,
    });
    const tool = screen.root
      .findAllByType(Text)
      .find((node) => node.props.children === '命令 · echo ok');
    expect(tool).toBeDefined();
    for (let node = tool; node; node = node.parent)
      expect(node.props?.testID).not.toBe('chat.bubble.assistant');

    palette.mockReturnValue({palette: theme.darkPalette, dark: true});
    await act(async () => screen.unmount());
    await act(async () => {
      screen = create(render());
    });
    expect(userStyles().every(({backgroundColor}) => backgroundColor === '#28282C')).toBe(true);
    expect(assistant().backgroundColor).toBe('#1A1A1D');
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('reply presses release for a code swipe and leave code long press and markdown links operational', async () => {
  useReduceMotion.mockReturnValue(false);
  const code = 'x'.repeat(220);
  const url = 'https://example.com/docs';
  Native.markdown.mockResolvedValue(
    JSON.stringify([
      {id: 1, kind: 'p', depth: 0, runs: [{text: 'Open docs', link: url}]},
      {id: 2, kind: 'code', depth: 0, language: 'sh', body: code},
    ]),
  );
  const openMenu = jest.spyOn(contextMenu, 'open');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
  const haptic = jest.spyOn(theme, 'haptic').mockImplementation(noop);
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({start: noop}));
  let screen;
  try {
    await act(async () => {
      screen = create(
        timeline({
          turns: [
            turn(
              't',
              ai('reply', '[Open docs](https://example.com/docs)\n~~~sh\n' + code + '\n~~~'),
            ),
          ],
        }),
      );
    });
    const bubble = hostWithID(screen, 'chat.bubble.assistant')[0];
    const viewport = screen.root.findAll(
      (node) => node.props?.testID === 'chat.code.scroll' && node.props.horizontal,
    )[0];
    expect(viewport.props.directionalLockEnabled).toBe(true);
    for (let node = viewport.parent; node; node = node.parent) {
      expect(node.props?.onLongPress).toBeUndefined();
      expect(node.props?.onStartShouldSetResponder).toBeUndefined();
    }
    await act(async () => {
      bubble.props.onTouchStart({nativeEvent: {pageX: 140, pageY: 160}});
      bubble.props.onTouchMove({nativeEvent: {pageX: 100, pageY: 160}});
    });
    expect(timing.mock.calls.map(([, config]) => config.toValue)).toEqual([0.97, 1]);
    expect(timing.mock.calls.every(([, config]) => config.useNativeDriver)).toBe(true);
    await act(async () =>
      screen.root
        .findAllByType(Text)
        .find((node) => node.props.children === 'Open docs')
        .props.onPress(),
    );
    expect(open).toHaveBeenCalledWith(url);
    await act(async () =>
      screen.root
        .findAllByType(Text)
        .find((node) => node.props.children === code)
        .props.onLongPress(),
    );
    expect(haptic).toHaveBeenCalledWith('medium');
    expect(openMenu.mock.lastCall[0].items.map((item) => item.label)).toContain('复制代码块');
    contextMenu.close();
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('history and pagination stay still while new replies and stream identities enter once', async () => {
  useReduceMotion.mockReturnValue(false);
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({start: noop}));
  const history = turn('history', ai('last'));
  const older = turn('older', ai('before'));
  const next = {turn: 'live', id: 'new'};
  const empty = turn('live', ai('new', ''));
  const live = turn('live', ai('new'));
  const render = (turns, enteringReply, preview) =>
    timeline({
      turns,
      enteringReply,
      children: preview,
    });
  let screen;
  try {
    await act(async () => {
      screen = create(render([history]));
    });
    await act(async () => screen.update(render([older, history])));
    expect(replyIdentities({turns: [empty]})).toEqual([]);
    await act(async () => screen.update(render([older, history, empty])));
    expect(hostWithID(screen, 'chat.bubble.assistant')).toHaveLength(2);
    expect(timing).not.toHaveBeenCalled();
    await act(async () => screen.update(render([older, history, live], next)));
    expect(timing.mock.calls.map(([, config]) => config.duration)).toEqual([240]);
    await act(async () => screen.update(render([older, history, live])));
    await act(async () =>
      screen.update(
        render([older, history, live], undefined, <StreamReply key="stream" text="first" enter />),
      ),
    );
    await act(async () =>
      screen.update(
        render(
          [older, history, live],
          undefined,
          <StreamReply key="stream" text="first delta" enter={false} />,
        ),
      ),
    );
    expect(timing.mock.calls.map(([, config]) => config.duration)).toEqual([240, 240]);
  } finally {
    if (screen) await act(async () => screen.unmount());
  }
});

test('an optimistic message rises once and stops its native motion on unmount', async () => {
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({start: noop}));
  const stop = jest.spyOn(Animated.Value.prototype, 'stopAnimation');
  const render = (status) => (
    <ChatReduceMotion.Provider value={false}>
      <LocalBubble
        mac="bubble-tests"
        message={{id: 'local', text: 'message', images: [], status}}
        enabled
        retry={noop}
        restore={noop}
      />
    </ChatReduceMotion.Provider>
  );
  let screen;
  await act(async () => {
    screen = create(render('sending'));
  });
  await act(async () => screen.update(render('sent')));
  expect(timing).toHaveBeenCalledTimes(1);
  expect(timing.mock.calls[0][1]).toMatchObject({duration: 300, useNativeDriver: true});
  await act(async () => screen.unmount());
  expect(stop.mock.contexts).toContain(timing.mock.calls[0][0]);
});

test('LocalBubble with images renders thumbnails without image count captions in zh and en', async () => {
  const photos = {
    p1: {localId: 'p1', name: 'one.png', mime: 'image/png', base64: 'AAA'},
    p2: {localId: 'p2', name: 'two.jpg', mime: 'image/jpeg', base64: 'BBB'},
  };
  jest.spyOn(phone, 'photo').mockImplementation((_mac, id) => photos[id]);
  const render = (message) => (
    <LocalBubble
      mac="bubble-tests"
      message={{id: 'img-msg', status: 'sending', ...message}}
      enabled
      retry={noop}
      restore={noop}
    />
  );
  const bubbleTexts = (screen) =>
    hostWithID(screen, 'chat.bubble.user')[0]
      .findAllByType(Text)
      .map((node) =>
        Array.isArray(node.props.children)
          ? node.props.children.join('')
          : String(node.props.children),
      );
  let screen;
  try {
    for (const [lang, forbidden, fallback] of [
      ['zh', ['1 张图片', '2 张图片'], '[图片]'],
      ['en', ['1 image', '2 images'], '[Image]'],
    ]) {
      await act(async () => {
        syncLanguage(lang);
        screen = create(render({text: '', images: ['p1']}));
      });
      expect(hostWithID(screen, 'chat.bubble.user')).toHaveLength(0);
      const singleImages = screen.root.findAllByType(Image);
      expect(singleImages).toHaveLength(1);
      expect(singleImages[0].props.accessibilityLabel).toBe('one.png');
      expect(singleImages[0].props.source).toEqual({uri: 'data:image/png;base64,AAA'});
      const singleAllTexts = screen.root
        .findAllByType(Text)
        .map((node) =>
          Array.isArray(node.props.children)
            ? node.props.children.join('')
            : String(node.props.children),
        );
      for (const label of forbidden) expect(singleAllTexts).not.toContain(label);

      await act(async () => screen.update(render({text: 'check these', images: ['p1', 'p2']})));
      expect(hostWithID(screen, 'chat.bubble.user')[0].findAllByType(Image)).toHaveLength(0);
      const multiImages = screen.root.findAllByType(Image);
      expect(multiImages).toHaveLength(2);
      expect(multiImages.map((img) => img.props.accessibilityLabel)).toEqual([
        'one.png',
        'two.jpg',
      ]);
      expect(bubbleTexts(screen)).toEqual(['check these']);
      for (const label of forbidden) expect(bubbleTexts(screen)).not.toContain(label);

      await act(async () => screen.update(render({text: '', images: ['missing']})));
      expect(hostWithID(screen, 'chat.bubble.user')[0].findAllByType(Image)).toHaveLength(0);
      expect(bubbleTexts(screen)).toEqual([fallback]);
      for (const label of forbidden) expect(bubbleTexts(screen)).not.toContain(label);

      await act(async () => screen.unmount());
      screen = undefined;
    }
  } finally {
    if (screen) await act(async () => screen.unmount());
    syncLanguage('system');
  }
});

test('Timeline scrolls to latest when keyboard opens unless chat search is active', async () => {
  const listeners = new Map();
  const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((event, handler) => {
    listeners.set(event, handler);
    return {
      remove: () => {
        if (listeners.get(event) === handler) listeners.delete(event);
      },
    };
  });
  const scrollToEnd = jest.fn();
  const raf = global.requestAnimationFrame;
  global.requestAnimationFrame = (cb) => {
    cb(0);
    return 1;
  };
  let screen;
  const props = {
    mac: 'kb-mac',
    storageKey: 'kb-scroll-test',
    focused: true,
    canLoad: false,
    activity: '',
    older: () => {},
    requests: null,
    turns: [{id: 't1', items: [{id: 'u1', type: 'userMessage', text: 'hello'}]}],
  };
  try {
    await act(async () => {
      screen = create(<Timeline {...props} searching={false} />);
    });
    const scrollNode = screen.root.findByType(ScrollView);
    scrollNode.instance.scrollToEnd = scrollToEnd;
    scrollToEnd.mockClear();

    await act(async () => {
      listeners.get('keyboardWillShow')?.();
      listeners.get('keyboardDidShow')?.();
    });
    expect(scrollToEnd).toHaveBeenCalledWith({animated: true});
    expect(scrollToEnd).toHaveBeenCalledTimes(2);

    scrollToEnd.mockClear();
    await act(async () => {
      screen.update(<Timeline {...props} searching />);
    });
    expect(listeners.has('keyboardWillShow')).toBe(false);
    expect(listeners.has('keyboardDidShow')).toBe(false);
  } finally {
    if (screen) await act(async () => screen.unmount());
    addSpy.mockRestore();
    global.requestAnimationFrame = raf;
  }
});
