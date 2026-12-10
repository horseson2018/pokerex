import {t, useI18n} from './i18n';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, Modal, StyleSheet, View, type AppStateStatus} from 'react-native';
import {Text} from './text';
import Native, {type Spec} from '../specs/NativeFerry';
import {
  biometryIcon,
  lockOnResume,
  normalizeAuthResult,
  normalizeBiometry,
  shouldShield,
  type AuthResult,
  type BiometryKind,
  type LockGrace,
} from './lockPolicy';
import {phone, usePhone} from './store';
import {haptic, useTheme} from './theme';
import {Button, SymbolIcon} from './ui';
import {contextMenu} from './ContextMenu';

type AuthNative = Pick<Spec, 'authenticate' | 'biometry'>;

// Binaries built before App Lock have no such methods. Treat them as "unavailable" rather
// than throwing so an old native shell cannot be locked out by a newer JS bundle.
function authNative(): Partial<AuthNative> {
  return Native as Partial<AuthNative>;
}

export async function readBiometry(): Promise<BiometryKind> {
  const native = authNative();
  if (typeof native.biometry !== 'function') return 'none';
  try {
    return normalizeBiometry(await native.biometry());
  } catch {
    return 'none';
  }
}

export async function authenticate(reason: string): Promise<AuthResult> {
  const native = authNative();
  if (typeof native.authenticate !== 'function') return 'unavailable';
  try {
    return normalizeAuthResult(await native.authenticate(reason));
  } catch {
    return 'failed';
  }
}

export function methodName(kind: BiometryKind): string {
  switch (kind) {
    case 'faceID':
      return 'Face ID';
    case 'touchID':
      return 'Touch ID';
    case 'opticID':
      return 'Optic ID';
    default:
      return t('passcodeMethod');
  }
}

/** Maps a non-success result to the message shown under the unlock button. */
export function authMessage(result: AuthResult | undefined): string {
  switch (result) {
    case undefined:
    case 'success':
    case 'cancel':
      return '';
    case 'unavailable':
      return t('authUnavailable');
    case 'lockout':
      return t('authLockout');
    default:
      return t('authFailed');
  }
}

/**
 * Turns App Lock on or off. Both directions require a fresh authentication so a phone left
 * unlocked within the grace period cannot silently drop the protection. Returns an error
 * message, or '' on success or user cancellation.
 */
export async function changeAppLock(enabled: boolean, grace?: LockGrace): Promise<string> {
  const current = phone.lockSetting;
  const nextGrace = grace ?? current.grace;
  if (current.enabled === enabled && current.grace === nextGrace) return '';
  // Changing only the grace period of an active lock needs no prompt: the user is inside the
  // unlocked app already and a shorter grace is stricter, a longer one still requires the lock.
  if (current.enabled && enabled) {
    await phone.setLockSetting({enabled, grace: nextGrace});
    return '';
  }
  if (enabled && (await readBiometry()) === 'none') return t('authUnavailable');
  const result = await authenticate(t(enabled ? 'authEnableReason' : 'authReason'));
  if (result !== 'success') return authMessage(result);
  // Mark the session unlocked first so enabling does not immediately cover the settings sheet.
  phone.markUnlocked();
  await phone.setLockSetting({enabled, grace: nextGrace});
  return '';
}

/**
 * Tracks the app lifecycle for App Lock: shields content whenever the app is not active and
 * re-locks on return once the grace period has elapsed. Returns whether to show the shield.
 */
export function useAppLockLifecycle(now: () => number = Date.now): boolean {
  usePhone();
  const [shield, setShield] = useState(() =>
    shouldShield(phone.lockSetting, AppState.currentState ?? 'active'),
  );
  const backgroundedAt = useRef<number | undefined>(undefined);
  useEffect(() => {
    const listener = (state: AppStateStatus) => {
      const setting = phone.lockSetting;
      setShield(shouldShield(setting, state));
      if (state === 'background') {
        // Keep the first timestamp: background → inactive → background must not extend grace.
        backgroundedAt.current ??= now();
        return;
      }
      if (state !== 'active') return;
      if (lockOnResume(setting, backgroundedAt.current, now())) phone.requireUnlock();
      backgroundedAt.current = undefined;
    };
    const subscription = AppState.addEventListener('change', listener);
    return () => subscription.remove();
  }, [now]);
  return shield && phone.lockSetting.enabled;
}

/**
 * Plain cover used for the app switcher snapshot. Shows no session names or terminal text.
 * Rendered as a Modal because sheets, menus and the image viewer are Modals too and would
 * otherwise stay visible above an ordinary overlay.
 */
export function PrivacyShield() {
  const {palette} = useTheme();
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent>
      <View
        testID="appLock.shield"
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.center, {backgroundColor: palette.bg}]}
      >
        <SymbolIcon name="lock.fill" size={34} color={palette.secondary} />
      </View>
    </Modal>
  );
}

export function AppLockScreen() {
  useI18n();
  const {palette} = useTheme();
  const [kind, setKind] = useState<BiometryKind>('none');
  const [result, setResult] = useState<AuthResult>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const busyRef = useRef(false);
  const unlock = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const next = await authenticate(t('authReason'));
      if (!alive.current) return;
      setResult(next);
      if (next === 'success' || next === 'unavailable') {
        // `unavailable` means the device no longer has any owner authentication (passcode
        // removed, or a native shell without LocalAuthentication). Removing a passcode itself
        // requires the passcode, so keeping the app locked would only strand the owner.
        if (next === 'success') haptic('success');
        phone.markUnlocked();
      } else if (next !== 'cancel') haptic('error');
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }, []);
  const prompted = useRef(false);
  useEffect(() => {
    alive.current = true;
    // A context menu left open would otherwise reappear on top after unlocking.
    contextMenu.close();
    readBiometry().then((value) => {
      if (alive.current) setKind(value);
    });
    // Prompt once on appearance; after a failure the user retries with the button so a broken
    // sensor cannot trap the app in a prompt loop.
    if (!prompted.current) {
      prompted.current = true;
      unlock();
    }
    return () => {
      alive.current = false;
    };
  }, [unlock]);
  const message = authMessage(result);
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View
        testID="appLock.screen"
        accessibilityViewIsModal
        style={[
          StyleSheet.absoluteFill,
          styles.center,
          styles.screen,
          {backgroundColor: palette.bg},
        ]}
      >
        <SymbolIcon name={biometryIcon(kind)} size={46} color={palette.ink} />
        <Text accessibilityRole="header" style={[styles.title, {color: palette.ink}]}>
          {t('appLocked')}
        </Text>
        <Text style={[styles.subtitle, {color: palette.secondary}]}>{t('appLockedSubtitle')}</Text>
        <Button
          id="appLock.unlock"
          primary
          icon={biometryIcon(kind)}
          label={t('unlockWith', {method: methodName(kind)})}
          disabled={busy}
          onPress={unlock}
        />
        {!!message && (
          <Text
            testID="appLock.message"
            accessibilityLiveRegion="polite"
            style={[styles.message, {color: palette.danger}]}
          >
            {message}
          </Text>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: {alignItems: 'center', justifyContent: 'center'},
  screen: {gap: 14, paddingHorizontal: 32},
  title: {fontSize: 22, fontWeight: '700', textAlign: 'center'},
  subtitle: {fontSize: 15, textAlign: 'center', marginBottom: 10},
  message: {fontSize: 13, textAlign: 'center'},
});
