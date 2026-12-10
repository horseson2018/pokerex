import {t, useI18n} from './i18n';
import React, {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, TextInput, View} from 'react-native';
import {Text} from './text';
import Native from '../specs/NativeFerry';
import {ImageTray, type AttachmentUpdate} from './ImageTray';
import type {PendingAttachment, WidthMode} from './types';
import {phone} from './store';
import {haptic, monoFont, useTheme} from './theme';
import {SymbolIcon} from './ui';

export const FONT_SCALES = [0.7, 0.85, 1, 1.15, 1.3, 1.45, 1.6] as const;
export const MAX_LINE_HISTORY = 30;

export function clampFontScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  let nearest: number = FONT_SCALES[0];
  for (const candidate of FONT_SCALES) {
    if (Math.abs(candidate - scale) < Math.abs(nearest - scale)) nearest = candidate;
  }
  return nearest;
}

export function stepFontScale(scale: number, delta: -1 | 1): number {
  const current = clampFontScale(scale);
  const index = FONT_SCALES.indexOf(current as (typeof FONT_SCALES)[number]);
  const nextIndex = Math.max(0, Math.min(FONT_SCALES.length - 1, index + delta));
  return FONT_SCALES[nextIndex];
}

export function pushLineHistory(entries: readonly string[], submitted: string): readonly string[] {
  if (!submitted.trim() || entries[entries.length - 1] === submitted) return entries;
  return [...entries, submitted].slice(-MAX_LINE_HISTORY);
}

export function navigateLineHistory(
  entries: readonly string[],
  cursor: number,
  currentText: string,
  savedDraft: string,
  direction: 'prev' | 'next',
): {cursor: number; text: string; savedDraft: string} | null {
  if (direction === 'prev') {
    if (!entries.length || cursor <= 0) return null;
    const nextSaved = cursor >= entries.length ? currentText : savedDraft;
    const nextCursor = Math.min(entries.length, cursor) - 1;
    return {cursor: nextCursor, text: entries[nextCursor], savedDraft: nextSaved};
  }
  if (cursor >= entries.length) return null;
  const nextCursor = cursor + 1;
  const nextText = nextCursor >= entries.length ? savedDraft : entries[nextCursor];
  return {cursor: nextCursor, text: nextText, savedDraft};
}

const keys = [
  ['Esc', 'escape'],
  ['Tab', 'tab'],
  ['←', 'left'],
  ['↑', 'up'],
  ['↓', 'down'],
  ['→', 'right'],
  ['↵', 'enter'],
] as const;

/**
 * Second key row. The companion only accepts `enter|escape|tab|backspace|arrows|ctrl+[a-z]`
 * (see pokerex-cli host/rex.mjs), so every entry here must stay inside that allowlist.
 */
export const EXTRA_KEYS = [
  {label: '⌫', key: 'backspace', combo: 'Backspace'},
  {label: '^D', key: 'ctrl+d', combo: 'Ctrl+D'},
  {label: '^Z', key: 'ctrl+z', combo: 'Ctrl+Z'},
  {label: '^L', key: 'ctrl+l', combo: 'Ctrl+L'},
  {label: '^R', key: 'ctrl+r', combo: 'Ctrl+R'},
  {label: '^A', key: 'ctrl+a', combo: 'Ctrl+A'},
  {label: '^E', key: 'ctrl+e', combo: 'Ctrl+E'},
  {label: '^U', key: 'ctrl+u', combo: 'Ctrl+U'},
  {label: '^W', key: 'ctrl+w', combo: 'Ctrl+W'},
] as const;

const allowedKey = /^(enter|escape|tab|backspace|up|down|left|right|ctrl\+[a-z])$/;

/** Mirrors the companion's named-key allowlist so the UI never offers a key it rejects. */
export function isAllowedKey(key: string): boolean {
  return allowedKey.test(key);
}

