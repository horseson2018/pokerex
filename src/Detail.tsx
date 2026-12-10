import {localizeError, localizeMessage, t as translateText, useI18n} from './i18n';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Alert,
  Animated,
  Easing,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {Text} from './text';
import Native from '../specs/NativeFerry';
import FerryGrid from '../specs/FerryGridNativeComponent';
import {phone, usePhone} from './store';
import {addOlderTurns, refreshTurns} from './history';
import {
  key,
  readingKey,
  targetID,
  targetOf,
  type Connection,
  type AgentActions,
  type PendingImage,
  type PendingAttachment,
  type QueuedDraft,
  type ScreenPrompt,
  type ScreenFrame,
  type Detail,
  type Location,
  type MediaRef,
  type Notice,
  type Pane,
  type Target,
  type TerminalImage,
  type Turn,
  type WidthMode,
} from './types';
import {sendBoundary, waitingForReply, type Echo, type LocalMessage} from './outbox';
import {
  formatQuotedMessage,
  normalizeQuote,
  parseQuotedMessage,
  quotePreview,
  type DraftQuote,
} from './quote';
import {clampHit, findChatHits} from './chatSearch';
import {PaneChips} from './PaneChips';
import {LocalBubble, ThinkingIndicator} from './SendFeedback';
import {haptic, useTheme} from './theme';
import {
  Button,
  Field,
  IconButton,
  InsetGroup,
  Row,
  Section,
  Sheet,
  SymbolIcon,
  Tabs,
  err,
  s,
} from './ui';
import {MessageActions} from './MessageMenu';
import {
  decideLabel,
  replyIdentities,
  replyKey,
  RequestCard,
  StreamReply,
  Timeline,
} from './Conversation';
import {ImageTray, uploadAttachments, type AttachmentUpdate} from './ImageTray';
import {ImageViewer} from './ImageViewer';
import {confirmDeletePane, openPane, type Nav} from './Pages';
import {anchorFromEvent, contextMenu, type ContextMenuItem} from './ContextMenu';
import {agentLabel, antigravityLabel, paneRowIcon} from './AgentLogo';
import {AgentLink} from './AgentLink';
import {DetailSwitch} from './DetailSwitch';
import {BACK_SWIPE_EDGE, useReduceMotion, type SlideFrom} from './NavStack';
import {SwapChrome, SwapSlide, usePageSwap} from './PageSwap';

import {insertPathMention, PaneDock} from './PaneDock';
import {useTerminalViewport} from './useTerminalViewport';
import {clampFontScale, pushLineHistory, TerminalControls} from './RexControls';
import {SnippetSheet} from './SnippetSheet';
import {insertIntoDraft, terminalDelivery, type Snippet, type SnippetMode} from './snippets';
import {defaultCommands, QueuedBar, SlashMenu} from './SlashMenu';

type Mode = '会话' | '终端';
const transitionEasing = Easing.bezier(0.32, 0.72, 0, 1);
const modeSwitchSpace = 48;
type Pages = {turns: Turn[]; cursor: string | null; beforeId?: string; end: boolean};
type Bound = {
  connection?: Connection;
  chat: boolean;
  screen: boolean;
  ptyWritable?: boolean;
  actions?: AgentActions;
};
function matching(p: Target, v: {run?: string; thread?: string; stamp?: string}) {
  return p.run === v.run && p.thread === v.thread && p.stamp === v.stamp;
}
export type HeaderOptions = {darkSurface?: boolean; right?: React.ReactNode};
export type DetailProps = {
  focused: boolean;
  loc: Location;
  nav: Nav;
  header: (opts?: HeaderOptions) => React.ReactNode;
};
export function DetailPage({loc, nav, header, focused}: DetailProps) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const p = phone.pane(loc);
  if (!p)
    return (
      <View style={[s.grow, {backgroundColor: palette.bg}]}>
        {header()}
        <View style={s.center}>
          <Text style={[s.section, {color: palette.ink}]}>{translateText('paneClosed')}</Text>
          <Button
            label={translateText('backToSessions')}
            onPress={() => nav({page: 'list', mac: loc.mac})}
          />
        </View>
      </View>
    );
  if (
    (loc.run && loc.run !== p.run) ||
    (loc.thread && loc.thread !== p.thread) ||
    (loc.stamp && loc.stamp !== p.stamp)
  )
    return (
      <View style={[s.grow, {backgroundColor: palette.bg}]}>
        {header()}
        <View style={s.center}>
          <Text style={[s.section, {color: palette.ink}]}>{translateText('originalRunEnded')}</Text>
          <Button
            label={translateText('openCurrentPane')}
            onPress={() => nav({page: 'panes', mac: loc.mac, session: loc.session})}
          />
        </View>
      </View>
    );
  return (
    <PaneDetail
      key={targetID(loc.mac, targetOf(loc.session, p))}
      loc={loc}
      focused={focused}
      pane={p}
      nav={nav}
      header={header}
    />
  );
}

const splitDirections = ['right', 'below'] as const;
const splitPrograms = ['terminal', 'codex', 'claude', 'agy'] as const;

function NewPaneSheet({
  mac,
  session,
  block,
  ready,
  onClose,
  onCreated,
}: {
  mac: string;
  session: string;
  block: string;
  ready: boolean;
  onClose: () => void;
  onCreated: (pane: Pane) => void;
}) {
  const [name, setName] = useState('');
  const [direction, setDirection] = useState<(typeof splitDirections)[number]>('right');
  const [program, setProgram] = useState<(typeof splitPrograms)[number]>('terminal');
  const [busy, setBusy] = useState(false);
  const [createdBlock, setCreatedBlock] = useState<string>();
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const programLabels = {
    terminal: translateText('plainTerminal'),
    codex: 'Codex',
    claude: 'Claude Code',
    agy: antigravityLabel,
  };
  async function createPane() {
    if (submitting.current || !ready) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      let id = createdBlock;
      if (!id) {
        const result = await phone.rpc<{block_ids?: string[]}>(mac, 'rexSplitPane', {
          session,
          block,
          direction,
          label: name.trim() || undefined,
          command: program === 'terminal' ? undefined : program,
        });
        id = result.block_ids?.[0];
        if (!id) throw Error(translateText('paneSyncPending'));
        setCreatedBlock(id);
      }
      // Another catalog refresh may already be in flight when the split returns.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, 250));
        await phone.refresh(mac);
        const pane = phone.pane({mac, session, block: id});
        if (pane) {
          onCreated(pane);
          return;
        }
      }
      throw Error(translateText('paneSyncPending'));
    } catch (e) {
      setError(localizeError(err(e)));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={translateText('newPanel')}
      onClose={() => {
        if (!submitting.current) onClose();
      }}
    >
      <ScrollView
        contentContainerStyle={s.body}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Field
          testID="pane.split.name"
          accessibilityLabel={translateText('panelNameOptional')}
          placeholder={translateText('panelNameOptional')}
          maxLength={100}
          editable={!busy && !createdBlock}
          value={name}
          onChangeText={setName}
        />
        <Section>{translateText('splitDirection')}</Section>
        <Tabs
          names={splitDirections}
          selected={direction}
          select={(next) => {
            if (!submitting.current && !createdBlock) setDirection(next);
          }}
          label={(next) => translateText(next === 'right' ? 'splitRight' : 'splitBelow')}
        />
        <Section>{translateText('startupProgram')}</Section>
        <Tabs
          names={splitPrograms}
          selected={program}
          select={(next) => {
            if (!submitting.current && !createdBlock) setProgram(next);
          }}
          label={(next) => programLabels[next]}
        />
        {!!error && <Text style={s.error}>{error}</Text>}
        <Button
          id="pane.split.submit"
          label={translateText(createdBlock && error ? 'retry' : 'createPanel')}
          disabled={!ready || busy}
          primary
          onPress={createPane}
        />
      </ScrollView>
    </Sheet>
  );
}

