import {t, useI18n} from './i18n';
import React, {useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import Native from '../specs/NativeFerry';
import {ImageTray, type AttachmentUpdate} from './ImageTray';
import type {PendingAttachment, WidthMode} from './types';
import {phone} from './store';
import {haptic, useTheme} from './theme';
import {SymbolIcon} from './ui';

const keys = [
  ['Esc', 'escape'],
  ['Tab', 'tab'],
  ['←', 'left'],
  ['↑', 'up'],
  ['↓', 'down'],
  ['→', 'right'],
  ['↵', 'enter'],
] as const;

function Keycap({
  label,
  id,
  disabled,
  selected,
  onPress,
  icon,
}: {
  label: string;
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
      accessibilityLabel={label}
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
}) {
  useI18n();
  const {palette} = useTheme();
  const [text, setText] = useState(''),
    [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [picking, setPicking] = useState(false);
  const lock = useRef(false);
  const canSend = (!!text || attachments.length > 0) && ready && !sending && !picking;
  const canPick = ready && !sending && !picking && attachments.length < 4;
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
      await submit(text, attachments, (id, changes) =>
        setAttachments((items) =>
          items.map((item) => (item.localId === id ? {...item, ...changes} : item)),
        ),
      );
      setText('');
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
            onChangeText={setText}
            accessibilityLabel={t('terminalLineInput')}
            placeholder={t('terminalPlaceholder')}
            placeholderTextColor="#A9AAAA"
            keyboardAppearance="dark"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={[styles.input, {color: palette.terminalInk}]}
          />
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
          <Keycap label="Ctrl" selected={ctrl} disabled={!ready} onPress={toggleCtrl} />
          <Keycap
            id="tty.keyboard"
            label={t('keyboard')}
            icon="keyboard"
            selected={keyboard}
            disabled={!ready}
            onPress={toggleKeyboard}
          />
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
    paddingHorizontal: 15,
    borderRadius: 12,
  },
  widthPill: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: '#1E2020',
  },
  selectedTab: {backgroundColor: '#343636'},
  tabText: {fontSize: 12, fontWeight: '600'},
  keys: {flexDirection: 'row', flexWrap: 'wrap', gap: 4},
  key: {
    flexGrow: 1,
    minWidth: 30,
    minHeight: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  legend: {fontFamily: 'Menlo', fontSize: 13},
  editor: {flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 4, borderRadius: 21},
  attach: {width: 36, height: 36, alignItems: 'center', justifyContent: 'center'},
  send: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  input: {
    flex: 1,
    fontFamily: 'Menlo',
    fontSize: 15,
    minHeight: 36,
    maxHeight: 96,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
});
