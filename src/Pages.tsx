import {
  formatLocale,
  localizeError,
  localizeMessage,
  t,
  useI18n,
  type LanguagePreference,
  type MessageKey,
} from './i18n';
import React, {useEffect, useRef, useState} from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Easing,
  Keyboard,
  LayoutAnimation,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import {
  anchorFromEvent,
  contextMenu,
  type ContextMenuAnchor,
  type ContextMenuItem,
} from './ContextMenu';
import {useReduceMotion, type SlideFrom} from './NavStack';
import {PaneChips} from './PaneChips';
import {agentLabel, antigravityLabel, paneRowIcon} from './AgentLogo';
import {awaitingApproval, panesByTab, relativeTime, isPaneRunning} from './pulse';
import Native from '../specs/NativeFerry';
import {phone, usePhone} from './store';
import {changeAppLock} from './AppLock';
import {LOCK_GRACE_CHOICES, type LockGrace} from './lockPolicy';
import {
  key,
  type Location,
  type Pane,
  type Session,
  type TriageMeta,
  type RoutePreference,
} from './types';
import {haptic, useTheme} from './theme';
import {
  Button,
  err,
  Field,
  IconButton,
  InsetGroup,
  Row,
  s,
  Section,
  Sheet,
  SymbolIcon,
  Tabs,
} from './ui';

import {
  formatDiagnostics,
  isHandled,
  paneActivity,
  isMuted,
  isSnoozed,
  laterUntil,
  needsAttention,
} from './triage';

export type Route =
  | {page: 'home'}
  | {page: 'pair'; invite?: string}
  | {page: 'list' | 'create'; mac: string}
  | {page: 'panes'; mac: string; session: string; windowID?: string; query?: string}
  | {page: 'detail'; loc: Location}
  | {page: 'notice'; mac: string; event: string};
export type Nav = (r: Route, replace?: boolean, slideFrom?: SlideFrom) => void;
export function openPane(
  nav: Nav,
  mac: string,
  session: string,
  p: Pick<Pane, 'id'> & Partial<Pick<Pane, 'stamp' | 'run' | 'thread'>>,
  request?: string,
  replace = false,
  slideFrom?: SlideFrom,
) {
  const loc: Location = {
    mac,
    session,
    block: p.id,
    stamp: p.stamp,
    run: p.run || undefined,
    thread: p.thread || undefined,
    request,
  };
  phone.remember(loc).catch((e) => phone.report(e));
  if (slideFrom) nav({page: 'detail', loc}, replace, slideFrom);
  else nav({page: 'detail', loc}, replace);
}
function openSession(nav: Nav, mac: string, w: Session, query = '') {
  nav({page: 'panes', mac, session: w.id, query});
}
function triageKey(mac: string, session: string, p?: Pane) {
  return p ? key(mac, 'triage', session, p.id, p.stamp) : key(mac, 'triage', session);
}
function metadata(mac: string, session: string, p?: Pane) {
  return phone.get<TriageMeta>(triageKey(mac, session, p), {});
}
function attention(mac: string, session: Session, p: Pane) {
  return needsAttention(p, [metadata(mac, session.id), metadata(mac, session.id, p)]);
}
function triageLabel(m: TriageMeta, activityAt: number) {
  return [
    isMuted(m) && t('muted'),
    isSnoozed(m) &&
      t('snoozedUntil', {date: new Date(m.laterUntil!).toLocaleString(formatLocale())}),
    isHandled(m, activityAt) && t('handled'),
  ]
    .filter(Boolean)
    .join(' · ');
}
function triageActions(
  mac: string,
  w: Session,
  p?: Pane,
  anchor?: ContextMenuAnchor,
): ContextMenuItem[] {
  const k = triageKey(mac, w.id, p),
    m = metadata(mac, w.id, p);
  const update = (patch: TriageMeta) =>
    phone.set(k, {...phone.get<TriageMeta>(k, {}), ...patch}, true).catch((e) => phone.report(e));
  async function toggleMute() {
    const muted = !m.muted;
    // Session watch is the Mac's push subscription. Restore its previous value on unmute.
    const watchKey = key(mac, 'watchBeforeMute', w.id);
    if (!p && (muted ? w.watching : phone.get(watchKey, false))) {
      await phone.rpc(mac, 'watch', {session: w.id, enabled: !muted});
      await phone.set(watchKey, muted, true);
    }
    await update({muted});
    if (!p) await phone.refresh(mac);
  }
  return [
    {
      id: 'snooze',
      label: t('snooze'),
      icon: 'clock',
      keepOpen: true,
      onPress: () =>
        contextMenu.open({
          title: t('snoozeTitle'),
          anchor,
          items: [
            {
              id: 'snooze.hour',
              label: t('inOneHour'),
              icon: 'clock',
              onPress: () => update({laterUntil: laterUntil('hour')}),
            },
            {
              id: 'snooze.tonight',
              label: new Date().getHours() >= 20 ? t('tomorrowAtEight') : t('tonightAtEight'),
              icon: 'moon',
              onPress: () => update({laterUntil: laterUntil('tonight')}),
            },
            {
              id: 'snooze.tomorrow',
              label: t('tomorrowAtNine'),
              icon: 'sunrise',
              onPress: () => update({laterUntil: laterUntil('tomorrow')}),
            },
            ...(isSnoozed(m)
              ? [
                  {
                    id: 'snooze.cancel',
                    label: t('cancelSnooze'),
                    icon: 'xmark.circle',
                    onPress: () => update({laterUntil: undefined}),
                  },
                ]
              : []),
          ],
        }),
    },
    {
      id: 'markHandled',
      label: t('markHandled'),
      icon: 'checkmark.circle',
      onPress: () => update({handledAt: Date.now(), laterUntil: undefined}),
    },
    {
      id: 'mute',
      label: m.muted ? t('unmute') : p ? t('mutePane') : t('muteSession'),
      icon: m.muted ? 'speaker.wave.2' : 'speaker.slash',
      onPress: () => toggleMute().catch((e) => phone.report(e)),
    },
  ];
}
const activity = (w: Session) =>
  Math.max(0, ...w.blocks.map((p) => Math.max(paneActivity(p), p.updatedAt ?? 0)));

function animateListLayout(reduced: boolean) {
  if (reduced || Platform.OS !== 'ios' || typeof LayoutAnimation?.configureNext !== 'function')
    return;
  LayoutAnimation.configureNext({
    duration: 240,
    create: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
    update: {type: LayoutAnimation.Types.easeInEaseOut},
    delete: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
  });
}

