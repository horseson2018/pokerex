import {t, useI18n} from './i18n';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, type LayoutChangeEvent} from 'react-native';
import {Text} from './text';
import {useReduceMotion} from './NavStack';
import {haptic, useTheme} from './theme';
import {SymbolIcon} from './ui';

const segments = [
  {chat: true, label: 'chat', icon: 'bubble.left.and.bubble.right'},
  {chat: false, label: 'terminal', icon: 'terminal'},
] as const;

type SegmentKey = (typeof segments)[number]['label'];
type SegmentLayout = {x: number; width: number};

const switchEasing = Easing.bezier(0.32, 0.72, 0, 1);

export function DetailSwitch({
  chat,
  toggle,
  darkSurface = false,
}: {
  chat: boolean;
  toggle: () => void;
  darkSurface?: boolean;
}) {
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const [layouts, setLayouts] = useState<Partial<Record<SegmentKey, SegmentLayout>>>({});
  const progress = useRef(new Animated.Value(chat ? 0 : 1)).current;
  const prevChat = useRef(chat);
  const target = chat ? 0 : 1;
  const capsule = useMemo(() => {
    const first = layouts.chat;
    const second = layouts.terminal;
    if (!first || !second || first.width <= 0 || second.width <= 0) return null;
    const baseWidth = (first.width + second.width) / 2;
    const tx0 = first.x + (first.width - baseWidth) / 2;
    const tx1 = second.x + (second.width - baseWidth) / 2;
    const sx0 = first.width / baseWidth;
    const sx1 = second.width / baseWidth;
    const sxMid = (sx0 + (sx1 - sx0) * 0.45) * 1.11;
    return {
      width: baseWidth,
      translateX: progress.interpolate({
        inputRange: [0, 1],
        outputRange: [tx0, tx1],
      }),
      scaleX: progress.interpolate({
        inputRange: [0, 0.45, 1],
        outputRange: [sx0, sxMid, sx1],
      }),
    };
  }, [layouts.chat, layouts.terminal, progress]);
  const measured = capsule !== null;

  useEffect(() => {
    const changed = prevChat.current !== chat;
    prevChat.current = chat;
    progress.stopAnimation();
    if (reduced || !measured || !changed) {
      progress.setValue(target);
      return;
    }
    Animated.timing(progress, {
      toValue: target,
      duration: 340,
      easing: switchEasing,
      useNativeDriver: true,
    }).start();
  }, [chat, target, reduced, measured, progress]);

  useEffect(() => () => progress.stopAnimation(), [progress]);

  const terminal = darkSurface || !chat;
  const dark = terminal || palette.dark;
  function change() {
    haptic('selection');
    toggle();
  }
  function onSegmentLayout(key: SegmentKey, event: LayoutChangeEvent) {
    const {x, width} = event.nativeEvent.layout;
    if (width <= 0) return;
    setLayouts((prev) => {
      const current = prev[key];
      if (current && current.x === x && current.width === width) return prev;
      return {...prev, [key]: {x, width}};
    });
  }
  return (
    <Pressable
      testID={chat ? 'tab.终端' : 'tab.会话'}
      accessible
      accessibilityRole="button"
      accessibilityLabel={chat ? t('switchToTerminal') : t('switchToChat')}
      accessibilityValue={{text: t(chat ? 'chat' : 'terminal')}}
      hitSlop={{top: 4, bottom: 4}}
      onPress={change}
      style={[styles.track, {backgroundColor: terminal ? '#1E2020' : palette.fill}]}
    >
      {capsule && (
        <Animated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.capsule,
            styles.highlight,
            {
              width: capsule.width,
              backgroundColor: dark ? '#323434' : '#FFFFFF',
              transform: [{translateX: capsule.translateX}, {scaleX: capsule.scaleX}],
            },
          ]}
        />
      )}
      {segments.map(({chat: isChat, label, icon}) => {
        const selected = chat === isChat;
        const color = selected
          ? dark
            ? '#FFFFFF'
            : palette.ink
          : terminal
          ? '#B5B7B7'
          : palette.secondary;
        return (
          <Pressable
            key={t(label)}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onLayout={(event) => onSegmentLayout(label, event)}
            onPress={() => {
              if (!selected) change();
            }}
            style={({pressed}) => [
              styles.segment,
              !measured &&
                selected && [styles.highlight, {backgroundColor: dark ? '#323434' : '#FFFFFF'}],
              pressed && !selected && {opacity: 0.65},
            ]}
          >
            <SymbolIcon name={icon} size={14} weight="semibold" color={color} />
            <Text numberOfLines={1} style={[styles.label, {color}]}>
              {t(label)}
            </Text>
          </Pressable>
        );
      })}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    alignSelf: 'center',
    flexDirection: 'row',
    height: 36,
    borderRadius: 18,
    padding: 3,
    gap: 4,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 3},
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 2,
  },
  capsule: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 0,
    borderRadius: 15,
  },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 15,
    paddingHorizontal: 10,
  },
  highlight: {
    shadowColor: '#000000',
    shadowOpacity: 0.13,
    shadowOffset: {height: 1, width: 0},
    shadowRadius: 2,
    elevation: 1,
  },
  label: {fontSize: 13, fontWeight: '600'},
});
