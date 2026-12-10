import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {Text} from './text';
import {SafeAreaView} from 'react-native-safe-area-context';
import Native from '../specs/NativeFerry';
import {localizeError, t, useI18n} from './i18n';
import {useReduceMotion} from './NavStack';
import {phone, usePhone} from './store';
import {haptic, useTheme} from './theme';
import type {MediaRef} from './types';
import {IconButton, SymbolIcon} from './ui';

type ThumbNode = React.ComponentRef<typeof View>;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OriginRecord {
  id: string;
  rect: Rect | null;
  ref: ThumbNode | null;
  refObj: React.RefObject<ThumbNode | null>;
  pending: Promise<Rect | null> | null;
}

const EASE_CONTINUITY = Easing.bezier(0.32, 0.72, 0, 1);
const OPEN_DURATION_MS = 400;
const DISMISS_RETURN_MS = 280;
const DISMISS_FALL_MS = 220;
const CHROME_FADE_OUT_MS = 120;
const DRAG_DISMISS_DY = 95;
const DRAG_DISMISS_VY = 0.55;
const DRAG_SCALE_RANGE = 260;
const DRAG_CHROME_RANGE = 60;

const thumbRegistry = new Map<string, Set<React.RefObject<ThumbNode | null>>>();
let lastOrigin: OriginRecord | null = null;