function confirmDeleteSession(
  mac: string,
  session: Session,
  onDone?: () => void,
  anchor?: ContextMenuAnchor,
  reduced = false,
) {
  contextMenu.open({
    title: t('deleteSession'),
    subtitle: t('deleteSessionConfirm', {name: session.name}),
    anchor,
    items: [
      {
        id: 'confirmDelete',
        label: t('delete'),
        icon: 'trash',
        destructive: true,
        onPress: () => {
          void (async () => {
            try {
              await phone.operation(mac, 'rexCloseSession', {session: session.id});
              const pins = phone.get<string[]>(key(mac, 'pins'), []);
              if (pins.includes(session.id)) {
                animateListLayout(reduced);
                await phone.set(
                  key(mac, 'pins'),
                  pins.filter((x) => x !== session.id),
                );
              }
              animateListLayout(reduced);
              await phone.refresh(mac);
              onDone?.();
            } catch (e) {
              phone.report(e);
            }
          })();
        },
      },
      {id: 'cancel', label: t('cancel'), icon: 'xmark'},
    ],
  });
}

function confirmDeleteTab(
  mac: string,
  sessionId: string,
  windowId: string,
  tabName: string,
  paneCount: number,
  onDone?: () => void,
  anchor?: ContextMenuAnchor,
  reduced = false,
) {
  contextMenu.open({
    title: t('deleteTab'),
    subtitle: t(paneCount === 1 ? 'deleteTabConfirmOne' : 'deleteTabConfirm', {
      name: tabName,
      count: paneCount,
    }),
    anchor,
    items: [
      {
        id: 'confirmDelete',
        label: t('delete'),
        icon: 'trash',
        destructive: true,
        onPress: () => {
          void (async () => {
            try {
              await phone.operation(mac, 'rexCloseWindow', {session: sessionId, window: windowId});
              animateListLayout(reduced);
              await phone.refresh(mac);
              onDone?.();
            } catch (e) {
              phone.report(e);
            }
          })();
        },
      },
      {id: 'cancel', label: t('cancel'), icon: 'xmark'},
    ],
  });
}

export function confirmDeletePane(
  mac: string,
  sessionId: string,
  pane: Pick<Pane, 'id' | 'name'>,
  onDone?: () => void,
  anchor?: ContextMenuAnchor,
  reduced?: boolean,
) {
  contextMenu.open({
    title: t('deletePane'),
    subtitle: t('deletePaneConfirm', {name: pane.name}),
    anchor,
    items: [
      {
        id: 'confirmDelete',
        label: t('delete'),
        icon: 'trash',
        destructive: true,
        onPress: () => {
          void (async () => {
            try {
              await phone.operation(mac, 'rexClosePane', {session: sessionId, block: pane.id});
              const shouldReduce =
                reduced ?? (await AccessibilityInfo.isReduceMotionEnabled().catch(() => false));
              animateListLayout(shouldReduce);
              await phone.refresh(mac);
              onDone?.();
            } catch (e) {
              phone.report(e);
            }
          })();
        },
      },
      {id: 'cancel', label: t('cancel'), icon: 'xmark'},
    ],
  });
}

type LayoutName = {kind: 'tab' | 'panel'; id: string; name: string};

function openLayoutMenu(
  name: string,
  anchor: ContextMenuAnchor | undefined,
  rename: () => void,
  remove: () => void,
) {
  haptic('medium');
  contextMenu.open({
    title: name,
    anchor,
    dismissBeforeAction: true,
    items: [
      {id: 'rename', label: t('rename'), icon: 'pencil', onPress: rename},
      {
        id: 'delete',
        label: t('delete'),
        icon: 'trash',
        destructive: true,
        keepOpen: true,
        onPress: remove,
      },
    ],
  });
}

const styles = StyleSheet.create({
  group: {gap: 6},
  sessionHeader: {flexDirection: 'row'},
  disclosure: {width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  tabClip: {overflow: 'hidden'},
  tabList: {marginLeft: 44, borderTopWidth: StyleSheet.hairlineWidth},
  tabPanes: {marginLeft: 20},
  choice: {
    minHeight: 48,
    paddingHorizontal: 16,
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  pairCard: {alignItems: 'center', gap: 12, padding: 24, borderRadius: 20},
  pairTitle: {textAlign: 'center', fontSize: 20, fontWeight: '600'},
  pairAction: {alignSelf: 'stretch', marginTop: 6},
  code: {fontFamily: 'Menlo', fontSize: 34, fontWeight: '600', textAlign: 'center'},
  toolbar: {flexDirection: 'row', alignItems: 'center', gap: 6},
  status: {flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1},
  dot: {width: 7, height: 7, borderRadius: 4},
});

function GroupedSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.group}>
      {action ? (
        <View style={s.between}>
          <View style={s.grow}>
            <Section>{title}</Section>
          </View>
          {action}
        </View>
      ) : (
        <Section>{title}</Section>
      )}
      <InsetGroup>{children}</InsetGroup>
    </View>
  );
}

function ChoiceRow({
  id,
  title,
  selected,
  onPress,
}: {
  id?: string;
  title: string;
  selected: boolean;
  onPress: () => void;
}) {
  const {palette} = useTheme();
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityState={{selected}}
      onPress={onPress}
      style={({pressed}) => [
        styles.choice,
        {backgroundColor: pressed ? palette.fill : palette.card},
      ]}
    >
      <Text style={[s.text, s.grow, {color: palette.ink}]}>{title}</Text>
      {selected && <SymbolIcon name="checkmark" size={17} color={palette.ink} />}
    </Pressable>
  );
}

