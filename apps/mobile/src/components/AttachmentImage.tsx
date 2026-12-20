import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { MobileClient } from '../api/client';
import { cachedAttachment, loadAttachment } from '../api/attachments';
import type { MessageImage } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { useI18n } from '../i18n';

function inlineUri(image: MessageImage): string | null {
  if (typeof image.data === 'string' && image.data && image.mediaType) {
    return `data:${image.mediaType};base64,${image.data}`;
  }
  return null;
}

function displaySize(image: MessageImage): { width: number; height: number } {
  const rawW = Number(image.width);
  const rawH = Number(image.height);
  if (rawW > 0 && rawH > 0) {
    const width = Math.min(rawW, 260);
    return { width, height: Math.max(48, Math.round((width * rawH) / rawW)) };
  }
  return { width: 220, height: 160 };
}

export function AttachmentImage({
  client,
  sessionId,
  image,
}: {
  client: MobileClient;
  sessionId: string;
  image: MessageImage;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const attachmentId =
    typeof image.attachmentId === 'string' ? image.attachmentId : '';
  const [uri, setUri] = useState<string | null>(() => {
    const inline = inlineUri(image);
    if (inline) {
      return inline;
    }
    if (attachmentId) {
      return cachedAttachment(client, sessionId, attachmentId)?.uri ?? null;
    }
    return null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (uri || !attachmentId || !client) {
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    loadAttachment(client, sessionId, attachmentId)
      .then(data => {
        if (alive) {
          setUri(data.uri);
        }
      })
      .catch(err => {
        if (alive) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [client, sessionId, attachmentId, uri, attempt]);

  const size = displaySize(image);

  if (!uri) {
    return (
      <Pressable
        style={[styles.placeholder, { width: size.width, height: size.height }]}
        onPress={() => {
          if (error) {
            setAttempt(value => value + 1);
          }
        }}
        disabled={!error && !loading}
      >
        {loading ? (
          <ActivityIndicator color={colors.accent} size="small" />
        ) : (
          <>
            <Text style={styles.placeholderText}>
              {error ? t('components.attachmentimage.1') : t('components.attachmentimage.2')}
            </Text>
            {error ? (
              <Text style={styles.placeholderError} numberOfLines={2}>
                {error}
              </Text>
            ) : null}
          </>
        )}
      </Pressable>
    );
  }

  return (
    <>
      <Pressable onPress={() => setFullscreen(true)}>
        <Image
          source={{ uri }}
          style={[styles.image, { width: size.width, height: size.height }]}
          resizeMode="cover"
          onError={() => {
            setUri(null);
            setError(t('components.attachmentimage.3'));
            setAttempt(value => value + 1);
          }}
        />
      </Pressable>
      <Modal
        visible={fullscreen}
        transparent
        animationType="fade"
        onRequestClose={() => setFullscreen(false)}
      >
        <View style={styles.viewerBackdrop}>
          <Image
            source={{ uri }}
            style={styles.viewerImage}
            resizeMode="contain"
          />
          <Pressable
            style={styles.viewerClose}
            onPress={() => setFullscreen(false)}
          >
            <Text style={styles.viewerCloseText}>{t('components.attachmentimage.4')}</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  placeholder: {
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: 'center',
    marginTop: 6,
    paddingHorizontal: 8,
  },
  placeholderText: {
    color: colors.muted,
    fontSize: 11,
    textAlign: 'center',
  },
  placeholderError: {
    color: colors.faint,
    fontSize: 10,
    marginTop: 4,
    textAlign: 'center',
  },
  image: {
    borderRadius: radius.sm,
    marginTop: 6,
  },
  viewerBackdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.94)',
    flex: 1,
    justifyContent: 'center',
  },
  viewerImage: {
    height: '78%',
    width: '100%',
  },
  viewerClose: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.pill,
    borderWidth: 1,
    bottom: 40,
    paddingHorizontal: 22,
    paddingVertical: 10,
    position: 'absolute',
  },
  viewerCloseText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
});
};
