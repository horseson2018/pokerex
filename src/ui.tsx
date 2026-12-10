import {t, useI18n} from './i18n';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Appearance,
  Dimensions,
  DynamicColorIOS,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  processColor,
  StyleSheet,
  TextInput,
  UIManager,
  View,
  type DimensionValue,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import {Text} from './text';
import {SafeAreaView} from 'react-native-safe-area-context';
import FerrySymbol from '../specs/FerrySymbolNativeComponent';
import {useReduceMotion} from './NavStack';
import {darkPalette, haptic, lightPalette, monoFont, useTheme, type Palette} from './theme';

const MOTION_EASING = Easing.bezier(0.32, 0.72, 0, 1);

type Token = {[K in keyof Palette]: Palette[K] extends string ? K : never}[keyof Palette];
function currentColor(token: Token) {
  return (Appearance.getColorScheme() === 'dark' ? darkPalette : lightPalette)[token];
}

// Preserve the string-valued public aliases, including for callers outside React.
export const colors = {
  get paper() {
    return currentColor('bg');
  },
  get card() {
    return currentColor('card');
  },
  get ink() {
    return currentColor('ink');
  },
  get muted() {
    return currentColor('muted');
  },
  get hair() {
    return currentColor('hair');
  },
  get accent() {
    return currentColor('primaryBg');
  },
  get wash() {
    return currentColor('fill');
  },
  get amber() {
    return currentColor('warn');
  },
  get cream() {
    return currentColor('warnBg');
  },
  get danger() {
    return currentColor('danger');
  },
};

function adaptive(token: Token) {
  return Platform.OS === 'ios'
    ? DynamicColorIOS({light: lightPalette[token], dark: darkPalette[token]})
    : currentColor(token);
}

export const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: adaptive('bg')},
  body: {padding: 18, gap: 12, paddingBottom: 36},
  grow: {flex: 1},
  row: {flexDirection: 'row', alignItems: 'center', gap: 10},
  between: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  bar: {
    paddingHorizontal: 16,
    paddingVertical: 5,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  section: {fontWeight: '600', fontSize: 18, color: adaptive('ink')},
  label: {fontWeight: '600', fontSize: 16, color: adaptive('ink')},
  text: {fontSize: 16, color: adaptive('ink'), lineHeight: 23},
  muted: {fontSize: 14, color: adaptive('muted'), lineHeight: 20},
  card: {padding: 15, backgroundColor: adaptive('card'), borderRadius: 16, gap: 5},
  input: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: 12,
    fontFamily: Platform.OS === 'android' ? 'Inter' : undefined,
    fontSize: 16,
    color: adaptive('ink'),
    backgroundColor: adaptive('fill'),
  },
  tabs: {flexDirection: 'row', padding: 2, backgroundColor: adaptive('fill'), borderRadius: 10},
  tab: {
    flex: 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderRadius: 8,
  },
  mono: {fontFamily: monoFont, fontSize: 13, color: adaptive('ink')},
  badge: {color: adaptive('secondary'), fontWeight: '600', fontSize: 13},
  error: {color: adaptive('danger'), fontSize: 14},
  center: {flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12},
});