function Keycap({
  label,
  accessibilityLabel,
  id,
  disabled,
  selected,
  onPress,
  icon,
}: {
  label: string;
  accessibilityLabel?: string;
  id?: string;
  disabled: boolean;
  selected?: boolean;
  onPress: () => void;
  icon?: string;
}) {
  const {palette} = useTheme();
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled, selected}}
      disabled={disabled}
      onPress={() => {
        haptic('light');
        onPress();
      }}
      style={({pressed}) => [
        styles.key,
        {
          backgroundColor: selected ? '#444747' : palette.terminalKey,
          opacity: disabled ? 0.4 : pressed ? 0.65 : 1,
        },
      ]}
    >
      {icon ? (
        <SymbolIcon name={icon} size={17} color={palette.terminalInk} />
      ) : (
        <Text style={[styles.legend, {color: palette.terminalInk}]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function TerminalControls({
  inputRef,
  agent,
  line,
  setLine,
  ready,
  submit,
  sendKey,
  ctrl,
  toggleCtrl,
  keyboard,
  toggleKeyboard,
  widthMode = 'auto',
  altScreen = false,
  followingScreen = false,
  cycleWidthMode,
  fontScale = 1,
  onChangeFontScale,
  history = [],
  onRecordHistory,
  openSnippets,
}: {
  inputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
  agent: boolean;
  line: boolean;
  setLine: (v: boolean) => void;
  ready: boolean;
  submit: (text: string, items: PendingAttachment[], update: AttachmentUpdate) => Promise<void>;
  sendKey: (key: string) => void;
  ctrl: boolean;
  toggleCtrl: () => void;
  keyboard: boolean;
  toggleKeyboard: () => void;
  widthMode?: WidthMode;
  altScreen?: boolean;
  followingScreen?: boolean;
  cycleWidthMode?: () => void;
  fontScale?: number;
  onChangeFontScale?: (next: number) => void;
  history?: readonly string[];
  onRecordHistory?: (entry: string) => void;
  openSnippets?: () => void;
}) {
  useI18n();
  const {palette} = useTheme();
  const [text, setText] = useState(''),
    [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [picking, setPicking] = useState(false);
  const [moreKeys, setMoreKeys] = useState(false);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [savedDraft, setSavedDraft] = useState('');
  const historyCursor = historyIndex ?? history.length;
  useEffect(() => {
    setHistoryIndex(null);
  }, [history.length]);
  const lock = useRef(false);
  const canSend = (!!text || attachments.length > 0) && ready && !sending && !picking;
  const canPick = ready && !sending && !picking && attachments.length < 4;
  const clampedScale = clampFontScale(fontScale);
  const atMinScale = clampedScale <= FONT_SCALES[0];
  const atMaxScale = clampedScale >= FONT_SCALES[FONT_SCALES.length - 1];
  const canPrevHistory = !sending && !picking && history.length > 0 && historyCursor > 0;
  const canNextHistory = !sending && !picking && historyCursor < history.length;

  function recallHistory(direction: 'prev' | 'next') {
    const stepped = navigateLineHistory(history, historyCursor, text, savedDraft, direction);
    if (!stepped) return;
    haptic('selection');
    setHistoryIndex(stepped.cursor === history.length ? null : stepped.cursor);
    setSavedDraft(stepped.savedDraft);
    setText(stepped.text);
  }

  async function chooseAttachment(kind: 'photo' | 'file') {
    if (lock.current || !canPick) return;
    lock.current = true;
    setPicking(true);
    try {
      const limit = 4 - attachments.length;
      const picked =
        kind === 'photo' ? await phone.pickImages(limit) : await phone.pickFiles(limit);
      const added = picked.map((file) => ({
        ...file,
        localId: Native.uuid(),
        status: 'ready' as const,
      }));
      setAttachments((current) => [...current, ...added]);
    } catch (e) {
      phone.report(e);
    } finally {
      lock.current = false;
      setPicking(false);
    }
  }
  async function send() {
    if (lock.current || !canSend) return;
    lock.current = true;
    setSending(true);
    try {
      const submitted = text;
      await submit(submitted, attachments, (id, changes) =>
        setAttachments((items) =>
          items.map((item) => (item.localId === id ? {...item, ...changes} : item)),
        ),
      );
      if (submitted.trim()) onRecordHistory?.(submitted);
      setText('');
      setHistoryIndex(null);
      setSavedDraft('');
      setAttachments([]);
      haptic('light');
    } catch (e) {
      phone.report(e);
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  return (
    <View
      onTouchStart={(event) => event.stopPropagation()}
      style={[styles.bar, {backgroundColor: palette.terminalBar}]}
    >
      <View style={styles.modeRow}>
        <View style={styles.tabs}>
          {['逐键', '整行'].map((label) => {
            const next = label === '整行';
            const selected = next === line;
            return (
              <Pressable
                key={t(next ? 'byLine' : 'byKey')}
                testID={'tab.' + label}
                accessibilityRole="tab"
                accessibilityState={{selected, disabled: sending || picking}}
                disabled={sending || picking}
                hitSlop={{top: 3, bottom: 3}}
                style={[styles.tab, selected && styles.selectedTab]}
                onPress={() => {
                  if (next !== line) {
                    haptic('selection');
                    setLine(next);
                  }
                }}
              >
                <Text style={[styles.tabText, {color: selected ? palette.terminalInk : '#A9AAAA'}]}>
                  {t(next ? 'byLine' : 'byKey')}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.rightControls}>
          {openSnippets && (
            <Pressable
              testID="tty.snippets"
              accessibilityRole="button"
              accessibilityLabel={t('snippets')}
              disabled={sending || picking}
              hitSlop={{top: 4, bottom: 4, left: 4, right: 4}}
              onPress={() => {
                haptic('selection');
                openSnippets();
              }}
              style={({pressed}) => [styles.snippetPill, pressed && {opacity: 0.65}]}
            >
              <SymbolIcon name="text.append" size={14} color={palette.terminalInk} />
            </Pressable>
          )}
          {onChangeFontScale && (
            <View style={styles.scaleGroup}>
              <Pressable
                testID="tty.fontOut"
                accessibilityRole="button"
                accessibilityLabel={t('decreaseFontSize')}
                accessibilityState={{disabled: atMinScale}}
                disabled={atMinScale}
                hitSlop={{top: 4, bottom: 4, left: 4, right: 2}}
                onPress={() => {
                  haptic('selection');
                  onChangeFontScale(stepFontScale(clampedScale, -1));
                }}
                style={({pressed}) => [
                  styles.scaleStep,
                  {opacity: atMinScale ? 0.35 : pressed ? 0.65 : 1},
                ]}
              >
                <Text style={[styles.scaleLabel, {color: palette.terminalInk}]}>A-</Text>
              </Pressable>
              <Pressable
                testID="tty.fontReset"
                accessibilityRole="button"
                accessibilityLabel={t('resetFontSize')}
                accessibilityState={{disabled: clampedScale === 1}}
                disabled={clampedScale === 1}
                hitSlop={{top: 4, bottom: 4}}
                onPress={() => {
                  haptic('selection');
                  onChangeFontScale(1);
                }}
                style={({pressed}) => [
                  styles.scaleValue,
                  clampedScale !== 1 && styles.selectedTab,
                  pressed && {opacity: 0.65},
                ]}
              >
                <Text
                  style={[
                    styles.scalePercent,
                    {color: clampedScale === 1 ? '#A9AAAA' : palette.terminalInk},
                  ]}
                >
                  {`${Math.round(clampedScale * 100)}%`}
                </Text>
              </Pressable>
              <Pressable
                testID="tty.fontIn"
                accessibilityRole="button"
                accessibilityLabel={t('increaseFontSize')}
                accessibilityState={{disabled: atMaxScale}}
                disabled={atMaxScale}
                hitSlop={{top: 4, bottom: 4, left: 2, right: 4}}
                onPress={() => {
                  haptic('selection');
                  onChangeFontScale(stepFontScale(clampedScale, 1));
                }}
                style={({pressed}) => [
                  styles.scaleStep,
                  {opacity: atMaxScale ? 0.35 : pressed ? 0.65 : 1},
                ]}
              >
                <Text style={[styles.scaleLabel, {color: palette.terminalInk}]}>A+</Text>
              </Pressable>
            </View>
          )}
          {cycleWidthMode && (
            <Pressable
              testID="tty.widthMode"
              accessibilityRole="button"
              accessibilityLabel={t('terminalLayout')}
              hitSlop={{top: 4, bottom: 4, left: 4, right: 4}}
              onPress={() => {
                haptic('selection');
                cycleWidthMode();
              }}
              style={({pressed}) => [
                styles.widthPill,
                widthMode !== 'auto' && styles.selectedTab,
                pressed && {opacity: 0.65},
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  {color: widthMode === 'auto' ? '#A9AAAA' : palette.terminalInk},
                ]}
              >
                {widthMode === 'auto'
                  ? followingScreen
                    ? t('autoFollowScreen')
                    : altScreen
                    ? t('autoFitScreen')
                    : t('autoWrap')
                  : widthMode === 'fit'
                  ? t('fitScreen')
                  : widthMode === 'original'
                  ? t('originalWidth')
                  : t('forceWrap')}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      {line && !!attachments.length && (
        <ImageTray
          images={attachments}
          disabled={sending || picking}
          onRemove={(id) => setAttachments((items) => items.filter((item) => item.localId !== id))}
        />
      )}
      {line ? (
        <View style={[styles.editor, {backgroundColor: palette.terminalKey}]}>
          <Pressable
            testID="tty.photo"
            accessibilityRole="button"
            accessibilityLabel={t('addPhoto')}
            disabled={!canPick}
            style={styles.attach}
            onPress={() => chooseAttachment('photo')}
          >
            <SymbolIcon
              name="photo"
              size={19}
              color={canPick ? palette.terminalInk : palette.muted}
            />
          </Pressable>
          <Pressable
            testID="tty.attach"
            accessibilityRole="button"
            accessibilityLabel={t('addFile')}
            disabled={!canPick}
            style={styles.attach}
            onPress={() => chooseAttachment('file')}
          >
            <SymbolIcon
              name="paperclip"
              size={19}
              color={canPick ? palette.terminalInk : palette.muted}
            />
          </Pressable>
          <TextInput
            ref={inputRef}
            testID="tty.line"
            multiline
            value={text}
            editable={!sending}
            onChangeText={(next) => {
              setText(next);
              setHistoryIndex(null);
              setSavedDraft(next);
            }}
            accessibilityLabel={t('terminalLineInput')}
            placeholder={t('terminalPlaceholder')}
            placeholderTextColor="#A9AAAA"
            keyboardAppearance="dark"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={[styles.input, {color: palette.terminalInk}]}
          />
          {history.length > 0 && (
            <View style={styles.historyBtns}>
              <Pressable
                testID="tty.historyPrev"
                accessibilityRole="button"
                accessibilityLabel={t('previousCommand')}
                accessibilityState={{disabled: !canPrevHistory}}
                disabled={!canPrevHistory}
                hitSlop={3}
                onPress={() => recallHistory('prev')}
                style={({pressed}) => [
                  styles.historyBtn,
                  {opacity: !canPrevHistory ? 0.35 : pressed ? 0.65 : 1},
                ]}
              >
                <SymbolIcon name="chevron.up" size={14} color={palette.terminalInk} />
              </Pressable>
              <Pressable
                testID="tty.historyNext"
                accessibilityRole="button"
                accessibilityLabel={t('nextCommand')}
                accessibilityState={{disabled: !canNextHistory}}
                disabled={!canNextHistory}
                hitSlop={3}
                onPress={() => recallHistory('next')}
                style={({pressed}) => [
                  styles.historyBtn,
                  {opacity: !canNextHistory ? 0.35 : pressed ? 0.65 : 1},
                ]}
              >
                <SymbolIcon name="chevron.down" size={14} color={palette.terminalInk} />
              </Pressable>
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            testID="tty.submit"
            accessibilityLabel={
              attachments.length && !text.trim() && !agent
                ? t('insertAttachmentPath')
                : t('sendAndEnter')
            }
            accessibilityState={{disabled: !canSend}}
            disabled={!canSend}
            hitSlop={4}
            onPress={send}
            style={({pressed}) => [
              styles.send,
              {backgroundColor: palette.terminalInk, opacity: !canSend ? 0.4 : pressed ? 0.7 : 1},
            ]}
          >
            <SymbolIcon name="arrow.up" size={18} weight="bold" color={palette.terminalBg} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.keyRows}>
          <View style={styles.keys}>
            {keys.map(([label, key]) => (
              <Keycap
                key={key}
                label={label}
                id={'key.' + key}
                disabled={!ready}
                onPress={() => sendKey(key)}
              />
            ))}
            <Keycap
              id="key.ctrl+c"
              label="^C"
              accessibilityLabel={t('sendCtrlC')}
              disabled={!ready}
              onPress={() => sendKey('ctrl+c')}
            />
            <Keycap
              id="key.ctrl"
              label="Ctrl"
              selected={ctrl}
              disabled={!ready}
              onPress={toggleCtrl}
            />
            <Keycap
              id="tty.moreKeys"
              label={t('moreKeys')}
              icon="ellipsis"
              selected={moreKeys}
              disabled={!ready}
              onPress={() => setMoreKeys((open) => !open)}
            />
            <Keycap
              id="tty.keyboard"
              label={t('keyboard')}
              icon="keyboard"
              selected={keyboard}
              disabled={!ready}
              onPress={toggleKeyboard}
            />
          </View>
          {moreKeys && (
            <View testID="tty.extraKeys" style={styles.keys}>
              {EXTRA_KEYS.map(({label, key, combo}) => (
                <Keycap
                  key={key}
                  label={label}
                  id={'key.' + key}
                  accessibilityLabel={t('sendKeyCombo', {combo})}
                  disabled={!ready}
                  onPress={() => sendKey(key)}
                />
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#363838',
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scaleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    padding: 2,
    backgroundColor: '#1E2020',
  },
  scaleStep: {
    minHeight: 24,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  scaleValue: {
    minHeight: 24,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  scaleLabel: {fontFamily: monoFont, fontSize: 11, fontWeight: '600'},
  scalePercent: {fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums']},
  tabs: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 2,
    backgroundColor: '#1E2020',
  },
  tab: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 24,
    paddingHorizontal: 13,
    borderRadius: 12,
  },
  widthPill: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: '#1E2020',
  },
  selectedTab: {backgroundColor: '#343636'},
  tabText: {fontSize: 12, fontWeight: '600'},
  keyRows: {gap: 4},
  keys: {flexDirection: 'row', flexWrap: 'wrap', gap: 4},
  snippetPill: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 28,
    minWidth: 32,
    paddingHorizontal: 8,
    borderRadius: 14,
    backgroundColor: '#1E2020',
  },
  key: {
    flexGrow: 1,
    minWidth: 28,
    minHeight: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  legend: {fontFamily: monoFont, fontSize: 13},
  editor: {flexDirection: 'row', alignItems: 'flex-end', gap: 4, padding: 4, borderRadius: 21},
  attach: {width: 34, height: 36, alignItems: 'center', justifyContent: 'center'},
  historyBtns: {flexDirection: 'row', alignItems: 'center', height: 36},
  historyBtn: {width: 28, height: 36, alignItems: 'center', justifyContent: 'center'},
  send: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  input: {
    flex: 1,
    fontFamily: monoFont,
    fontSize: 15,
    minHeight: 36,
    maxHeight: 96,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
});