function isValidRect(rect: Rect | null | undefined): rect is Rect {
  return (
    !!rect &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function isVisibleRect(
  rect: Rect | null | undefined,
  screenW: number,
  screenH: number,
): rect is Rect {
  if (!isValidRect(rect)) return false;
  return (
    rect.x + rect.width > 0 && rect.x < screenW && rect.y + rect.height > 0 && rect.y < screenH
  );
}

function measureView(
  node: ThumbNode | null | undefined,
  onSync?: (rect: Rect | null) => void,
  timeoutMs = 120,
): Promise<Rect | null> {
  if (!node || typeof node.measureInWindow !== 'function') {
    onSync?.(null);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (rect: Rect | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      onSync?.(rect);
      resolve(rect);
    };
    try {
      node.measureInWindow((x, y, width, height) => {
        const measured = {x, y, width, height};
        done(isValidRect(measured) ? measured : null);
      });
    } catch {
      done(null);
      return;
    }
    if (!settled) {
      timer = setTimeout(() => done(null), timeoutMs);
    }
  });
}

function computeTargetRect(media: MediaRef | undefined, screenW: number, screenH: number): Rect {
  const maxW = Math.max(1, screenW);
  const maxH = Math.max(1, screenH * 0.72);
  const ratio =
    media?.width && media?.height && media.width > 0 && media.height > 0
      ? media.width / media.height
      : 1;
  let width = maxW;
  let height = width / ratio;
  if (height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  return {
    x: (screenW - width) / 2,
    y: (screenH - height) / 2,
    width,
    height,
  };
}

function computeOriginTransform(sourceRect: Rect, targetRect: Rect) {
  const sourceCenterX = sourceRect.x + sourceRect.width / 2;
  const sourceCenterY = sourceRect.y + sourceRect.height / 2;
  const targetCenterX = targetRect.x + targetRect.width / 2;
  const targetCenterY = targetRect.y + targetRect.height / 2;
  return {
    tx: sourceCenterX - targetCenterX,
    ty: sourceCenterY - targetCenterY,
    scale: Math.max(0.15, sourceRect.width / Math.max(1, targetRect.width)),
  };
}

async function resolveOpenSourceRect(
  mediaId: string,
  screenW: number,
  screenH: number,
): Promise<Rect | null> {
  const origin = lastOrigin && lastOrigin.id === mediaId ? lastOrigin : null;
  if (origin) {
    if (isVisibleRect(origin.rect, screenW, screenH)) {
      return origin.rect;
    }
    if (origin.pending) {
      const pendingRect = await origin.pending;
      if (isVisibleRect(pendingRect, screenW, screenH)) {
        return pendingRect;
      }
    }
    const node = origin.refObj.current ?? origin.ref;
    if (node) {
      const measured = await measureView(node);
      if (isVisibleRect(measured, screenW, screenH)) {
        origin.rect = measured;
        return measured;
      }
    }
  }
  const refs = thumbRegistry.get(mediaId);
  if (refs) {
    for (const refObj of refs) {
      if (origin && refObj === origin.refObj) continue;
      const measured = await measureView(refObj.current);
      if (isVisibleRect(measured, screenW, screenH)) {
        return measured;
      }
    }
  }
  return null;
}

async function measureDismissTargetRect(
  mediaId: string,
  screenW: number,
  screenH: number,
): Promise<Rect | null> {
  const origin = lastOrigin && lastOrigin.id === mediaId ? lastOrigin : null;
  if (origin) {
    const node = origin.refObj.current;
    if (node) {
      const measured = await measureView(node);
      if (isVisibleRect(measured, screenW, screenH)) {
        return measured;
      }
    }
  }
  const refs = thumbRegistry.get(mediaId);
  if (refs) {
    for (const refObj of refs) {
      if (origin && refObj === origin.refObj) continue;
      const measured = await measureView(refObj.current);
      if (isVisibleRect(measured, screenW, screenH)) {
        return measured;
      }
    }
  }
  return null;
}

export function MediaThumb({
  mac,
  media,
  compact = false,
  onPress,
}: {
  mac?: string;
  media: MediaRef;
  compact?: boolean;
  onPress?: () => void;
}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const thumbRef = useRef<ThumbNode | null>(null);
  const pending = media.id.startsWith('pending_') || media.status === 'in_progress';
  const uri = mac && !pending ? phone.mediaUri(mac, media.id, 'thumb') : undefined;
  const loadError = mac && !pending ? phone.mediaError(mac, media.id, 'thumb') : undefined;
  const ready = mac ? !!phone.connections.get(mac)?.ready : false;

  useEffect(() => {
    if (!mac || pending || uri || !ready) return;
    phone.loadMedia(mac, media.id, 'thumb').catch(() => {});
  }, [mac, media.id, pending, uri, ready]);

  useEffect(() => {
    if (pending) return;
    let refs = thumbRegistry.get(media.id);
    if (!refs) {
      refs = new Set();
      thumbRegistry.set(media.id, refs);
    }
    refs.add(thumbRef);
    return () => {
      refs?.delete(thumbRef);
      if (refs && refs.size === 0) {
        thumbRegistry.delete(media.id);
      }
      if (lastOrigin && lastOrigin.refObj === thumbRef) {
        lastOrigin.ref = null;
      }
    };
  }, [media.id, pending]);

  const rawRatio =
    media.width && media.height && media.height > 0 ? media.width / media.height : 1.15;
  const aspectRatio = Math.max(0.55, Math.min(2.1, rawRatio));

  if (pending) {
    return (
      <View
        testID={'media.pending.' + media.id}
        style={[
          styles.placeholder,
          compact && styles.compactPlaceholder,
          {backgroundColor: palette.fillSoft, borderColor: palette.hair},
        ]}
      >
        <ActivityIndicator size="small" color={palette.secondary} />
        <Text style={[styles.placeholderText, {color: palette.secondary}]}>
          {t('generatingImage')}
        </Text>
      </View>
    );
  }

  return (
    <Pressable
      ref={thumbRef}
      collapsable={false}
      testID={'media.thumb.' + media.id}
      accessibilityRole="button"
      accessibilityLabel={`${t('viewImage')} ${media.name}`}
      disabled={!onPress}
      onPress={() => {
        if (!onPress) return;
        haptic('light');
        const node = thumbRef.current;
        const origin: OriginRecord = {
          id: media.id,
          rect: null,
          ref: node,
          refObj: thumbRef,
          pending: null,
        };
        lastOrigin = origin;
        origin.pending = measureView(node, (rect) => {
          origin.rect = rect;
        });
        onPress();
      }}
      style={({pressed}) => [
        styles.thumbWrap,
        compact ? styles.compactThumb : styles.fullThumb,
        {
          backgroundColor: palette.fillSoft,
          borderColor: palette.hair,
          aspectRatio: compact ? 1 : aspectRatio,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      {uri ? (
        <Image
          source={{uri}}
          style={styles.thumbImage}
          resizeMode={compact ? 'cover' : 'contain'}
        />
      ) : loadError ? (
        <View style={styles.thumbState}>
          <SymbolIcon name="photo" size={20} color={palette.muted} />
          <Text numberOfLines={2} style={[styles.stateText, {color: palette.secondary}]}>
            {media.name}
          </Text>
          <Text numberOfLines={1} style={[styles.stateSub, {color: palette.muted}]}>
            {localizeError(loadError)}
          </Text>
        </View>
      ) : (
        <View style={styles.thumbState}>
          <ActivityIndicator size="small" color={palette.secondary} />
          <Text numberOfLines={1} style={[styles.stateSub, {color: palette.muted}]}>
            {media.name}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function ImageViewer({
  mac,
  media,
  onClose,
}: {
  mac: string;
  media?: MediaRef;
  onClose: () => void;
}) {
  usePhone();
  useI18n();
  const reduced = useReduceMotion();
  const {width: screenW, height: screenH} = useWindowDimensions();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [sharing, setSharing] = useState(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const renderedMedia = media;
  const mediaId = renderedMedia?.id;
  const fullUri = renderedMedia ? phone.mediaUri(mac, renderedMedia.id, 'full') : undefined;
  const thumbUri = renderedMedia ? phone.mediaUri(mac, renderedMedia.id, 'thumb') : undefined;
  const error = renderedMedia ? phone.mediaError(mac, renderedMedia.id, 'full') : undefined;
  const uri = fullUri ?? thumbUri;

  const openProgress = useRef(new Animated.Value(0)).current;
  const imageX = useRef(new Animated.Value(0)).current;
  const imageY = useRef(new Animated.Value(0)).current;
  const imageScale = useRef(new Animated.Value(1)).current;
  const imageOpacity = useRef(new Animated.Value(1)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const chromeDragOpacity = useRef(new Animated.Value(1)).current;

  const chromeOpacity = useMemo(() => {
    const openChrome = openProgress.interpolate({
      inputRange: [0, 0.45, 1],
      outputRange: [0, 0, 1],
      extrapolate: 'clamp',
    });
    return Animated.multiply(openChrome, chromeDragOpacity);
  }, [openProgress, chromeDragOpacity]);

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const openedIdRef = useRef<string | undefined>(undefined);
  const closingRef = useRef(false);
  const draggingRef = useRef(false);
  const dragYRef = useRef(0);
  const zoomScaleRef = useRef(1);
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const mediaRef = useRef(renderedMedia);
  mediaRef.current = renderedMedia;
  const screenRef = useRef({width: screenW, height: screenH});
  screenRef.current = {width: screenW, height: screenH};

  const stopAnimations = useCallback(() => {
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
    openProgress.stopAnimation();
    imageX.stopAnimation();
    imageY.stopAnimation();
    imageScale.stopAnimation();
    imageOpacity.stopAnimation();
    backdropOpacity.stopAnimation();
    chromeDragOpacity.stopAnimation();
  }, [openProgress, imageX, imageY, imageScale, imageOpacity, backdropOpacity, chromeDragOpacity]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
      stopAnimations();
    };
  }, [stopAnimations]);

  useEffect(() => {
    setSaved(false);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
    if (!renderedMedia || renderedMedia.id.startsWith('pending_')) return;
    phone.loadMedia(mac, renderedMedia.id, 'full').catch(() => {});
  }, [mac, renderedMedia]);

  useEffect(() => {
    if (!mediaId) {
      sessionRef.current += 1;
      openedIdRef.current = undefined;
      closingRef.current = false;
      draggingRef.current = false;
      dragYRef.current = 0;
      zoomScaleRef.current = 1;
      stopAnimations();
      openProgress.setValue(0);
      imageX.setValue(0);
      imageY.setValue(0);
      imageScale.setValue(1);
      imageOpacity.setValue(1);
      backdropOpacity.setValue(0);
      chromeDragOpacity.setValue(1);
      return;
    }

    if (openedIdRef.current === mediaId) {
      if (reduced && !closingRef.current) {
        stopAnimations();
        openProgress.setValue(1);
        imageX.setValue(0);
        imageY.setValue(0);
        imageScale.setValue(1);
        imageOpacity.setValue(1);
        backdropOpacity.setValue(1);
        chromeDragOpacity.setValue(1);
      }
      return;
    }

    openedIdRef.current = mediaId;
    closingRef.current = false;
    draggingRef.current = false;
    dragYRef.current = 0;
    zoomScaleRef.current = 1;
    sessionRef.current += 1;
    const currentSession = sessionRef.current;
    stopAnimations();

    if (reduced) {
      openProgress.setValue(1);
      imageX.setValue(0);
      imageY.setValue(0);
      imageScale.setValue(1);
      imageOpacity.setValue(1);
      backdropOpacity.setValue(1);
      chromeDragOpacity.setValue(1);
      return;
    }

    const activeMedia = mediaRef.current;
    const {width: sw, height: sh} = screenRef.current;
    const targetRect = computeTargetRect(activeMedia, sw, sh);

    const runOpenAnimation = (sourceRect: Rect | null) => {
      if (!mountedRef.current || sessionRef.current !== currentSession || closingRef.current) {
        return;
      }
      openProgress.setValue(0);
      backdropOpacity.setValue(0);
      chromeDragOpacity.setValue(1);

      if (sourceRect) {
        const {tx, ty, scale} = computeOriginTransform(sourceRect, targetRect);
        imageX.setValue(tx);
        imageY.setValue(ty);
        imageScale.setValue(scale);
        imageOpacity.setValue(1);
        const anim = Animated.parallel([
          Animated.timing(openProgress, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(imageX, {
            toValue: 0,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(imageY, {
            toValue: 0,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(imageScale, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
        ]);
        activeAnimRef.current = anim;
        anim.start(({finished}) => {
          if (finished && activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
        });
      } else {
        imageX.setValue(0);
        imageY.setValue(0);
        imageScale.setValue(0.9);
        imageOpacity.setValue(0);
        const anim = Animated.parallel([
          Animated.timing(openProgress, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(imageScale, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(imageOpacity, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: OPEN_DURATION_MS,
            easing: EASE_CONTINUITY,
            useNativeDriver: true,
          }),
        ]);
        activeAnimRef.current = anim;
        anim.start(({finished}) => {
          if (finished && activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
        });
      }
    };

    const syncRect =
      lastOrigin && lastOrigin.id === mediaId && isVisibleRect(lastOrigin.rect, sw, sh)
        ? lastOrigin.rect
        : null;
    if (syncRect) {
      runOpenAnimation(syncRect);
    } else {
      openProgress.setValue(0);
      backdropOpacity.setValue(0);
      imageOpacity.setValue(0);
      chromeDragOpacity.setValue(1);
      resolveOpenSourceRect(mediaId, sw, sh)
        .then((rect) => runOpenAnimation(rect))
        .catch(() => runOpenAnimation(null));
    }
  }, [
    mediaId,
    reduced,
    stopAnimations,
    openProgress,
    imageX,
    imageY,
    imageScale,
    imageOpacity,
    backdropOpacity,
    chromeDragOpacity,
  ]);

  const springBack = useCallback(() => {
    stopAnimations();
    dragYRef.current = 0;
    if (reducedRef.current) {
      imageX.setValue(0);
      imageY.setValue(0);
      imageScale.setValue(1);
      backdropOpacity.setValue(1);
      chromeDragOpacity.setValue(1);
      return;
    }
    const springCfg = {
      stiffness: 320,
      damping: 30,
      useNativeDriver: true,
    };
    const anim = Animated.parallel([
      Animated.spring(imageX, {toValue: 0, ...springCfg}),
      Animated.spring(imageY, {toValue: 0, ...springCfg}),
      Animated.spring(imageScale, {toValue: 1, ...springCfg}),
      Animated.spring(backdropOpacity, {toValue: 1, ...springCfg}),
      Animated.spring(chromeDragOpacity, {toValue: 1, ...springCfg}),
    ]);
    activeAnimRef.current = anim;
    anim.start(({finished}) => {
      if (finished && activeAnimRef.current === anim) {
        activeAnimRef.current = null;
      }
    });
  }, [stopAnimations, imageX, imageY, imageScale, backdropOpacity, chromeDragOpacity]);

  const dismiss = useCallback(() => {
    const closingMedia = mediaRef.current;
    if (closingRef.current || !closingMedia) return;
    closingRef.current = true;
    draggingRef.current = false;
    stopAnimations();

    const capturedOrigin = lastOrigin && lastOrigin.id === closingMedia.id ? lastOrigin : null;
    const finalizeClose = () => {
      if (capturedOrigin && lastOrigin === capturedOrigin) {
        lastOrigin = null;
      }
      onCloseRef.current();
    };

    if (reducedRef.current) {
      finalizeClose();
      return;
    }

    const currentSession = sessionRef.current;
    const {width: sw, height: sh} = screenRef.current;
    const targetRect = computeTargetRect(closingMedia, sw, sh);

    measureDismissTargetRect(closingMedia.id, sw, sh)
      .catch(() => null)
      .then((sourceRect) => {
        if (!mountedRef.current || sessionRef.current !== currentSession) return;
        if (sourceRect) {
          const {tx, ty, scale} = computeOriginTransform(sourceRect, targetRect);
          const anim = Animated.parallel([
            Animated.timing(imageX, {
              toValue: tx,
              duration: DISMISS_RETURN_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(imageY, {
              toValue: ty,
              duration: DISMISS_RETURN_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(imageScale, {
              toValue: scale,
              duration: DISMISS_RETURN_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(backdropOpacity, {
              toValue: 0,
              duration: DISMISS_RETURN_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(chromeDragOpacity, {
              toValue: 0,
              duration: CHROME_FADE_OUT_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
          ]);
          activeAnimRef.current = anim;
          anim.start(() => {
            if (activeAnimRef.current === anim) activeAnimRef.current = null;
            if (mountedRef.current && sessionRef.current === currentSession) {
              finalizeClose();
            }
          });
        } else {
          const fallTargetY = Math.max(sh * 0.28, dragYRef.current + 120);
          const anim = Animated.parallel([
            Animated.timing(imageY, {
              toValue: fallTargetY,
              duration: DISMISS_FALL_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(imageScale, {
              toValue: 0.82,
              duration: DISMISS_FALL_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(imageOpacity, {
              toValue: 0,
              duration: DISMISS_FALL_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(backdropOpacity, {
              toValue: 0,
              duration: DISMISS_FALL_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
            Animated.timing(chromeDragOpacity, {
              toValue: 0,
              duration: CHROME_FADE_OUT_MS,
              easing: EASE_CONTINUITY,
              useNativeDriver: true,
            }),
          ]);
          activeAnimRef.current = anim;
          anim.start(() => {
            if (activeAnimRef.current === anim) activeAnimRef.current = null;
            if (mountedRef.current && sessionRef.current === currentSession) {
              finalizeClose();
            }
          });
        }
      });
  }, [
    stopAnimations,
    imageX,
    imageY,
    imageScale,
    imageOpacity,
    backdropOpacity,
    chromeDragOpacity,
  ]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, gesture) =>
          !closingRef.current &&
          zoomScaleRef.current <= 1.02 &&
          gesture.numberActiveTouches === 1 &&
          gesture.dy > 8 &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
        onPanResponderGrant: () => {
          stopAnimations();
          openProgress.setValue(1);
          draggingRef.current = true;
        },
        onPanResponderMove: (_, gesture) => {
          if (!draggingRef.current || closingRef.current) return;
          const dx = gesture.dx * 0.45;
          const dy = Math.max(-20, gesture.dy);
          dragYRef.current = dy;
          const progress = Math.max(0, Math.min(1, dy / DRAG_SCALE_RANGE));
          const scale = 1 - 0.18 * progress;
          const backdrop = 1 - 0.85 * progress;
          const chrome = 1 - Math.max(0, Math.min(1, dy / DRAG_CHROME_RANGE));
          imageX.setValue(dx);
          imageY.setValue(dy);
          imageScale.setValue(scale);
          backdropOpacity.setValue(backdrop);
          chromeDragOpacity.setValue(chrome);
        },
        onPanResponderRelease: (_, gesture) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          if (gesture.dy > DRAG_DISMISS_DY || gesture.vy > DRAG_DISMISS_VY) {
            dismiss();
          } else {
            springBack();
          }
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderTerminate: () => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          springBack();
        },
      }),
    [
      stopAnimations,
      openProgress,
      imageX,
      imageY,
      imageScale,
      backdropOpacity,
      chromeDragOpacity,
      dismiss,
      springBack,
    ],
  );

  async function saveToPhotos() {
    if (!renderedMedia || saving) return;
    setSaving(true);
    try {
      const targetUri =
        fullUri ?? (await phone.loadMedia(mac, renderedMedia.id, 'full')) ?? thumbUri;
      if (!targetUri) throw Error(t('mediaFileUnavailable'));
      await Native.saveToPhotos(targetUri);
      if (!mountedRef.current) return;
      haptic('medium');
      setSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => {
        savedTimerRef.current = null;
        if (mountedRef.current) setSaved(false);
      }, 1800);
    } catch (e) {
      phone.report(e);
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  async function share() {
    if (!renderedMedia || sharing) return;
    setSharing(true);
    try {
      const targetUri =
        fullUri ?? (await phone.loadMedia(mac, renderedMedia.id, 'full')) ?? thumbUri;
      if (!targetUri) throw Error(t('mediaFileUnavailable'));
      await Native.shareMedia(targetUri);
    } catch (e) {
      phone.report(e);
    } finally {
      setSharing(false);
    }
  }

  return (
    <Modal
      visible={!!renderedMedia}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={dismiss}
    >
      {renderedMedia && (
        <View style={styles.root}>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.backdrop, {opacity: backdropOpacity}]}
          />

          <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers}>
            <Animated.View
              testID="viewer.stage"
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity: imageOpacity,
                  transform: [{translateX: imageX}, {translateY: imageY}, {scale: imageScale}],
                },
              ]}
            >
              <ScrollView
                style={styles.zoomScroll}
                contentContainerStyle={styles.zoomContent}
                minimumZoomScale={1}
                maximumZoomScale={4}
                centerContent
                scrollEventThrottle={16}
                onScroll={(e) => {
                  zoomScaleRef.current = e.nativeEvent.zoomScale ?? 1;
                }}
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={false}
              >
                {uri ? (
                  <Image
                    testID="viewer.image"
                    source={{uri}}
                    resizeMode="contain"
                    style={{width: screenW, height: screenH * 0.72}}
                  />
                ) : error ? (
                  <View style={styles.viewerState}>
                    <SymbolIcon name="photo" size={32} color="#8E8E93" />
                    <Text style={styles.viewerError}>{localizeError(error)}</Text>
                  </View>
                ) : (
                  <ActivityIndicator size="large" color="#FFFFFF" />
                )}
              </ScrollView>
            </Animated.View>
          </View>

          <SafeAreaView
            pointerEvents="box-none"
            edges={['top', 'left', 'right']}
            style={styles.headerOverlay}
          >
            <Animated.View style={[styles.header, {opacity: chromeOpacity}]}>
              <Text numberOfLines={1} style={styles.title}>
                {renderedMedia.name}
              </Text>
              <View style={styles.headerActions}>
                <IconButton
                  size={34}
                  darkSurface
                  id="viewer.save"
                  icon={saved ? 'checkmark' : 'square.and.arrow.down'}
                  label={t(saved ? 'savedToPhotos' : 'saveToPhotos')}
                  disabled={saving || !uri}
                  onPress={saveToPhotos}
                />
                <IconButton
                  size={34}
                  darkSurface
                  id="viewer.share"
                  icon="square.and.arrow.up"
                  label={t('saveOrShare')}
                  disabled={sharing || !uri}
                  onPress={share}
                />
                <IconButton
                  size={34}
                  darkSurface
                  id="viewer.close"
                  icon="xmark"
                  label={t('close')}
                  onPress={dismiss}
                />
              </View>
            </Animated.View>
          </SafeAreaView>

          {!fullUri && !!thumbUri && (
            <Animated.View
              pointerEvents="none"
              style={[styles.loadingBadge, {opacity: chromeOpacity}]}
            >
              <ActivityIndicator size="small" color="#FFFFFF" />
            </Animated.View>
          )}

          {saved && (
            <SafeAreaView
              pointerEvents="none"
              edges={['bottom', 'left', 'right']}
              style={styles.savedOverlay}
            >
              <View testID="viewer.saved" style={styles.savedToast}>
                <SymbolIcon name="checkmark.circle.fill" size={16} color="#FFFFFF" />
                <Text style={styles.savedToastText}>{t('savedToPhotos')}</Text>
              </View>
            </SafeAreaView>
          )}
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  thumbWrap: {
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  fullThumb: {
    width: '100%',
    maxWidth: 280,
    maxHeight: 320,
  },
  compactThumb: {
    width: 92,
    height: 92,
    borderRadius: 10,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    gap: 6,
  },
  stateText: {
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
  },
  stateSub: {
    fontSize: 11,
    textAlign: 'center',
  },
  placeholder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  compactPlaceholder: {
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  placeholderText: {
    fontSize: 13,
    fontWeight: '500',
  },
  root: {
    flex: 1,
  },
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.96)',
  },
  headerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  zoomScroll: {
    flex: 1,
  },
  zoomContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerState: {
    alignItems: 'center',
    gap: 10,
    padding: 24,
  },
  viewerError: {
    color: '#D1D1D6',
    fontSize: 14,
    textAlign: 'center',
  },
  loadingBadge: {
    position: 'absolute',
    right: 18,
    bottom: 24,
    backgroundColor: 'rgba(28,28,30,0.8)',
    borderRadius: 16,
    padding: 8,
  },
  savedOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 24,
    alignItems: 'center',
  },
  savedToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: 'rgba(28,28,30,0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  savedToastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
});
