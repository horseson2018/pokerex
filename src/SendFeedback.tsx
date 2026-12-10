import {localizeError, t, useI18n} from './i18n';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, Image, StyleSheet, View} from 'react-native';
import {Text} from './text';
import {UserBubble, UserBubbleContent, type BubblePosition} from './ChatBubble';
import type {LocalMessage} from './outbox';
import {useMessageMenu} from './MessageMenu';
import {useReduceMotion} from './NavStack';
import {phone} from './store';
import {useTheme} from './theme';
import {Button, s} from './ui';

export function LocalBubble({
  mac,
  message: m,
  enabled,
  retry,
  restore,
  position = 'single',
}: {
  mac: string;
  message: LocalMessage;
  enabled: boolean;
  retry: () => void;
  restore: () => void;
  position?: BubblePosition;
}) {
  useI18n();
  const {palette} = useTheme();
  const menu = useMessageMenu(m.text || `[${t('photo')}]`, 'right');
  const photos = m.images.flatMap((id) => {
    const photo = phone.photo(mac, id);
    return photo ? [{id, photo}] : [];
  });
  return (
    <View style={styles.local}>
      {photos.length > 0 && (
        <View style={styles.photos}>
          {photos.map(({id, photo}) => (
            <Image
              key={id}
              accessibilityLabel={photo.name}
              style={styles.photo}
              source={{uri: 'data:' + photo.mime + ';base64,' + photo.base64}}
            />
          ))}
        </View>
      )}
      {(!!m.text || (m.images.length > 0 && photos.length === 0)) && (
        <UserBubble menu={menu} position={position} enter>
          {!!m.text && <UserBubbleContent text={m.text} />}
          {!m.text && m.images.length > 0 && photos.length === 0 && (
            <Text style={[s.text, {color: palette.chatUserInk}]}>[{t('photo')}]</Text>
          )}
        </UserBubble>
      )}
      {m.status === 'failed' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={[styles.meta, {color: palette.danger}]}>
            {m.error ? localizeError(m.error) : t('sendFailed')}
          </Text>
          <View style={[styles.photos, styles.actions]}>
            <Button compact label={t('retry')} disabled={!enabled} onPress={retry} />
            <Button compact label={t('restoreToDraft')} onPress={restore} />
          </View>
        </>
      ) : (
        <Text style={[styles.meta, {color: palette.muted}]}>
          {m.status === 'sent'
            ? t('sent')
            : m.status === 'confirming'
            ? t('checkingDelivery')
            : t('sending')}
        </Text>
      )}
    </View>
  );
}

const dotSize = 3.2;
const matrixSize = 26;
const phases = Array.from({length: 33}, (_, i) => i / 32);
const dots = Array.from({length: 25}, (_, i) => {
  const x = (i % 5) / 4;
  const y = Math.floor(i / 5) / 4;
  const opacity = phases.map((step) => {
    const phase = (step % 1) * 2 * Math.PI;
    const fundamental = 0.17 * Math.sin(Math.PI * x) * Math.cos(phase);
    const harmonic = 0.07 * Math.sin(2 * Math.PI * x) * Math.cos(2 * phase + 0.6);
    const distance = y - (0.5 + fundamental + harmonic);
    return Math.max(0.14, Math.exp(-22 * distance * distance));
  });
  return {left: x * (matrixSize - dotSize), top: y * (matrixSize - dotSize), opacity};
});

export function ThinkingIndicator({since}: {since?: number}) {
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const start = useRef(since ?? Date.now()).current;
  const [seconds, setSeconds] = useState(() =>
    Math.max(0, Math.floor((Date.now() - start) / 1000)),
  );
  const [phase] = useState(() => new Animated.Value(0));
  const opacities = useMemo(
    () => dots.map(({opacity}) => phase.interpolate({inputRange: phases, outputRange: opacity})),
    [phase],
  );
  useEffect(() => {
    const timer = setInterval(
      () => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [start]);
  useEffect(() => {
    if (reduced) return;
    phase.setValue(0);
    // Loop a single native value; each dot samples the precalculated standing wave.
    const animation = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 1150,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    animation.start();
    return () => {
      animation.stop();
      phase.stopAnimation();
    };
  }, [phase, reduced]);
  return (
    <View style={styles.thinking} testID="chat.thinking">
      <View style={styles.matrix} accessible={false} accessibilityElementsHidden>
        {dots.map(({left, top, opacity}, i) => (
          <Animated.View
            key={i}
            testID="chat.thinking.dot"
            style={[
              styles.dot,
              {
                left,
                top,
                backgroundColor: palette.ink,
                opacity: reduced ? opacity[0] : opacities[i],
              },
            ]}
          />
        ))}
      </View>
      <Text style={[styles.timer, {color: palette.secondary}]}>
        {t('thinkingTime', {
          time: Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'),
        })}
      </Text>
    </View>
  );
}
const styles = StyleSheet.create({
  local: {alignItems: 'flex-end', gap: 4},
  actions: {maxWidth: '84%', justifyContent: 'flex-end'},
  photos: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
    maxWidth: '84%',
  },
  photo: {width: 92, height: 92, borderRadius: 10},
  meta: {fontSize: 12, maxWidth: '84%', textAlign: 'right'},
  thinking: {height: 32, flexDirection: 'row', alignItems: 'center', gap: 8},
  matrix: {width: matrixSize, height: matrixSize},
  dot: {position: 'absolute', width: dotSize, height: dotSize, borderRadius: dotSize / 2},
  timer: {fontSize: 13, fontVariant: ['tabular-nums']},
});
