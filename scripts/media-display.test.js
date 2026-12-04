import React from 'react';
import {Image, Modal, ScrollView, Text} from 'react-native';
import {act, create} from 'react-test-renderer';
import Native from '../specs/NativeFerry';
import {ChatBubble, UserBubble} from '../src/ChatBubble';
import {Timeline} from '../src/Conversation';
import {ImageViewer, MediaThumb} from '../src/ImageViewer';
import {MessageActions} from '../src/MessageMenu';
import {useReduceMotion} from '../src/NavStack';
import {phone} from '../src/store';

jest.mock('../specs/NativeFerry', () => ({
  copy: jest.fn(),
  haptic: jest.fn(),
  markdown: jest.fn(async (text) =>
    JSON.stringify([
      {
        id: 1,
        kind: 'p',
        marker: '',
        quote: 0,
        depth: 0,
        runs: [
          {text: 'Download PNG', bold: false, italic: false, code: false, link: '/tmp/logo.png'},
        ],
      },
    ]),
  ),
  cacheMedia: jest.fn(
    async (id, mime) => `file:///tmp/cache/${id}.${mime === 'image/png' ? 'png' : 'jpg'}`,
  ),
  shareMedia: jest.fn(async () => true),
  saveToPhotos: jest.fn(async () => true),
  store: jest.fn(async () => true),
}));
jest.mock('../src/NavStack', () => ({useReduceMotion: jest.fn()}));
jest.mock('react-native-safe-area-context', () => {
  const {View} = require('react-native');
  return {SafeAreaProvider: View, SafeAreaView: View};
});

