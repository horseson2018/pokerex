import {t, useI18n} from './i18n';
import React, {useRef} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import type {Pane} from './types';
import {awaitingApproval, isPaneRunning} from './pulse';
import {darkPalette, haptic, useTheme} from './theme';
import {phone} from './store';
import {SymbolIcon} from './ui';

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
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef(0);
  const activeFrame = useRef({x: 0, width: 0});
  const reveal = () => {
    if (viewport.current && activeFrame.current.width)
      scroller.current?.scrollTo({
        x: Math.max(0, activeFrame.current.x - (viewport.current - activeFrame.current.width) / 2),
        animated: false,
      });
  };
  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.strip}
      contentContainerStyle={styles.track}
      onLayout={(e) => {
        viewport.current = e.nativeEvent.layout.width;
        reveal();
      }}
    >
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
            onLayout={
              active
                ? (e) => {
                    activeFrame.current = e.nativeEvent.layout;
                    reveal();
                  }
                : undefined
            }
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
                {backgroundColor: active ? palette.primaryBg : palette.fillSoft},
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