function PairCard({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const {palette} = useTheme();
  return (
    <View style={[styles.pairCard, {backgroundColor: palette.card}]}>
      <SymbolIcon name={icon} size={44} weight="regular" color={palette.ink} />
      <Text style={[styles.pairTitle, {color: palette.ink}]}>{title}</Text>
      <Text style={[s.muted, {color: palette.secondary, textAlign: 'center'}]}>{subtitle}</Text>
      <View style={styles.pairAction}>{children}</View>
    </View>
  );
}

export function Home({nav}: {nav: Nav}) {
  useI18n();
  usePhone();
  const devices = phone.devices();
  const waits = devices
    .flatMap((d) =>
      phone
        .catalog(d.id)
        .sessions.flatMap((w) =>
          w.blocks
            .filter((p) => attention(d.id, w, p))
            .map((p) => ({d, w, p, request: [...p.requests].sort((a, b) => a.at - b.at)[0]})),
        ),
    )
    .sort(
      (a, b) =>
        (a.request?.at ?? Date.parse(a.p.activity || '')) -
        (b.request?.at ?? Date.parse(b.p.activity || '')),
    );
  const recent = devices
    .flatMap((d) =>
      phone
        .catalog(d.id)
        .sessions.map((w) => ({d, w, at: phone.get(key(d.id, 'recent', w.id), 0)})),
    )
    .filter((x) => x.at)
    .sort((a, b) => b.at - a.at)
    .slice(0, 12);
  return (
    <ScrollView keyboardDismissMode="interactive" contentContainerStyle={s.body}>
      {!devices.length ? (
        <PairCard
          icon="laptopcomputer.and.iphone"
          title={t('pairYourMac')}
          subtitle={t('pairYourMacSubtitle')}
        >
          <Button primary label={t('pairMac')} id="home.pair" onPress={() => nav({page: 'pair'})} />
        </PairCard>
      ) : null}
      {waits.length > 0 && (
        <GroupedSection title={t('needsAttention')}>
          {waits.map(({d, w, p, request}) => (
            <Row
              grouped
              badge={t('pending')}
              key={key(d.id, w.id, p.id)}
              id={'wait.' + p.id}
              title={w.name}
              sub={[
                request ? localizeMessage(request.title) : t('terminalNeedsAttention'),
                p.requests.length > 1 ? t('pendingCount', {count: p.requests.length}) : '',
                d.name,
                p.project,
                p.name,
              ]
                .filter(Boolean)
                .join(' · ')}
              action={() => openPane(nav, d.id, w.id, p, request?.id)}
            />
          ))}
        </GroupedSection>
      )}
      {recent.length > 0 && (
        <GroupedSection title={t('recentSessions')}>
          {recent.map(({d, w}) => (
            <Row
              grouped
              key={key(d.id, w.id)}
              title={w.name}
              sub={d.name}
              action={() => openSession(nav, d.id, w)}
            />
          ))}
        </GroupedSection>
      )}
      {devices.length > 0 && (
        <GroupedSection title={t('myMacs')}>
          {devices.map((d) => (
            <Row
              grouped
              icon="laptopcomputer"
              dot={!!phone.connections.get(d.id)?.ready}
              key={d.id}
              id={'mac.' + d.id}
              title={d.name}
              sub={phone.statusText(d.id) || t('cachedOffline')}
              action={() => nav({page: 'list', mac: d.id})}
              long={() =>
                Alert.alert(t('removeMac'), t('removeMacMessage'), [
                  {text: t('cancel')},
                  {
                    text: t('remove'),
                    style: 'destructive',
                    onPress: () => phone.remove(d.id).catch((e) => phone.report(e)),
                  },
                ])
              }
            />
          ))}
        </GroupedSection>
      )}
    </ScrollView>
  );
}
export function Pair({nav, invite}: {nav: Nav; invite?: string}) {
  useI18n();
  const {palette} = useTheme();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [raw, setRaw] = useState(invite || ''),
    [hosts, setHosts] = useState<Record<string, string>>({}),
    [routes, setRoutes] = useState<Record<string, string>>({}),
    [reason, setReason] = useState(''),
    [status, setStatus] = useState(''),
    [code, setCode] = useState(''),
    [busy, setBusy] = useState(false);
  const live = useRef(true),
    running = useRef(false);
  useEffect(() => {
    live.current = true;
    const poll = () =>
      phone
        .nearby()
        .then((r) => {
          if (live.current) {
            setHosts(r.hosts);
            setRoutes(r.routes);
            setReason(r.error);
          }
        })
        .catch((e) => {
          if (live.current) setReason(err(e));
        });
    poll();
    const timer = setInterval(poll, 1500);
    return () => {
      live.current = false;
      clearInterval(timer);
      if (!phone.devices().length) phone.nearby(false).catch(() => {});
    };
  }, []);
  async function begin(address: string, token = '', pin = '', mac = '') {
    if (running.current) return;
    running.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setCode('');
    setStatus(t('verifyingMac'));
    try {
      const d = await phone.pair(
        address,
        token,
        pin,
        mac,
        (value) => {
          setCode(value);
          setStatus(t('approveOnMac'));
        },
        () => live.current,
      );
      if (live.current) {
        setCode('');
        setStatus('');
        nav({page: 'list', mac: d.id});
      }
    } catch (e) {
      if (live.current) {
        setStatus(err(e));
        setCode('');
      }
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  }
  function accept(text: string) {
    try {
      const q = JSON.parse(text);
      if (
        typeof q.pin !== 'string' ||
        !/^[a-f\d]{64}$/i.test(q.pin) ||
        !q.mac ||
        !q.token ||
        typeof q.url !== 'string'
      )
        throw Error();
      const known = phone.device(q.mac);
      if (known?.pin === q.pin) {
        nav({page: 'list', mac: q.mac});
        return;
      }
      if (q.expires && q.expires < Date.now()) {
        setStatus(t('expiredMakeNewCode'));
        return;
      }
      begin(q.url, q.token, q.pin, q.mac);
    } catch {
      setStatus(t('invalidPairingCode'));
    }
  }
  const pairedMacByUrl = new Map<string, string>();
  for (const [macId, url] of Object.entries(routes)) {
    if (phone.device(macId)) pairedMacByUrl.set(url, macId);
  }
  return (
    <ScrollView
      ref={scroll}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.body}
    >
      {!!status && !code && (
        <Text
          accessibilityLiveRegion="polite"
          onLayout={() => scroll.current?.scrollTo({y: 0})}
          style={[s.label, {color: palette.ink}]}
        >
          {localizeError(status)}
        </Text>
      )}
      {!!code && (
        <View
          onLayout={() => scroll.current?.scrollTo({y: 0})}
          style={[styles.pairCard, {backgroundColor: palette.primaryBg}]}
        >
          <Text accessibilityLiveRegion="polite" style={[s.label, {color: palette.primaryFg}]}>
            {localizeError(status)}
          </Text>
          <Text
            selectable
            testID="pair.code"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.code, {color: palette.primaryFg}]}
          >
            {code}
          </Text>
          <Button
            compact
            icon="doc.on.doc"
            label={t('copyVerificationCode')}
            onPress={() => Native.copy(code)}
          />
        </View>
      )}
      <PairCard
        icon="qrcode.viewfinder"
        title={t('scanPairingCode')}
        subtitle={t('openIPhonePairing')}
      >
        <Button
          primary
          label={t('scanQr')}
          disabled={busy}
          onPress={() =>
            Native.scan(t('cancelScan'))
              .then(accept)
              .catch((e) => setStatus(err(e)))
          }
        />
      </PairCard>
      <GroupedSection title={t('nearbyMacs')}>
        {Object.entries(hosts).map(([name, url]) => {
          const macId = pairedMacByUrl.get(url);
          return (
            <Row
              grouped
              icon="laptopcomputer"
              key={url}
              title={name}
              sub={macId ? t('pairedTapToOpen') : t('lanTapToConfirm')}
              action={() => {
                if (running.current) return;
                if (macId) nav({page: 'list', mac: macId});
                else begin(url);
              }}
            />
          );
        })}
        {!Object.keys(hosts).length && (
          <Text style={[s.muted, {color: palette.secondary, padding: 16}]}>
            {localizeError(reason) || t('findingMacs')}
          </Text>
        )}
      </GroupedSection>
      <Button label={t('openSettings')} onPress={() => Linking.openSettings()} />
      <Section>{t('enterPairingCode')}</Section>
      <Field
        multiline
        testID="pair.invite"
        style={{maxHeight: 110}}
        keyboardType="ascii-capable"
        spellCheck={false}
        smartInsertDelete={false}
        accessibilityLabel={t('pairingCode')}
        value={raw}
        onChangeText={setRaw}
        placeholder={t('pasteInvitation')}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Button
        label={t('verifyPairingCode')}
        id="pair.submit"
        disabled={busy || !raw.trim()}
        onPress={() => accept(raw.trim())}
      />
    </ScrollView>
  );
}
function toggleDisclosure(storageKey: string) {
  haptic('selection');
  phone
    .set(storageKey, phone.get(storageKey, false) ? undefined : true)
    .catch((e) => phone.report(e));
}