function hasSymbols() {
  try {
    return Platform.OS === 'ios' && UIManager.hasViewManagerConfig('FerrySymbol');
  } catch {
    return false;
  }
}
const symbolsAvailable = hasSymbols();
// The Android build renders the same symbol names from the platform font instead of SF Symbols.
const androidSymbols: Record<string, string> = {
  'antenna.radiowaves.left.and.right': '\ue8bf',
  'arrow.clockwise': '\ue863',
  'arrow.down': '\ue5db',
  'arrow.up': '\ue5d8',
  at: '\ue0e6',
  'bolt.fill': '\ue3e7',
  checkmark: '\ue5ca',
  'checkmark.circle.fill': '\ue86c',
  'chevron.down': '\ue5cf',
  'chevron.left': '\ue5cb',
  'chevron.right': '\ue5cc',
  'chevron.up': '\ue5ce',
  doc: '\ue873',
  'doc.on.doc': '\ue14d',
  ellipsis: '\ue5d3',
  'exclamationmark.triangle.fill': '\ue002',
  keyboard: '\ue312',
  'laptopcomputer.and.iphone': '\ue1b1',
  laptopcomputer: '\ue31e',
  'line.3.horizontal.decrease': '\ue152',
  link: '\ue157',
  'lock.fill': '\ue897',
  magnifyingglass: '\ue8b6',
  pencil: '\ue3c9',
  photo: '\ue3f4',
  plus: '\ue145',
  'qrcode.viewfinder': '\uf206',
  safari: '\ue80b',
  'square.and.arrow.up': '\ue80d',
  'stop.fill': '\ue047',
  'text.append': '\uea20',
  xmark: '\ue5cd',
  'xmark.circle.fill': '\ue5c9',
  'bubble.left.and.bubble.right': '\ue0bf',
  terminal: '\ueb8e',
  'arrowshape.turn.up.left': '\ue15e',
  bell: '\ue7f4',
  'bell.badge': '\ue7f7',
  'bell.slash': '\ue7f6',
  'checkmark.circle': '\ue92d',
  'chevron.left.forwardslash.chevron.right': '\ue86f',
  clock: '\ue192',
  desktopcomputer: '\ue30c',
  'doc.text': '\uef42',
  folder: '\ue2c7',
  moon: '\ue51c',
  pin: '\uf10d',
  'pin.slash': '\uf10d',
  'square.grid.2x2': '\ue9b0',
  sunrise: '\ue81a',
  'text.cursor': '\ue262',
  trash: '\ue872',
  'wrench.and.screwdriver': '\uf10b',
  'xmark.circle': '\ue5c9',
};

export function SymbolIcon({
  name,
  size = 18,
  weight = 'semibold',
  color,
}: {
  name: string;
  size?: number;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  color?: string;
}) {
  const {palette} = useTheme();
  const style = {width: size, height: size};
  if (Platform.OS === 'android') {
    return (
      <Text
        accessible={false}
        style={[
          style,
          {
            color: color ?? palette.ink,
            fontFamily: 'MaterialIcons',
            fontSize: size,
            lineHeight: size,
            textAlign: 'center',
            textAlignVertical: 'center',
            includeFontPadding: false,
          },
        ]}
      >
        {androidSymbols[name] ?? ''}
      </Text>
    );
  }
  if (!symbolsAvailable) return <View accessible={false} style={style} />;
  const value = color && !/^rgba\(/i.test(color.trim()) ? processColor(color) : undefined;
  const tint =
    typeof value === 'number'
      ? '#' + value.toString(16).padStart(6, '0').slice(-6).toUpperCase()
      : palette.ink;
  return (
    <FerrySymbol
      name={name}
      size={size}
      weight={weight}
      tint={tint}
      accessible={false}
      pointerEvents="none"
      style={style}
    />
  );
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
  id?: string;
};

function buttonColors(p: Palette, primary?: boolean, danger?: boolean, darkSurface?: boolean) {
  if (danger) return {backgroundColor: p.dangerBg, color: p.danger};
  if (darkSurface) return {backgroundColor: p.terminalKey, color: p.terminalInk};
  if (primary) return {backgroundColor: p.primaryBg, color: p.primaryFg};
  return {backgroundColor: p.fill, color: p.ink};
}

export function IconButton({
  icon,
  label,
  onPress,
  disabled,
  primary,
  danger,
  badge,
  id,
  size = 36,
  darkSurface,
}: Omit<ButtonProps, 'onPress'> & {
  icon: string;
  onPress: (event: GestureResponderEvent) => void;
  badge?: boolean;
  size?: number;
  darkSurface?: boolean;
}) {
  const {palette} = useTheme();
  const {backgroundColor, color} = buttonColors(palette, primary, danger, darkSurface);
  return (
    <Pressable
      testID={id}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{disabled: !!disabled}}
      disabled={disabled}
      hitSlop={Math.max(0, (44 - size) / 2)}
      onPress={(event) => {
        haptic('light');
        onPress(event);
      }}
      style={({pressed}) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor,
        opacity: disabled ? 0.4 : pressed ? 0.72 : 1,
        transform: [{scale: pressed ? 0.94 : 1}],
      })}
    >
      <SymbolIcon name={icon} size={Math.round(size / 2)} color={color} />
      {badge && <View pointerEvents="none" style={[styles.buttonDot, {backgroundColor: color}]} />}
    </Pressable>
  );
}