function PaneDetail({loc, pane, nav, header, focused}: DetailProps & {pane: Pane}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const mac = loc.mac,
    t = useMemo(
      () => ({
        session: loc.session,
        block: pane.id,
        run: pane.run,
        thread: pane.thread,
        stamp: pane.stamp,
      }),
      [loc.session, pane.id, pane.stamp, pane.run, pane.thread],
    );
  const id = targetID(mac, t),
    cacheKey = key(mac, 'history', loc.session, pane.id, pane.run, pane.thread || pane.stamp),
    modeKey = key(mac, 'view', loc.session, pane.id),
    fontScaleKey = key(mac, 'fontScale'),
    ttyHistoryKey = key(mac, 'ttyHistory', loc.session, pane.id);
  const fontScale = clampFontScale(phone.get<number>(fontScaleKey, 1));
  const ttyHistory = phone.get<string[]>(ttyHistoryKey, []);
  const [widthMode, setWidthMode] = useState<WidthMode>('auto');
  const [gridSize, setGridSize] = useState({columns: 0, rows: 0, alt: false});
  function cycleWidthMode() {
    const order: WidthMode[] = ['auto', 'fit', 'original', 'reflow'];
    const next = order[(order.indexOf(widthMode) + 1) % order.length];
    setWidthMode(next);
  }
  const canSwitch = !!pane.agent || !!pane.ptyWritable || pane.mode !== 'terminal';
  const pty = !!pane.manual && !!pane.ptyWritable && pane.mode !== 'live';
  const writable = pane.mode === 'live' || pty;
  const unlinked = !!pane.manual && !pane.thread;
  const [mode, setMode] = useState<Mode>(
    !canSwitch
      ? '终端'
      : loc.request
      ? '会话'
      : phone.get<Mode>(modeKey, unlinked && !pty ? '终端' : '会话'),
  );
  const pagesKey = readingKey(mac, t, 'pages');
  const gridKey = readingKey(mac, t, 'grid');
  const [gridPosition] = useState(() => phone.get(gridKey, {x: 0, y: 0}));
  const [savedPages] = useState(() =>
    phone.get<Pages>(pagesKey, {turns: [], cursor: null, end: false}),
  );
  const [chat, setChat] = useState<Detail | undefined>(() => {
    const cached = phone.get<Detail | undefined>(cacheKey, undefined);
    return cached && matching(t, cached)
      ? {...cached, turns: refreshTurns(savedPages.turns, cached.turns)}
      : undefined;
  });
  const [seenReplies] = useState(
    () => new Set(replyIdentities({turns: chat?.turns ?? savedPages.turns}).map(replyKey)),
  );
  const lastPreview = useRef<{turn?: string; text: string} | undefined>(undefined);
  const [enteringReply, setEnteringReply] = useState<ReturnType<typeof replyIdentities>[number]>();
  const [frame, setFrame] = useState(''),
    [screenImages, setScreenImages] = useState<TerminalImage[]>([]),
    [viewingMedia, setViewingMedia] = useState<MediaRef>(),
    [end, setEnd] = useState(savedPages.end);
  const outboxKey = key(mac, 'outbox', id);
  const localMessages = phone.outbox(outboxKey);
  const [echo, setEcho] = useState<Echo>();
  const imageKey = key(mac, 'draftPhotos', id);
  const quoteKey = key(mac, 'quote', id);
  const pendingQuote = phone.get<DraftQuote | undefined>(quoteKey, undefined);
  const imageIds = phone.get<string[]>(imageKey, []);
  const images = imageIds.map((n) => phone.photo(mac, n)).filter((n): n is PendingImage => !!n);
  const session = phone.session(mac, loc.session);
  const sameTab = session?.blocks.filter((p) => p.window === pane.window) ?? [];
  const multiple = sameTab.length > 1 && !loc.event && !loc.request;
  const [switcher, setSwitcher] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatQuery, setChatQuery] = useState('');
  const [hitCursor, setHitCursor] = useState(0);
  const toggleChatSearch = useCallback(() => {
    setSearchOpen((open) => {
      if (open) {
        setChatQuery('');
        setHitCursor(0);
        Keyboard.dismiss();
      }
      return !open;
    });
  }, []);
  useEffect(() => {
    setSearchOpen(false);
    setChatQuery('');
    setHitCursor(0);
  }, [pane.id]);
  const [addingPane, setAddingPane] = useState(false);
  const swap = usePageSwap();
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const terminalSnippetPending = useRef(false);
  const [layoutBusy, setLayoutBusy] = useState(false);
  function selectPane(p: Pane, slideFrom?: SlideFrom) {
    setSwitcher(false);
    if (p.id !== pane.id) openPane(nav, mac, loc.session, p, undefined, true, slideFrom);
  }
  const swipeStart = useRef<{x: number; y: number; time: number} | null>(null);
  const paneSwipe = {
    onTouchStart: ({nativeEvent}: GestureResponderEvent) => {
      const {pageX, pageY, timestamp, touches} = nativeEvent;
      swipeStart.current =
        multiple && focused && touches.length === 1 && pageX > BACK_SWIPE_EDGE
          ? {x: pageX, y: pageY, time: timestamp}
          : null;
    },
    onTouchCancel: () => {
      swipeStart.current = null;
    },
    onTouchEnd: ({nativeEvent}: GestureResponderEvent) => {
      const start = swipeStart.current;
      swipeStart.current = null;
      if (!start || !multiple || !focused || nativeEvent.touches.length) return;
      const dx = nativeEvent.pageX - start.x;
      const dy = nativeEvent.pageY - start.y;
      if (Math.abs(dx) < 56 || Math.abs(dx) <= 1.6 * Math.abs(dy)) return;
      if (nativeEvent.timestamp - start.time > 650) return;
      const index = sameTab.findIndex((p) => p.id === pane.id);
      const next = sameTab[index + (dx < 0 ? 1 : -1)];
      if (index >= 0 && next) {
        haptic('selection');
        selectPane(next, dx < 0 ? 'right' : 'left');
      }
    },
  };
  const visible = useRef(focused);
  visible.current = focused;
  const readAt = pane.updatedAt ?? 0;
  useEffect(() => {
    if (focused) phone.markRead(mac, t.session, {id: t.block}, readAt || Date.now());
  }, [mac, t, focused, readAt]);
  const chatRef = useRef(chat);
  const page = useRef(savedPages);
  const latestWindow = useRef(new Set<string>());
  const rememberPages = useCallback(
    (turns: Turn[]) => {
      // The protected detail cache already contains the live window.
      page.current = {
        ...page.current,
        turns: turns.filter((turn) => !latestWindow.current.has(turn.id)),
      };
      phone.saveReading(mac, pagesKey, page.current);
    },
    [mac, pagesKey],
  );
  const loadingOlder = useRef(false),
    current = useRef(mode),
    alive = useRef(true),
    lastChat = useRef(''),
    lastScreen = useRef(''),
    frameID = useRef('');
  const [bound, setBound] = useState<Bound>({chat: false, screen: false}),
    [prompt, setPrompt] = useState<ScreenPrompt | null>(null),
    [commands, setCommands] = useState(defaultCommands),
    [dockOpen, setDockOpen] = useState(false),
    [line, setLine] = useState(false),
    [syncError, setSyncError] = useState(''),
    [associationDone, setAssociationDone] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [keyboard, setKeyboard] = useState(false),
    [ctrl, setCtrl] = useState(false);
  const animationTicket = useRef('');
  const reduced = useReduceMotion();
  const reduce = useRef(reduced);
  reduce.current = reduced;
  const transition = useRef(new Animated.Value(mode === '终端' ? 1 : 0)).current;
  const c = phone.connections.get(mac),
    version = id + '/' + (c?.lease || ''),
    draftKey = phone.draftKey(mac, t),
    draft = phone.draft(draftKey);
  const inputEpoch = useRef(0),
    boundRef = useRef(bound);
  const draftInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  const writeReady = useCallback(
    (side: 'chat' | 'screen') =>
      !!c &&
      boundRef.current.connection === c &&
      boundRef.current[side] &&
      phone.matches(mac, t, c),
    [mac, t, c],
  );
  const {
    followingScreen,
    setGeometry,
    request: viewport,
    focusViewport,
  } = useTerminalViewport(
    mac,
    t,
    c,
    focused && mode === '终端' && widthMode === 'auto' && !!c?.ready,
    loc.event,
  );
  const queueKey = key(mac, 'queue', id);
  const queued = phone.get<QueuedDraft | undefined>(queueKey, undefined);
  const switchMode = useCallback(
    (name: string) => {
      const next = name as Mode;
      if (next === current.current) return;
      current.current = next;
      inputEpoch.current++;
      Keyboard.dismiss();
      setCtrl(false);
      setKeyboard(false);
      setMode(next);
      phone.set(modeKey, next).catch((e) => phone.report(e));
      transition.stopAnimation();
      const ticket = Native.uuid();
      animationTicket.current = ticket;
      Native.transition(ticket, 'begin', reduce.current);
      if (reduce.current) {
        transition.setValue(next === '终端' ? 1 : 0);
        Native.transition(ticket, 'end', true);
      } else
        Animated.timing(transition, {
          toValue: next === '终端' ? 1 : 0,
          duration: 320,
          easing: transitionEasing,
          useNativeDriver: true,
        }).start(({finished}) =>
          Native.transition(ticket, finished ? 'end' : 'interrupted', false),
        );
    },
    [modeKey, transition],
  );
  useEffect(() => {
    if (reduced) {
      transition.stopAnimation();
      transition.setValue(current.current === '终端' ? 1 : 0);
    }
  }, [reduced, transition]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      Native.transition(animationTicket.current, 'interrupted', reduce.current);
      transition.stopAnimation();
    };
  }, [transition]);
  useEffect(() => {
    if (!canSwitch) switchMode('终端');
  }, [canSwitch, switchMode]);
  useEffect(() => {
    setKeyboard(false);
    setCtrl(false);
    inputEpoch.current++;
  }, [version]);
  const autoEligible = unlinked && !!pane.agent && !loc.event && !loc.request;
  const lastAttemptFrame = useRef<string | null>(null);
  const lastAttemptAt = useRef(0);
  const associating = useRef(false);
  useEffect(() => {
    if (!autoEligible || !c?.ready || associating.current) return;
    const currentFrame = frameID.current;
    if (lastAttemptFrame.current === currentFrame) return;
    if (lastAttemptFrame.current !== null && Date.now() - lastAttemptAt.current < 2000) return;
    lastAttemptFrame.current = currentFrame;
    lastAttemptAt.current = Date.now();
    associating.current = true;
    const epoch = inputEpoch.current;
    phone
      .autoAssociate(mac, t, c)
      .then(async (result) => {
        if (!result.matched || phone.connections.get(mac) !== c) return;
        if (alive.current && inputEpoch.current === epoch) switchMode('会话');
        await phone.refresh(mac);
      })
      .catch(() => {})
      .finally(() => {
        associating.current = false;
        if (alive.current) setAssociationDone(true);
      });
  }, [autoEligible, c, c?.ready, mac, t, switchMode, frame]);
  useEffect(() => {
    if (!c?.ready || !writable) return;
    let live = true;
    phone
      .slashCommands(mac, {
        ...t,
        agent: pane.agent,
      })
      .then((r) => {
        if (live) setCommands(r.commands);
      })
      .catch(() => {
        if (live) setCommands(defaultCommands);
      });
    return () => {
      live = false;
    };
  }, [mac, t, c, c?.ready, writable, pane.agent]);
  useEffect(() => {
    if (!c?.ready) return;
    const connection = c;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let chatVersion: string | undefined, screenHash: string | undefined;
    const valid = () => !stopped && phone.matches(mac, t, connection);
    function bind(next: Bound) {
      const old = boundRef.current;
      if (
        old.connection === next.connection &&
        old.chat === next.chat &&
        old.screen === next.screen &&
        old.ptyWritable === next.ptyWritable &&
        JSON.stringify(old.actions) === JSON.stringify(next.actions)
      )
        return;
      boundRef.current = next;
      setBound(next);
    }
    async function poll() {
      if (!valid()) return;
      let delay = 550;
      try {
        const r = await phone.paneSync(
          mac,
          {
            ...t,
            event: loc.event,
            chatVersion,
            screenHash,
            waitMs: 3000,
            viewport: viewport.current,
          },
          connection,
        );
        if (!valid()) return;
        if (
          !matching(t, r) ||
          (r.chat && !matching(t, {...t, ...r.chat})) ||
          (r.screen && !matching(t, {...t, ...r.screen}))
        )
          throw Error(translateText('paneTargetChanged'));
        const previous = boundRef.current.connection === connection ? boundRef.current : undefined;
        if (r.chat) {
          const result = r.chat;
          const serialized = JSON.stringify(result);
          if (lastChat.current !== serialized) {
            lastChat.current = serialized;
            const turns = refreshTurns(chatRef.current?.turns ?? page.current.turns, result.turns);
            const next = {...result, turns};
            const replies = replyIdentities(result);
            const newest = replies.at(-1);
            const fresh = newest && !seenReplies.has(replyKey(newest));
            const preview = result.preview?.text.trim();
            const transcriptTurn = result.turns.at(-1)?.id;
            // The streamed message and its transcript entry can have different IDs.
            const previousPreview = lastPreview.current;
            const completesPreview =
              !preview &&
              previousPreview &&
              newest &&
              newest.turn === previousPreview.turn &&
              newest.text.trimStart().startsWith(previousPreview.text);
            if (preview) lastPreview.current = {turn: transcriptTurn, text: preview};
            else if (fresh || previousPreview?.turn !== transcriptTurn)
              lastPreview.current = undefined;
            setEnteringReply(
              previous?.chat &&
                visible.current &&
                current.current === '会话' &&
                fresh &&
                !completesPreview
                ? newest
                : undefined,
            );
            replies.forEach((reply) => seenReplies.add(replyKey(reply)));
            chatRef.current = next;
            const matched = phone.reconcile(mac, outboxKey, result.turns);
            if (matched) setEcho(matched);
            if (visible.current)
              phone.markRead(mac, t.session, {id: t.block}, result.sourceUpdated || Date.now());
            setChat(next);
            latestWindow.current = new Set(result.turns.map((turn) => turn.id));
            if (turns.length - result.turns.length !== page.current.turns.length)
              rememberPages(turns);
            phone
              .set(cacheKey, {...result, preview: undefined, realtime: false})
              .catch((e) => phone.report(e));
          }
        }
        if (r.screen) {
          const serialized = JSON.stringify(r.screen);
          frameID.current = r.screen.frameID || r.screenHash || '';
          const {columns, rows, altScreen} = r.screen;
          setGridSize({columns, rows, alt: !!altScreen});
          setScreenImages(r.screen.images ?? []);
          if (lastScreen.current !== serialized) {
            lastScreen.current = serialized;
            setFrame(serialized);
          }
        }
        if ('screenPrompt' in r || r.screen) setPrompt(r.screenPrompt ?? null);
        chatVersion = r.chatVersion;
        screenHash = r.screenHash;
        bind({
          connection,
          chat: !r.chatError && (!!r.chat || !!previous?.chat),
          screen: !r.screenError && (!!r.screen || !!previous?.screen),
          actions: r.actions ?? previous?.actions,
          ptyWritable: !r.legacy && (r.ptyWritable ?? previous?.ptyWritable ?? pty),
        });
        setSyncError(r.chatError || (loc.request ? '' : r.screenError) || '');
        delay = r.legacy ? 360 : 40;
      } catch (e) {
        if (valid()) {
          bind({chat: false, screen: false});
          chatVersion = undefined;
          screenHash = undefined;
          setSyncError(err(e));
        }
      } finally {
        if (valid()) timer = setTimeout(poll, delay);
      }
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [
    mac,
    t,
    c,
    c?.ready,
    loc.event,
    loc.request,
    cacheKey,
    outboxKey,
    rememberPages,
    seenReplies,
    pty,
    viewport,
  ]);
  const displayed = chat?.turns ?? [];
  const showChatSearch = searchOpen && mode === '会话' && !loc.event && !loc.request;
  const searchAnim = useRef(new Animated.Value(showChatSearch ? 1 : 0)).current;
  const [searchRendered, setSearchRendered] = useState(showChatSearch);
  const searchRenderedRef = useRef(showChatSearch);
  useEffect(() => {
    searchAnim.stopAnimation();
    if (showChatSearch) {
      searchRenderedRef.current = true;
      setSearchRendered(true);
      if (reduced) {
        searchAnim.setValue(1);
        return;
      }
      Animated.timing(searchAnim, {
        toValue: 1,
        duration: 260,
        easing: transitionEasing,
        useNativeDriver: false,
      }).start();
      return;
    }
    if (!searchRenderedRef.current) {
      searchAnim.setValue(0);
      return;
    }
    if (reduced) {
      searchRenderedRef.current = false;
      searchAnim.setValue(0);
      setSearchRendered(false);
      return;
    }
    Animated.timing(searchAnim, {
      toValue: 0,
      duration: 200,
      easing: transitionEasing,
      useNativeDriver: false,
    }).start(({finished}) => {
      if (finished && alive.current) {
        searchRenderedRef.current = false;
        setSearchRendered(false);
      }
    });
  }, [showChatSearch, reduced, searchAnim]);
  useEffect(() => () => searchAnim.stopAnimation(), [searchAnim]);
  const renderChatSearch = showChatSearch || (!reduced && searchRendered);
  const chatHits = useMemo(
    () => (showChatSearch ? findChatHits(chat?.turns ?? [], chatQuery, localizeError) : []),
    [showChatSearch, chat?.turns, chatQuery],
  );
  const chatHit = chatHits[clampHit(hitCursor, chatHits.length)];
  const streaming = writeReady('chat') && chat?.preview?.text.trim() ? chat.preview : undefined;
  const [loadingOlderState, setLoadingOlderState] = useState(false);
  async function older() {
    if (!c || !writeReady('chat') || end || loadingOlder.current) return;
    const requested = page.current;
    loadingOlder.current = true;
    setLoadingOlderState(true);
    try {
      const r = await phone.rpc<{turns: Turn[]; cursor: string | null}>(
        mac,
        'older',
        {...t, cursor: requested.cursor},
        c,
      );
      if (alive.current && phone.matches(mac, t, c)) {
        const prev = chatRef.current;
        if (!prev) return;
        const turns = addOlderTurns(prev.turns, r.turns, requested.beforeId);
        replyIdentities({turns: r.turns}).forEach((reply) => seenReplies.add(replyKey(reply)));
        if (turns !== prev.turns) {
          chatRef.current = {...prev, turns};
          setChat(chatRef.current);
        }
        page.current = {
          ...page.current,
          cursor: r.cursor,
          beforeId: r.turns[0]?.id ?? requested.beforeId,
          end: !r.cursor,
        };
        rememberPages(turns);
        setEnd(!r.cursor);
      }
    } catch (e) {
      if (alive.current && phone.matches(mac, t, c)) setError(err(e));
    } finally {
      loadingOlder.current = false;
      if (alive.current) setLoadingOlderState(false);
    }
  }
  const gate = useRef(false);
  const turn = chat?.active ?? pane.active;
  const agentBusy =
    !!turn ||
    !!chat?.preview ||
    /^in_?progress$/i.test(chat?.turns.at(-1)?.status || '') ||
    (pty && /^(busy|working|running|thinking|in_?progress)$/i.test(pane.signal || ''));
  const replyPending =
    agentBusy ||
    waitingForReply(echo, displayed) ||
    localMessages.some((m) => m.status === 'sending' || (m.status === 'sent' && !!pane.thread));
  const canWrite = useCallback(
    () =>
      writable &&
      writeReady(pty ? 'screen' : 'chat') &&
      (!pty || (!!frameID.current && boundRef.current.ptyWritable === true)),
    [writable, pty, writeReady],
  );
  const action = useCallback(
    async (
      kind: 'send' | 'interrupt' | 'answer',
      args: Record<string, unknown>,
      scope?: string,
      attachments: PendingImage[] = [],
      retry?: LocalMessage,
    ) => {
      const permitted = kind === 'send' && agentBusy ? 'steer' : kind;
      if (
        gate.current ||
        !c ||
        !canWrite() ||
        (!pty && (boundRef.current.actions ?? pane.actions)?.[permitted] === false)
      )
        return false;
      if (loc.request && (kind !== 'answer' || args.request !== loc.request)) return false;
      if (loc.event && pty) return false;
      const valid = () => alive.current && canWrite();
      const frameAtSubmit = frameID.current;
      const op = Native.uuid();
      const row: LocalMessage | undefined =
        kind === 'send'
          ? {
              ...sendBoundary(chatRef.current?.turns ?? []),
              id: retry?.id ?? op,
              op,
              text: String(args.text),
              images: attachments.map((image) => image.localId),
              uploaded: {},
              at: Date.now(),
              status: 'sending',
            }
          : undefined;
      const receiptOpts = row ? {op, outbox: outboxKey} : {};
      gate.current = true;
      setBusy(true);
      setError('');
      try {
        if (row) {
          if (
            scope === queueKey &&
            phone.get<QueuedDraft | undefined>(queueKey, undefined)?.text !== row.text
          )
            return false;
          const rows = phone.outbox(outboxKey);
          const saved = phone.saveOutbox(
            outboxKey,
            retry ? rows.map((m) => (m.id === retry.id ? row : m)) : [...rows, row],
          );
          // Move this exact draft and its photos before the first network or disk await.
          if (scope === draftKey) {
            phone.edit(draftKey, '');
            await Promise.all([phone.set(imageKey, undefined), phone.set(quoteKey, undefined)]);
          } else if (scope === queueKey) await phone.set(queueKey, undefined, true);
          await saved;
        }
        const uploadedIds = await uploadAttachments(
          attachments,
          (image) => phone.uploadImage(mac, t, image, c, valid, true),
          (localId, changes) => {
            if (changes.uploadedId) {
              const uploadedId = changes.uploadedId;
              phone
                .changeMessage(outboxKey, op, (m) => ({
                  ...m,
                  uploaded: {...m.uploaded, [localId]: uploadedId},
                }))
                ?.catch((e) => phone.report(e));
            }
          },
          valid,
        );
        if (!valid()) throw Error(translateText('paneSyncPending'));
        if (row) await phone.changeMessage(outboxKey, op, (m) => ({...m, dispatched: true}));
        if (pty && kind === 'send')
          await phone.ptySend(mac, t, String(args.text), {
            connection: c,
            ...receiptOpts,
            frameID: frameAtSubmit,
            mode: agentBusy ? 'steer' : 'send',
            ...(uploadedIds.length ? {images: uploadedIds} : {}),
            valid,
          });
        else if (pty && kind === 'interrupt')
          await phone.ptyInterrupt(mac, t, c, frameID.current, valid);
        else if (pty) await phone.ptyAnswer(mac, t, args, c, valid);
        else
          await phone.operation(
            mac,
            kind,
            {
              ...t,
              ...args,
              ...(uploadedIds.length ? {images: uploadedIds} : {}),
              ...(loc.event ? {event: loc.event} : {}),
            },
            {...receiptOpts, target: t, connection: c, valid},
          );
        if (alive.current) {
          if (kind === 'interrupt') setEcho(undefined);
          haptic(kind === 'send' ? 'light' : 'medium');
        }
        await phone.refresh(mac);
        return true;
      } catch (e) {
        if (row) {
          const pending = phone.get(key(mac, 'pending', op), undefined);
          await phone.changeMessage(outboxKey, op, (m) =>
            m.status === 'failed'
              ? m
              : {
                  ...m,
                  status: pending ? 'confirming' : 'failed',
                  dispatched: !!pending && m.dispatched,
                  error: err(e),
                },
          );
        } else if (alive.current) setError(err(e));
        return false;
      } finally {
        gate.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [
      mac,
      t,
      c,
      loc.request,
      loc.event,
      pty,
      pane.actions,
      agentBusy,
      canWrite,
      queueKey,
      outboxKey,
      draftKey,
      imageKey,
      quoteKey,
    ],
  );
  const chatReady = canWrite() && !busy && !(pty && loc.event);
  async function pickImages() {
    if (!chatReady || images.length >= 4 || gate.current) return;
    gate.current = true;
    setBusy(true);
    try {
      const picked = await phone.pickImages(4 - images.length);
      if (alive.current && picked.length) {
        const added = picked.map((image) => ({
          ...image,
          localId: Native.uuid(),
          status: 'ready' as const,
        }));
        await Promise.all(
          added.map((image) => phone.set(key(mac, 'photo', image.localId), image, true)),
        );
        await phone.set(imageKey, [
          ...phone.get<string[]>(imageKey, []),
          ...added.map((image) => image.localId),
        ]);
      }
    } catch (e) {
      if (alive.current) setError(err(e));
    } finally {
      gate.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const removeImage = useCallback(
    (localId: string) => {
      if (gate.current) return;
      phone
        .set(
          imageKey,
          phone.get<string[]>(imageKey, []).filter((n) => n !== localId),
        )
        .catch((e) => phone.report(e));
      phone.set(key(mac, 'photo', localId), undefined).catch((e) => phone.report(e));
    },
    [mac, imageKey],
  );
  function sendDraft(text: string) {
    const hasText = !!text.trim();
    if (hasText || images.length) {
      const body = hasText ? text : '';
      const outgoing = pendingQuote ? formatQuotedMessage(pendingQuote.text, body) : body;
      return action('send', {text: outgoing, turn: turn || ''}, draftKey, images);
    }
  }
  function restoreMessage(m: LocalMessage) {
    const parsed = parseQuotedMessage(m.text);
    if (parsed.quote) phone.set(quoteKey, {text: parsed.quote}).catch((e) => phone.report(e));
    const draftText = phone.draft(draftKey).text;
    phone.edit(
      draftKey,
      [draftText, parsed.quote ? parsed.body : m.text].filter(Boolean).join('\n\n'),
    );
    phone
      .set(imageKey, [...new Set([...phone.get<string[]>(imageKey, []), ...m.images])])
      .catch((e) => phone.report(e));
    phone
      .saveOutbox(
        outboxKey,
        phone.outbox(outboxKey).filter((row) => row.id !== m.id),
      )
      .catch((e) => phone.report(e));
  }
  function retryMessage(m: LocalMessage) {
    const photos = m.images.map((n) => phone.photo(mac, n)).filter((n): n is PendingImage => !!n);
    if (photos.length !== m.images.length) return phone.report(translateText('photosNotRestored'));
    return action('send', {text: m.text, turn: turn || ''}, undefined, photos, m);
  }
  const approvalPending = !!chat?.requests.length || !!prompt;
  useEffect(() => {
    if (
      queued?.automatic &&
      chatReady &&
      !agentBusy &&
      !approvalPending &&
      !loc.request &&
      !loc.event
    )
      action('send', {text: queued.text, turn: ''}, queueKey);
  }, [queued, chatReady, agentBusy, approvalPending, loc.request, loc.event, action, queueKey]);
  const canQueueDraft = agentBusy && !queued && !busy && !!draft.text.trim() && !images.length;
  function queueDraft() {
    if (!canQueueDraft || gate.current || phone.get<QueuedDraft | undefined>(queueKey, undefined))
      return;
    const text = pendingQuote ? formatQuotedMessage(pendingQuote.text, draft.text) : draft.text;
    phone
      .set(queueKey, {...draft, text, automatic: true}, true)
      .then(async () => {
        if (phone.draft(draftKey).revision === draft.revision) phone.edit(draftKey, '');
        if (pendingQuote && phone.get(quoteKey, undefined) === pendingQuote)
          await phone.set(quoteKey, undefined);
      })
      .catch((e) => phone.report(e));
  }
  const quote = useCallback(
    (text: string, author?: DraftQuote['author']) => {
      const body = author === 'user' ? parseQuotedMessage(text).body : text;
      const normalized = normalizeQuote(body || text);
      if (!normalized) return;
      phone.set(quoteKey, {text: normalized, author}).catch((e) => phone.report(e));
      draftInput.current?.focus();
    },
    [quoteKey],
  );
  const clearQuote = useCallback(() => {
    phone.set(quoteKey, undefined).catch((e) => phone.report(e));
  }, [quoteKey]);
  useEffect(() => {
    if (!c?.ready || !screenImages.length) return;
    for (const img of screenImages) {
      if (!phone.mediaUri(mac, img.mediaId, 'thumb')) {
        phone.loadMedia(mac, img.mediaId, 'thumb').catch(() => {});
      }
    }
  }, [mac, c?.ready, screenImages]);
  const mediaRevision = screenImages
    .map((img) => phone.mediaUri(mac, img.mediaId, 'thumb') || '')
    .join('|');
  const snapshotForGrid = useMemo(() => {
    if (!frame || !screenImages.length) return frame;
    try {
      const parsed = JSON.parse(frame) as ScreenFrame;
      if (!parsed.images?.length) return frame;
      const hydrated = parsed.images.map((img) => {
        const uri = phone.mediaUri(mac, img.mediaId, 'thumb');
        return uri ? {...img, filePath: uri} : img;
      });
      return JSON.stringify({...parsed, images: hydrated});
    } catch {
      return frame;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, mac, screenImages.length, mediaRevision]);

  const macHost = phone.lanHost(mac);
  const messageActions = useMemo(
    () => ({
      mac,
      macHost,
      terminal: () => switchMode('终端'),
      quote: writable && !loc.request && !loc.event ? quote : undefined,
      openImage: setViewingMedia,
    }),
    [mac, macHost, writable, loc.request, loc.event, quote, switchMode],
  );
  function sendKey(args: Record<string, string>) {
    if (!c || current.current !== '终端' || !writeReady('screen')) return;
    const generation = inputEpoch.current;
    phone
      .sendKey(
        mac,
        t,
        c,
        {
          ...args,
          ...(pane.manual ? {frameID: frameID.current} : {}),
          ...(loc.event ? {event: loc.event} : {}),
        },
        () => alive.current && generation === inputEpoch.current && writeReady('screen'),
      )
      .then(() => {
        if (alive.current && generation === inputEpoch.current && visible.current)
          focusViewport(gridSize);
      })
      .catch((e) => setError(err(e)));
  }
  function commit(text: string) {
    if (ctrl && /^[a-z]$/i.test(text)) {
      setCtrl(false);
      sendKey({key: 'ctrl+' + text.toLowerCase()});
    } else if (text === '\n') sendKey({key: 'enter'});
    else if (text === '\u007f') sendKey({key: 'backspace'});
    else sendKey({text});
  }
  const screenReady = mode === '终端' && writeReady('screen');
  const lineInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  async function submitLine(
    text: string,
    attachments: PendingAttachment[],
    update: AttachmentUpdate,
    enter = true,
  ) {
    if (!c || !screenReady) throw Error(translateText('terminalSyncPending'));
    const generation = inputEpoch.current;
    const valid = () =>
      alive.current &&
      generation === inputEpoch.current &&
      current.current === '终端' &&
      writeReady('screen');
    const initialFrame = frameID.current;
    const ids = await uploadAttachments(
      attachments,
      (file) => phone.uploadTerminalAttachment(mac, t, file, c, valid),
      update,
      valid,
    );
    const args = loc.event ? {event: loc.event} : {};
    await phone.sendKey(
      mac,
      t,
      c,
      {
        ...args,
        text,
        lineInput: true,
        ...(ids.length ? {attachments: ids} : {}),
        ...(pane.manual ? {frameID: initialFrame} : {}),
      },
      valid,
    );
    if (!enter || (ids.length && !text.trim() && !pane.agent)) return true;
    try {
      // Typing changes the PTY fingerprint. Enter must refer to the new frame.
      const updated = pane.manual
        ? await phone.rpc<ScreenFrame>(mac, 'screen', {...t, ...args}, c)
        : undefined;
      if (updated && (!matching(t, updated) || !updated.frameID))
        throw Error(translateText('screenChanged'));
      await phone.sendKey(mac, t, c, {...args, key: 'enter', frameID: updated?.frameID}, valid);
      return true;
    } catch {
      return false;
    }
  }
  const darkSurface = mode === '终端';
  function recordTerminalHistory(entry: string) {
    const currentHistory = phone.get<string[]>(ttyHistoryKey, []);
    const updated = pushLineHistory(currentHistory, entry);
    if (updated !== currentHistory) phone.set(ttyHistoryKey, updated).catch((e) => phone.report(e));
  }
  async function deliverSnippet(snippet: Snippet, delivery: SnippetMode): Promise<'pasted' | void> {
    if (current.current === '终端') {
      // The sheet can be dismissed or remounted while the terminal request is still in flight.
      if (terminalSnippetPending.current) throw Error(translateText('snippetUnavailable'));
      terminalSnippetPending.current = true;
      try {
        const {text, enter} = terminalDelivery({...snippet, mode: delivery});
        if (!(await submitLine(text, [], () => {}, enter))) return 'pasted';
        if (enter) recordTerminalHistory(text);
      } finally {
        terminalSnippetPending.current = false;
      }
      return;
    }
    if (delivery === 'insert') {
      phone.edit(draftKey, insertIntoDraft(phone.draft(draftKey).text, snippet.text));
      return;
    }
    const sent = await action('send', {text: snippet.text, turn: turn || ''});
    if (!sent) throw Error(translateText('snippetUnavailable'));
  }
  async function layoutAction(run: () => Promise<unknown>) {
    if (layoutBusy) return;
    setLayoutBusy(true);
    try {
      await run();
      haptic('success');
    } catch (e) {
      haptic('error');
      if (alive.current) setError(err(e));
    } finally {
      if (alive.current) setLayoutBusy(false);
    }
  }
  const zoomed = phone.zoomed(mac, t);
  const snippetsEnabled =
    mode === '终端' ? screenReady : chatReady && writable && !loc.request && !loc.event;
  const problem = localizeError(error || syncError);
  const status = !c?.ready
    ? translateText('reconnectingPausedBadge')
    : mode === '终端' && !screenReady
    ? translateText('syncingTerminal')
    : approvalPending
    ? translateText('awaitingApproval')
    : agentBusy
    ? translateText('running')
    : pane.mode === 'history' && !pty
    ? translateText('readOnly')
    : translateText('online');
  const statusDetail = [agentLabel(pane.agent), status, problem].filter(Boolean).join(' · ');
  const viewInset = canSwitch ? modeSwitchSpace : 0;
  const showAgentLink =
    !loc.event && !loc.request && unlinked && (!autoEligible || associationDone);
  const actions = bound.actions ?? pane.actions;
  const sendEnabled = chatReady && (pty || actions?.[agentBusy ? 'steer' : 'send'] !== false);
  const scoped = loc.request ? chat?.requests.filter((r) => r.id === loc.request) : chat?.requests;
  const approvalCards = scoped?.map((r) => (
    <RequestCard
      key={r.id}
      request={r}
      enabled={chatReady && (pty || actions?.answer !== false)}
      answer={(args) => action('answer', args)}
      terminal={() => switchMode('终端')}
    />
  ));
  function openActions(event: GestureResponderEvent) {
    const items: ContextMenuItem[] = [];
    if (canSwitch && mode === '会话') {
      items.push({
        id: 'chat.search',
        icon: searchOpen ? 'xmark' : 'magnifyingglass',
        label: translateText(searchOpen ? 'closeSearch' : 'searchChat'),
        onPress: toggleChatSearch,
      });
    }
    if (multiple) {
      items.push({
        id: 'detail.panes',
        icon: 'square.grid.2x2',
        label: translateText('switchPane'),
        onPress: () => setSwitcher(true),
      });
    }
    items.push(
      {
        id: 'detail.workbench',
        icon: 'folder',
        label: translateText('workbench'),
        onPress: () => setDockOpen(true),
      },
      {
        id: 'detail.addPane',
        icon: 'plus',
        label: translateText('newPanel'),
        disabled: !c?.ready,
        onPress: () => setAddingPane(true),
      },
    );
    items.push(
      {
        id: 'detail.snippets',
        icon: 'text.append',
        label: translateText('snippets'),
        onPress: () => setSnippetsOpen(true),
      },
      {
        id: 'detail.zoom',
        icon: zoomed ? 'arrow.down.right.and.arrow.up.left' : 'arrow.up.left.and.arrow.down.right',
        label: translateText(zoomed ? 'unzoomPane' : 'zoomPane'),
        disabled: !c?.ready || layoutBusy,
        onPress: () => layoutAction(() => phone.zoomPane(mac, t, !zoomed, c)),
      },
      {
        id: 'detail.focusMac',
        icon: 'desktopcomputer',
        label: translateText('showOnMac'),
        disabled: !c?.ready || layoutBusy,
        onPress: () => layoutAction(() => phone.focusOnMac(mac, t, c)),
      },
    );
    if (problem) {
      items.push({
        id: 'detail.status',
        icon: 'exclamationmark.triangle',
        label: translateText('paneStatus'),
        onPress: () =>
          Alert.alert(translateText('paneStatus'), problem, [{text: translateText('ok')}]),
      });
    }
    contextMenu.open({
      subtitle: statusDetail || undefined,
      anchor: anchorFromEvent(event, 'right'),
      dismissBeforeAction: true,
      items,
    });
  }
  const pageBg = darkSurface ? palette.terminalBg : palette.canvas;
  // While this page slides in over a sibling, only the opaque chrome and the
  // sliding content cover the outgoing page; see PageSwap.
  const swappingIn = swap?.role === 'incoming';
  const chatTimeline = !!loc.request || !unlinked || pty;
  return (
    <View style={[s.grow, {backgroundColor: swappingIn ? 'transparent' : pageBg}]}>
      <SwapChrome style={{backgroundColor: pageBg}}>
        {header({
          darkSurface,
          right:
            !loc.event && !loc.request ? (
              <IconButton
                id="detail.menu"
                icon="ellipsis"
                size={36}
                label={translateText('moreActions')}
                darkSurface={darkSurface}
                primary={showChatSearch}
                onPress={openActions}
              />
            ) : undefined,
        })}
        {multiple && (
          <View style={{paddingHorizontal: 14, paddingBottom: 3}}>
            <PaneChips
              mac={mac}
              session={loc.session}
              selected={pane.id}
              darkSurface={darkSurface}
              choices={sameTab.map((p) => ({id: p.id, label: p.name, panes: [p]}))}
              onLongPress={(block, event) => {
                const target = sameTab.find((v) => v.id === block);
                if (target)
                  confirmDeletePane(
                    mac,
                    loc.session,
                    target,
                    () => {
                      if (!alive.current || target.id !== pane.id) return;
                      const updated = phone.session(mac, loc.session)?.blocks ?? [];
                      const sibling = updated.find(
                        (v) => v.window === pane.window && v.id !== target.id,
                      );
                      if (sibling) selectPane(sibling);
                      else nav({page: 'panes', mac, session: loc.session}, true);
                    },
                    anchorFromEvent(event),
                  );
              }}
              select={(block) => {
                const p = sameTab.find((v) => v.id === block);
                if (p) selectPane(p);
              }}
            />
          </View>
        )}
        {renderChatSearch && (
          <Animated.View
            pointerEvents={showChatSearch ? 'auto' : 'none'}
            accessibilityElementsHidden={!showChatSearch}
            importantForAccessibility={showChatSearch ? 'auto' : 'no-hide-descendants'}
            style={[
              styles.searchBarWrap,
              {
                maxHeight: searchAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 58],
                }),
              },
            ]}
          >
            <Animated.View
              style={[
                styles.searchBar,
                {
                  opacity: searchAnim,
                  transform: [
                    {
                      translateY: searchAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-8, 0],
                      }),
                    },
                  ],
                },
              ]}
            >
              <View style={s.grow}>
                <Field
                  testID="chat.search.field"
                  icon="magnifyingglass"
                  autoFocus={showChatSearch}
                  returnKeyType="search"
                  placeholder={translateText('searchChat')}
                  value={chatQuery}
                  onChangeText={(text) => {
                    setChatQuery(text);
                    setHitCursor(0);
                  }}
                  onClear={
                    chatQuery
                      ? () => {
                          setChatQuery('');
                          setHitCursor(0);
                        }
                      : undefined
                  }
                  onSubmitEditing={() => chatHits.length > 0 && setHitCursor((index) => index + 1)}
                />
              </View>
              <Text
                testID="chat.search.count"
                style={[styles.searchCount, {color: palette.secondary}]}
              >
                {chatQuery.trim()
                  ? chatHits.length
                    ? translateText('chatMatchPosition', {
                        current: clampHit(hitCursor, chatHits.length) + 1,
                        total: chatHits.length,
                      })
                    : translateText('noChatMatches')
                  : ''}
              </Text>
              <IconButton
                id="chat.search.prev"
                icon="chevron.up"
                size={32}
                label={translateText('previousMatch')}
                disabled={!chatHits.length}
                onPress={() => setHitCursor((index) => index - 1)}
              />
              <IconButton
                id="chat.search.next"
                icon="chevron.down"
                size={32}
                label={translateText('nextMatch')}
                disabled={!chatHits.length}
                onPress={() => setHitCursor((index) => index + 1)}
              />
            </Animated.View>
          </Animated.View>
        )}
      </SwapChrome>
      {focused && addingPane && !loc.event && !loc.request && (
        <NewPaneSheet
          mac={mac}
          session={loc.session}
          block={pane.id}
          ready={!!c?.ready}
          onClose={() => setAddingPane(false)}
          onCreated={(p) => {
            if (!alive.current || !visible.current) return;
            setAddingPane(false);
            selectPane(p);
          }}
        />
      )}
      {switcher && session && multiple && (
        <Sheet
          title={session.name}
          subtitle={translateText('switchPane')}
          onClose={() => setSwitcher(false)}
        >
          <ScrollView contentContainerStyle={s.body}>
            <View style={{gap: 6}}>
              <Section>{pane.tab || translateText('tab')}</Section>
              <InsetGroup>
                {sameTab.map((p) => (
                  <Row
                    key={p.id}
                    grouped
                    title={p.name}
                    accessibilityValue={agentLabel(p.agent)}
                    icon={paneRowIcon(p)}
                    trailing={
                      p.id === pane.id ? (
                        <SymbolIcon name="checkmark" size={13} color={palette.ink} />
                      ) : undefined
                    }
                    unread={phone.unread(mac, session.id, p)}
                    action={() => {
                      haptic('selection');
                      selectPane(p);
                    }}
                    long={(event) =>
                      confirmDeletePane(
                        mac,
                        session.id,
                        p,
                        () => {
                          if (!alive.current || p.id !== pane.id) return;
                          setSwitcher(false);
                          const updated = phone.session(mac, session.id)?.blocks ?? [];
                          const sibling = updated.find(
                            (v) => v.window === pane.window && v.id !== p.id,
                          );
                          if (sibling) selectPane(sibling);
                          else nav({page: 'panes', mac, session: session.id}, true);
                        },
                        anchorFromEvent(event),
                      )
                    }
                  />
                ))}
              </InsetGroup>
            </View>
          </ScrollView>
        </Sheet>
      )}
      {unlinked && (mode === '会话' || showAgentLink) && (
        <SwapChrome style={[styles.unlinkedBanner, {backgroundColor: pageBg}]}>
          <Text
            testID="chat.unlinked"
            style={[styles.hint, {color: darkSurface ? palette.terminalInk : palette.secondary}]}
          >
            {autoEligible && !associationDone
              ? translateText('syncingConversation')
              : pty
              ? translateText('noHistoryCanSend')
              : translateText('linkHistoryOrTerminal')}
          </Text>
          {showAgentLink && <AgentLink loc={loc} pane={pane} nav={nav} />}
        </SwapChrome>
      )}
      <View testID="pane.content" style={[s.grow, {overflow: 'hidden'}]} {...paneSwipe}>
        {canSwitch && (
          <Animated.View
            accessibilityElementsHidden={mode !== '会话'}
            importantForAccessibility={mode === '会话' ? 'auto' : 'no-hide-descendants'}
            pointerEvents={mode === '会话' ? 'auto' : 'none'}
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: transition.interpolate({inputRange: [0, 1], outputRange: [1, 0]}),
                transform: [
                  {translateX: transition.interpolate({inputRange: [0, 1], outputRange: [0, -18]})},
                  {scale: transition.interpolate({inputRange: [0, 1], outputRange: [1, 0.985]})},
                ],
                backgroundColor: swappingIn ? 'transparent' : palette.chatCanvas,
                paddingTop: loc.request ? viewInset : 0,
              },
            ]}
          >
            <SwapSlide style={{flex: chatTimeline ? 1 : 0, backgroundColor: palette.chatCanvas}}>
              {loc.request && (
                <View style={styles.request}>
                  {approvalCards?.length ? (
                    approvalCards
                  ) : (
                    <Text style={[s.label, {color: palette.ink}]}>
                      {translateText('originalRequestClosed')}
                    </Text>
                  )}
                </View>
              )}
              {(!unlinked || pty) && (
                <MessageActions.Provider value={messageActions}>
                  <Timeline
                    mac={mac}
                    topInset={loc.request ? 0 : viewInset}
                    storageKey={readingKey(mac, t, 'chat')}
                    turns={displayed}
                    activity={
                      streaming
                        ? streaming.id + '/' + streaming.text.length
                        : localMessages.at(-1)?.id || ''
                    }
                    enteringReply={enteringReply}
                    focusTurn={chatHit?.turn}
                    focusKey={chatHit ? chatHit.anchor + ':' + chatHit.start : ''}
                    searching={showChatSearch}
                    query={showChatSearch ? chatQuery : ''}
                    activeAnchor={chatHit?.anchor}
                    pending={{
                      messages: localMessages,
                      render: (message, position) => (
                        <LocalBubble
                          message={message}
                          position={position}
                          mac={mac}
                          enabled={sendEnabled}
                          retry={() => retryMessage(message)}
                          restore={() => restoreMessage(message)}
                        />
                      ),
                    }}
                    older={older}
                    loadingOlder={loadingOlderState}
                    focused={focused && mode === '会话'}
                    canLoad={
                      (pane.mode === 'live' || !!pane.manual) && !end && displayed.length > 0
                    }
                    requests={
                      !loc.request && (!!approvalCards?.length || (pty && !!prompt)) ? (
                        <>
                          {approvalCards}
                          {pty && prompt && (
                            <RequestCard
                              key={prompt.id}
                              request={prompt}
                              enabled={chatReady && prompt.frameID === frameID.current}
                              answer={(args) => action('answer', args)}
                              terminal={() => switchMode('终端')}
                            />
                          )}
                        </>
                      ) : undefined
                    }
                  >
                    {streaming && (
                      <StreamReply
                        key={replyKey(streaming)}
                        text={streaming.text}
                        enter={
                          enteringReply != null && replyKey(enteringReply) === replyKey(streaming)
                        }
                      />
                    )}
                    {focused && mode === '会话' && c?.ready && replyPending && (
                      <ThinkingIndicator
                        since={
                          localMessages.find((m) => m.status === 'sending' || m.status === 'sent')
                            ?.at ?? echo?.at
                        }
                      />
                    )}
                  </Timeline>
                </MessageActions.Provider>
              )}
            </SwapSlide>
            {writable && !loc.request && !loc.event && (
              <SwapChrome
                onTouchStart={(event) => event.stopPropagation()}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  gap: 6,
                  backgroundColor: palette.canvas,
                }}
              >
                {queued && (
                  <QueuedBar
                    queued={queued}
                    enabled={sendEnabled}
                    sending={busy}
                    send={() => action('send', {text: queued.text, turn: turn || ''}, queueKey)}
                    remove={() =>
                      phone.set(queueKey, undefined, true).catch((e) => phone.report(e))
                    }
                  />
                )}
                <SlashMenu
                  commands={commands}
                  draft={draft.text}
                  enabled={sendEnabled}
                  fill={(text) => phone.edit(draftKey, text)}
                  send={(text) => {
                    phone.edit(draftKey, text);
                    sendDraft(text);
                  }}
                />
                <View
                  style={[
                    styles.composer,
                    {
                      backgroundColor: palette.dark ? palette.card : palette.elevated,
                      borderColor: palette.hair,
                    },
                  ]}
                >
                  {pendingQuote && (
                    <View
                      testID="chat.quote.bar"
                      style={[styles.quoteBar, {backgroundColor: palette.fillSoft}]}
                    >
                      <View style={[styles.quoteLine, {backgroundColor: palette.secondary}]} />
                      <View style={styles.quoteCopy}>
                        <Text style={[styles.quoteLabel, {color: palette.secondary}]}>
                          {translateText('quoting')}
                        </Text>
                        <Text
                          numberOfLines={2}
                          ellipsizeMode="tail"
                          style={[styles.quotePreview, {color: palette.ink}]}
                        >
                          {quotePreview(pendingQuote.text)}
                        </Text>
                      </View>
                      <Pressable
                        testID="chat.quote.clear"
                        accessibilityRole="button"
                        accessibilityLabel={translateText('clearQuote')}
                        hitSlop={8}
                        disabled={busy}
                        onPress={clearQuote}
                      >
                        <SymbolIcon name="xmark.circle.fill" size={18} color={palette.muted} />
                      </Pressable>
                    </View>
                  )}
                  {images.length > 0 && (
                    <ImageTray images={images} disabled={busy} onRemove={removeImage} />
                  )}
                  <TextInput
                    ref={draftInput}
                    testID="chat.draft"
                    accessibilityLabel={translateText('conversationDraft')}
                    placeholderTextColor={palette.muted}
                    keyboardAppearance={palette.dark ? 'dark' : 'light'}
                    multiline
                    placeholder={translateText('messagePlaceholder')}
                    style={[styles.draft, {color: palette.ink}]}
                    value={draft.text}
                    onChangeText={(text) => phone.edit(draftKey, text)}
                  />
                  <View style={s.between}>
                    <View style={styles.actions}>
                      <IconButton
                        icon="photo"
                        id="chat.images"
                        label={translateText('chooseImage')}
                        disabled={!chatReady || images.length >= 4}
                        onPress={pickImages}
                      />
                      {images.length > 0 && (
                        <Text
                          style={[
                            styles.count,
                            {backgroundColor: palette.fillSoft, color: palette.secondary},
                          ]}
                        >
                          {images.length}/4
                        </Text>
                      )}
                      {!c?.ready && (
                        <Text style={[styles.meta, {color: palette.muted}]}>
                          {translateText('offline')}
                        </Text>
                      )}
                    </View>
                    <View style={styles.actions}>
                      {canQueueDraft && (
                        <Button
                          compact
                          id="chat.queue"
                          label={translateText('queue')}
                          onPress={queueDraft}
                        />
                      )}
                      {replyPending && (
                        <IconButton
                          icon="stop.fill"
                          danger
                          id="chat.interrupt"
                          label={translateText('interruptTurn')}
                          disabled={!chatReady || (!pty && actions?.interrupt === false)}
                          onPress={() => action('interrupt', {turn: turn || ''})}
                        />
                      )}
                      <IconButton
                        icon="arrow.up"
                        primary
                        id="chat.send"
                        label={agentBusy ? translateText('steer') : translateText('send')}
                        disabled={
                          !sendEnabled ||
                          images.length > 4 ||
                          (!draft.text.trim() && images.length === 0)
                        }
                        onPress={() => sendDraft(draft.text)}
                      />
                    </View>
                  </View>
                </View>
              </SwapChrome>
            )}
          </Animated.View>
        )}
        <Animated.View
          accessibilityElementsHidden={mode !== '终端'}
          importantForAccessibility={mode === '终端' ? 'auto' : 'no-hide-descendants'}
          pointerEvents={mode === '终端' ? 'auto' : 'none'}
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: transition,
              transform: [
                {translateX: transition.interpolate({inputRange: [0, 1], outputRange: [18, 0]})},
                {scale: transition.interpolate({inputRange: [0, 1], outputRange: [0.985, 1]})},
              ],
              backgroundColor: swappingIn ? 'transparent' : palette.terminalBg,
            },
          ]}
        >
          <SwapSlide style={[s.grow, {paddingTop: viewInset, backgroundColor: palette.terminalBg}]}>
            <FerryGrid
              style={s.grow}
              onTouchStart={
                widthMode === 'original' || widthMode === 'fit'
                  ? (event) => event.stopPropagation()
                  : undefined
              }
              target={id}
              initialX={gridPosition.x}
              initialY={gridPosition.y}
              onViewport={({nativeEvent}) => {
                if (nativeEvent.owner === id) setGeometry(nativeEvent);
              }}
              onPosition={({nativeEvent: {owner, x, y}}) => {
                if (owner === id) phone.saveReading(mac, gridKey, {x, y});
              }}
              widthMode={widthMode}
              fontScale={fontScale}
              snapshot={snapshotForGrid}
              inputLabel={translateText('terminalInput')}
              screenLabel={translateText('terminalScreen')}
              keyboardActive={!line && keyboard && screenReady}
              onImageTap={({nativeEvent}) => {
                if (nativeEvent.owner !== id) return;
                const hit = screenImages.find((img) => img.mediaId === nativeEvent.mediaId);
                if (hit) {
                  setViewingMedia({
                    id: hit.mediaId,
                    name: hit.name,
                    mime: hit.mime,
                    width: hit.width,
                    height: hit.height,
                  });
                }
              }}
              onInputTap={({nativeEvent}) => {
                if (nativeEvent.owner !== id || current.current !== '终端' || !writeReady('screen'))
                  return;
                focusViewport(gridSize);
                if (line) lineInput.current?.focus();
                else setKeyboard(true);
              }}
              onInputBlur={({nativeEvent}) => {
                if (nativeEvent.owner === id) setKeyboard(false);
              }}
              onCommit={(ev) => commit(ev.nativeEvent.text)}
            />
          </SwapSlide>
          <SwapChrome>
            <TerminalControls
              inputRef={lineInput}
              agent={!!pane.agent}
              line={line}
              setLine={(v) => {
                setLine(v);
                setKeyboard(false);
                setCtrl(false);
                inputEpoch.current++;
              }}
              ready={screenReady}
              submit={async (text, attachments, update) => {
                if (!(await submitLine(text, attachments, update)))
                  phone.report(translateText('sentToTerminal'));
              }}
              sendKey={(keyName) => sendKey({key: keyName})}
              ctrl={ctrl}
              toggleCtrl={() => {
                setCtrl(!ctrl);
                setKeyboard(true);
              }}
              keyboard={keyboard}
              toggleKeyboard={() => {
                if (!keyboard) focusViewport(gridSize);
                setKeyboard(!keyboard);
              }}
              widthMode={widthMode}
              altScreen={gridSize.alt}
              followingScreen={followingScreen}
              cycleWidthMode={cycleWidthMode}
              fontScale={fontScale}
              onChangeFontScale={(next) => {
                phone.set(fontScaleKey, clampFontScale(next), true).catch((e) => phone.report(e));
              }}
              history={ttyHistory}
              onRecordHistory={recordTerminalHistory}
              openSnippets={!loc.event && !loc.request ? () => setSnippetsOpen(true) : undefined}
            />
          </SwapChrome>
        </Animated.View>
        {canSwitch && (
          <SwapChrome
            style={[
              styles.floatingSwitch,
              Platform.OS === 'android' && {
                top: 0,
                height: 48,
                justifyContent: 'center',
                backgroundColor: mode === '会话' ? palette.chatCanvas : palette.terminalBg,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: palette.hair,
              },
            ]}
            pointerEvents="box-none"
          >
            <DetailSwitch
              chat={mode === '会话'}
              darkSurface={darkSurface}
              toggle={() => switchMode(current.current === '会话' ? '终端' : '会话')}
            />
          </SwapChrome>
        )}
      </View>
      {dockOpen && (
        <PaneDock
          mac={mac}
          target={t}
          close={() => setDockOpen(false)}
          writable={chatReady}
          openImage={setViewingMedia}
          mention={
            writable && !loc.request && !loc.event
              ? (relPath) => {
                  phone.edit(draftKey, insertPathMention(phone.draft(draftKey).text, relPath));
                  switchMode('会话');
                }
              : undefined
          }
          send={async (text) => {
            const sent = await action('send', {text, turn: turn || ''});
            if (sent) switchMode('会话');
            return sent;
          }}
        />
      )}
      {focused && snippetsOpen && !loc.event && !loc.request && (
        <SnippetSheet
          context={mode === '终端' ? 'terminal' : 'chat'}
          enabled={snippetsEnabled}
          onClose={() => setSnippetsOpen(false)}
          onUse={deliverSnippet}
        />
      )}
      <ImageViewer mac={mac} media={viewingMedia} onClose={() => setViewingMedia(undefined)} />
    </View>
  );
}
const styles = StyleSheet.create({
  floatingSwitch: {position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center'},
  unlinkedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  hint: {flex: 1, fontSize: 12},
  searchBarWrap: {overflow: 'hidden'},
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  searchCount: {
    minWidth: 52,
    textAlign: 'center',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  request: {gap: 8, padding: 12},
  composer: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 9,
    gap: 5,
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowOffset: {width: 0, height: 2},
    shadowRadius: 7,
  },
  quoteBar: {
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  quoteLine: {width: 3, alignSelf: 'stretch', borderRadius: 2},
  quoteCopy: {flex: 1, minWidth: 0, gap: 1},
  quoteLabel: {fontSize: 11, fontWeight: '600'},
  quotePreview: {fontSize: 13, lineHeight: 18},
  draft: {
    fontFamily: Platform.OS === 'android' ? 'Inter' : undefined,
    fontSize: 16,
    minHeight: 36,
    maxHeight: 120,
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  actions: {flexDirection: 'row', alignItems: 'center', gap: 5},
  count: {
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 5,
    paddingVertical: 1,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  meta: {fontSize: 12},
});

export function NoticePage({mac, event, nav}: {mac: string; event: string; nav: Nav}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const [owner, setOwner] = useState(mac),
    [n, setN] = useState<Notice>(),
    [error, setError] = useState('');
  const opened = useRef(false);
  const leases = phone
    .devices()
    .map((d) => [
      d.id,
      phone.connections.get(d.id)?.ready ? phone.connections.get(d.id)?.lease : '',
    ]);
  const endpoints = JSON.stringify(leases);
  useEffect(() => {
    let live = true;
    const devices = (JSON.parse(endpoints) as [string, string][]).filter(
      ([id]) => !mac || id === mac,
    );
    const refresh = async () => {
      let expired = true;
      for (const [id, lease] of devices) {
        if (!lease) {
          expired = false;
          continue;
        }
        try {
          const result = await phone.rpc<Notice>(id, 'openEvent', {event});
          if (!live) return;
          if (result.disposition && result.disposition !== 'expired') {
            setOwner(id);
            setN(result);
            setError('');
            return;
          }
        } catch {
          expired = false;
        }
      }
      if (live) {
        setN(undefined);
        setError(
          expired ? translateText('noticeExpired') : translateText('reconnectToCheckNotice'),
        );
      }
    };
    refresh();
    const timer = setInterval(refresh, 2400);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [mac, event, endpoints]);
  useEffect(() => {
    if (
      opened.current ||
      n?.disposition !== 'completed' ||
      !n.session ||
      !n.block ||
      !n.run ||
      !n.thread
    )
      return;
    opened.current = true;
    nav(
      {
        page: 'detail',
        loc: {mac: owner, session: n.session, block: n.block, run: n.run, thread: n.thread},
      },
      true,
    );
  }, [n, nav, owner]);
  const loc =
    n?.session && n.block
      ? {
          mac: owner,
          event,
          session: n.session,
          block: n.block,
          run: n.run,
          thread: n.thread,
          stamp: n.stamp,
          request: n.request,
        }
      : undefined;
  return (
    <View style={s.body}>
      <Text style={[s.text, {color: palette.ink}]}>
        {localizeError(error) ||
          (n?.message && localizeMessage(n.message)) ||
          (n?.disposition === 'request'
            ? n.item?.title && localizeMessage(n.item.title)
            : n?.disposition === 'terminal'
            ? translateText('originalTerminalWaiting')
            : n?.disposition === 'resolved'
            ? translateText('originalRequestHandled') +
              ' · ' +
              (n.decision ? decideLabel(n.decision) : translateText('ended'))
            : n?.disposition === 'completed'
            ? translateText('openingCompletedConversation')
            : n
            ? translateText('noticeExpired')
            : translateText('verifyingNotice'))}
      </Text>
      {loc && (n?.disposition === 'request' || n?.disposition === 'terminal') && (
        <Button
          label={translateText('viewOriginalTarget')}
          onPress={() => nav({page: 'detail', loc})}
        />
      )}
    </View>
  );
}