function SessionTab({
  mac,
  session,
  panes,
  selectPane,
}: {
  mac: string;
  session: string;
  panes: Pane[];
  selectPane: (pane: Pane) => void;
}) {
  useI18n();
  const reduced = useReduceMotion();
  const [first] = panes;
  const tabName = first.tab || t('tab');
  const multiple = panes.length > 1;
  const expandedKey = key(mac, 'tabPanesExpanded', session, first.window);
  const expanded = multiple && phone.get(expandedKey, false);
  const [editing, setEditing] = useState<LayoutName>();
  function tabMenu(event: GestureResponderEvent) {
    const anchor = anchorFromEvent(event);
    openLayoutMenu(
      tabName,
      anchor,
      () => setEditing({kind: 'tab', id: first.window, name: tabName}),
      () =>
        confirmDeleteTab(
          mac,
          session,
          first.window,
          tabName,
          panes.length,
          undefined,
          anchor,
          reduced,
        ),
    );
  }
  return (
    <>
      <Row
        grouped
        id={'session.tab.' + session + '.' + first.window}
        icon={multiple ? 'macwindow' : paneRowIcon(first.agent)}
        title={tabName}
        accessibilityValue={t(panes.length === 1 ? 'onePane' : 'paneCount', {count: panes.length})}
        expanded={multiple ? expanded : undefined}
        action={() => (multiple ? toggleDisclosure(expandedKey) : selectPane(first))}
        long={tabMenu}
      />
      {expanded && (
        <View style={styles.tabPanes}>
          {panes.map((p) => (
            <Row
              grouped
              key={p.id}
              id={'session.pane.' + session + '.' + p.id}
              icon={paneRowIcon(p.agent)}
              title={p.name}
              accessibilityValue={agentLabel(p.agent)}
              action={() => selectPane(p)}
              long={(e) => {
                const anchor = anchorFromEvent(e);
                openLayoutMenu(
                  p.name,
                  anchor,
                  () => setEditing({kind: 'panel', id: p.id, name: p.name}),
                  () => confirmDeletePane(mac, session, p, undefined, anchor, reduced),
                );
              }}
            />
          ))}
        </View>
      )}
      {editing && (
        <LayoutRenameSheet
          mac={mac}
          session={session}
          target={editing}
          close={() => setEditing(undefined)}
        />
      )}
    </>
  );
}

function SessionTabs({
  mac,
  session,
  selectPane,
  children,
}: {
  mac: string;
  session: Session;
  selectPane: (pane: Pane) => void;
  children: React.ReactNode;
}) {
  useI18n();
  const {palette} = useTheme();
  const reduce = useReduceMotion();
  const expandedKey = key(mac, 'tabsExpanded', session.id);
  const expanded = phone.get(expandedKey, false);
  const [mounted, setMounted] = useState(expanded);
  const [animating, setAnimating] = useState(false);
  const [measured, setMeasured] = useState(0);
  const progress = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const measuredHeight = useRef(0);
  const expandedRef = useRef(expanded);
  const didMount = useRef(false);
  expandedRef.current = expanded;

  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    progress.stopAnimation();
    if (expanded) {
      setMounted(true);
      if (reduce) {
        setAnimating(false);
        progress.setValue(1);
        return;
      }
      setAnimating(true);
      Animated.timing(progress, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start(({finished}) => {
        if (finished && expandedRef.current) setAnimating(false);
      });
    } else {
      if (reduce || measuredHeight.current <= 0) {
        setAnimating(false);
        progress.setValue(0);
        setMounted(false);
        return;
      }
      setAnimating(true);
      Animated.timing(progress, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start(({finished}) => {
        if (finished && !expandedRef.current) {
          setAnimating(false);
          setMounted(false);
        }
      });
    }
  }, [expanded, reduce, progress]);

  useEffect(() => () => progress.stopAnimation(), [progress]);

  if (!session.blocks.length) return children;
  const tabs = panesByTab(session.blocks);
  const targetHeight = measured || Math.max(1, tabs.length) * 52;
  const chevronRotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '90deg'],
  });

  return (
    <View>
      <View style={styles.sessionHeader}>
        <Pressable
          testID={'session.tabs.' + session.id}
          accessibilityRole="button"
          accessibilityLabel={t(expanded ? 'collapseSessionTabs' : 'expandSessionTabs', {
            name: session.name,
          })}
          accessibilityState={{expanded}}
          onPress={() => toggleDisclosure(expandedKey)}
          style={({pressed}) => [styles.disclosure, pressed && {backgroundColor: palette.fill}]}
        >
          <Animated.View style={{transform: [{rotate: chevronRotate}]}}>
            <SymbolIcon name="chevron.right" size={14} color={palette.secondary} />
          </Animated.View>
        </Pressable>
        <View style={[s.grow, {minWidth: 0}]}>{children}</View>
      </View>
      {mounted && (
        <Animated.View
          pointerEvents={expanded ? 'auto' : 'none'}
          style={[
            styles.tabClip,
            {
              opacity: progress,
              height: animating
                ? progress.interpolate({inputRange: [0, 1], outputRange: [0, targetHeight]})
                : expanded
                ? undefined
                : 0,
            },
          ]}
        >
          <View
            onLayout={(e) => {
              const h = e.nativeEvent.layout.height;
              if (h > 0 && Math.abs(h - measuredHeight.current) > 1) {
                measuredHeight.current = h;
                setMeasured(h);
              }
            }}
            style={[styles.tabList, {borderTopColor: palette.hair}]}
          >
            {tabs.map(([id, panes]) => (
              <SessionTab
                key={id}
                mac={mac}
                session={session.id}
                panes={panes}
                selectPane={selectPane}
              />
            ))}
          </View>
        </Animated.View>
      )}
    </View>
  );
}

