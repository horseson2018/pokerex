import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useI18n} from './i18n';
import {useReduceMotion} from './NavStack';
import {haptic, useTheme} from './theme';
import {SymbolIcon} from './ui';

export interface ContextMenuItem {
  id?: string;
  label: string;
  icon?: string;
  destructive?: boolean;
  disabled?: boolean;
  keepOpen?: boolean;
  onPress?: () => void;
}

export interface ContextMenuAnchor {
  x: number;
  y: number;
  align?: 'left' | 'right' | 'auto';
}

export interface ContextMenuRequest {
  title?: string;
  subtitle?: string;
  anchor?: ContextMenuAnchor;
  items: ContextMenuItem[];
}

export function anchorFromEvent(
  event?: Partial<GestureResponderEvent> | {nativeEvent?: {pageX?: number; pageY?: number}},
  align: 'left' | 'right' | 'auto' = 'auto',
): ContextMenuAnchor | undefined {
  const x = event?.nativeEvent?.pageX;
  const y = event?.nativeEvent?.pageY;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y))
    return undefined;
  return {x, y, align};
}

const listeners = new Set<() => void>();
let currentRequest: ContextMenuRequest | null = null;

function emit() {
  listeners.forEach((listener) => listener());
}

export const contextMenu = {
  get current() {
    return currentRequest;
  },
  open(request: ContextMenuRequest) {
    currentRequest = {
      ...request,
      anchor: request.anchor ?? currentRequest?.anchor,
    };
    emit();
  },
  close() {
    if (!currentRequest) return;
    currentRequest = null;
    emit();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const MENU_WIDTH = 228;
const MARGIN = 14;
const OFFSET_Y = 12;
const easeOut = Easing.bezier(0.22, 1, 0.36, 1);

export function ContextMenuHost() {
  useI18n();
  const request = useSyncExternalStore(
    contextMenu.subscribe,
    () => contextMenu.current,
    () => null,
  );
  const {palette, dark} = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReduceMotion();
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setMeasuredHeight(0);
    if (!request) {
      anim.setValue(0);
      return;
    }
    if (reduced) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    Animated.timing(anim, {
      toValue: 1,
      duration: 190,
      easing: easeOut,
      useNativeDriver: true,
    }).start();
    return () => anim.stopAnimation();
  }, [request, reduced, anim]);

  if (!request) return null;

  const {width: screenW, height: screenH} = Dimensions.get('window');
  const estimatedHeight =
    (request.title ? 34 : 0) + (request.subtitle ? 36 : 0) + request.items.length * 46 + 8;
  const menuH = measuredHeight || estimatedHeight;
  const topBound = Math.max(insets.top + 10, 24);
  const bottomBound = Math.max(topBound + 80, screenH - Math.max(insets.bottom, 16) - 12);

  const anchorX = request.anchor?.x ?? screenW * 0.5;
  const anchorY = request.anchor?.y ?? screenH * 0.38;
  const align = request.anchor?.align ?? 'auto';

  let left: number;
  if (align === 'right') {
    left = Math.min(screenW - MENU_WIDTH - MARGIN, Math.max(MARGIN, anchorX - MENU_WIDTH + 20));
  } else if (align === 'left') {
    left = Math.max(MARGIN, Math.min(screenW - MENU_WIDTH - MARGIN, anchorX - 20));
  } else {
    left = Math.max(MARGIN, Math.min(screenW - MENU_WIDTH - MARGIN, anchorX - MENU_WIDTH / 2));
  }

  const belowTop = anchorY + OFFSET_Y;
  const flipped = belowTop + menuH > bottomBound && anchorY - OFFSET_Y - menuH >= topBound;
  const rawTop = flipped ? anchorY - OFFSET_Y - menuH : belowTop;
  const top = Math.max(topBound, Math.min(bottomBound - menuH, rawTop));

  const surfaceBg = dark ? 'rgba(34, 34, 38, 0.96)' : 'rgba(255, 255, 255, 0.97)';
  const borderColor = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.09)';
  const backdropColor = dark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.18)';

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => contextMenu.close()}
    >
      <View style={styles.root} pointerEvents="box-none">
        <Pressable
          testID="contextMenu.backdrop"
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={() => contextMenu.close()}
        >
          <Animated.View
            style={[StyleSheet.absoluteFill, {backgroundColor: backdropColor, opacity: anim}]}
          />
        </Pressable>

        <Animated.View
          testID="contextMenu.card"
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            if (h > 0 && Math.abs(h - measuredHeight) > 2) setMeasuredHeight(h);
          }}
          style={[
            styles.shadowWrap,
            {
              top,
              left,
              width: MENU_WIDTH,
              shadowOpacity: dark ? 0.62 : 0.22,
              opacity: anim,
              transform: [
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [flipped ? 6 : -6, 0],
                  }),
                },
                {
                  scale: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.88, 1],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={[styles.surface, {backgroundColor: surfaceBg, borderColor}]}>
            {(!!request.title || !!request.subtitle) && (
              <View style={[styles.header, {borderBottomColor: palette.hair}]}>
                {!!request.title && (
                  <Text numberOfLines={1} style={[styles.headerTitle, {color: palette.secondary}]}>
                    {request.title}
                  </Text>
                )}
                {!!request.subtitle && (
                  <Text numberOfLines={3} style={[styles.headerSubtitle, {color: palette.muted}]}>
                    {request.subtitle}
                  </Text>
                )}
              </View>
            )}
            {request.items.map((item, idx) => {
              const tint = item.destructive ? palette.danger : palette.ink;
              return (
                <Pressable
                  key={item.id ?? item.label + '-' + idx}
                  testID={item.id ? 'contextMenu.item.' + item.id : undefined}
                  accessibilityRole="menuitem"
                  accessibilityState={{disabled: !!item.disabled}}
                  disabled={item.disabled}
                  onPress={() => {
                    haptic(item.destructive ? 'medium' : 'selection');
                    if (!item.keepOpen) contextMenu.close();
                    item.onPress?.();
                  }}
                  style={({pressed}) => [
                    styles.item,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: palette.hair,
                    },
                    pressed && {backgroundColor: palette.fill},
                    item.disabled && {opacity: 0.36},
                  ]}
                >
                  <Text numberOfLines={1} style={[styles.itemLabel, {color: tint}]}>
                    {item.label}
                  </Text>
                  {!!item.icon && <SymbolIcon name={item.icon} size={15} color={tint} />}
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  shadowWrap: {
    position: 'absolute',
    borderRadius: 16,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 12},
    shadowRadius: 22,
    elevation: 16,
  },
  surface: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  headerTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  headerSubtitle: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 11.5,
    gap: 12,
  },
  itemLabel: {
    fontSize: 15,
    fontWeight: '400',
    flexShrink: 1,
  },
});