export function InsetGroup({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const {palette} = useTheme();
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, {backgroundColor: palette.card}, style]}>
      {rows.map((row, index) => (
        <React.Fragment key={React.isValidElement(row) ? row.key : index}>
          {index > 0 && <View style={[styles.separator, {backgroundColor: palette.hair}]} />}
          {row}
        </React.Fragment>
      ))}
    </View>
  );
}

export function Sheet({
  visible = true,
  onClose,
  title,
  subtitle,
  headerExtra,
  height = '60%',
  children,
}: {
  visible?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: React.ReactNode;
  height?: DimensionValue;
  children: React.ReactNode;
}) {
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const initialHeight = Math.max(1, Math.round(Dimensions.get('window').height * 0.65));
  const [mounted, setMounted] = useState(visible);
  const [sheetHeight, setSheetHeight] = useState(initialHeight);
  const sheetHeightRef = useRef(initialHeight);
  const translateY = useRef(new Animated.Value(visible && reduced ? 0 : initialHeight)).current;
  const reducedRef = useRef(reduced);
  const onCloseRef = useRef(onClose);
  const closingRef = useRef(false);
  const draggingRef = useRef(false);
  const aliveRef = useRef(true);
  const openedAtRef = useRef(Date.now());
  const animatedOpenRef = useRef(false);

  useLayoutEffect(() => {
    reducedRef.current = reduced;
    onCloseRef.current = onClose;
  }, [reduced, onClose]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      translateY.stopAnimation();
    };
  }, [translateY]);

  useLayoutEffect(() => {
    if (visible) {
      if (!mounted) {
        openedAtRef.current = Date.now();
        closingRef.current = false;
        setMounted(true);
        return;
      }
      draggingRef.current = false;
      if (reduced) {
        closingRef.current = false;
        translateY.stopAnimation();
        translateY.setValue(0);
        return;
      }
      if (!animatedOpenRef.current) {
        const wasClosing = closingRef.current;
        closingRef.current = false;
        animatedOpenRef.current = true;
        if (wasClosing || Date.now() - openedAtRef.current < 250) {
          translateY.stopAnimation();
          if (!wasClosing) translateY.setValue(sheetHeightRef.current);
          Animated.timing(translateY, {
            toValue: 0,
            duration: 360,
            easing: MOTION_EASING,
            useNativeDriver: true,
            isInteraction: false,
          }).start();
        }
      }
      return;
    }

    animatedOpenRef.current = false;
    draggingRef.current = false;
    if (!mounted) {
      closingRef.current = false;
      return;
    }
    if (reduced || closingRef.current) {
      closingRef.current = false;
      translateY.stopAnimation();
      setMounted(false);
      return;
    }
    closingRef.current = true;
    translateY.stopAnimation();
    Animated.timing(translateY, {
      toValue: sheetHeightRef.current,
      duration: 240,
      easing: MOTION_EASING,
      useNativeDriver: true,
      isInteraction: false,
    }).start(() => {
      if (!aliveRef.current || !closingRef.current) return;
      closingRef.current = false;
      setMounted(false);
    });
  }, [visible, mounted, reduced, translateY]);

  const dismiss = useCallback(() => {
    if (closingRef.current) return;
    draggingRef.current = false;
    translateY.stopAnimation();
    if (reducedRef.current) {
      onCloseRef.current();
      return;
    }
    closingRef.current = true;
    Animated.timing(translateY, {
      toValue: sheetHeightRef.current,
      duration: 220,
      easing: MOTION_EASING,
      useNativeDriver: true,
      isInteraction: false,
    }).start(() => {
      if (!aliveRef.current || !closingRef.current) return;
      onCloseRef.current();
    });
  }, [translateY]);

  const handleSheetLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0 && Math.abs(h - sheetHeightRef.current) > 2) {
      sheetHeightRef.current = h;
      setSheetHeight(h);
    }
  }, []);

  const backdropOpacity = useMemo(
    () =>
      translateY.interpolate({
        inputRange: [0, Math.max(1, sheetHeight)],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      }),
    [translateY, sheetHeight],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponderCapture: (_, gesture) =>
          !closingRef.current &&
          gesture.numberActiveTouches === 1 &&
          gesture.dy > 4 &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          draggingRef.current = true;
          translateY.stopAnimation();
        },
        onPanResponderMove: (_, gesture) => {
          if (!draggingRef.current || closingRef.current) return;
          translateY.setValue(gesture.dy >= 0 ? gesture.dy : gesture.dy * 0.18);
        },
        onPanResponderRelease: (_, gesture) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          const targetH = sheetHeightRef.current;
          const shouldDismiss = gesture.dy > Math.min(110, targetH * 0.25) || gesture.vy > 0.55;
          if (shouldDismiss) {
            if (closingRef.current) return;
            if (reducedRef.current) {
              onCloseRef.current();
              return;
            }
            closingRef.current = true;
            const remaining = Math.max(0, targetH - Math.max(0, gesture.dy));
            const speed = Math.max(gesture.vy, 0.9);
            const duration =
              remaining <= 1 ? 0 : Math.max(90, Math.min(220, Math.round(remaining / speed)));
            Animated.timing(translateY, {
              toValue: targetH,
              duration,
              easing: gesture.vy > 0.55 ? Easing.out(Easing.cubic) : MOTION_EASING,
              useNativeDriver: true,
              isInteraction: false,
            }).start(() => {
              if (!aliveRef.current || !closingRef.current) return;
              onCloseRef.current();
            });
          } else if (reducedRef.current) {
            translateY.setValue(0);
          } else {
            Animated.spring(translateY, {
              toValue: 0,
              stiffness: 320,
              damping: 30,
              mass: 1,
              useNativeDriver: true,
              isInteraction: false,
            }).start();
          }
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderTerminate: () => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          if (reducedRef.current) {
            translateY.setValue(0);
          } else {
            Animated.spring(translateY, {
              toValue: 0,
              stiffness: 320,
              damping: 30,
              mass: 1,
              useNativeDriver: true,
              isInteraction: false,
            }).start();
          }
        },
      }),
    [translateY],
  );

  if (!mounted) return null;

  return (
    <Modal transparent animationType="none" visible={mounted} onRequestClose={dismiss}>
      <View style={styles.modal}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={dismiss}>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.backdrop, {opacity: backdropOpacity}]}
          />
        </Pressable>
        <Animated.View
          onLayout={handleSheetLayout}
          style={[styles.sheetContainer, {height, transform: [{translateY}]}]}
        >
          <View pointerEvents="none" style={[styles.sheetSkirt, {backgroundColor: palette.bg}]} />
          <SafeAreaView
            accessibilityViewIsModal
            onAccessibilityEscape={dismiss}
            edges={['bottom', 'left', 'right']}
            style={[styles.sheet, height !== 'auto' && s.grow, {backgroundColor: palette.bg}]}
          >
            <View {...panResponder.panHandlers}>
              <View style={[styles.grabber, {backgroundColor: palette.muted}]} />
              <View style={styles.sheetHeader}>
                <View style={s.grow}>
                  <Text
                    accessibilityRole="header"
                    style={[styles.sheetTitle, {color: palette.ink}]}
                  >
                    {title}
                  </Text>
                  {!!subtitle && (
                    <Text style={[s.muted, {color: palette.secondary}]}>{subtitle}</Text>
                  )}
                </View>
                {headerExtra}
                <IconButton icon="xmark" label={t('close')} onPress={dismiss} size={34} />
              </View>
            </View>
            {children}
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}

