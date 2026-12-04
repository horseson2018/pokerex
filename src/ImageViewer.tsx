import React, {useEffect, useState} from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import Native from '../specs/NativeFerry';
import {localizeError, t, useI18n} from './i18n';
import {phone, usePhone} from './store';
import {haptic, useTheme} from './theme';
import type {MediaRef} from './types';
import {IconButton, SymbolIcon} from './ui';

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
  const pending = media.id.startsWith('pending_') || media.status === 'in_progress';
  const uri = mac && !pending ? phone.mediaUri(mac, media.id, 'thumb') : undefined;
  const loadError = mac && !pending ? phone.mediaError(mac, media.id, 'thumb') : undefined;
  const ready = mac ? !!phone.connections.get(mac)?.ready : false;

  useEffect(() => {
    if (!mac || pending || uri || !ready) return;
    phone.loadMedia(mac, media.id, 'thumb').catch(() => {});
  }, [mac, media.id, pending, uri, ready]);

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
      testID={'media.thumb.' + media.id}
      accessibilityRole="button"
      accessibilityLabel={`${t('viewImage')} ${media.name}`}
      disabled={!onPress}
      onPress={() => {
        if (!onPress) return;
        haptic('light');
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
  const [promptOpen, setPromptOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const fullUri = media ? phone.mediaUri(mac, media.id, 'full') : undefined;
  const thumbUri = media ? phone.mediaUri(mac, media.id, 'thumb') : undefined;
  const error = media ? phone.mediaError(mac, media.id, 'full') : undefined;
  const uri = fullUri ?? thumbUri;

  useEffect(() => {
    setPromptOpen(false);
    if (!media || media.id.startsWith('pending_')) return;
    phone.loadMedia(mac, media.id, 'full').catch(() => {});
  }, [mac, media]);

  async function share() {
    if (!media || sharing) return;
    setSharing(true);
    try {
      const targetUri = fullUri ?? (await phone.loadMedia(mac, media.id, 'full')) ?? thumbUri;
      if (!targetUri) throw Error(t('mediaFileUnavailable'));
      await Native.shareMedia(targetUri);
    } catch (e) {
      phone.report(e);
    } finally {
      setSharing(false);
    }
  }

  const {width: screenW, height: screenH} = Dimensions.get('window');

  return (
    <Modal
      visible={!!media}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {media && (
        <SafeAreaView style={styles.backdrop} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.header}>
            <Text numberOfLines={1} style={styles.title}>
              {media.name}
            </Text>
            <View style={styles.headerActions}>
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
                onPress={onClose}
              />
            </View>
          </View>

          <ScrollView
            style={styles.zoomScroll}
            contentContainerStyle={styles.zoomContent}
            minimumZoomScale={1}
            maximumZoomScale={4}
            centerContent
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

          {!fullUri && !!thumbUri && (
            <View pointerEvents="none" style={styles.loadingBadge}>
              <ActivityIndicator size="small" color="#FFFFFF" />
            </View>
          )}

          {!!media.prompt && (
            <View style={styles.promptBar}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPromptOpen((v) => !v)}
                style={styles.promptToggle}
              >
                <Text style={styles.promptTitle}>{t('imagePrompt')}</Text>
                <SymbolIcon
                  name={promptOpen ? 'chevron.down' : 'chevron.up'}
                  size={11}
                  color="#AEAEB2"
                />
              </Pressable>
              {promptOpen && (
                <ScrollView style={styles.promptScroll}>
                  <Text selectable style={styles.promptBody}>
                    {media.prompt}
                  </Text>
                </ScrollView>
              )}
            </View>
          )}
        </SafeAreaView>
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
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.96)',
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
  promptBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: 'rgba(18,18,20,0.9)',
  },
  promptToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  promptTitle: {
    color: '#D1D1D6',
    fontSize: 13,
    fontWeight: '600',
  },
  promptScroll: {
    maxHeight: 140,
    marginTop: 6,
  },
  promptBody: {
    color: '#AEAEB2',
    fontSize: 12,
    lineHeight: 18,
  },
});
