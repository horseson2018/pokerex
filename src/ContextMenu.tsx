import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {Text} from './text';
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
  dismissBeforeAction?: boolean;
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
const menuEase = Easing.bezier(0.32, 0.72, 0, 1);

function animateMenuLayout(reduced: boolean) {
  if (reduced || Platform.OS !== 'ios' || typeof LayoutAnimation?.configureNext !== 'function')
    return;
  LayoutAnimation.configureNext({
    duration: 200,
    create: {type: LayoutAnimation.Types.easeOut, property: LayoutAnimation.Properties.opacity},
    update: {type: LayoutAnimation.Types.easeOut},
    delete: {type: LayoutAnimation.Types.easeOut, property: LayoutAnimation.Properties.opacity},
  });
}

type RenderedMenu = {
  request: ContextMenuRequest;
  stagger: boolean;
  cycle: number;
};

function MenuItemRow({
  item,
  index,
  stagger,
  reduced,
  palette,
  select,
}: {
  item: ContextMenuItem;
  index: number;
  stagger: boolean;
  reduced: boolean;
  palette: ReturnType<typeof useTheme>['palette'];
  select: (item: ContextMenuItem) => void;
}) {
  const shouldStagger = stagger && !reduced;
  const itemAnim = useRef(new Animated.Value(shouldStagger ? 0 : 1)).current;

  useEffect(() => {
    if (!shouldStagger) {
      itemAnim.stopAnimation();
      itemAnim.setValue(1);
      return;
    }
    itemAnim.setValue(0);
    Animated.timing(itemAnim, {
      toValue: 1,
      duration: 150,
      delay: Math.min(100, 40 + index * 18),
      easing: menuEase,
      useNativeDriver: true,
    }).start();
    return () => itemAnim.stopAnimation();
  }, [shouldStagger, index, itemAnim]);

  const tint = item.destructive ? palette.danger : palette.ink;

  return (
    <Animated.View
      style={{
        opacity: itemAnim,
        transform: [
          {
            translateY: itemAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [4, 0],
            }),
          },
        ],
      }}
    >
      <Pressable
        testID={item.id ? 'contextMenu.item.' + item.id : undefined}
        accessibilityRole="menuitem"
        accessibilityState={{disabled: !!item.disabled}}
        disabled={item.disabled}
        onPress={() => {
          haptic(item.destructive ? 'medium' : 'selection');
          select(item);
        }}
        style={({pressed}) => [
          styles.item,
          index > 0 && {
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
    </Animated.View>
  );
}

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
  const [rendered, setRendered] = useState<RenderedMenu | null>(() =>
    request ? {request, stagger: false, cycle: 0} : null,
  );
  const anim = useRef(new Animated.Value(request ? 1 : 0)).current;
  const contentAnim = useRef(new Animated.Value(1)).current;
  const activeRequestRef = useRef<ContextMenuRequest | null>(request);
  const prevRequestRef = useRef<ContextMenuRequest | null>(request);
  const renderedRef = useRef<RenderedMenu | null>(rendered);
  const cycleRef = useRef(0);
  const afterDismiss = useRef<ContextMenuItem['onPress']>(undefined);

  activeRequestRef.current = request;
  renderedRef.current = rendered;

  useEffect(() => {
    if (request) {
      const prev = prevRequestRef.current;
      prevRequestRef.current = request;

      if (prev === request) {
        if (reduced) {
          anim.stopAnimation();
          anim.setValue(1);
          contentAnim.stopAnimation();
          contentAnim.setValue(1);
        }
        return;
      }

      const wasOpen = prev !== null;
      if (wasOpen) {
        animateMenuLayout(reduced);
        setMeasuredHeight(0);
        const next: RenderedMenu = {request, stagger: false, cycle: cycleRef.current};
        renderedRef.current = next;
        setRendered(next);
        anim.stopAnimation();
        anim.setValue(1);
        contentAnim.stopAnimation();
        if (reduced) {
          contentAnim.setValue(1);
        } else {
          contentAnim.setValue(0.55);
          Animated.timing(contentAnim, {
            toValue: 1,
            duration: 140,
            easing: menuEase,
            useNativeDriver: true,
          }).start();
        }
        return;
      }

      cycleRef.current += 1;
      setMeasuredHeight(0);
      const next: RenderedMenu = {request, stagger: !reduced, cycle: cycleRef.current};
      renderedRef.current = next;
      setRendered(next);
      contentAnim.stopAnimation();
      contentAnim.setValue(1);
      anim.stopAnimation();
      if (reduced) {
        anim.setValue(1);
      } else {
        Animated.timing(anim, {
          toValue: 1,
          duration: 220,
          easing: menuEase,
          useNativeDriver: true,
        }).start();
      }
      return;
    }

    prevRequestRef.current = null;
    if (!renderedRef.current) {
      anim.stopAnimation();
      anim.setValue(0);
      return;
    }

    if (reduced) {
      anim.stopAnimation();
      anim.setValue(0);
      contentAnim.stopAnimation();
      contentAnim.setValue(1);
      renderedRef.current = null;
      setRendered(null);
      return;
    }

    anim.stopAnimation();
    Animated.timing(anim, {
      toValue: 0,
      duration: 165,
      easing: menuEase,
      useNativeDriver: true,
    }).start(({finished}) => {
      if (finished && !activeRequestRef.current) {
        renderedRef.current = null;
        setRendered(null);
      }
    });
  }, [request, reduced, anim, contentAnim]);

  useEffect(() => {
    return () => {
      anim.stopAnimation();
      contentAnim.stopAnimation();
    };
  }, [anim, contentAnim]);

  function runDismissedAction() {
    const action = afterDismiss.current;
    afterDismiss.current = undefined;
    action?.();
  }

  useEffect(() => {
    if (!rendered && Platform.OS !== 'ios') runDismissedAction();
  }, [rendered]);

  const modalProps = {
    visible: !!rendered,
    transparent: true,
    animationType: 'none' as const,
    statusBarTranslucent: true,
    onDismiss: runDismissedAction,
    onRequestClose: contextMenu.close,
  };
  if (!rendered) return <Modal {...modalProps} />;
  const activeMenu = rendered.request;

  function select(item: ContextMenuItem) {
    if (contextMenu.current !== activeMenu || item.disabled) return;
    if (!item.keepOpen) {
      if (activeMenu.dismissBeforeAction) {
        afterDismiss.current = item.onPress;
        contextMenu.close();
        return;
      }
      contextMenu.close();
    }
    item.onPress?.();
  }

  const {width: screenW, height: screenH} = Dimensions.get('window');
  const estimatedHeight =
    (activeMenu.title ? 34 : 0) + (activeMenu.subtitle ? 36 : 0) + activeMenu.items.length * 46 + 8;
  const menuH = measuredHeight || estimatedHeight;
  const topBound = Math.max(insets.top + 10, 24);
  const bottomBound = Math.max(topBound + 80, screenH - Math.max(insets.bottom, 16) - 12);

  const anchorX = activeMenu.anchor?.x ?? screenW * 0.5;
  const anchorY = activeMenu.anchor?.y ?? screenH * 0.38;
  const align = activeMenu.anchor?.align ?? 'auto';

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

  const originX = activeMenu.anchor
    ? Math.max(-14, Math.min(14, (anchorX - (left + MENU_WIDTH / 2)) * 0.14))
    : 0;
  const originY = activeMenu.anchor
    ? Math.max(-12, Math.min(12, (anchorY - (top + menuH / 2)) * 0.12))
    : flipped
    ? 8
    : -8;

  const surfaceBg = dark ? 'rgba(34, 34, 38, 0.96)' : 'rgba(255, 255, 255, 0.97)';
  const borderColor = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.09)';
  const backdropColor = dark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.18)';

  return (
    <Modal {...modalProps}>
      <View style={styles.root} pointerEvents={request ? 'auto' : 'none'}>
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
            if (request && h > 0 && Math.abs(h - measuredHeight) > 2) setMeasuredHeight(h);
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
                  translateX: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [originX, 0],
                  }),
                },
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [originY, 0],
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
            <Animated.View style={{opacity: contentAnim}}>
              {(!!activeMenu.title || !!activeMenu.subtitle) && (
                <View style={[styles.header, {borderBottomColor: palette.hair}]}>
                  {!!activeMenu.title && (
                    <Text
                      numberOfLines={1}
                      style={[styles.headerTitle, {color: palette.secondary}]}
                    >
                      {activeMenu.title}
                    </Text>
                  )}
                  {!!activeMenu.subtitle && (
                    <Text numberOfLines={3} style={[styles.headerSubtitle, {color: palette.muted}]}>
                      {activeMenu.subtitle}
                    </Text>
                  )}
                </View>
              )}
              {activeMenu.items.map((item, idx) => (
                <MenuItemRow
                  key={`${rendered.cycle}-${item.id ?? item.label + '-' + idx}`}
                  item={item}
                  index={idx}
                  stagger={rendered.stagger}
                  reduced={reduced}
                  palette={palette}
                  select={select}
                />
              ))}
            </Animated.View>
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
