import React, {createContext, useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {Text} from './text';
import {useI18n} from './i18n';
import {parseQuotedMessage} from './quote';
import {useTheme} from './theme';
import {s} from './ui';

export type BubblePosition = 'single' | 'first' | 'middle' | 'last';
export const ChatReduceMotion = createContext(true);
const easeOut = Easing.bezier(0.22, 1, 0.36, 1);

export function bubblePosition(previous: boolean, next: boolean): BubblePosition {
  if (previous) return next ? 'middle' : 'last';
  return next ? 'first' : 'single';
}

export function ChatBubble({
  side,
  position = 'single',
  enter = false,
  backgroundMenu,
  children,
}: {
  side: 'user' | 'assistant';
  position?: BubblePosition;
  enter?: boolean;
  backgroundMenu?: (event?: GestureResponderEvent) => void;
  children: React.ReactNode;
}) {
  const {palette} = useTheme();
  const reduced = useContext(ChatReduceMotion);
  const user = side === 'user';
  const [enterOnMount] = useState(() => enter && !reduced);
  const didEnter = useRef(false);
  const [progress] = useState(() => new Animated.Value(enterOnMount ? 0 : 1));
  const [pressure] = useState(() => new Animated.Value(1));
  const touch = useRef<{x: number; y: number} | undefined>(undefined);

  const motion = useMemo(
    () => ({
      opacity: progress,
      transform: [
        {translateY: progress.interpolate({inputRange: [0, 1], outputRange: [user ? 22 : 8, 0]})},
        {
          scale: user
            ? Animated.multiply(
                pressure,
                progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.94, 1],
                }),
              )
            : pressure,
        },
      ],
    }),
    [pressure, progress, user],
  );

  useLayoutEffect(() => {
    if (!enterOnMount || didEnter.current || reduced) {
      progress.setValue(1);
      return;
    }
    didEnter.current = true;
    Animated.timing(progress, {
      toValue: 1,
      duration: user ? 300 : 240,
      easing: easeOut,
      useNativeDriver: true,
      isInteraction: false,
    }).start();
    return () => progress.stopAnimation();
  }, [enterOnMount, progress, reduced, user]);

  useLayoutEffect(() => {
    if (reduced) {
      touch.current = undefined;
      pressure.setValue(1);
    }
    return () => pressure.stopAnimation();
  }, [pressure, reduced]);

  function press(toValue: number) {
    Animated.timing(pressure, {
      toValue,
      duration: toValue === 1 ? 180 : 115,
      easing: easeOut,
      useNativeDriver: true,
      isInteraction: false,
    }).start();
  }
  function release() {
    if (!touch.current) return;
    touch.current = undefined;
    press(1);
  }
  function start({nativeEvent}: GestureResponderEvent) {
    touch.current = {x: nativeEvent.pageX, y: nativeEvent.pageY};
    press(0.97);
  }
  function move({nativeEvent}: GestureResponderEvent) {
    const origin = touch.current;
    if (origin && Math.hypot(nativeEvent.pageX - origin.x, nativeEvent.pageY - origin.y) > 8)
      release();
  }

  return (
    <Animated.View
      testID={user ? 'chat.bubble.user' : 'chat.bubble.assistant'}
      // Observe touches without taking the responder from links or the code scroll view.
      onTouchStart={reduced ? undefined : start}
      onTouchMove={reduced ? undefined : move}
      onTouchEnd={reduced ? undefined : release}
      onTouchCancel={reduced ? undefined : release}
      style={[
        styles.bubble,
        user
          ? [styles.user, styles[position], palette.chatUserBubble]
          : [styles.assistant, palette.chatAssistantBubble],
        motion,
      ]}
    >
      {backgroundMenu && (
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onLongPress={backgroundMenu}
        />
      )}
      {children}
    </Animated.View>
  );
}

export function UserBubble({
  position,
  enter,
  menu,
  children,
}: {
  position: BubblePosition;
  enter?: boolean;
  menu: (event?: GestureResponderEvent) => void;
  children: React.ReactNode;
}) {
  const {t} = useI18n();
  return (
    <ChatBubble side="user" position={position} enter={enter}>
      <Pressable
        onLongPress={menu}
        accessibilityActions={[{name: 'longpress', label: t('messageActions')}]}
        onAccessibilityAction={() => menu()}
        style={styles.userContent}
      >
        {children}
      </Pressable>
    </ChatBubble>
  );
}

export function BubbleQuote({
  text,
  renderText,
}: {
  text: string;
  renderText?: (value: string) => React.ReactNode;
}) {
  const {palette} = useTheme();
  return (
    <View
      testID="chat.bubble.quote"
      style={[
        styles.quote,
        {backgroundColor: palette.dark ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)'},
      ]}
    >
      <View style={[styles.quoteLine, {backgroundColor: palette.chatUserInk}]} />
      <Text
        numberOfLines={3}
        ellipsizeMode="tail"
        style={[styles.quoteText, {color: palette.chatUserInk}]}
      >
        {renderText ? renderText(text) : text}
      </Text>
    </View>
  );
}

export function UserBubbleContent({
  text,
  renderText = (value) => value,
}: {
  text: string;
  renderText?: (value: string) => React.ReactNode;
}) {
  const {t} = useI18n();
  const {palette} = useTheme();
  const {quote, body} = parseQuotedMessage(text);
  const bodyStyle = [s.text, {color: palette.chatUserInk}];
  return (
    <>
      {!!quote && <BubbleQuote text={quote} renderText={renderText} />}
      {body.includes('[图片]') ? (
        <View style={styles.userParts}>
          {body.split(/(\[图片\])/).map((part, i) =>
            part === '[图片]' ? (
              <View key={i} style={styles.imageTag}>
                <Text style={[styles.imageLabel, {color: palette.chatUserInk}]}>
                  [{t('photo')}]
                </Text>
              </View>
            ) : part ? (
              <Text key={i} style={bodyStyle}>
                {renderText(part)}
              </Text>
            ) : null,
          )}
        </View>
      ) : (
        !!body && <Text style={bodyStyle}>{renderText(body)}</Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  bubble: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    shadowColor: '#000000',
    shadowRadius: 8,
    elevation: 2,
  },
  user: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    shadowOffset: {width: 0, height: 4},
  },
  userContent: {paddingVertical: 9, paddingHorizontal: 14, gap: 4},
  quote: {
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 9,
    flexDirection: 'row',
    gap: 7,
    marginBottom: 6,
  },
  quoteLine: {width: 2.5, borderRadius: 2, opacity: 0.55},
  quoteText: {fontSize: 13, lineHeight: 18, opacity: 0.84, flexShrink: 1},
  userParts: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center'},
  imageTag: {
    borderRadius: 10,
    paddingVertical: 1,
    paddingHorizontal: 7,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  imageLabel: {fontSize: 12, lineHeight: 18, fontWeight: '600'},
  assistant: {
    alignSelf: 'flex-start',
    width: '92%',
    maxWidth: '92%',
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 5,
    borderBottomLeftRadius: 7,
    shadowOffset: {width: 0, height: 3},
  },
  single: {borderBottomRightRadius: 7},
  first: {borderBottomRightRadius: 7},
  middle: {borderBottomRightRadius: 7, borderTopRightRadius: 7},
  last: {borderTopRightRadius: 7},
});
