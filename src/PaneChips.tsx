import {t, useI18n} from './i18n';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import type {Pane} from './types';
import {useReduceMotion} from './NavStack';
import {awaitingApproval, isPaneRunning} from './pulse';
import {darkPalette, haptic, useTheme} from './theme';
import {phone} from './store';
import {SymbolIcon} from './ui';

type Frame = {x: number; width: number};

const INDICATOR_BASE_WIDTH = 84;
const SLIDE_DURATION = 320;
const SLIDE_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const STRETCH_PEAK = 1.1;
const STRETCH_UP_DURATION = 110;
const STRETCH_DOWN_DURATION = SLIDE_DURATION - STRETCH_UP_DURATION;

function targetTranslateX(frame: Frame) {
  return frame.x + frame.width / 2 - INDICATOR_BASE_WIDTH / 2;
}

function targetScaleX(frame: Frame) {
  return frame.width / INDICATOR_BASE_WIDTH;
}

export function PaneChips({
  mac,
  session,
  choices,
  selected,
  darkSurface,
  select,
  onLongPress,
  onAdd,
  addLabel,
  addDisabled = false,
}: {
  mac: string;
  session: string;
  choices: {id: string; label: string; panes: Pane[]}[];
  selected: string;
  darkSurface?: boolean;
  select: (id: string) => void;
  onLongPress?: (id: string, event: GestureResponderEvent) => void;
  onAdd?: () => void;
  addLabel?: string;
  addDisabled?: boolean;
}) {
  useI18n();
  const theme = useTheme();
  const palette = darkSurface ? darkPalette : theme.palette;
  const reduced = useReduceMotion();
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef(0);
  const didInitialReveal = useRef(false);
  const lastScrolledFrameRef = useRef<{id: string; x: number; width: number} | null>(null);

  const framesRef = useRef<Record<string, Frame>>({});
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [indicatorMounted, setIndicatorMounted] = useState(false);

  const tx = useRef(new Animated.Value(0)).current;
  const sx = useRef(new Animated.Value(1)).current;
  const stretchScale = useRef(new Animated.Value(1)).current;
  const combinedScaleX = useMemo(() => Animated.multiply(sx, stretchScale), [sx, stretchScale]);

  const animRef = useRef<Animated.CompositeAnimation | null>(null);
  const hasPositionedRef = useRef(false);
  const prevSelectedRef = useRef(selected);
  const lastTargetRef = useRef<{id: string; x: number; width: number} | null>(null);

  const stopCapsuleAnimation = useCallback(() => {
    animRef.current?.stop();
    animRef.current = null;
    tx.stopAnimation();
    sx.stopAnimation();
    stretchScale.stopAnimation();
  }, [tx, sx, stretchScale]);

  useEffect(() => stopCapsuleAnimation, [stopCapsuleAnimation]);

  const contextKey = `${mac}\0${session}`;
  const prevContextRef = useRef(contextKey);
  useLayoutEffect(() => {
    if (prevContextRef.current === contextKey) return;
    prevContextRef.current = contextKey;
    stopCapsuleAnimation();
    framesRef.current = {};
    didInitialReveal.current = false;
    lastScrolledFrameRef.current = null;
    hasPositionedRef.current = false;
    lastTargetRef.current = null;
    prevSelectedRef.current = selected;
    setIndicatorMounted(false);
    setLayoutVersion((v) => v + 1);
  }, [contextKey, selected, stopCapsuleAnimation]);

  useLayoutEffect(() => {
    const validIds = new Set(choices.map((c) => c.id));
    let pruned = false;
    for (const id of Object.keys(framesRef.current)) {
      if (!validIds.has(id)) {
        delete framesRef.current[id];
        pruned = true;
      }
    }
    if (!validIds.has(selected)) {
      stopCapsuleAnimation();
      hasPositionedRef.current = false;
      lastTargetRef.current = null;
      setIndicatorMounted(false);
    } else if (pruned) {
      if (!validIds.has(prevSelectedRef.current)) {
        prevSelectedRef.current = selected;
      }
      setLayoutVersion((v) => v + 1);
    }
  }, [choices, selected, stopCapsuleAnimation]);

  const scrollToFrame = useCallback((frame: Frame, animated: boolean) => {
    if (!viewport.current || !frame.width) return;
    scroller.current?.scrollTo({
      x: Math.max(0, frame.x - (viewport.current - frame.width) / 2),
      animated,
    });
  }, []);

  useLayoutEffect(() => {
    const frame = framesRef.current[selected];
    if (!frame || frame.width <= 0 || !viewport.current) return;

    const prev = lastScrolledFrameRef.current;
    if (!didInitialReveal.current) {
      scrollToFrame(frame, false);
      didInitialReveal.current = true;
      lastScrolledFrameRef.current = {id: selected, x: frame.x, width: frame.width};
      return;
    }

    const selectionChanged = !prev || prev.id !== selected;
    const frameChanged =
      !prev || Math.abs(prev.x - frame.x) >= 0.5 || Math.abs(prev.width - frame.width) >= 0.5;

    if (!selectionChanged && !frameChanged) return;

    scrollToFrame(frame, selectionChanged && !reduced);
    lastScrolledFrameRef.current = {id: selected, x: frame.x, width: frame.width};
  }, [selected, reduced, layoutVersion, scrollToFrame]);

  useLayoutEffect(() => {
    const frame = framesRef.current[selected];
    if (!frame || frame.width <= 0) return;

    const nextTx = targetTranslateX(frame);
    const nextSx = targetScaleX(frame);
    const prevTarget = lastTargetRef.current;
    const selectionChanged = prevSelectedRef.current !== selected;
    const frameChanged =
      !prevTarget ||
      prevTarget.id !== selected ||
      Math.abs(prevTarget.x - frame.x) >= 0.5 ||
      Math.abs(prevTarget.width - frame.width) >= 0.5;

    if (!hasPositionedRef.current) {
      stopCapsuleAnimation();
      tx.setValue(nextTx);
      sx.setValue(nextSx);
      stretchScale.setValue(1);
      hasPositionedRef.current = true;
      prevSelectedRef.current = selected;
      lastTargetRef.current = {id: selected, x: frame.x, width: frame.width};
      setIndicatorMounted(true);
      return;
    }

    if (!selectionChanged && !frameChanged) return;

    stopCapsuleAnimation();
    prevSelectedRef.current = selected;
    lastTargetRef.current = {id: selected, x: frame.x, width: frame.width};

    if (reduced || !selectionChanged) {
      tx.setValue(nextTx);
      sx.setValue(nextSx);
      stretchScale.setValue(1);
      return;
    }

    const anim = Animated.parallel([
      Animated.timing(tx, {
        toValue: nextTx,
        duration: SLIDE_DURATION,
        easing: SLIDE_EASING,
        useNativeDriver: true,
      }),
      Animated.timing(sx, {
        toValue: nextSx,
        duration: SLIDE_DURATION,
        easing: SLIDE_EASING,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(stretchScale, {
          toValue: STRETCH_PEAK,
          duration: STRETCH_UP_DURATION,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(stretchScale, {
          toValue: 1,
          duration: STRETCH_DOWN_DURATION,
          easing: SLIDE_EASING,
          useNativeDriver: true,
        }),
      ]),
    ]);
    animRef.current = anim;
    anim.start(({finished}) => {
      if (finished && animRef.current === anim) animRef.current = null;
    });
  }, [selected, reduced, layoutVersion, stopCapsuleAnimation, tx, sx, stretchScale]);

  const hasSelectedChoice = choices.some((c) => c.id === selected);
  const showIndicator = indicatorMounted && hasSelectedChoice;

  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.strip}
      contentContainerStyle={styles.track}
      onLayout={(e) => {
        const width = e.nativeEvent.layout.width;
        if (Math.abs(viewport.current - width) < 0.5) return;
        viewport.current = width;
        const frame = framesRef.current[selected];
        if (!frame || frame.width <= 0) return;
        const prev = lastScrolledFrameRef.current;
        if (!didInitialReveal.current) {
          scrollToFrame(frame, false);
          didInitialReveal.current = true;
        } else {
          const selectionChanged = !prev || prev.id !== selected;
          scrollToFrame(frame, selectionChanged && !reduced);
        }
        lastScrolledFrameRef.current = {id: selected, x: frame.x, width: frame.width};
      }}
    >
      {showIndicator && (
        <Animated.View
          accessible={false}
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              backgroundColor: palette.primaryBg,
              transform: [{translateX: tx}, {scaleX: combinedScaleX}],
            },
          ]}
        />
      )}
      {choices.map(({id, label, panes}) => {
        const active = selected === id;
        const pending = panes.some(awaitingApproval);
        const status = pending
          ? t('awaitingApproval')
          : panes.some(isPaneRunning)
          ? t('running')
          : '';
        const unread = panes.some((p) => phone.unread(mac, session, p));
        const fg = active ? palette.primaryFg : palette.ink;
        return (
          <Pressable
            key={id}
            testID={'pane.chip.' + id}
            accessibilityRole="button"
            accessibilityState={{selected: active}}
            accessibilityLabel={[label, status, unread && t('unread')]
              .filter(Boolean)
              .join(t('separatorSpoken'))}
            onLayout={(e) => {
              const {x, width} = e.nativeEvent.layout;
              if (width <= 0) return;
              const prev = framesRef.current[id];
              if (prev && Math.abs(prev.x - x) < 0.5 && Math.abs(prev.width - width) < 0.5) return;
              framesRef.current[id] = {x, width};
              if (id === selected && !hasPositionedRef.current) {
                tx.setValue(targetTranslateX({x, width}));
                sx.setValue(targetScaleX({x, width}));
                stretchScale.setValue(1);
                hasPositionedRef.current = true;
                prevSelectedRef.current = id;
                lastTargetRef.current = {id, x, width};
                setIndicatorMounted(true);
              }
              setLayoutVersion((v) => v + 1);
            }}
            onPress={() => {
              if (!active) {
                haptic('selection');
                select(id);
              }
            }}
            onLongPress={
              onLongPress && id
                ? (event) => {
                    haptic('medium');
                    onLongPress(id, event);
                  }
                : undefined
            }
            style={({pressed}) => [styles.target, {opacity: pressed ? 0.7 : 1}]}
          >
            <View
              pointerEvents="none"
              style={[
                styles.chip,
                {
                  backgroundColor: active
                    ? showIndicator
                      ? 'transparent'
                      : palette.primaryBg
                    : palette.fillSoft,
                },
              ]}
            >
              {!!status && (
                <View
                  style={[styles.dot, {backgroundColor: pending ? palette.warn : palette.live}]}
                />
              )}
              <Text
                numberOfLines={1}
                style={[styles.label, {color: fg, fontWeight: active ? '600' : '500'}]}
              >
                {label}
              </Text>
              {unread && <View style={[styles.dot, {backgroundColor: fg}]} />}
            </View>
          </Pressable>
        );
      })}
      {onAdd && (
        <Pressable
          testID="pane.chip.add"
          accessibilityRole="button"
          accessibilityLabel={addLabel ?? t('newPanel')}
          accessibilityState={{disabled: addDisabled}}
          disabled={addDisabled}
          onPress={() => {
            haptic('light');
            onAdd();
          }}
          style={({pressed}) => [
            styles.target,
            styles.addTarget,
            {opacity: addDisabled ? 0.4 : pressed ? 0.7 : 1},
          ]}
        >
          <View style={[styles.addChip, {backgroundColor: palette.fillSoft}]}>
            <SymbolIcon name="plus" size={13} color={palette.ink} />
          </View>
        </Pressable>
      )}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  strip: {flexGrow: 0, flexShrink: 0},
  track: {alignItems: 'center', gap: 6},
  indicator: {
    position: 'absolute',
    left: 0,
    top: 2,
    width: INDICATOR_BASE_WIDTH,
    height: 30,
    borderRadius: 15,
  },
  target: {minHeight: 34, justifyContent: 'center'},
  addTarget: {minWidth: 34, alignItems: 'center'},
  addChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    height: 28,
    maxWidth: 164,
    borderRadius: 14,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  label: {fontSize: 13, flexShrink: 1},
  dot: {width: 5, height: 5, borderRadius: 3},
});
