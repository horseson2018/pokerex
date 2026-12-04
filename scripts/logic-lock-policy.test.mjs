import assert from 'node:assert/strict';
import test from 'node:test';
import {
  biometryIcon,
  defaultLockSetting,
  LOCK_GRACE_CHOICES,
  lockOnLaunch,
  lockOnResume,
  normalizeAuthResult,
  normalizeBiometry,
  normalizeLockSetting,
  shouldShield,
} from '../src/lockPolicy.ts';

const on = (grace = 60) => ({enabled: true, grace});

test('normalizeLockSetting accepts only known grace values and a strict boolean flag', () => {
  assert.deepEqual(normalizeLockSetting(undefined), defaultLockSetting);
  assert.deepEqual(normalizeLockSetting('on'), defaultLockSetting);
  assert.deepEqual(normalizeLockSetting({enabled: true, grace: 300}), {enabled: true, grace: 300});
  assert.deepEqual(normalizeLockSetting({enabled: 'true', grace: 300}), {
    enabled: false,
    grace: 300,
  });
  assert.deepEqual(normalizeLockSetting({enabled: true, grace: 61}), {enabled: true, grace: 60});
  assert.deepEqual(normalizeLockSetting({enabled: true, grace: '0'}), {enabled: true, grace: 60});
  for (const grace of LOCK_GRACE_CHOICES)
    assert.equal(normalizeLockSetting({enabled: true, grace}).grace, grace);
  assert.equal(defaultLockSetting.enabled, false, 'opt-in: nobody gets locked out by an update');
});

test('native status words are whitelisted; anything else is a failure, never a success', () => {
  for (const word of ['faceID', 'touchID', 'opticID', 'passcode', 'none'])
    assert.equal(normalizeBiometry(word), word);
  assert.equal(normalizeBiometry('FaceID'), 'none');
  assert.equal(normalizeBiometry(undefined), 'none');
  for (const word of ['success', 'cancel', 'fallback', 'lockout', 'unavailable'])
    assert.equal(normalizeAuthResult(word), word);
  for (const junk of ['Success', 'ok', true, 1, null, undefined, '{"success":true}'])
    assert.equal(normalizeAuthResult(junk), 'failed');
});

test('cold launch locks exactly when the feature is enabled', () => {
  assert.equal(lockOnLaunch(on()), true);
  assert.equal(lockOnLaunch(defaultLockSetting), false);
});

test('resume respects the grace period boundary inclusively', () => {
  const t0 = 1_000_000;
  assert.equal(lockOnResume(on(60), t0, t0 + 59_999), false);
  assert.equal(lockOnResume(on(60), t0, t0 + 60_000), true);
  assert.equal(lockOnResume(on(0), t0, t0), true, 'immediate locks even with zero elapsed time');
  assert.equal(lockOnResume(on(900), t0, t0 + 899_000), false);
  assert.equal(lockOnResume(on(900), t0, t0 + 900_000), true);
});

test('resume never locks when disabled or when the app did not reach the background', () => {
  assert.equal(lockOnResume(defaultLockSetting, 0, 10 ** 12), false);
  assert.equal(lockOnResume(on(0), undefined, 10 ** 12), false, 'inactive-only blips do not lock');
});

test('a clock moved backwards or a corrupt timestamp locks rather than extending the grace', () => {
  assert.equal(lockOnResume(on(900), 2_000_000, 1_000_000), true);
  assert.equal(lockOnResume(on(900), Number.NaN, 1_000_000), true);
  assert.equal(lockOnResume(on(900), 0, Number.POSITIVE_INFINITY), true);
});

test('the privacy shield covers inactive and background only while the lock is on', () => {
  for (const state of ['inactive', 'background'])
    assert.equal(shouldShield(on(), state), true, state);
  // iOS can report `unknown` at cold launch before any change event; shielding then would
  // leave a blank cover on screen until the app happened to background and return.
  for (const state of ['active', 'unknown', 'extension', ''])
    assert.equal(shouldShield(on(), state), false, state);
  assert.equal(shouldShield(defaultLockSetting, 'background'), false);
});

test('biometry icons map to SF Symbols with a lock fallback', () => {
  assert.equal(biometryIcon('faceID'), 'faceid');
  assert.equal(biometryIcon('touchID'), 'touchid');
  assert.equal(biometryIcon('opticID'), 'opticid');
  assert.equal(biometryIcon('passcode'), 'lock.fill');
  assert.equal(biometryIcon('none'), 'lock.fill');
});
