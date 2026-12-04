// App lock policy. The phone can type into Mac terminals and approve agent actions, so an
// unlocked phone left on a desk is a remote shell. These helpers decide *when* to require
// device-owner authentication; the native side performs it (Face ID / Touch ID / passcode).

export const LOCK_GRACE_CHOICES = [0, 60, 300, 900] as const;
export type LockGrace = (typeof LOCK_GRACE_CHOICES)[number];

export interface LockSetting {
  enabled: boolean;
  /** Seconds the app may stay in the background before it locks again. 0 locks immediately. */
  grace: LockGrace;
}

export type BiometryKind = 'faceID' | 'touchID' | 'opticID' | 'passcode' | 'none';

export type AuthResult = 'success' | 'cancel' | 'fallback' | 'lockout' | 'unavailable' | 'failed';

export const defaultLockSetting: LockSetting = {enabled: false, grace: 60};

export function normalizeLockSetting(raw: unknown): LockSetting {
  if (!raw || typeof raw !== 'object') return defaultLockSetting;
  const {enabled, grace} = raw as Record<string, unknown>;
  return {
    enabled: enabled === true,
    grace: (LOCK_GRACE_CHOICES as readonly unknown[]).includes(grace)
      ? (grace as LockGrace)
      : defaultLockSetting.grace,
  };
}

export function normalizeBiometry(raw: unknown): BiometryKind {
  return raw === 'faceID' ||
    raw === 'touchID' ||
    raw === 'opticID' ||
    raw === 'passcode' ||
    raw === 'none'
    ? raw
    : 'none';
}

export function normalizeAuthResult(raw: unknown): AuthResult {
  return raw === 'success' ||
    raw === 'cancel' ||
    raw === 'fallback' ||
    raw === 'lockout' ||
    raw === 'unavailable'
    ? raw
    : 'failed';
}

/** Locks on a cold start whenever the feature is on. */
export function lockOnLaunch(setting: LockSetting): boolean {
  return setting.enabled;
}

/**
 * Decides whether returning to the foreground requires authentication.
 * `backgroundedAt` is undefined when the app never left the foreground (for example an
 * `inactive` blip from Control Center), in which case it stays unlocked. A clock that moved
 * backwards (manual time change) is treated as "too long" so the lock cannot be bypassed by
 * winding the clock back.
 */
export function lockOnResume(
  setting: LockSetting,
  backgroundedAt: number | undefined,
  now: number,
): boolean {
  if (!setting.enabled || backgroundedAt === undefined) return false;
  const elapsed = now - backgroundedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) return true;
  return elapsed >= setting.grace * 1000;
}

/**
 * Content should be hidden from the app switcher snapshot whenever the lock is on and the app
 * is inactive or in the background, independent of the grace period. Other states (`unknown`
 * at cold launch, `extension`) do not shield: iOS may report `unknown` before the first change
 * event, and a shield raised then would never be cleared if the app simply stays active.
 */
export function shouldShield(setting: LockSetting, appState: string): boolean {
  return setting.enabled && (appState === 'inactive' || appState === 'background');
}

export function biometryIcon(kind: BiometryKind): string {
  switch (kind) {
    case 'faceID':
      return 'faceid';
    case 'touchID':
      return 'touchid';
    case 'opticID':
      return 'opticid';
    default:
      return 'lock.fill';
  }
}