const sessionFilters = {全部: 'all', 待处理: 'pending', 待处理置顶: 'pinPending'} as const;
type SessionFilter = keyof typeof sessionFilters;

export function Sessions({mac, nav}: {mac: string; nav: Nav}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const online = !!phone.connections.get(mac)?.ready;
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState<SessionFilter>('全部'),
    [filterOpen, setFilterOpen] = useState(false),
    [diagnostics, setDiagnostics] = useState(false),
    [editing, setEditing] = useState<Session>();
  const cat = phone.catalog(mac),
    d = phone.device(mac),
    q = query.trim().toLowerCase();
  const pins = phone.get<string[]>(key(mac, 'pins'), []);
  const urgent = (w: Session) => w.blocks.some((p) => attention(mac, w, p));
  const match = (v: string) => v.toLowerCase().includes(q);
  const list = cat.sessions.filter(
    (w) =>
      (filter !== '待处理' || urgent(w)) &&
      (match(w.name) ||
        w.blocks.some((p) =>
          match([p.tab, p.project, p.name, agentLabel(p.agent), p.agent].join(' ')),
        )),
  );
  async function watch(w: Session) {
    await phone.rpc(mac, 'watch', {session: w.id, enabled: !w.watching});
    if (!w.watching && metadata(mac, w.id).muted) {
      await phone.set(triageKey(mac, w.id), {...metadata(mac, w.id), muted: false}, true);
      await phone.set(key(mac, 'watchBeforeMute', w.id), undefined);
    }
    if (!w.watching && phone.push) await Native.enablePush().catch((e) => phone.report(e));
    await phone.refresh(mac);
  }
  function menu(w: Session, event?: GestureResponderEvent) {
    const anchor = anchorFromEvent(event);
    haptic('medium');
    contextMenu.open({
      title: w.name,
      anchor,
      items: [
        {
          id: 'pin',
          label: pins.includes(w.id) ? t('unpin') : t('pin'),
          icon: pins.includes(w.id) ? 'pin.slash' : 'pin',
          onPress: () => {
            animateListLayout(reduced);
            return phone
              .set(
                key(mac, 'pins'),
                pins.includes(w.id) ? pins.filter((x) => x !== w.id) : [...pins, w.id],
              )
              .catch((e) => phone.report(e));
          },
        },
        {
          id: 'rename',
          label: t('rename'),
          icon: 'pencil',
          onPress: () => setEditing(w),
        },
        {
          id: 'watch',
          label: w.watching ? t('unwatch') : t('watch'),
          icon: w.watching ? 'bell.slash' : 'bell',
          onPress: () => watch(w).catch((e) => phone.report(e)),
        },
        ...triageActions(mac, w, undefined, anchor),
        {
          id: 'delete',
          label: t('deleteSession'),
          icon: 'trash',
          destructive: true,
          keepOpen: true,
          onPress: () => confirmDeleteSession(mac, w, undefined, anchor, reduced),
        },
      ],
    });
  }
  function renderRows(rows: Session[]) {
    return rows.map((w) => {
      const pending = urgent(w);
      const tabCount = panesByTab(w.blocks).length;
      return (
        <SessionTabs
          key={w.id}
          mac={mac}
          session={w}
          selectPane={(p) => openPane(nav, mac, w.id, p)}
        >
          <Row
            grouped
            id={'session.' + w.id}
            title={w.name}
            time={relativeTime(Math.max(0, ...w.blocks.map((p) => p.updatedAt ?? 0)))}
            unread={w.blocks.some((p) => phone.unread(mac, w.id, p))}
            sub={[
              [...new Set(w.blocks.map((p) => agentLabel(p.agent) || t('terminal')))].join(
                t('separatorList'),
              ),
              tabCount > 1 ? t('tabCount', {count: tabCount}) : '',
              t(w.blocks.length === 1 ? 'onePane' : 'paneCount', {count: w.blocks.length}),
              triageLabel(metadata(mac, w.id), activity(w)),
              w.watching ? t('watching') : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            badge={pending ? t('pending') : undefined}
            dot={!pending && online && w.blocks.some(isPaneRunning)}
            action={() => openSession(nav, mac, w, q)}
            long={(e) => menu(w, e)}
          />
        </SessionTabs>
      );
    });
  }
  function group(title: string, rows: Session[]) {
    return (
      rows.length > 0 && (
        <GroupedSection key={title} title={title}>
          {renderRows(rows)}
        </GroupedSection>
      )
    );
  }
  const urgentRows = filter === '待处理置顶' ? list.filter(urgent) : [];
  const pinnedRows = list.filter(
    (w) => pins.includes(w.id) && !(filter === '待处理置顶' && urgent(w)),
  );
  const restRows = list.filter(
    (w) => !pins.includes(w.id) && !(filter === '待处理置顶' && urgent(w)),
  );
  const hasLeadSections = urgentRows.length > 0 || pinnedRows.length > 0;
  return (
    <>
      <ScrollView
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        <View style={styles.group}>
          <View style={styles.toolbar}>
            <View style={styles.status}>
              <View
                style={[styles.dot, {backgroundColor: online ? palette.live : palette.muted}]}
              />
              <Text numberOfLines={1} style={[s.muted, {color: palette.secondary, flexShrink: 1}]}>
                {d?.name || 'Mac'} · {phone.statusText(mac) || t('cachedOffline')}
              </Text>
            </View>
            <IconButton
              size={34}
              icon="arrow.clockwise"
              label={t('refresh')}
              onPress={() => phone.refresh(mac)}
            />
            <IconButton
              size={34}
              id="list.filter"
              icon="line.3.horizontal.decrease"
              label={
                filter === '全部'
                  ? t('filter')
                  : t('filterChoice', {option: t(sessionFilters[filter])})
              }
              badge={filter !== '全部'}
              onPress={() => setFilterOpen(true)}
            />
            <IconButton
              size={34}
              icon="antenna.radiowaves.left.and.right"
              label={t('diagnostics')}
              onPress={() => setDiagnostics(true)}
            />
          </View>
        </View>
        <Field
          testID="list.search"
          icon="magnifyingglass"
          placeholder={t('searchSessions')}
          value={query}
          onChangeText={setQuery}
          onClear={
            query
              ? () => {
                  animateListLayout(reduced);
                  setQuery('');
                }
              : undefined
          }
        />
        {group(t('needsAttention'), urgentRows)}
        {group(t('pin'), pinnedRows)}
        {restRows.length > 0 &&
          (hasLeadSections ? (
            group(t('sessions'), restRows)
          ) : (
            <InsetGroup>{renderRows(restRows)}</InsetGroup>
          ))}
        {!list.length && (
          <Button
            label={q || filter === '待处理' ? t('clearFilters') : t('newSession')}
            onPress={() => {
              if (q || filter === '待处理') {
                animateListLayout(reduced);
                setQuery('');
                setFilter('全部');
              } else nav({page: 'create', mac});
            }}
          />
        )}
      </ScrollView>
      {diagnostics && <Diagnostics initialMac={mac} close={() => setDiagnostics(false)} />}
      {filterOpen && (
        <Sheet title={t('filter')} height="50%" onClose={() => setFilterOpen(false)}>
          <ScrollView keyboardDismissMode="interactive" contentContainerStyle={s.body}>
            <InsetGroup>
              {(Object.keys(sessionFilters) as SessionFilter[]).map((option) => (
                <ChoiceRow
                  key={option}
                  title={t(sessionFilters[option])}
                  selected={option === filter}
                  onPress={() => {
                    haptic('selection');
                    animateListLayout(reduced);
                    setFilter(option);
                    setFilterOpen(false);
                  }}
                />
              ))}
            </InsetGroup>
          </ScrollView>
        </Sheet>
      )}
      {editing && (
        <RenameSheet
          mac={mac}
          title={t('renameSession')}
          label={t('newSessionName')}
          initialName={editing.name}
          rename={(name) => phone.operation(mac, 'rename', {session: editing.id, name})}
          close={() => setEditing((current) => (current === editing ? undefined : current))}
        />
      )}
    </>
  );
}

function LayoutRenameSheet({
  mac,
  session,
  target,
  close,
}: {
  mac: string;
  session: string;
  target: LayoutName;
  close: () => void;
}) {
  const tab = target.kind === 'tab';
  return (
    <RenameSheet
      mac={mac}
      title={t(tab ? 'renameTab' : 'renamePanel')}
      label={t(tab ? 'tabName' : 'panelName')}
      initialName={target.name}
      rename={(name) =>
        phone.operation(mac, tab ? 'rexRenameWindow' : 'rexRenamePane', {
          session,
          [tab ? 'window' : 'block']: target.id,
          name,
        })
      }
      close={close}
    />
  );
}

function RenameSheet({
  mac,
  title,
  label,
  initialName,
  rename,
  close,
}: {
  mac: string;
  title: string;
  label: string;
  initialName: string;
  rename: (name: string) => Promise<unknown>;
  close: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  async function save() {
    const labelText = name.trim();
    if (submitting.current || !labelText) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      await rename(labelText);
      close();
      await phone.refresh(mac).catch((e) => phone.report(e));
    } catch (e) {
      setError(err(e));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return (
    <Sheet title={title} onClose={close} height="70%">
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        <Field
          testID="rename.name"
          value={name}
          onChangeText={setName}
          accessibilityLabel={label}
          placeholder={label}
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={save}
        />
        {!!error && <Text style={s.error}>{localizeError(error)}</Text>}
        <Button
          primary
          id="rename.save"
          label={t('saveName')}
          disabled={saving || !name.trim()}
          onPress={save}
        />
      </ScrollView>
    </Sheet>
  );
}

export function Create({mac, nav}: {mac: string; nav: Nav}) {
  useI18n();
  usePhone();
  const [name, setName] = useState(''),
    [kind, setKind] = useState<'Codex' | '普通终端'>('Codex'),
    [project, setProject] = useState(''),
    [busy, setBusy] = useState(false);
  const projects = phone.catalog(mac).projects,
    selected = project || projects[0]?.id;
  async function create() {
    if (busy || !selected) return;
    setBusy(true);
    try {
      const r = await phone.operation<{session: string; block: string}>(mac, 'create', {
        name: name.trim(),
        project: selected,
        codex: kind === 'Codex',
      });
      await phone.refresh(mac);
      const loc = {mac, session: r.session, block: r.block};
      await phone.remember(loc);
      nav({page: 'detail', loc});
    } catch (e) {
      phone.report(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView
      keyboardDismissMode="interactive"
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
    >
      <Field
        testID="create.name"
        placeholder={t('sessionName')}
        value={name}
        onChangeText={setName}
      />
      <Tabs
        names={['Codex', '普通终端']}
        selected={kind}
        label={(option) => (option === 'Codex' ? option : t('plainTerminal'))}
        select={setKind}
      />
      <GroupedSection title={t('projectDirectory')}>
        {projects.map((p) => (
          <ChoiceRow
            selected={selected === p.id}
            key={p.id}
            title={p.name}
            onPress={() => setProject(p.id)}
          />
        ))}
      </GroupedSection>
      <Button
        primary
        id="create.submit"
        label={t('createAndOpen')}
        disabled={busy || !name.trim() || !selected || !phone.connections.get(mac)?.ready}
        onPress={create}
      />
    </ScrollView>
  );
}
type PaneCreation = {kind: 'window'} | {kind: 'panel'; anchor?: string};
type CreationResult = {window_id?: string; block_ids: string[]; labelError?: string};
const startupPrograms = ['shell', 'codex', 'claude', 'agy'] as const;
const splitDirections = ['right', 'below'] as const;
const splitLabels = {right: 'splitRight', below: 'splitBelow'} as const;
const programLabels = {codex: 'Codex', claude: 'Claude Code', agy: antigravityLabel};
type StartupProgram = (typeof startupPrograms)[number];
type SplitDirection = (typeof splitDirections)[number];
type PaneCreationFields = {
  label: string;
  command?: Exclude<StartupProgram, 'shell'>;
  direction: SplitDirection;
};

function PaneCreationSheet({
  target,
  online,
  close,
  createPane,
}: {
  target: PaneCreation;
  online: boolean;
  close: () => void;
  createPane: (args: PaneCreationFields) => Promise<void>;
}) {
  const [label, setLabel] = useState('');
  const [program, setProgram] = useState<StartupProgram>('shell');
  const [direction, setDirection] = useState<SplitDirection>('right');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const isPanel = target.kind === 'panel';

  async function submit() {
    if (submitting.current || !online) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      await createPane({
        label: label.trim(),
        command: program === 'shell' ? undefined : program,
        direction,
      });
    } catch (e) {
      setError(err(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={t(isPanel ? 'newPanel' : 'newWindow')}
      onClose={() => !submitting.current && close()}
      height="75%"
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        <Field
          testID="panes.create.name"
          value={label}
          onChangeText={setLabel}
          accessibilityLabel={t(isPanel ? 'panelName' : 'windowName')}
          placeholder={t(isPanel ? 'panelNameOptional' : 'windowNameOptional')}
          editable={!busy}
          maxLength={100}
          returnKeyType="done"
        />
        {isPanel && target.anchor && (
          <View style={styles.group}>
            <Section>{t('splitDirection')}</Section>
            <Tabs
              names={splitDirections}
              selected={direction}
              label={(option) => t(splitLabels[option])}
              select={(option) => {
                if (!submitting.current) setDirection(option);
              }}
            />
          </View>
        )}
        <GroupedSection title={t('startupProgram')}>
          {startupPrograms.map((option) => (
            <ChoiceRow
              id={'panes.create.program.' + option}
              key={option}
              title={option === 'shell' ? t('plainTerminal') : programLabels[option]}
              selected={option === program}
              onPress={() => {
                if (submitting.current) return;
                haptic('selection');
                setProgram(option);
              }}
            />
          ))}
        </GroupedSection>
        {!!error && <Text style={s.error}>{localizeError(error)}</Text>}
        <Button
          primary
          id="panes.create.submit"
          label={t(isPanel ? 'createPanel' : 'createWindow')}
          disabled={busy || !online}
          onPress={submit}
        />
      </ScrollView>
    </Sheet>
  );
}

export function Panes({
  mac,
  session,
  windowID,
  nav,
}: {
  mac: string;
  session: string;
  windowID?: string;
  query?: string;
  nav: Nav;
}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const reduced = useReduceMotion();
  const w = phone.session(mac, session);
  const blocks = w?.blocks ?? [];
  const [filter, setFilter] = useState(windowID);
  const [creation, setCreation] = useState<PaneCreation>();
  const [editing, setEditing] = useState<LayoutName>();
  useEffect(() => setFilter(windowID), [windowID, session, mac]);
  const tabs = panesByTab(blocks);
  const selected = filter === windowID || tabs.some(([id]) => id === filter) ? filter : undefined;
  const panes = selected === undefined ? blocks : blocks.filter((p) => p.window === selected);
  const online = !!phone.connections.get(mac)?.ready;

  async function createPane({label, command, direction}: PaneCreationFields) {
    if (!creation) return;
    const result = await (creation.kind === 'panel'
      ? phone.rpc<CreationResult>(mac, 'rexSplitPane', {
          session,
          block: creation.anchor,
          label,
          command,
          direction,
        })
      : phone.rpc<CreationResult>(mac, 'rexNewWindow', {
          session,
          block: blocks.find((p) => p.local !== false)?.id,
          label,
          command,
        }));
    await phone.refresh(mac).catch((e) => phone.report(e));
    setCreation(undefined);
    if (result.labelError) phone.report(Error(result.labelError));

    const updated = phone.session(mac, session)?.blocks ?? [];
    if (creation.kind === 'window' && result.window_id) {
      setFilter(result.window_id);
      if (updated.some((p) => p.window === result.window_id)) return;
    }
    const block = result.block_ids?.[0];
    if (block) openPane(nav, mac, session, updated.find((p) => p.id === block) ?? {id: block});
  }

  function addPanel(window: string, anchor?: string, disabled = !online) {
    return (
      <Button
        compact
        icon="plus"
        id={'panes.addPanel.' + window}
        label={t('newPanel')}
        disabled={disabled}
        onPress={() => setCreation({kind: 'panel', anchor})}
      />
    );
  }

  return (
    <>
      <ScrollView keyboardDismissMode="interactive" contentContainerStyle={s.body}>
        {w && (
          <Text style={[s.muted, {color: palette.secondary}]}>
            {selected !== undefined && !panes.length
              ? t('noPanesInTab')
              : [
                  tabs.length > 1 && selected === undefined
                    ? t('tabCount', {count: tabs.length})
                    : '',
                  t(panes.length === 1 ? 'onePane' : 'paneCount', {count: panes.length}),
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </Text>
        )}
        {w && (
          <PaneChips
            mac={mac}
            session={session}
            selected={selected ?? (tabs.length === 1 ? tabs[0][0] : '')}
            select={(id) => {
              animateListLayout(reduced);
              setFilter(id || undefined);
            }}
            onLongPress={(id, event) => {
              const group = tabs.find(([wid]) => wid === id)?.[1];
              if (!group) return;
              const name = group[0].tab || t('tab');
              const anchor = anchorFromEvent(event);
              openLayoutMenu(
                name,
                anchor,
                () => setEditing({kind: 'tab', id, name}),
                () =>
                  confirmDeleteTab(
                    mac,
                    session,
                    id,
                    name,
                    group.length,
                    () => {
                      if (filter === id) {
                        animateListLayout(reduced);
                        setFilter(undefined);
                      }
                    },
                    anchor,
                    reduced,
                  ),
              );
            }}
            onAdd={() => setCreation({kind: 'window'})}
            addLabel={t('newWindow')}
            addDisabled={!online}
            choices={[
              ...(tabs.length > 1 ? [{id: '', label: t('all'), panes: blocks}] : []),
              ...tabs.map(([id, group]) => ({id, label: group[0].tab || t('tab'), panes: group})),
            ]}
          />
        )}
        {w && !blocks.length && <View style={s.row}>{addPanel(selected ?? 'empty')}</View>}
        {panesByTab(panes).map(([id, tabPanes]) => {
          const splitAnchor = tabPanes.find((p) => p.local !== false)?.id;
          const tabName = tabPanes[0].tab || t('tab');
          return (
            <GroupedSection
              key={id}
              title={tabName}
              action={addPanel(id, splitAnchor, !online || !splitAnchor)}
            >
              {tabPanes.map((p) => (
                <Row
                  grouped
                  icon={paneRowIcon(p.agent)}
                  accessibilityValue={agentLabel(p.agent) || t('terminal')}
                  badge={awaitingApproval(p) ? t('awaitingApproval') : undefined}
                  dot={online && !awaitingApproval(p) && isPaneRunning(p)}
                  unread={phone.unread(mac, session, p)}
                  key={p.id}
                  title={p.name}
                  action={() => openPane(nav, mac, session, p)}
                  long={(event) => {
                    const anchor = anchorFromEvent(event);
                    openLayoutMenu(
                      p.name,
                      anchor,
                      () => setEditing({kind: 'panel', id: p.id, name: p.name}),
                      () => confirmDeletePane(mac, session, p, undefined, anchor, reduced),
                    );
                  }}
                />
              ))}
            </GroupedSection>
          );
        })}
      </ScrollView>
      {creation && (
        <PaneCreationSheet
          target={creation}
          online={online}
          close={() => setCreation(undefined)}
          createPane={createPane}
        />
      )}
      {editing && (
        <LayoutRenameSheet
          mac={mac}
          session={session}
          target={editing}
          close={() => setEditing(undefined)}
        />
      )}
    </>
  );
}

const routeChoices = ['automatic', 'directOnly', 'relayOnly'] as const;
const routeLabels = {
  automatic: 'automatic',
  directOnly: 'directOnly',
  relayOnly: 'relayOnly',
} as const satisfies Record<RoutePreference, MessageKey>;
const languageChoices = ['system', 'zh', 'en'] as const;
const lockChoices = ['off', 'on'] as const;
const graceLabels = {
  0: 'lockImmediately',
  60: 'lockAfterOneMinute',
  300: 'lockAfterFiveMinutes',
  900: 'lockAfterFifteenMinutes',
} as const satisfies Record<LockGrace, MessageKey>;
const graceChoices = LOCK_GRACE_CHOICES.map(String) as `${LockGrace}`[];
function AppLockSettings() {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setting = phone.lockSetting;
  async function change(enabled: boolean, grace?: LockGrace) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setError(await changeAppLock(enabled, grace));
    } catch (e) {
      setError(localizeError(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <GroupedSection title={t('security')}>
      <View style={{gap: 10, padding: 12}}>
        <Text style={[s.label, {color: palette.ink}]}>{t('appLock')}</Text>
        <Text style={[s.muted, {color: palette.secondary}]}>{t('appLockHint')}</Text>
        <Tabs
          names={lockChoices}
          selected={setting.enabled ? 'on' : 'off'}
          label={(name) => t(name === 'on' ? 'appLockOn' : 'appLockOff')}
          select={(name) => change(name === 'on')}
        />
        {setting.enabled && (
          <>
            <Text style={[s.label, {color: palette.ink}]}>{t('lockAfter')}</Text>
            <Tabs
              names={graceChoices}
              selected={String(setting.grace) as `${LockGrace}`}
              label={(name) => t(graceLabels[Number(name) as LockGrace])}
              select={(name) => change(true, Number(name) as LockGrace)}
            />
          </>
        )}
        {!!error && (
          <Text testID="appLock.settingsError" style={[s.error, {color: palette.danger}]}>
            {error}
          </Text>
        )}
      </View>
    </GroupedSection>
  );
}
const languageLabels = {
  system: 'systemLanguage',
  zh: 'chineseLanguage',
  en: 'englishLanguage',
} as const satisfies Record<LanguagePreference, MessageKey>;
export function Diagnostics({initialMac, close}: {initialMac?: string; close: () => void}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const devices = phone.devices(),
    [selected, setSelected] = useState(initialMac ?? devices[0]?.id),
    [copied, setCopied] = useState(false);
  const mac = devices.find((d) => d.id === selected)?.id ?? devices[0]?.id;
  return (
    <Sheet title={t('connectionSettings')} onClose={close} height="75%">
      <ScrollView keyboardDismissMode="interactive" contentContainerStyle={s.body}>
        <GroupedSection title={t('language')}>
          <Tabs
            names={languageChoices}
            selected={phone.languagePreference}
            label={(name) => t(languageLabels[name])}
            select={(name) => phone.setLanguagePreference(name).catch((e) => phone.report(e))}
          />
        </GroupedSection>
        <AppLockSettings />
        {devices.length > 1 && (
          <GroupedSection title={t('myMacs')}>
            {devices.map((d) => (
              <ChoiceRow
                key={d.id}
                selected={mac === d.id}
                title={d.name}
                onPress={() => setSelected(d.id)}
              />
            ))}
          </GroupedSection>
        )}
        {mac && (
          <>
            <Text style={[s.label, {color: palette.ink}]}>
              {phone.device(mac)?.name} · {phone.statusText(mac) || t('offline')}
            </Text>
            <Tabs
              names={routeChoices}
              selected={phone.routePreference(mac)}
              label={(name) => t(routeLabels[name])}
              select={(name) => phone.setRoutePreference(mac, name).catch((e) => phone.report(e))}
            />
          </>
        )}
        <View style={s.between}>
          <Section>{t('connectionLog')}</Section>
          <Button
            compact
            icon="doc.on.doc"
            label={copied ? t('copied') : t('copyConnectionLog')}
            disabled={!phone.diagnostics.length}
            onPress={() => {
              Native.copy(formatDiagnostics(phone.diagnostics));
              setCopied(true);
            }}
          />
        </View>
        <Text
          selectable
          style={[
            s.mono,
            {
              color: palette.ink,
              backgroundColor: palette.card,
              padding: 14,
              borderRadius: 12,
              overflow: 'hidden',
            },
          ]}
        >
          {formatDiagnostics(phone.diagnostics) || t('noConnectionEvents')}
        </Text>
      </ScrollView>
    </Sheet>
  );
}