export function Button({
  label,
  onPress,
  disabled = false,
  primary,
  danger,
  compact,
  icon,
  id,
}: ButtonProps & {
  compact?: boolean;
  icon?: string;
}) {
  const {palette} = useTheme();
  const {backgroundColor, color} = buttonColors(palette, primary, danger);
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled}}
      disabled={disabled}
      onPress={() => {
        haptic('light');
        onPress();
      }}
      style={({pressed}) => [
        styles.button,
        {
          backgroundColor,
          minHeight: compact ? 32 : 44,
          paddingHorizontal: compact ? 11 : 17,
          opacity: disabled ? 0.4 : pressed ? 0.72 : 1,
        },
      ]}
    >
      {icon && <SymbolIcon name={icon} size={compact ? 14 : 16} color={color} />}
      <Text style={{color, fontSize: compact ? 13 : 15, fontWeight: '600'}}>{label}</Text>
    </Pressable>
  );
}

export function Row({
  title,
  sub,
  preview,
  time,
  unread,
  action,
  long,
  id,
  disabled,
  warn = false,
  grouped,
  icon,
  accessibilityValue,
  badge,
  dot,
  expanded,
  trailing,
}: {
  title: string;
  sub?: string;
  preview?: string;
  time?: string;
  unread?: boolean;
  action: () => void;
  long?: (event: GestureResponderEvent) => void;
  id?: string;
  disabled?: boolean;
  warn?: boolean;
  grouped?: boolean;
  icon?: string | React.ReactElement;
  accessibilityValue?: string;
  badge?: string;
  dot?: boolean;
  expanded?: boolean;
  trailing?: React.ReactNode;
}) {
  useI18n();
  const {palette} = useTheme();
  const attention = warn || badge === t('pending') || badge === t('awaitingApproval');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={
        disabled === undefined && expanded === undefined ? undefined : {disabled, expanded}
      }
      accessibilityValue={accessibilityValue ? {text: accessibilityValue} : undefined}
      accessibilityLabel={[
        title,
        preview,
        time,
        sub,
        badge,
        unread && t('unread'),
        dot && t('online'),
      ]
        .filter(Boolean)
        .join(t('separatorSpoken'))}
      testID={id}
      disabled={disabled}
      onPress={action}
      onLongPress={long}
      style={({pressed}) => [
        styles.row,
        {
          borderRadius: grouped ? 0 : 16,
          backgroundColor: pressed
            ? palette.fill
            : warn && !grouped
            ? palette.warnBg
            : palette.card,
          opacity: disabled ? 0.5 : undefined,
        },
        ...(pressed && long ? [{transform: [{scale: 0.988}]}] : []),
      ]}
    >
      {!!icon && (
        <View style={[styles.rowIcon, {backgroundColor: palette.fillSoft}]}>
          {typeof icon === 'string' ? (
            <SymbolIcon name={icon} size={22} color={palette.ink} />
          ) : (
            icon
          )}
        </View>
      )}
      <View style={[s.grow, styles.rowBody]}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[s.label, {color: palette.ink}]}>
          {title}
        </Text>
        {!!preview && (
          <Text numberOfLines={1} style={[s.muted, {color: palette.secondary}]}>
            {preview}
          </Text>
        )}
        {!!sub && (
          <Text numberOfLines={1} style={[s.muted, {color: palette.muted}]}>
            {sub}
          </Text>
        )}
      </View>
      {!!time && (
        <Text numberOfLines={1} style={{fontSize: 11, color: palette.muted}}>
          {time}
        </Text>
      )}
      {!!unread && !attention && <View style={[styles.dot, {backgroundColor: palette.ink}]} />}
      {!!badge && (
        <Text
          style={[
            styles.pill,
            {
              backgroundColor: attention ? palette.warnBg : palette.fill,
              color: attention ? palette.warn : palette.secondary,
            },
          ]}
        >
          {badge}
        </Text>
      )}
      {dot && <View style={[styles.dot, {backgroundColor: palette.live}]} />}
      {trailing ?? (
        <SymbolIcon
          name={expanded ? 'chevron.down' : 'chevron.right'}
          size={13}
          color={palette.muted}
        />
      )}
    </Pressable>
  );
}