beforeEach(() => {
  useReduceMotion.mockReturnValue(true);
  phone.mediaUris.clear();
  phone.mediaErrors.clear();
  phone.mediaPending.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('imageGeneration renders inline thumbnail, caches via Native.cacheMedia, and opens fullscreen viewer with share', async () => {
  const mac = 'media-mac';
  phone.connections.set(mac, {ready: true, lease: 'l', handle: 'h'});
  const rpc = jest.spyOn(phone, 'rpc').mockImplementation(async (_mac, kind, args) => {
    expect(kind).toBe('readMedia');
    return {
      id: args.mediaId,
      name: 'logo.png',
      mime: 'image/png',
      width: 1024,
      height: 1024,
      data: 'iVBORw0KGgo=',
    };
  });

  const media = {
    id: 'm_0123456789abcdef',
    name: 'logo.png',
    mime: 'image/png',
    width: 1024,
    height: 1024,
    status: 'completed',
    prompt: 'A minimalist monochrome T-Rex logo',
    sourcePath: '/tmp/logo.png',
  };

  function Harness() {
    const [viewing, setViewing] = React.useState(undefined);
    return (
      <MessageActions.Provider value={{mac, macHost: '', openImage: setViewing}}>
        <Timeline
          mac={mac}
          storageKey="media-test"
          focused
          canLoad={false}
          activity=""
          older={() => {}}
          requests={null}
          turns={[
            {
              id: 't1',
              items: [
                {
                  id: 'gen-1',
                  type: 'imageGeneration',
                  status: 'completed',
                  text: media.prompt,
                  images: [media],
                },
                {
                  id: 'gen-pending',
                  type: 'imageGeneration',
                  status: 'in_progress',
                  text: '',
                  images: [
                    {
                      id: 'pending_1',
                      name: 'pending.png',
                      mime: 'image/png',
                      status: 'in_progress',
                    },
                  ],
                },
              ],
            },
          ]}
        />
        <ImageViewer mac={mac} media={viewing} onClose={() => setViewing(undefined)} />
      </MessageActions.Provider>
    );
  }

  let screen;
  try {
    await act(async () => {
      screen = create(<Harness />);
    });
    // Thumbnail was fetched once and rendered as an Image
    expect(rpc).toHaveBeenCalledWith(mac, 'readMedia', {
      mediaId: media.id,
      variant: 'thumb',
    });
    expect(Native.cacheMedia).toHaveBeenCalledWith(
      `${mac}_${media.id}_thumb`,
      'image/png',
      'iVBORw0KGgo=',
    );
    expect(screen.root.findAllByProps({testID: 'media.pending.pending_1'}).length).toBeGreaterThan(
      0,
    );
    const thumbImages = screen.root.findAllByType(Image);
    expect(thumbImages.length).toBe(1);
    expect(thumbImages[0].props.source.uri).toContain(`${mac}_${media.id}_thumb.png`);

    // Image messages have no outer bubble and no prompt text
    expect(screen.root.findAllByType(ChatBubble)).toHaveLength(0);
    expect(screen.root.findAllByType(UserBubble)).toHaveLength(0);
    const allCardText = screen.root
      .findAllByType(Text)
      .map((n) => n.props.children)
      .flat()
      .join(' ');
    expect(allCardText).not.toContain('提示词');
    expect(allCardText).not.toContain('Prompt');

    // Tapping the thumbnail opens ImageViewer, fetches full resolution, saves to Photos, and shares cleanly
    const thumbBtn = screen.root
      .findAllByProps({testID: 'media.thumb.' + media.id})
      .find((n) => typeof n.props.onPress === 'function');
    await act(async () => {
      thumbBtn.props.onPress();
    });
    expect(rpc).toHaveBeenCalledWith(mac, 'readMedia', {
      mediaId: media.id,
      variant: 'full',
    });
    const viewerText = screen.root
      .findAllByType(Text)
      .map((n) => n.props.children)
      .flat()
      .join(' ');
    expect(viewerText).not.toContain('提示词');
    expect(viewerText).not.toContain('Prompt');

    const saveBtn = screen.root
      .findAllByProps({testID: 'viewer.save'})
      .find((n) => typeof n.props.onPress === 'function');
    await act(async () => {
      await saveBtn.props.onPress();
    });
    expect(Native.saveToPhotos).toHaveBeenCalledWith(
      expect.stringContaining(`${mac}_${media.id}_full.png`),
    );
    expect(screen.root.findAllByProps({testID: 'viewer.saved'}).length).toBeGreaterThan(0);

    const shareBtn = screen.root
      .findAllByProps({testID: 'viewer.share'})
      .find((n) => typeof n.props.onPress === 'function');
    await act(async () => {
      await shareBtn.props.onPress();
    });
    expect(Native.shareMedia).toHaveBeenCalledWith(
      expect.stringContaining(`${mac}_${media.id}_full.png`),
    );
  } finally {
    await act(async () => screen?.unmount());
    phone.connections.delete(mac);
  }
});

test('MediaThumb press measures source rect, opens ImageViewer, and viewer.close dismisses back cleanly', async () => {
  useReduceMotion.mockReturnValue(false);
  jest.useFakeTimers();

  const mac = 'viewer-motion-mac';
  const media = {
    id: 'm_motion_test_1',
    name: 'hero.png',
    mime: 'image/png',
    width: 1200,
    height: 800,
    status: 'completed',
    prompt: 'Shared element transition test',
  };
  phone.mediaUris.set(`${mac}:${media.id}:thumb`, 'file:///tmp/cache/hero_thumb.png');
  phone.mediaUris.set(`${mac}:${media.id}:full`, 'file:///tmp/cache/hero_full.png');
  jest.spyOn(phone, 'loadMedia').mockResolvedValue('file:///tmp/cache/hero_full.png');

  const measureInWindow = jest.fn((cb) => cb(24, 180, 140, 96));
  const onCloseSpy = jest.fn();

  function Harness() {
    const [viewing, setViewing] = React.useState(undefined);
    return (
      <>
        <MediaThumb mac={mac} media={media} onPress={() => setViewing(media)} />
        <ImageViewer
          mac={mac}
          media={viewing}
          onClose={() => {
            onCloseSpy();
            setViewing(undefined);
          }}
        />
      </>
    );
  }

  let screen;
  try {
    await act(async () => {
      screen = create(<Harness />);
    });

    const thumbNodes = screen.root.findAllByProps({testID: 'media.thumb.' + media.id});
    const thumbHost = thumbNodes.find((n) => n.instance && typeof n.instance === 'object');
    expect(thumbHost).toBeTruthy();
    thumbHost.instance.measureInWindow = measureInWindow;

    const modal = () => screen.root.findByType(Modal);
    expect(modal().props.visible).toBe(false);
    expect(modal().props.animationType).toBe('none');

    // Press thumbnail: measures origin rect and opens ImageViewer
    const thumbBtn = thumbNodes.find((n) => typeof n.props.onPress === 'function');
    await act(async () => {
      thumbBtn.props.onPress();
    });
    expect(measureInWindow).toHaveBeenCalledTimes(1);
    expect(modal().props.visible).toBe(true);
    expect(screen.root.findAllByProps({testID: 'viewer.image'}).length).toBeGreaterThan(0);

    // Advance open animation to completion
    await act(async () => {
      jest.advanceTimersByTime(450);
    });

    // Tap viewer.close (double-tap guarded): re-measures source rect and animates back cleanly
    const closeBtn = screen.root
      .findAllByProps({testID: 'viewer.close'})
      .find((n) => typeof n.props.onPress === 'function');
    await act(async () => {
      closeBtn.props.onPress();
      closeBtn.props.onPress();
    });
    expect(measureInWindow).toHaveBeenCalledTimes(2);
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(modal().props.visible).toBe(false);
  } finally {
    await act(async () => screen?.unmount());
    jest.useRealTimers();
  }
});

test('Timeline auto-loads earlier messages on scroll to top with spinner and no manual button', async () => {
  const older = jest.fn();
  let screen;
  const turn = {
    id: 't1',
    items: [{id: 'u1', type: 'userMessage', text: 'hello'}],
  };
  try {
    await act(async () => {
      screen = create(
        <Timeline
          mac="m1"
          storageKey="auto-older-test"
          focused
          canLoad
          loadingOlder={false}
          activity=""
          older={older}
          requests={null}
          turns={[turn]}
        />,
      );
    });
    const textBefore = screen.root
      .findAllByType(Text)
      .map((n) => n.props.children)
      .flat()
      .join(' ');
    expect(textBefore).not.toContain('加载更早消息');
    expect(textBefore).not.toContain('Load Earlier Messages');
    expect(screen.root.findAllByProps({testID: 'chat.loadingOlder'})).toHaveLength(0);

    const scroll = screen.root.findByType(ScrollView);
    const scrollEvent = {
      nativeEvent: {
        contentOffset: {x: 0, y: 12},
        contentSize: {width: 390, height: 1200},
        layoutMeasurement: {width: 390, height: 600},
      },
    };
    // Programmatic scroll before user drag should not fire older()
    await act(async () => {
      scroll.props.onScroll(scrollEvent);
    });
    expect(older).not.toHaveBeenCalled();

    // User drags to top -> triggers older() once
    await act(async () => {
      scroll.props.onScrollBeginDrag();
      scroll.props.onScroll(scrollEvent);
      scroll.props.onScroll(scrollEvent);
    });
    expect(older).toHaveBeenCalledTimes(1);

    // While loadingOlder=true, top spinner renders
    await act(async () => {
      screen.update(
        <Timeline
          mac="m1"
          storageKey="auto-older-test"
          focused
          canLoad
          loadingOlder
          activity=""
          older={older}
          requests={null}
          turns={[turn]}
        />,
      );
    });
    expect(screen.root.findAllByProps({testID: 'chat.loadingOlder'}).length).toBeGreaterThan(0);
  } finally {
    await act(async () => screen?.unmount());
  }
});
