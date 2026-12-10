import {localizeError, t, useI18n} from './src/i18n';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  StatusBar,
  View,
} from 'react-native';
import {Text} from './src/text';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {phone, usePhone} from './src/store';
import type {Location} from './src/types';
import {Create, Diagnostics, Home, Pair, Panes, Sessions, type Nav, type Route} from './src/Pages';
import {DetailPage, NoticePage, type HeaderOptions} from './src/Detail';
import {Button, IconButton, Loading, s} from './src/ui';
import {ContextMenuHost} from './src/ContextMenu';
import {NavStack, useReduceMotion, type SlideFrom} from './src/NavStack';
import {useTheme} from './src/theme';
import {AppLockScreen, PrivacyShield, useAppLockLifecycle} from './src/AppLock';
import {PaneIcon} from './src/AgentLogo';
import {LaunchAnimation} from './src/LaunchAnimation';
import Native from './specs/NativeFerry';

type Entry = {key: string; route: Route; slideFrom?: SlideFrom};
const home: Entry = {key: 'home', route: {page: 'home'}};
const entryKey = (entry: Entry) => entry.key;
const entrySlide = (entry: Entry) => entry.slideFrom;
const AnimatedSafeArea = Animated.createAnimatedComponent(SafeAreaView);

function routeTitle(route: Route, paneName?: string) {
  switch (route.page) {
    case 'home':
      return 'Pokerex';
    case 'pair':
      return t('pairMac');
    case 'list':
      return t('sessions');
    case 'create':
      return t('newSession');
    case 'panes':
      return phone.session(route.mac, route.session)?.name || t('paneClosed');
    case 'detail':
      return paneName || t('paneClosed');
    case 'notice':
      return t('sessionAlert');
  }
}

function Header({
  entry,
  canGoBack,
  active,
  back,
  nav,
  openDiagnostics,
  darkSurface = false,
  surfaceColor,
  right,
  reportSurface,
  showSafeMode,
  dismissSafeMode,
}: HeaderOptions & {
  entry: Entry;
  canGoBack: boolean;
  active: boolean;
  back: () => void;
  nav: Nav;
  openDiagnostics: () => void;
  surfaceColor: Animated.AnimatedInterpolation<string>;
  reportSurface: (key: string | null) => void;
  showSafeMode: boolean;
  dismissSafeMode: () => void;
}) {
  useI18n();
  const {palette} = useTheme();
  useLayoutEffect(() => {
    if (active) reportSurface(darkSurface ? entry.key : null);
  }, [active, darkSurface, entry.key, reportSurface]);
  const {route} = entry;
  const pane = route.page === 'detail' ? phone.pane(route.loc) : undefined;
  const titleInk = darkSurface ? palette.terminalInk : palette.ink;
  return (
    <>
      <Animated.View
        style={[
          s.bar,
          {backgroundColor: active ? surfaceColor : darkSurface ? palette.terminalBg : palette.bg},
        ]}
      >
        {canGoBack && (
          <IconButton
            icon="chevron.left"
            id="nav.back"
            label={t('back')}
            onPress={back}
            darkSurface={darkSurface}
          />
        )}
        {pane && <PaneIcon pane={pane} size={18} color={titleInk} />}
        <Text
          testID="nav.title"
          accessibilityRole="header"
          numberOfLines={1}
          style={[s.section, s.grow, {color: titleInk}]}
        >
          {routeTitle(route, pane?.name)}
        </Text>
        <View style={s.row}>
          {right}
          {route.page === 'home' && (
            <>
              <IconButton
                icon="antenna.radiowaves.left.and.right"
                label={t('diagnostics')}
                onPress={openDiagnostics}
              />
              <IconButton
                icon="plus"
                label={t('addPairing')}
                primary
                onPress={() => nav({page: 'pair'})}
              />
            </>
          )}
          {route.page === 'list' && (
            <IconButton
              icon="plus"
              id="list.create"
              label={t('addSession')}
              primary
              onPress={() => nav({page: 'create', mac: route.mac})}
            />
          )}
        </View>
      </Animated.View>
      {showSafeMode && (
        <View style={[s.card, s.between]}>
          <Text style={[s.text, s.grow]}>{t('safeModeMessage')}</Text>
          <Button label={t('gotIt')} onPress={dismissSafeMode} />
        </View>
      )}
      {!!phone.alert && (
        <View style={[s.card, s.between]}>
          <Text style={[s.error, s.grow]}>{localizeError(phone.alert)}</Text>
          <Button
            label={t('ok')}
            onPress={() => {
              phone.alert = '';
              phone.changed();
            }}
          />
        </View>
      )}
    </>
  );
}

