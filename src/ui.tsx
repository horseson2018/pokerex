import {t, useI18n} from './i18n';
import React from 'react';
import {
  ActivityIndicator,
  Appearance,
  DynamicColorIOS,
  Modal,
  Platform,
  Pressable,
  processColor,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
  type DimensionValue,
  type GestureResponderEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import FerrySymbol from '../specs/FerrySymbolNativeComponent';
import {darkPalette, haptic, lightPalette, useTheme, type Palette} from './theme';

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
  heading: {fontSize: 34, fontWeight: '700', color: adaptive('ink'), letterSpacing: -1},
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
  mono: {fontFamily: 'Menlo', fontSize: 13, color: adaptive('ink')},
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
}: ButtonProps & {icon: string; badge?: boolean; size?: number; darkSurface?: boolean}) {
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
      onPress={() => {
        haptic('light');
        onPress();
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
  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <View style={styles.modal}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
        <SafeAreaView
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          edges={['bottom', 'left', 'right']}
          style={[styles.sheet, {height, backgroundColor: palette.bg}]}
        >
          <View style={[styles.grabber, {backgroundColor: palette.muted}]} />
          <View style={styles.sheetHeader}>
            <View style={s.grow}>
              <Text accessibilityRole="header" style={[styles.sheetTitle, {color: palette.ink}]}>
                {title}
              </Text>
              {!!subtitle && <Text style={[s.muted, {color: palette.secondary}]}>{subtitle}</Text>}
            </View>
            {headerExtra}
            <IconButton icon="xmark" label={t('close')} onPress={onClose} size={34} />
          </View>
          {children}
        </SafeAreaView>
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
  warn = false,
  grouped,
  icon,
  tag,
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
  warn?: boolean;
  grouped?: boolean;
  icon?: string;
  tag?: string;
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
      accessibilityState={expanded === undefined ? undefined : {expanded}}
      accessibilityLabel={[
        title,
        tag,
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
          transform: pressed && long ? [{scale: 0.988}] : undefined,
        },
      ]}
    >
      {!!icon && (
        <View style={[styles.rowIcon, {backgroundColor: palette.fillSoft}]}>
          <SymbolIcon name={icon} color={palette.ink} />
        </View>
      )}
      <View style={[s.grow, styles.rowBody]}>
        <View style={styles.titleLine}>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[s.label, {color: palette.ink, flexShrink: 1}]}
          >
            {title}
          </Text>
          {!!tag && (
            <Text
              numberOfLines={1}
              style={[
                styles.pill,
                {color: palette.secondary, backgroundColor: palette.fill, flexShrink: 0},
              ]}
            >
              {tag}
            </Text>
          )}
        </View>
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
  return (
    <View style={[s.tabs, {backgroundColor: palette.fill}]}>
      {names.map((name) => (
        <Pressable
          key={name}
          testID={'tab.' + name}
          accessibilityRole="tab"
          accessibilityState={{selected: name === selected}}
          onPress={() => {
            haptic('selection');
            select(name);
          }}
          style={[
            s.tab,
            name === selected && [
              styles.segment,
              {backgroundColor: dark ? palette.elevated : palette.card, borderColor: palette.hair},
            ],
          ]}
        >
          <Text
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
  modal: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)'},
  sheet: {maxHeight: '95%', overflow: 'hidden', borderTopLeftRadius: 24, borderTopRightRadius: 24},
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
  rowIcon: {width: 32, height: 32, borderRadius: 8, justifyContent: 'center', alignItems: 'center'},
  titleLine: {flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0},
  pill: {
    fontSize: 12,
    fontWeight: '600',
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  dot: {width: 7, height: 7, borderRadius: 4},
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
