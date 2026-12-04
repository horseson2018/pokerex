import React, {createContext, useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, type GestureResponderEvent} from 'react-native';
import {useI18n} from './i18n';
import {useTheme} from './theme';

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

const styles = StyleSheet.create({
  bubble: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    shadowColor: '#000000',
    shadowRadius: 8,
  },
  user: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    shadowOffset: {width: 0, height: 4},
  },
  userContent: {paddingVertical: 9, paddingHorizontal: 14, gap: 4},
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