function page(route: Route, nav: Nav) {
  switch (route.page) {
    case 'home':
      return <Home nav={nav} />;
    case 'pair':
      return <Pair nav={nav} invite={route.invite} />;
    case 'list':
      return <Sessions mac={route.mac} nav={nav} />;
    case 'create':
      return <Create mac={route.mac} nav={nav} />;
    case 'notice':
      return <NoticePage {...route} nav={nav} />;
  }
}

function Root() {
  usePhone();
  useI18n();
  const {palette, dark} = useTheme();
  const [stack, setStack] = useState<Entry[]>([home]);
  const sequence = useRef(0);
  const top = stack[stack.length - 1];
  const route = top.route;
  const [terminalKey, setTerminalKey] = useState<string | null>(null);
  const terminalSurface = route.page === 'detail' && terminalKey === top.key;
  const reduced = useReduceMotion();
  const [surfaceProgress] = useState(() => new Animated.Value(0));
  const surfaceColor = useMemo(
    () =>
      surfaceProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [palette.bg, palette.terminalBg],
      }),
    [palette.bg, palette.terminalBg, surfaceProgress],
  );
  useLayoutEffect(() => {
    const toValue = terminalSurface ? 1 : 0;
    if (reduced) {
      surfaceProgress.setValue(toValue);
      return;
    }
    const fade = Animated.timing(surfaceProgress, {toValue, duration: 160, useNativeDriver: true});
    fade.start();
    return () => fade.stop();
  }, [reduced, surfaceProgress, terminalSurface]);
  const previousKey = useRef(top.key);
  useLayoutEffect(() => {
    if (previousKey.current !== top.key) Keyboard.dismiss();
    previousKey.current = top.key;
  }, [top.key]);
  const [restored, setRestored] = useState(false),
    [showSafeMode, setShowSafeMode] = useState(false),
    [diagnostics, setDiagnostics] = useState(false);
  const [launchFinished, setLaunchFinished] = useState(false);
  const [launchProgress] = useState(() => new Animated.Value(0));
  const finishLaunch = useCallback(() => setLaunchFinished(true), []);
  const homeEntrance = useMemo(() => {
    const enter = (delay: number, distance: number) => {
      const inputRange = [reduced ? 0 : delay, 1];
      return {
        opacity: launchProgress.interpolate({
          inputRange,
          outputRange: [0, 1],
          extrapolate: 'clamp',
        }),
        transform: [
          {
            translateY: launchProgress.interpolate({
              inputRange,
              outputRange: [reduced ? 0 : distance, 0],
              extrapolate: 'clamp',
            }),
          },
        ],
      };
    };
    return {header: enter(0.08, 10), body: enter(0.36, 20)};
  }, [launchProgress, reduced]);
  const shield = useAppLockLifecycle();
  const locked = phone.locked;
  const initialized = phone.initialized;
  const showLaunch = !launchFinished && !locked;
  useEffect(() => {
    if (!showLaunch) Native.dismissLaunchCover?.();
    if (locked) finishLaunch();
  }, [showLaunch, locked, finishLaunch]);
  const inboxReady = useRef(false);
  useEffect(() => {
    if (!initialized) return;
    const last = phone.get<Location | undefined>('startup.last', undefined);
    const pane = last && phone.pane(last);
    if (phone.safeMode) setShowSafeMode(true);
    else if (
      last &&
      pane &&
      !last.event &&
      !last.request &&
      last.stamp === pane.stamp &&
      (!last.run || last.run === pane.run) &&
      (!last.thread || last.thread === pane.thread)
    ) {
      setStack([
        home,
        {key: 'restored-list', route: {page: 'list', mac: last.mac}},
        {key: 'restored-panes', route: {page: 'panes', mac: last.mac, session: last.session}},
        {key: 'restored-detail', route: {page: 'detail', loc: last}},
      ]);
    }
    setRestored(true);
  }, [initialized]);
  useEffect(() => {
    if (!restored) return;
    inboxReady.current = true;
    // Mark the launch ready only after the selected screen has committed and painted.
    const timer = requestAnimationFrame(() => phone.markReady().catch((e) => phone.report(e)));
    return () => {
      inboxReady.current = false;
      cancelAnimationFrame(timer);
    };
  }, [restored]);
  useEffect(() => {
    if (!restored) return;
    const loc =
      route.page === 'detail' && !route.loc.event && !route.loc.request ? route.loc : undefined;
    const target = loc && phone.currentTarget(loc);
    const same =
      target &&
      (!loc?.stamp || loc.stamp === target.stamp) &&
      (!loc?.run || loc.run === target.run) &&
      (!loc?.thread || loc.thread === target.thread);
    phone.set('startup.last', same ? {...loc, ...target} : undefined).catch((e) => phone.report(e));
  }, [restored, route]);
  const nav = useCallback(
    (destination: Route, replace = false, source?: Entry, slideFrom?: SlideFrom) => {
      const next = {route: destination, key: String(++sequence.current), slideFrom};
      setStack((current) => {
        if (source && current[current.length - 1] !== source) return current;
        const base = replace ? current.slice(0, -1) : current;
        const parent = base.at(-1)?.route;
        if (
          replace &&
          parent &&
          ((destination.page === 'list' &&
            parent.page === 'list' &&
            parent.mac === destination.mac) ||
            (destination.page === 'panes' &&
              parent.page === 'panes' &&
              parent.mac === destination.mac &&
              parent.session === destination.session))
        ) {
          return base;
        }
        if (
          destination.page === 'detail' &&
          !destination.loc.event &&
          !destination.loc.request &&
          !(parent?.page === 'list' && parent.mac === destination.loc.mac) &&
          !(
            parent?.page === 'panes' &&
            parent.session === destination.loc.session &&
            parent.mac === destination.loc.mac
          )
        ) {
          const {mac, session} = destination.loc;
          return [...base, {key: next.key + '-panes', route: {page: 'panes', mac, session}}, next];
        }
        return [...base, next];
      });
    },
    [],
  );
  const back = useCallback((source?: Entry) => {
    setStack((current) =>
      current.length > 1 && (!source || source === current[current.length - 1])
        ? current.slice(0, -1)
        : current,
    );
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (diagnostics) {
        setDiagnostics(false);
        return true;
      }
      if (stack.length > 1) {
        back();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [back, diagnostics, stack.length]);
  useEffect(() => {
    phone.initialize().catch((e) => phone.report(e));
    let reading = false;
    async function readInbox() {
      if (reading || !inboxReady.current || !phone.active || !phone.initialized) return;
      reading = true;
      try {
        const next = await phone.system();
        if (next.url) open(next.url);
        else if (next.event) nav({page: 'notice', mac: '', event: next.event});
      } finally {
        reading = false;
      }
    }
    const inbox = setInterval(() => readInbox().catch((e) => phone.report(e)), 700);
    const interval = setInterval(() => {
      if (phone.initialized) phone.refreshAll().catch((e) => phone.report(e));
      else if (phone.active) phone.initialize().catch(() => {});
    }, 2300);
    const life = AppState.addEventListener('change', (state) =>
      phone.foreground(state === 'active').catch((e) => phone.report(e)),
    );
    function open(url: string) {
      try {
        const match = /^paneferryrn:\/\/(pair|notice)\?([^#]*)$/.exec(url);
        if (!match) return;
        const fields = new Map<string, string>();
        for (const part of match[2].split('&')) {
          const at = part.indexOf('=');
          if (at > 0)
            fields.set(
              part.slice(0, at),
              decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' ')),
            );
        }
        if (match[1] === 'pair') nav({page: 'pair', invite: fields.get('invite') || ''});
        else {
          const mac = fields.get('mac'),
            event = fields.get('event');
          if (mac && event) nav({page: 'notice', mac, event});
        }
      } catch {
        /* An unrelated URL has no destination. */
      }
    }
    return () => {
      clearInterval(interval);
      life.remove();
      clearInterval(inbox);
    };
  }, [nav]);
  function renderItem(entry: Entry, index: number, isTop: boolean) {
    const navigate: Nav = (next, replace, slideFrom) => nav(next, replace, entry, slideFrom);
    const header = (opts?: HeaderOptions) => (
      <Header
        entry={entry}
        canGoBack={index > 0}
        active={isTop}
        nav={navigate}
        back={() => back(entry)}
        surfaceColor={surfaceColor}
        {...opts}
        openDiagnostics={() => setDiagnostics(true)}
        reportSurface={setTerminalKey}
        showSafeMode={showSafeMode}
        dismissSafeMode={() => setShowSafeMode(false)}
      />
    );
    if (!initialized || !restored)
      return (
        <>
          {header()}
          <Loading />
        </>
      );
    if (entry.route.page === 'detail')
      return (
        <DetailPage
          focused={isTop && phone.active}
          loc={entry.route.loc}
          nav={navigate}
          header={header}
        />
      );
    if (entry.route.page === 'panes')
      return <Panes {...entry.route} nav={navigate} header={(right) => header({right})} />;
    if (entry.route.page === 'home') {
      const entering = showLaunch && isTop;
      return (
        <>
          <Animated.View style={entering && homeEntrance.header}>{header()}</Animated.View>
          <Animated.View style={[s.grow, entering && homeEntrance.body]}>
            {page(entry.route, navigate)}
          </Animated.View>
        </>
      );
    }
    return (
      <>
        {header()}
        {page(entry.route, navigate)}
      </>
    );
  }
  return (
    <View style={s.grow}>
      <AnimatedSafeArea style={[s.page, {backgroundColor: surfaceColor}]}>
        <StatusBar
          animated={!reduced}
          barStyle={dark || terminalSurface ? 'light-content' : 'dark-content'}
        />
        {diagnostics && <Diagnostics close={() => setDiagnostics(false)} />}
        <ContextMenuHost />
        <KeyboardAvoidingView
          behavior="padding"
          style={s.grow}
          accessibilityElementsHidden={locked || showLaunch}
          importantForAccessibility={locked || showLaunch ? 'no-hide-descendants' : 'auto'}
        >
          {initialized && restored ? (
            <NavStack
              stack={stack}
              renderItem={renderItem}
              keyExtractor={entryKey}
              onPop={back}
              replaceFrom={entrySlide}
            />
          ) : (
            renderItem(top, stack.length - 1, true)
          )}
        </KeyboardAvoidingView>
        {locked && <AppLockScreen />}
        {shield && !locked && <PrivacyShield />}
      </AnimatedSafeArea>
      {showLaunch && (
        <LaunchAnimation
          exit={launchProgress}
          reduced={reduced}
          restoreDetail={restored && top.key === 'restored-detail'}
          onFinish={finishLaunch}
        />
      )}
    </View>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}
