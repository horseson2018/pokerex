import {localizeMessage, t, useI18n, type MessageKey} from './i18n';
import React from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Text} from './text';
import {monoFont, useTheme} from './theme';
import type {QueuedDraft, SlashCommand} from './types';
import {Button, IconButton, InsetGroup, s} from './ui';

const descriptions = {
  '/compact': 'compactContext',
  '/clear': 'clearSession',
  '/status': 'viewStatus',
  '/review': 'reviewChanges',
  '/model': 'chooseModel',
  '/plan': 'planTask',
} as const satisfies Record<string, MessageKey>;
export const defaultCommands: SlashCommand[] = Object.keys(descriptions).map((name) => ({name}));
function describeCommand({name, description}: SlashCommand) {
  if (description) return localizeMessage(description);
  const key = descriptions[name as keyof typeof descriptions];
  return key ? t(key) : undefined;
}

export function extractPreviewUrls(text: string, macHost: string): string[] {
  const urls = new Set<string>();
  const links =
    /(?:https?:\/\/)?(localhost|0\.0\.0\.0|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|(?:[a-z\d-]+\.)+local):(\d{1,5})([/?#][^\s<>"'`，。；]*)?/gi;
  for (const match of text.matchAll(links)) {
    const start = match.index ?? 0;
    const before = text.slice(0, start);
    const after = text.charAt(start + match[0].length);
    if (/[\w@./:-]$/.test(before) || /[\w@:%-]/.test(after)) continue;
    if (/(?:^|[\s$`])curl\b[^\n|;&]*$/i.test(before)) continue;
    const host = match[1].toLowerCase();
    if (
      +match[2] > 65535 ||
      +match[2] < 1 ||
      (/^[\d.]+$/.test(host) && host.split('.').some((n) => +n > 255))
    )
      continue;
    // Loopback and wildcard binds are only reachable from the phone through the Mac's LAN host.
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
    const lan = loopback ? macHost : host;
    if (!lan || !/^[a-z\d.-]+$/i.test(lan) || /^(?:0\.|127\.|localhost$)/i.test(lan)) continue;
    const protocol = /^https:\/\//i.test(match[0]) ? 'https://' : 'http://';
    const path = (match[3] ?? '').replace(/[.,;:!?)\]}]+$/, '');
    urls.add(protocol + lan + ':' + match[2] + path);
  }
  return [...urls];
}

export function SlashMenu({
  draft,
  commands,
  fill,
  send,
  enabled,
}: {
  draft: string;
  commands: SlashCommand[];
  fill: (text: string) => void;
  send: (text: string) => void;
  enabled: boolean;
}) {
  useI18n();
  const {palette} = useTheme();
  if (!/^\/[^\s/]*$/.test(draft)) return null;
  const matches = commands.filter((c) => c.name.toLowerCase().startsWith(draft.toLowerCase()));
  if (!matches.length) return null;
  return (
    <View style={[styles.menu, {backgroundColor: palette.elevated}]}>
      <ScrollView keyboardShouldPersistTaps="always" style={styles.scroll}>
        <InsetGroup>
          {matches.map((c) => {
            const description = describeCommand(c);
            return (
              <View key={c.name} style={styles.command}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[c.name, description].filter(Boolean).join(' · ')}
                  onPress={() => fill(c.name + ' ')}
                  style={({pressed}) => [styles.commandText, pressed && {opacity: 0.65}]}
                >
                  <Text style={[styles.name, {color: palette.ink}]}>{c.name}</Text>
                  {!!description && (
                    <Text
                      numberOfLines={2}
                      style={[styles.description, {color: palette.secondary}]}
                    >
                      {description}
                    </Text>
                  )}
                </Pressable>
                <IconButton
                  icon="arrow.up"
                  size={30}
                  label={t('sendCommand', {name: c.name})}
                  disabled={!enabled}
                  onPress={() => send(c.name)}
                />
              </View>
            );
          })}
        </InsetGroup>
      </ScrollView>
    </View>
  );
}
export function QueuedBar({
  queued,
  send,
  remove,
  enabled,
  sending,
}: {
  queued: QueuedDraft;
  send: () => void;
  remove: () => void;
  enabled: boolean;
  sending: boolean;
}) {
  useI18n();
  const {palette} = useTheme();
  return (
    <View style={[styles.queue, {backgroundColor: palette.fillSoft}]}>
      <Text style={[styles.description, {color: palette.secondary}]} numberOfLines={2}>
        {queued.automatic ? t('queued') : t('awaitingVerification')} · {queued.text}
      </Text>
      <View style={s.row}>
        <Button compact label={t('sendNow')} disabled={!enabled || sending} onPress={send} />
        <IconButton
          size={30}
          icon="xmark"
          label={t('remove')}
          disabled={sending}
          onPress={remove}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    borderRadius: 16,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.1,
    shadowRadius: 5,
  },
  scroll: {maxHeight: 155, flexGrow: 0, borderRadius: 16},
  command: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12},
  commandText: {flex: 1, minHeight: 44, justifyContent: 'center', gap: 2, paddingVertical: 5},
  name: {fontFamily: monoFont, fontSize: 14, fontWeight: '700'},
  description: {fontSize: 13, lineHeight: 17},
  queue: {paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, gap: 5},
});
