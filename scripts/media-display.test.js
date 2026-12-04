import React from 'react';
import {Image} from 'react-native';
import {act, create} from 'react-test-renderer';
import Native from '../specs/NativeFerry';
import {Timeline} from '../src/Conversation';
import {ImageViewer} from '../src/ImageViewer';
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
        runs: [{text: 'Download PNG', bold: false, italic: false, code: false, link: '/tmp/logo.png'}],
      },
    ]),
  ),
  cacheMedia: jest.fn(async (id, mime) => `file:///tmp/cache/${id}.${mime === 'image/png' ? 'png' : 'jpg'}`),
  shareMedia: jest.fn(async () => true),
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
                  images: [{id: 'pending_1', name: 'pending.png', mime: 'image/png', status: 'in_progress'}],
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
    expect(screen.root.findAllByProps({testID: 'media.pending.pending_1'}).length).toBeGreaterThan(0);
    const thumbImages = screen.root.findAllByType(Image);
    expect(thumbImages.length).toBe(1);
    expect(thumbImages[0].props.source.uri).toContain(`${mac}_${media.id}_thumb.png`);

    // Tapping the thumbnail opens ImageViewer, fetches full resolution, and shares cleanly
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
