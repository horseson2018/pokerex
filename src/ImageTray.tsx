import {localizeError, t, useI18n} from './i18n';
import React, {memo} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Text} from './text';
import {useTheme} from './theme';
import type {PendingAttachment} from './types';
import {err, SymbolIcon} from './ui';

export type AttachmentUpdate = (
  id: string,
  changes: Partial<Pick<PendingAttachment, 'status' | 'uploadedId' | 'error'>>,
) => void;

export async function uploadAttachments<T extends PendingAttachment>(
  items: T[],
  upload: (item: T) => Promise<{id: string} | undefined>,
  update: AttachmentUpdate,
  valid: () => boolean,
) {
  const ids: string[] = [];
  for (const item of items) {
    if (!valid()) throw Error(t('paneSyncPending'));
    if (item.uploadedId) {
      ids.push(item.uploadedId);
      continue;
    }
    update(item.localId, {status: 'uploading', error: undefined});
    try {
      const receipt = await upload(item);
      if (!receipt?.id) throw Error(t('uploadReceiptMissing'));
      ids.push(receipt.id);
      update(item.localId, {status: 'uploaded', uploadedId: receipt.id});
    } catch (e) {
      const error = t('uploadFailed', {name: item.name, error: localizeError(err(e))});
      update(item.localId, {status: 'error', error});
      throw Error(error);
    }
  }
  return ids;
}

const labels = {uploading: 'uploading', uploaded: 'uploaded', error: 'failed'} as const;

export const ImageTray = memo(function Tray({
  images,
  disabled,
  onRemove,
}: {
  images: PendingAttachment[];
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  useI18n();
  const {palette} = useTheme();
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={{flexGrow: 0}}
      contentContainerStyle={{gap: 8}}
    >
      {images.map((img) => (
        <View key={img.localId} style={[styles.tile, {backgroundColor: palette.fillSoft}]}>
          {img.mime === 'application/octet-stream' ? (
            <View style={styles.file}>
              <SymbolIcon name="doc" size={17} color={palette.ink} />
              <Text numberOfLines={2} style={[styles.filename, {color: palette.ink}]}>
                {img.name}
              </Text>
            </View>
          ) : (
            <Image
              accessible
              accessibilityLabel={img.name}
              style={styles.thumbnail}
              source={{uri: 'data:' + img.mime + ';base64,' + img.base64}}
            />
          )}
          {img.status !== 'ready' && (
            <Text
              numberOfLines={1}
              accessibilityLabel={img.error ? localizeError(img.error) : t(labels[img.status])}
              style={[
                styles.status,
                img.status === 'error' && {
                  backgroundColor: palette.dangerBg,
                  color: palette.danger,
                },
              ]}
            >
              {t(labels[img.status])}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(
              img.mime === 'application/octet-stream' ? 'removeFileNamed' : 'removePhotoNamed',
              {name: img.name},
            )}
            accessibilityState={{disabled}}
            disabled={disabled}
            onPress={() => onRemove(img.localId)}
            hitSlop={10}
            style={({pressed}) => [styles.remove, {opacity: disabled || pressed ? 0.55 : 1}]}
          >
            <SymbolIcon name="xmark" size={10} weight="bold" color="#FFFFFF" />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  tile: {width: 64, height: 64, borderRadius: 12, overflow: 'hidden'},
  thumbnail: {width: 64, height: 64},
  file: {flex: 1, padding: 5, justifyContent: 'center', gap: 2},
  filename: {fontSize: 11, lineHeight: 13},
  status: {
    position: 'absolute',
    bottom: 0,
    width: '100%',
    textAlign: 'center',
    backgroundColor: '#161616C9',
    color: '#FFFFFF',
    fontSize: 11,
    paddingVertical: 1,
  },
  remove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 21,
    height: 21,
    borderRadius: 11,
    backgroundColor: '#161616B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