export function Tabs<Name extends string>({
  names,
  selected,
  select,
  label = (name) => name,
}: {
  names: readonly Name[];
  selected: Name;
  select: (name: Name) => void;
  label?: (name: Name) => string;
}) {
  const {palette, dark} = useTheme();
  const reduced = useReduceMotion();
  const [layouts, setLayouts] = useState<Partial<Record<Name, {x: number; width: number}>>>({});
  const capsuleX = useRef(new Animated.Value(0)).current;
  const capsuleScale = useRef(new Animated.Value(1)).current;
  const stretch = useRef(new Animated.Value(1)).current;
  const positionedRef = useRef(false);
  const prevSelectedRef = useRef<Name>(selected);

  const totalScaleX = useMemo(
    () => Animated.multiply(capsuleScale, stretch),
    [capsuleScale, stretch],
  );

  const activeLayout = layouts[selected];
  const baseWidth = useMemo(() => {
    for (const name of names) {
      const w = layouts[name]?.width;
      if (typeof w === 'number' && w > 0) return w;
    }
    return 0;
  }, [names, layouts]);

  const hasMeasured = !!activeLayout && activeLayout.width > 0 && baseWidth > 0;

  useEffect(
    () => () => {
      capsuleX.stopAnimation();
      capsuleScale.stopAnimation();
      stretch.stopAnimation();
    },
    [capsuleX, capsuleScale, stretch],
  );

  useLayoutEffect(() => {
    const prevSelected = prevSelectedRef.current;
    prevSelectedRef.current = selected;

    if (!activeLayout || activeLayout.width <= 0 || baseWidth <= 0) {
      positionedRef.current = false;
      return;
    }

    const targetX = activeLayout.x + activeLayout.width / 2 - baseWidth / 2;
    const targetScale = activeLayout.width / baseWidth;

    if (reduced || !positionedRef.current || prevSelected === selected) {
      capsuleX.stopAnimation();
      capsuleScale.stopAnimation();
      stretch.stopAnimation();
      capsuleX.setValue(targetX);
      capsuleScale.setValue(targetScale);
      stretch.setValue(1);
      positionedRef.current = true;
      return;
    }

    capsuleX.stopAnimation();
    capsuleScale.stopAnimation();
    stretch.stopAnimation();
    Animated.parallel([
      Animated.timing(capsuleX, {
        toValue: targetX,
        duration: 340,
        easing: MOTION_EASING,
        useNativeDriver: true,
        isInteraction: false,
      }),
      Animated.timing(capsuleScale, {
        toValue: targetScale,
        duration: 340,
        easing: MOTION_EASING,
        useNativeDriver: true,
        isInteraction: false,
      }),
      Animated.sequence([
        Animated.timing(stretch, {
          toValue: 1.11,
          duration: 115,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(stretch, {
          toValue: 1,
          duration: 225,
          easing: MOTION_EASING,
          useNativeDriver: true,
          isInteraction: false,
        }),
      ]),
    ]).start();
  }, [activeLayout, baseWidth, selected, reduced, capsuleX, capsuleScale, stretch]);

  const segmentColors = {
    backgroundColor: dark ? palette.elevated : palette.card,
    borderColor: palette.hair,
  };

  return (
    <View style={[s.tabs, {backgroundColor: palette.fill}]}>
      {hasMeasured && (
        <Animated.View
          accessible={false}
          pointerEvents="none"
          style={[
            styles.tabCapsule,
            styles.segment,
            segmentColors,
            {
              width: baseWidth,
              transform: [{translateX: capsuleX}, {scaleX: totalScaleX}],
            },
          ]}
        />
      )}
      {names.map((name) => (
        <Pressable
          key={name}
          testID={'tab.' + name}
          accessibilityRole="tab"
          accessibilityState={{selected: name === selected}}
          onLayout={(event) => {
            const {x, width} = event.nativeEvent.layout;
            if (width <= 0) return;
            setLayouts((prev) => {
              const existing = prev[name];
              if (
                existing &&
                Math.abs(existing.x - x) <= 0.5 &&
                Math.abs(existing.width - width) <= 0.5
              ) {
                return prev;
              }
              return {...prev, [name]: {x, width}};
            });
          }}
          onPress={() => {
            haptic('selection');
            select(name);
          }}
          style={[s.tab, !hasMeasured && name === selected && [styles.segment, segmentColors]]}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
            style={{color: name === selected ? palette.ink : palette.secondary, fontWeight: '600'}}
          >
            {label(name)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Field({
  icon,
  onClear,
  style,
  ...props
}: TextInputProps & {icon?: string; onClear?: () => void}) {
  useI18n();
  const {palette, dark} = useTheme();
  const decorated = !!icon || !!onClear;
  const input = (
    <TextInput
      placeholderTextColor={palette.muted}
      keyboardAppearance={dark ? 'dark' : 'light'}
      selectionColor={palette.ink}
      {...props}
      style={[
        s.input,
        {backgroundColor: palette.fill, color: palette.ink},
        decorated && styles.innerInput,
        style,
      ]}
    />
  );
  if (!decorated) return input;
  return (
    <View style={[styles.field, {backgroundColor: palette.fill}]}>
      {!!icon && <SymbolIcon name={icon} size={17} color={palette.muted} />}
      {input}
      {onClear && props.editable !== false && props.value !== '' && (
        <IconButton icon="xmark.circle.fill" label={t('clear')} size={32} onPress={onClear} />
      )}
    </View>
  );
}

export function Section({children}: {children: React.ReactNode}) {
  const {palette} = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.groupTitle, {color: palette.muted}]}>
      {children}
    </Text>
  );
}

export function Loading() {
  useI18n();
  const {palette} = useTheme();
  return (
    <View style={s.center}>
      <ActivityIndicator accessibilityLabel={t('loading')} color={palette.ink} />
    </View>
  );
}
export const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

const styles = StyleSheet.create({
  group: {borderRadius: 16, overflow: 'hidden'},
  separator: {height: StyleSheet.hairlineWidth, marginLeft: 16},
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 5,
    borderRadius: 22,
  },
  buttonDot: {position: 'absolute', right: 1, top: 1, width: 7, height: 7, borderRadius: 4},
  modal: {flex: 1, justifyContent: 'flex-end'},
  backdrop: {backgroundColor: 'rgba(0,0,0,0.38)'},
  sheetContainer: {maxHeight: '95%'},
  sheetSkirt: {position: 'absolute', left: 0, right: 0, bottom: -80, height: 80},
  sheet: {overflow: 'hidden', borderTopLeftRadius: 24, borderTopRightRadius: 24},
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    marginTop: 8,
    borderRadius: 3,
    opacity: 0.55,
  },
  sheetHeader: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  sheetTitle: {fontSize: 20, fontWeight: '600'},
  row: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowBody: {minWidth: 0},
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    flexShrink: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pill: {
    fontSize: 12,
    fontWeight: '600',
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  dot: {width: 7, height: 7, borderRadius: 4},
  tabCapsule: {
    position: 'absolute',
    left: 0,
    top: 2,
    bottom: 2,
    borderRadius: 8,
  },
  segment: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.14,
    shadowRadius: 2,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    borderRadius: 12,
    gap: 5,
  },
  innerInput: {flex: 1, paddingHorizontal: 0},
  groupTitle: {
    fontSize: 13,
    fontWeight: '600',
    textTransform: 'uppercase',
    paddingHorizontal: 14,
    marginTop: 14,
    marginBottom: 4,
  },
});
