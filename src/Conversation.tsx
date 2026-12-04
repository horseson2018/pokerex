import {dictionaries, getLocale, localizeError, localizeMessage, t, useI18n} from './i18n';
import React, {createContext, memo, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Native from '../specs/NativeFerry';
import type {RowBox} from './reading';
import {useChatPosition} from './useChatPosition';
import {hitInItem, splitMarks} from './chatSearch';
import type {Approval, Detail, Item, MediaRef, ScreenPrompt, Turn} from './types';
import {
  bubblePosition,
  ChatBubble,
  ChatReduceMotion,
  UserBubble,
  type BubblePosition,
} from './ChatBubble';
import {MediaThumb} from './ImageViewer';
import {useReduceMotion} from './NavStack';
import type {LocalMessage} from './outbox';
import {useTheme} from './theme';
import {Button, Field, IconButton, SymbolIcon, s} from './ui';

import {phone} from './store';
import {extractPreviewUrls} from './SlashMenu';

import {MessageActions, useMessageMenu} from './MessageMenu';

interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
  link: string;
}
interface Block {
  id: number;
  kind: 'p' | 'h' | 'code' | 'hr';
  level?: number;
  language?: string;
  body?: string;
  marker: string;
  quote: number;
  depth: number;
  runs?: Run[];
}
const ChatQuery = createContext<{query: string; activeTurn?: string; activeAnchor?: string}>({
  query: '',
});
function useMark(active = false) {
  const {query} = useContext(ChatQuery);
  const {palette, dark} = useTheme();
  return (text: string) => {
    if (!query) return text;
    const parts = splitMarks(text, query);
    if (!parts.some((part) => part.mark)) return text;
    const highlight = active
      ? [styles.match, {backgroundColor: palette.ink, color: palette.canvas}]
      : [styles.match, {backgroundColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.10)'}];
    return parts.map((part, index) =>
      part.mark ? (
        <Text key={index} style={highlight}>
          {part.text}
        </Text>
      ) : (
        part.text
      ),
    );
  };
}
const markdownCache = new Map<string, Block[]>();
const plain = (text: string) =>
  !!text && !/^\s/.test(text) && !/[\n\r!-/\x3a-\x40\x5b-`{-~]/.test(text);
const Markdown = memo(function MarkdownBody({
  text,
  menu,
  imageLinks,
  openImage,
  active = false,
}: {
  text: string;
  menu: (event?: GestureResponderEvent) => void;
  imageLinks?: Record<string, MediaRef>;
  openImage?: (media: MediaRef) => void;
  active?: boolean;
}) {
  const {palette} = useTheme();
  const mark = useMark(active);
  const [parsed, setParsed] = useState<{text: string; blocks: Block[]} | undefined>();
  const resolveLinkMedia = (link: string): MediaRef | undefined => {
    if (!link || !imageLinks) return undefined;
    if (imageLinks[link]) return imageLinks[link];
    const clean = link.startsWith('file://') ? decodeURIComponent(link.slice(7)) : link;
    if (imageLinks[clean]) return imageLinks[clean];
    return Object.values(imageLinks).find(
      (m) => m.sourcePath && (m.sourcePath === clean || 'file://' + m.sourcePath === link),
    );
  };
  useEffect(() => {
    if (plain(text) || markdownCache.has(text)) return;
    let alive = true;
    Native.markdown(text)
      .then((raw) => {
        if (!alive) return;
        const blocks = JSON.parse(raw) as Block[];
        if (markdownCache.size >= 120)
          markdownCache.delete(markdownCache.keys().next().value as string);
        markdownCache.set(text, blocks);
        setParsed({text, blocks});
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [text]);
  const blocks = markdownCache.get(text) ?? (parsed?.text === text ? parsed.blocks : undefined);
  if (!blocks)
    return (
      <Text onLongPress={menu} style={[s.text, {color: palette.ink}]}>
        {mark(text)}
      </Text>
    );
  return (
    <>
      {blocks.map((b, i) => (
        <View
          key={b.id + '-' + i}
          style={{
            marginVertical: 3,
            marginLeft: Math.min(b.depth, 4) * 8,
            borderLeftWidth: b.quote ? 3 : 0,
            borderColor: palette.hair,
            paddingLeft: b.quote ? 9 : 0,
          }}
        >
          {b.kind === 'code' ? (
            <CodeBlock menu={menu} language={b.language} body={b.body || ''} active={active} />
          ) : b.kind === 'hr' ? (
            <View style={{height: StyleSheet.hairlineWidth, backgroundColor: palette.hair}} />
          ) : (
            <Text
              onLongPress={menu}
              accessibilityRole={b.kind === 'h' ? 'header' : undefined}
              style={[
                b.kind === 'h' ? [styles.heading, {fontSize: b.level === 1 ? 24 : 19}] : s.text,
                {color: palette.ink},
              ]}
            >
              {b.marker ? b.marker + '  ' : ''}
              {b.runs?.map((r, n) => {
                const linkedMedia = resolveLinkMedia(r.link);
                return (
                  <Text
                    key={n}
                    onPress={
                      linkedMedia && openImage
                        ? () => openImage(linkedMedia)
                        : /^https?:\/\//.test(r.link)
                        ? () => Linking.openURL(r.link).catch(() => {})
                        : undefined
                    }
                    style={{
                      fontWeight: r.bold ? '700' : undefined,
                      fontStyle: r.italic ? 'italic' : undefined,
                      fontFamily: r.code ? 'Menlo' : undefined,
                      color: r.link ? palette.ink : undefined,
                      textDecorationLine: r.link ? 'underline' : undefined,
                    }}
                  >
                    {mark(r.text)}
                  </Text>
                );
              })}
            </Text>
          )}
        </View>
      ))}
    </>
  );
});
function CodeBlock({
  language,
  body,
  menu,
  active = false,
}: {
  language?: string;
  body: string;
  menu: (event?: GestureResponderEvent) => void;
  active?: boolean;
}) {
  useI18n();
  const {palette} = useTheme();
  const mark = useMark(active);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <View style={[styles.codeCard, palette.chatCode]}>
      <View style={s.between}>
        <Text onLongPress={menu} style={[styles.language, {color: palette.secondary}]}>
          {language || t('code')}
        </Text>
        <IconButton
          icon={copied ? 'checkmark' : 'doc.on.doc'}
          size={28}
          label={copied ? t('copied') : t('copyCode')}
          onPress={() => {
            Native.copy(body);
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1300);
          }}
        />
      </View>
      <ScrollView
        testID="chat.code.scroll"
        horizontal
        directionalLockEnabled
        nestedScrollEnabled
        alwaysBounceHorizontal={false}
        style={styles.codeViewport}
        showsHorizontalScrollIndicator={false}
      >
        <Text onLongPress={menu} style={[styles.mono, {color: palette.ink}]}>
          {mark(body)}
        </Text>
      </ScrollView>
    </View>
  );
}
const isAssistant = (item?: Item) =>
  item?.type === 'agentMessage' || item?.type === '历史索引 · Agent';
const isGeneratedImage = (item?: Item) => item?.type === 'imageGeneration';
const isUser = (item?: Item) =>
  item?.type === 'userMessage' || item?.type === 'localImage' || item?.type === '历史索引 · 用户';
const isVisibleItem = (item: Item) =>
  !isAssistant(item) || !!item.text?.trim() || !!item.images?.length;

type ReplyIdentity = {turn: string; id: string};
export const replyKey = ({turn, id}: ReplyIdentity) => JSON.stringify([turn, id]);
export function replyIdentities({turns, preview}: Pick<Detail, 'turns' | 'preview'>) {
  const replies = turns.flatMap((turn) =>
    turn.items.flatMap((item) =>
      isAssistant(item) && item.text?.trim() ? [{turn: turn.id, id: item.id, text: item.text}] : [],
    ),
  );
  if (preview?.text.trim()) replies.push(preview);
  return replies;
}

function toolKind(item: Item): {icon: string; group: string; short: string} {
  const kind = item.type.toLowerCase();
  const firstLine = (item.text || '').split('\n')[0].trim();
  const base = firstLine.includes('/') ? firstLine.split('/').pop() || firstLine : firstLine;
  if (item.files?.length || /edit|write|filechange|patch/.test(kind)) {
    return {
      icon: 'pencil',
      group: t('editFiles'),
      short: item.files?.length
        ? t('editFileCount', {count: item.files.length})
        : t('editFileNamed', {name: base || item.type}),
    };
  }
  if (/read|view|grep|glob|find|list|search/.test(kind)) {
    return {
      icon: 'doc.text',
      group: t('readFiles'),
      short: t('readFileNamed', {name: base || item.type}),
    };
  }
  if (/command|bash|exec|shell|run_command/.test(kind)) {
    return {
      icon: 'terminal',
      group: t('command'),
      short: firstLine ? t('commandNamed', {name: firstLine}) : t('runCommand'),
    };
  }
  return {
    icon: 'wrench.and.screwdriver',
    group: t('tools'),
    short: firstLine && firstLine !== item.type ? `${item.type} · ${firstLine}` : item.type,
  };
}
function ToolDetailBody({item, active = false}: {item: Item; active?: boolean}) {
  useI18n();
  const {palette} = useTheme();
  const mark = useMark(active);
  const {mac, openImage} = useContext(MessageActions);
  const files = item.files || [];
  const mono = [styles.mono, {color: palette.ink}];
  return (
    <>
      {!!item.images?.length && (
        <View style={styles.mediaStrip}>
          {item.images.map((img) => (
            <MediaThumb
              key={img.id}
              mac={mac}
              media={img}
              compact
              onPress={openImage ? () => openImage(img) : undefined}
            />
          ))}
        </View>
      )}
      {!!item.text && (
        <Text selectable style={mono}>
          {mark(item.text)}
        </Text>
      )}
      {!!item.output && (
        <Text selectable style={mono}>
          {mark(item.output)}
        </Text>
      )}
      {item.exitCode != null && (
        <Text style={[styles.caption, {color: palette.secondary}]}>
          {t('exitCode', {code: item.exitCode})}
        </Text>
      )}
      {files.map((f) => (
        <View key={f.path} style={{gap: 4}}>
          <Text selectable style={[styles.byline, {color: palette.ink}]}>
            {mark(f.path)}
          </Text>
          {!!f.diff && (
            <Text selectable style={mono}>
              {mark(f.diff)}
            </Text>
          )}
        </View>
      ))}
    </>
  );
}
const toolFailed = (item: Item) =>
  item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0);

function toolFailure(count: number) {
  if (count === 0) return '';
  return ' · ' + (count === 1 ? t('failedOneStep') : t('failedSteps', {count}));
}

function ToolFailure({label, color}: {label: string; color: string}) {
  return label ? <Text style={[styles.toolFailure, {color}]}>{label}</Text> : null;
}

function ToolDisclosure({
  summary,
  icon = 'terminal',
  failed = false,
  reveal = false,
  children,
}: {
  summary: string;
  icon?: string;
  failed?: boolean;
  reveal?: boolean;
  children: React.ReactNode;
}) {
  useI18n();
  const {palette} = useTheme();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  const failure = toolFailure(failed ? 1 : 0);
  return (
    <View style={[styles.tool, !open && styles.closedTool, {backgroundColor: palette.fillSoft}]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{expanded: open}}
        accessibilityLabel={t(open ? 'collapseSummary' : 'expandSummary', {
          summary: summary + failure,
        })}
        onPress={() => setOpen(!open)}
        style={({pressed}) => [styles.toolToggle, pressed && {opacity: 0.65}]}
      >
        <SymbolIcon name={icon} size={13} color={palette.muted} />
        <Text numberOfLines={1} style={[styles.toolTitle, {color: palette.secondary}]}>
          {summary}
        </Text>
        <ToolFailure label={failure} color={palette.muted} />
        <SymbolIcon
          name={open ? 'chevron.down' : 'chevron.right'}
          size={10}
          weight="semibold"
          color={palette.muted}
        />
      </Pressable>
      {open && <View style={styles.toolOutput}>{children}</View>}
    </View>
  );
}
const ToolGroup = memo(
  function ToolGroupBody({items, revealAnchor}: {items: Item[]; revealAnchor?: string}) {
    useI18n();
    const {palette} = useTheme();
    const [open, setOpen] = useState(false);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const revealed = items.find((item) => hitInItem(revealAnchor, item.id));
    useEffect(() => {
      if (!revealed) return;
      setOpen(true);
      setExpandedId(revealed.id);
    }, [revealed]);
    if (items.length === 1) {
      const only = items[0];
      const info = toolKind(only);
      return (
        <ToolDisclosure
          summary={info.short}
          icon={info.icon}
          failed={toolFailed(only)}
          reveal={!!revealed}
        >
          <ToolDetailBody item={only} active={!!revealed} />
        </ToolDisclosure>
      );
    }
    const counts = new Map<string, number>();
    let failedCount = 0;
    let running = false;
    for (const item of items) {
      const k = toolKind(item).group;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      if (toolFailed(item)) failedCount++;
      if (/^(in_?progress|running)$/i.test(item.status || '')) running = true;
    }
    const breakdown = [...counts.entries()].map(([k, n]) => `${k} ${n}`).join(' · ');
    const summary =
      t(running ? 'runningSteps' : 'completedSteps', {count: items.length}) +
      (breakdown ? ` · ${breakdown}` : '');
    const failure = toolFailure(failedCount);
    return (
      <View style={[styles.tool, !open && styles.closedTool, {backgroundColor: palette.fillSoft}]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{expanded: open}}
          accessibilityLabel={t(open ? 'collapseSummary' : 'expandSummary', {
            summary: summary + failure,
          })}
          onPress={() => setOpen(!open)}
          style={({pressed}) => [styles.toolToggle, pressed && {opacity: 0.65}]}
        >
          <SymbolIcon name="bolt.fill" size={12} color={palette.muted} />
          <Text numberOfLines={1} style={[styles.toolTitle, {color: palette.secondary}]}>
            {summary}
          </Text>
          <ToolFailure label={failure} color={palette.muted} />
          <SymbolIcon
            name={open ? 'chevron.down' : 'chevron.right'}
            size={10}
            weight="semibold"
            color={palette.muted}
          />
        </Pressable>
        {open && (
          <View style={[styles.groupList, {borderTopColor: palette.hair}]}>
            {items.map((item, idx) => {
              const info = toolKind(item);
              const itemFailure = toolFailure(toolFailed(item) ? 1 : 0);
              const itemOpen = expandedId === item.id;
              return (
                <View
                  key={item.id}
                  style={
                    idx > 0
                      ? {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.hair}
                      : undefined
                  }
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{expanded: itemOpen}}
                    accessibilityLabel={t(itemOpen ? 'collapseSummary' : 'expandSummary', {
                      summary: info.short + itemFailure,
                    })}
                    onPress={() => setExpandedId(itemOpen ? null : item.id)}
                    style={({pressed}) => [styles.groupRow, pressed && {opacity: 0.65}]}
                  >
                    <SymbolIcon name={info.icon} size={12} color={palette.muted} />
                    <Text
                      numberOfLines={1}
                      style={[styles.groupRowText, {color: palette.secondary}]}
                    >
                      {info.short}
                    </Text>
                    <ToolFailure label={itemFailure} color={palette.muted} />
                    <SymbolIcon
                      name={itemOpen ? 'chevron.down' : 'chevron.right'}
                      size={9}
                      color={palette.muted}
                    />
                  </Pressable>
                  {itemOpen && (
                    <View style={styles.toolOutput}>
                      <ToolDetailBody item={item} active={revealed?.id === item.id} />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>
    );
  },
  (a, b) =>
    a.items.length === b.items.length &&
    a.revealAnchor === b.revealAnchor &&
    a.items.every(
      (item, i) => item === b.items[i] || JSON.stringify(item) === JSON.stringify(b.items[i]),
    ),
);

function UserText({text, active = false}: {text: string; active?: boolean}) {
  useI18n();
  const {palette} = useTheme();
  const mark = useMark(active);
  const body = [s.text, {color: palette.chatUserInk}];
  if (!text.includes('[图片]')) return <Text style={body}>{mark(text)}</Text>;
  return (
    <View style={styles.userParts}>
      {text.split(/(\[图片\])/).map((part, i) =>
        part === '[图片]' ? (
          <View key={i} style={styles.imageTag}>
            <Text style={[styles.imageLabel, {color: palette.chatUserInk}]}>[{t('photo')}]</Text>
          </View>
        ) : part ? (
          <Text key={i} style={body}>
            {mark(part)}
          </Text>
        ) : null,
      )}
    </View>
  );
}

function stripImagePlaceholders(text: string, images: MediaRef[]): string {
  if (!text.trim() || !images.length) return text;
  const names = new Set(images.map((img) => img.name.toLowerCase()));
  const kept = text
    .split(/\r?\n/)
    .filter((raw) => {
      const line = raw.trim();
      if (!line) return true;
      if (line === '[图片]') return false;
      if (line.startsWith('[图片] ')) {
        const rest = line.slice('[图片] '.length).trim().toLowerCase();
        if (!rest || names.has(rest)) return false;
      }
      return true;
    })
    .join('\n')
    .trim();
  return kept;
}

function GeneratedImageCard({item, enter}: {item: Item; enter: boolean}) {
  useI18n();
  const {palette} = useTheme();
  const {mac, openImage} = useContext(MessageActions);
  const images = item.images ?? [];
  const failed = item.status === 'failed' || (!!item.output && !images.length);
  if (failed) {
    return (
      <ChatBubble side="assistant" enter={enter}>
        <View style={styles.mediaGallery}>
          <Text style={[s.label, {color: palette.ink}]}>{t('imageGenFailed')}</Text>
          {!!item.output && (
            <Text selectable style={[s.muted, {color: palette.secondary}]}>
              {item.output}
            </Text>
          )}
        </View>
      </ChatBubble>
    );
  }
  return (
    <View style={styles.standaloneMediaLeft}>
      {images.map((img) => (
        <MediaThumb
          key={img.id}
          mac={mac}
          media={img}
          onPress={openImage && !img.id.startsWith('pending_') ? () => openImage(img) : undefined}
        />
      ))}
    </View>
  );
}

const ChatItem = memo(
  function ItemBody({
    item,
    position,
    enter,
    active = false,
  }: {
    item: Item;
    position: BubblePosition;
    enter: boolean;
    active?: boolean;
  }) {
    useI18n();
    const {mac, macHost, openImage} = useContext(MessageActions);
    const hasImages = !!item.images?.length;
    const text =
      item.type === 'localImage' && !hasImages && !item.text?.includes('[图片]')
        ? ['[图片]', item.text].filter(Boolean).join(' ')
        : item.text ?? '';
    const menu = useMessageMenu(text, isAssistant(item) ? 'left' : 'right');
    if (isGeneratedImage(item)) return <GeneratedImageCard item={item} enter={enter} />;
    if (isAssistant(item)) {
      const previewUrls = extractPreviewUrls(text, macHost);
      const hasBubbleBody = !!text.trim() || previewUrls.length > 0;
      const gallery = hasImages ? (
        <View style={styles.standaloneMediaLeft}>
          {item.images!.map((img) => (
            <MediaThumb
              key={img.id}
              mac={mac}
              media={img}
              onPress={openImage ? () => openImage(img) : undefined}
            />
          ))}
        </View>
      ) : null;
      if (!hasBubbleBody) return gallery;
      return (
        <View style={styles.standaloneGroupLeft}>
          <ChatBubble side="assistant" enter={enter} backgroundMenu={menu}>
            {!!text.trim() && (
              <Markdown
                text={text}
                menu={menu}
                imageLinks={item.imageLinks}
                openImage={openImage}
                active={active}
              />
            )}
            {previewUrls.map((url) => (
              <Button
                compact
                key={url}
                label={t('previewUrl', {url})}
                onPress={() => Linking.openURL(url).catch((e) => phone.report(e))}
              />
            ))}
          </ChatBubble>
          {gallery}
        </View>
      );
    }
    if (hasImages) {
      const captionText = stripImagePlaceholders(text, item.images!);
      const strip = (
        <View style={styles.standaloneMediaRight}>
          {item.images!.map((img) => (
            <MediaThumb
              key={img.id}
              mac={mac}
              media={img}
              compact
              onPress={openImage ? () => openImage(img) : undefined}
            />
          ))}
        </View>
      );
      if (!captionText) return strip;
      return (
        <View style={styles.standaloneGroupRight}>
          {strip}
          <UserBubble menu={menu} position={position}>
            <UserText text={captionText} active={active} />
          </UserBubble>
        </View>
      );
    }
    return (
      <UserBubble menu={menu} position={position}>
        <UserText text={text} active={active} />
      </UserBubble>
    );
  },
  (a, b) =>
    a.position === b.position &&
    a.enter === b.enter &&
    a.active === b.active &&
    (a.item === b.item || JSON.stringify(a.item) === JSON.stringify(b.item)),
);

export function StreamReply({text, enter}: {text: string; enter: boolean}) {
  const {t: translate} = useI18n();
  const {palette} = useTheme();
  const mark = useMark();
  const menu = useMessageMenu(text, 'left');
  return (
    <ChatBubble side="assistant" enter={enter} backgroundMenu={menu}>
      <Text
        selectable
        onLongPress={menu}
        accessibilityLabel={translate('originalSessionRunning')}
        style={[s.text, {color: palette.ink}]}
      >
        {mark(text)}
      </Text>
    </ChatBubble>
  );
}

type TurnSegment =
  | {kind: 'message'; key: string; item: Item}
  | {kind: 'tools'; key: string; items: Item[]};
function segmentTurnItems(items: Item[]): TurnSegment[] {
  const out: TurnSegment[] = [];
  for (const item of items) {
    if (!isVisibleItem(item)) continue;
    if (isUser(item) || isAssistant(item) || isGeneratedImage(item)) {
      out.push({kind: 'message', key: item.id, item});
    } else {
      const prev = out.at(-1);
      if (prev?.kind === 'tools') prev.items.push(item);
      else out.push({kind: 'tools', key: 'tools:' + item.id, items: [item]});
    }
  }
  return out;
}
function userSegment(segment?: TurnSegment) {
  return segment?.kind === 'message' && isUser(segment.item);
}
function hasTurnEnd(turn: Turn): turn is Turn & {endedAt: number} {
  return (
    typeof turn.endedAt === 'number' &&
    turn.endedAt > 0 &&
    turn.endedAt <= 8.64e15 &&
    !/^(in_?progress|running|pending)$/i.test(turn.status ?? '')
  );
}

const CHAT_TIME_GAP_MS = 5 * 60 * 1000;
const ZH_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad2(n: number) {
  return n < 10 ? '0' + n : String(n);
}

function startOfLocalDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function formatChatTime(timestamp: number, now = Date.now()) {
  const date = new Date(timestamp);
  const nowDate = new Date(now);
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const dayDiff = Math.round((startOfLocalDay(nowDate) - startOfLocalDay(date)) / 86_400_000);
  const zh = getLocale() === 'zh';

  if (dayDiff === 0) return time;
  if (dayDiff === 1) return `${t('yesterday')} ${time}`;
  if (dayDiff >= 2 && dayDiff <= 6) {
    const weekday = (zh ? ZH_WEEKDAYS : EN_WEEKDAYS)[date.getDay()];
    return `${weekday} ${time}`;
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (date.getFullYear() === nowDate.getFullYear()) {
    return zh ? `${month}月${day}日 ${time}` : `${EN_MONTHS[date.getMonth()]} ${day} ${time}`;
  }
  return zh
    ? `${date.getFullYear()}年${month}月${day}日 ${time}`
    : `${EN_MONTHS[date.getMonth()]} ${day}, ${date.getFullYear()} ${time}`;
}

function endsInUser(turn?: Turn) {
  return !!turn && !turn.diff && !turn.error && isUser(turn.items.filter(isVisibleItem).at(-1));
}
const TurnRow = memo(
  function TurnBody({
    turn,
    measure,
    previousUser,
    nextUser,
    spaced,
    enteringId,
    timeLabel,
    highlighted,
    revealAnchor,
  }: {
    turn: Turn;
    measure: (id: string, box: RowBox) => void;
    previousUser: boolean;
    nextUser: boolean;
    spaced: boolean;
    enteringId?: string;
    timeLabel?: string;
    highlighted?: boolean;
    revealAnchor?: string;
  }) {
    useI18n();
    const {palette} = useTheme();
    const markDiff = useMark(highlighted && revealAnchor === ':diff');
    const markError = useMark(highlighted && revealAnchor === ':error');
    const segments = segmentTurnItems(turn.items);
    return (
      <View
        collapsable={false}
        testID={highlighted ? 'chat.search.hit' : undefined}
        onLayout={(e) => measure(turn.id, e.nativeEvent.layout)}
        style={[
          spaced &&
            (!timeLabel && previousUser && userSegment(segments[0])
              ? styles.tightGap
              : styles.messageGap),
          highlighted && styles.searchHit,
          highlighted && {borderLeftColor: palette.ink},
        ]}
      >
        {!!timeLabel && (
          <Text testID="chat.turn.endedAt" style={[styles.turnTime, {color: palette.muted}]}>
            {timeLabel}
          </Text>
        )}
        {segments.map((seg, i) => {
          const previous = i === 0 ? previousUser && !timeLabel : userSegment(segments[i - 1]);
          const next = i === segments.length - 1 ? nextUser : userSegment(segments[i + 1]);
          return (
            <View
              key={seg.key}
              style={i > 0 && (previous && userSegment(seg) ? styles.tightGap : styles.messageGap)}
            >
              {seg.kind === 'message' ? (
                <ChatItem
                  item={seg.item}
                  position={bubblePosition(previous, next)}
                  enter={enteringId === seg.item.id}
                  active={highlighted && hitInItem(revealAnchor, seg.item.id)}
                />
              ) : (
                <ToolGroup items={seg.items} revealAnchor={revealAnchor} />
              )}
            </View>
          );
        })}
        {!!turn.diff && (
          <View style={segments.length > 0 && styles.messageGap}>
            <ToolDisclosure
              summary={t('turnPatch')}
              icon="pencil"
              reveal={revealAnchor === ':diff'}
            >
              <Text selectable style={[styles.mono, {color: palette.ink}]}>
                {markDiff(turn.diff)}
              </Text>
            </ToolDisclosure>
          </View>
        )}
        {!!turn.error && (
          <Text
            style={[
              s.error,
              {color: palette.danger},
              (!!turn.diff || segments.length > 0) && styles.messageGap,
            ]}
          >
            {markError(localizeError(turn.error))}
          </Text>
        )}
      </View>
    );
  },
  (a, b) =>
    a.measure === b.measure &&
    a.previousUser === b.previousUser &&
    a.nextUser === b.nextUser &&
    a.spaced === b.spaced &&
    a.enteringId === b.enteringId &&
    a.timeLabel === b.timeLabel &&
    a.highlighted === b.highlighted &&
    a.revealAnchor === b.revealAnchor &&
    (a.turn === b.turn || JSON.stringify(a.turn) === JSON.stringify(b.turn)),
);
export const decideLabel = (c: string) =>
  ({
    accept: t('allow'),
    decline: t('deny'),
    cancel: t('cancel'),
    acceptForSession: t('allowForSession'),
  }[c] ?? c);
export function RequestCard({
  request: q,
  enabled,
  answer,
  terminal,
}: {
  request: Approval | ScreenPrompt;
  enabled: boolean;
  answer: (args: Record<string, unknown>) => void;
  terminal: () => void;
}) {
  useI18n();
  const {palette} = useTheme();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const screenPrompt = 'frameID' in q;
  const title = screenPrompt
    ? q.title === dictionaries.zh.terminalConfirmation
      ? t('terminalConfirmation')
      : q.title
    : localizeMessage(q.title);
  const preview = screenPrompt ? q.summary : localizeMessage(q.text);
  return (
    <View style={[styles.request, {backgroundColor: palette.card, borderColor: palette.hair}]}>
      <View style={styles.requestTitle}>
        <SymbolIcon name="exclamationmark.triangle.fill" size={17} color={palette.warn} />
        <Text style={[s.label, s.grow, {color: palette.ink}]}>{title}</Text>
      </View>
      {!!preview && (
        <View style={[styles.preview, {backgroundColor: palette.fillSoft}]}>
          <Text selectable style={[styles.mono, {color: palette.ink}]}>
            {preview}
          </Text>
        </View>
      )}
      {screenPrompt ? (
        <View style={styles.choices}>
          {q.options.map((o) => (
            <Button
              compact
              key={o.key + o.label}
              label={
                q.kind === 'yesNo' && (o.key === 'y' || o.key === 'n')
                  ? t(o.key === 'y' ? 'terminalYes' : 'terminalNo')
                  : o.label
              }
              primary={o.primary}
              disabled={!enabled}
              onPress={() => answer({frameID: q.frameID, key: o.key, text: o.text})}
            />
          ))}
        </View>
      ) : q.questions?.length ? (
        <>
          {q.questions.map((question) => (
            <View key={question.id} style={{gap: 6}}>
              <Text style={[s.label, {color: palette.ink}]}>{question.question}</Text>
              {question.options?.map((o) => (
                <Button
                  key={o.label}
                  label={(answers[question.id] === o.label ? '✓ ' : '') + o.label}
                  disabled={!enabled}
                  onPress={() => setAnswers((current) => ({...current, [question.id]: o.label}))}
                />
              ))}
              {question.isOther && (
                <Field
                  placeholder={t('typeAnswer')}
                  value={answers[question.id] || ''}
                  editable={enabled}
                  onChangeText={(value) =>
                    setAnswers((current) => ({...current, [question.id]: value}))
                  }
                />
              )}
            </View>
          ))}
          <Button
            primary
            label={t('submitAnswer')}
            disabled={!enabled || q.questions.some((x) => !answers[x.id])}
            onPress={() => answer({request: q.id, answers})}
          />
        </>
      ) : q.choices.length ? (
        <View style={styles.choices}>
          {q.choices.map((c) => (
            <Button
              compact
              key={c}
              primary={c === 'accept'}
              label={decideLabel(c)}
              id={'approval.' + c}
              disabled={!enabled}
              onPress={() => answer({request: q.id, decision: c})}
            />
          ))}
        </View>
      ) : (
        <Button label={t('handleInTerminal')} onPress={terminal} />
      )}
    </View>
  );
}

export function Timeline({
  mac,
  storageKey,
  turns,
  activity,
  older,
  canLoad,
  loadingOlder = false,
  focused,
  requests,
  pending,
  enteringReply,
  focusTurn,
  focusKey = '',
  query = '',
  activeAnchor,
  children,
}: {
  mac: string;
  storageKey: string;
  turns: Turn[];
  activity: string;
  older: () => void;
  canLoad: boolean;
  loadingOlder?: boolean;
  focused: boolean;
  requests: React.ReactNode;
  pending?: {
    messages: LocalMessage[];
    render: (message: LocalMessage, position: BubblePosition) => React.ReactNode;
  };
  enteringReply?: ReplyIdentity;
  focusTurn?: string;
  focusKey?: string;
  query?: string;
  activeAnchor?: string;
  children?: React.ReactNode;
}) {
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const userScrolledRef = useRef(false);
  const olderRequestedRef = useRef(false);
  useEffect(() => {
    userScrolledRef.current = false;
    olderRequestedRef.current = false;
  }, [storageKey]);
  useEffect(() => {
    if (!loadingOlder) olderRequestedRef.current = false;
  }, [loadingOlder, turns.length]);
  const maybeLoadOlder = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    if (y > 120) {
      olderRequestedRef.current = false;
      return;
    }
    if (
      userScrolledRef.current &&
      focused &&
      canLoad &&
      !loadingOlder &&
      !olderRequestedRef.current &&
      y <= 72
    ) {
      olderRequestedRef.current = true;
      older();
    }
  };
  const rows = useMemo(
    () => turns.filter((turn) => turn.items.some(isVisibleItem) || turn.diff || turn.error),
    [turns],
  );
  const now = Date.now();
  let lastShownAt: number | undefined;
  const timeLabels = rows.map((turn) => {
    if (!hasTurnEnd(turn)) return undefined;
    const ts = turn.endedAt;
    const sameDay =
      lastShownAt !== undefined &&
      new Date(ts).toDateString() === new Date(lastShownAt).toDateString();
    if (lastShownAt !== undefined && sameDay && Math.abs(ts - lastShownAt) < CHAT_TIME_GAP_MS) {
      return undefined;
    }
    lastShownAt = ts;
    return formatChatTime(ts, now);
  });
  const tail = rows.at(-1);
  const joinsPending = !requests && !!pending?.messages.length && endsInUser(tail);
  const reading = useChatPosition(
    mac,
    storageKey,
    focused,
    (tail ? JSON.stringify(tail) : '') + activity,
  );
  const reveal = reading.reveal;
  useEffect(() => {
    if (focusTurn) reveal(focusTurn);
  }, [focusTurn, focusKey, reveal]);
  const searchContext = useMemo(
    () => ({query: query.trim(), activeTurn: focusTurn, activeAnchor}),
    [query, focusTurn, activeAnchor],
  );
  return (
    <ChatQuery.Provider value={searchContext}>
      <ChatReduceMotion.Provider value={reduced}>
        <View style={s.grow}>
          <ScrollView
            ref={reading.scroll}
            testID="chat.timeline"
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            maintainVisibleContentPosition={{minIndexForVisible: 1}}
            onLayout={reading.restore}
            onScrollBeginDrag={() => {
              userScrolledRef.current = true;
              reading.begin();
            }}
            onScroll={(e) => {
              reading.observe(e);
              maybeLoadOlder(e);
            }}
            onScrollEndDrag={(e) => {
              reading.end(e);
              maybeLoadOlder(e);
            }}
            onMomentumScrollBegin={reading.begin}
            onMomentumScrollEnd={(e) => {
              reading.end(e);
              maybeLoadOlder(e);
            }}
            onContentSizeChange={reading.restore}
            contentContainerStyle={styles.timelineContent}
          >
            <View collapsable={false}>
              {loadingOlder && (
                <View testID="chat.loadingOlder" style={styles.olderSpinner}>
                  <ActivityIndicator size="small" color={palette.secondary} />
                </View>
              )}
            </View>
            {rows.map((turn, i) => (
              <TurnRow
                key={turn.id}
                turn={turn}
                measure={reading.measure}
                timeLabel={timeLabels[i]}
                previousUser={!timeLabels[i] && endsInUser(rows[i - 1])}
                nextUser={
                  endsInUser(turn) &&
                  (i === rows.length - 1
                    ? joinsPending
                    : !timeLabels[i + 1] && isUser(rows[i + 1].items.find(isVisibleItem)))
                }
                spaced={i > 0 || loadingOlder}
                enteringId={enteringReply?.turn === turn.id ? enteringReply.id : undefined}
                highlighted={focusTurn === turn.id}
                revealAnchor={focusTurn === turn.id ? activeAnchor : undefined}
              />
            ))}
            {requests && (
              <View
                style={[styles.requests, (rows.length > 0 || loadingOlder) && styles.messageGap]}
              >
                {requests}
              </View>
            )}
            {pending?.messages.map((message, i) => (
              <View
                key={message.id}
                style={
                  i > 0 || joinsPending
                    ? styles.tightGap
                    : (rows.length > 0 || !!requests || loadingOlder) && styles.messageGap
                }
              >
                {pending.render(
                  message,
                  bubblePosition(i > 0 || joinsPending, i + 1 < pending.messages.length),
                )}
              </View>
            ))}
            {children && (
              <View
                style={[
                  (rows.length > 0 || !!pending?.messages.length || !!requests) &&
                    styles.messageGap,
                  styles.activity,
                ]}
              >
                {children}
              </View>
            )}
          </ScrollView>
          {(reading.away || reading.unread) && (
            <View style={styles.latest}>
              <IconButton
                id="chat.latest"
                icon="arrow.down"
                primary
                size={38}
                badge={reading.unread}
                label={reading.unread ? t('newMessagesJumpToLatest') : t('jumpToLatest')}
                onPress={reading.latest}
              />
            </View>
          )}
        </View>
      </ChatReduceMotion.Provider>
    </ChatQuery.Provider>
  );
}

const styles = StyleSheet.create({
  latest: {
    position: 'absolute',
    right: 14,
    bottom: 10,
    shadowOpacity: 0.15,
    shadowRadius: 5,
    shadowOffset: {width: 0, height: 2},
  },
  codeViewport: {width: '100%', flexGrow: 0},
  codeCard: {
    width: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 6,
  },
  language: {fontFamily: 'Menlo', fontSize: 12},
  mono: {fontFamily: 'Menlo', fontSize: 13, lineHeight: 19},
  heading: {fontWeight: '700', marginTop: 5},
  tool: {borderRadius: 14, maxWidth: '100%', overflow: 'hidden'},
  closedTool: {alignSelf: 'flex-start', borderRadius: 15},
  toolToggle: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  toolTitle: {fontSize: 12.5, fontWeight: '500', flexShrink: 1},
  toolFailure: {fontSize: 11},
  toolOutput: {paddingHorizontal: 10, paddingBottom: 10, gap: 6},
  groupList: {borderTopWidth: StyleSheet.hairlineWidth},
  groupRow: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  groupRowText: {fontSize: 12.5, flex: 1},
  timelineContent: {paddingHorizontal: 16, paddingVertical: 12},
  messageGap: {marginTop: 12},
  tightGap: {marginTop: 4},
  turnTime: {
    alignSelf: 'center',
    fontSize: 11.5,
    marginTop: 4,
    marginBottom: 8,
    fontVariant: ['tabular-nums'],
  },
  searchHit: {
    borderLeftWidth: 2,
    paddingLeft: 8,
    marginLeft: -10,
  },
  match: {fontWeight: '700', textDecorationLine: 'underline', borderRadius: 3},
  requests: {gap: 10},
  activity: {gap: 8},
  byline: {fontWeight: '600', fontSize: 14},
  userParts: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center'},
  imageTag: {
    borderRadius: 10,
    paddingVertical: 1,
    paddingHorizontal: 7,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  imageLabel: {fontSize: 12, lineHeight: 18, fontWeight: '600'},
  caption: {fontSize: 12},
  request: {borderRadius: 16, padding: 14, borderWidth: StyleSheet.hairlineWidth, gap: 10},
  requestTitle: {flexDirection: 'row', alignItems: 'center', gap: 8},
  preview: {borderRadius: 10, padding: 10},
  choices: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8},
  mediaGallery: {gap: 8, marginTop: 4},
  mediaStrip: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4},
  standaloneGroupLeft: {gap: 6, alignItems: 'flex-start'},
  standaloneGroupRight: {gap: 6, alignItems: 'flex-end'},
  standaloneMediaLeft: {
    alignSelf: 'flex-start',
    maxWidth: '84%',
    gap: 8,
  },
  standaloneMediaRight: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
  },
  olderSpinner: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
});
