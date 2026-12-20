import React, { useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Video, { type VideoRef } from 'react-native-video';

import { GhostButton } from '../../../components/ui';
import { useI18n } from '../../../i18n';
import { useThemedStyles, type AppTheme } from '../../../theme';
import { extractMediaError, formatPlaybackTime } from './fileViewerModel';

export function MediaPlayer({
  uri,
  kind,
  title,
}: {
  uri: string;
  kind: 'audio' | 'video';
  title?: string;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const videoRef = useRef<VideoRef>(null);
  const [paused, setPaused] = useState(true);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [barWidth, setBarWidth] = useState(0);

  const seekTo = (target: number) => {
    const next = Math.max(0, Math.min(duration > 0 ? duration : target, target));
    setCurrentTime(next);
    videoRef.current?.seek(next);
  };

  const onBarPress = (event: GestureResponderEvent) => {
    if (duration <= 0 || barWidth <= 0) {
      return;
    }
    const locationX = event.nativeEvent.locationX;
    seekTo((Math.max(0, Math.min(barWidth, locationX)) / barWidth) * duration);
  };

  const onBarLayout = (event: LayoutChangeEvent) => {
    setBarWidth(event.nativeEvent.layout.width);
  };

  const retry = () => {
    setError(null);
    setBuffering(false);
    setCurrentTime(0);
    setDuration(0);
    setPaused(true);
    setRetryKey(value => value + 1);
  };

  const videoProps = {
    source: { uri },
    paused,
    controls: false,
    progressUpdateInterval: 500,
    onLoad: (event: { duration?: number }) => {
      setDuration(typeof event.duration === 'number' ? event.duration : 0);
      setError(null);
      setBuffering(false);
    },
    onProgress: (event: { currentTime?: number }) => {
      setCurrentTime(typeof event.currentTime === 'number' ? event.currentTime : 0);
    },
    onBuffer: (event: { isBuffering?: boolean }) => {
      setBuffering(Boolean(event.isBuffering));
    },
    onError: (event: unknown) => {
      setError(extractMediaError(event));
      setPaused(true);
    },
    onEnd: () => {
      setPaused(true);
      setCurrentTime(duration);
    },
  };

  return (
    <View style={styles.container}>
      {kind === 'video' ? (
        <Video
          key={`video-${retryKey}`}
          ref={videoRef}
          {...videoProps}
          style={styles.video}
          resizeMode="contain"
          testID="file-viewer-video"
        />
      ) : (
        <View style={styles.audioCard}>
          <Text style={styles.audioIcon}>♪</Text>
          {title ? (
            <Text style={styles.audioTitle} numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          <Video
            key={`audio-${retryKey}`}
            ref={videoRef}
            {...videoProps}
            style={styles.audioEngine}
            testID="file-viewer-audio"
          />
        </View>
      )}

      {buffering && !error ? (
        <Text style={styles.hint}>{t('files.viewer.mediaLoading')}</Text>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>
            {t('files.viewer.mediaError', { error })}
          </Text>
          <GhostButton label={t('common.retry')} onPress={retry} />
        </View>
      ) : null}

      <View style={styles.controls}>
        <GhostButton
          label={paused ? t('files.viewer.play') : t('files.viewer.pause')}
          onPress={() => setPaused(value => !value)}
          disabled={Boolean(error)}
          style={styles.playButton}
        />
        <View
          style={styles.bar}
          onStartShouldSetResponder={() => true}
          onResponderRelease={onBarPress}
          onLayout={onBarLayout}
          accessibilityRole="adjustable"
          accessibilityLabel={t('files.viewer.progressLabel')}
          testID="file-viewer-seek"
        >
          <View style={styles.barTrack}>
            <View
              style={[
                styles.barFill,
                {
                  width:
                    duration > 0 && barWidth > 0
                      ? `${Math.min(100, (currentTime / duration) * 100)}%`
                      : '0%',
                },
              ]}
            />
          </View>
        </View>
        <Text style={styles.time}>
          {formatPlaybackTime(currentTime)} / {formatPlaybackTime(duration)}
        </Text>
      </View>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      gap: 10,
      justifyContent: 'center',
    },
    video: {
      backgroundColor: '#000000',
      flex: 1,
      minHeight: 220,
      width: '100%',
    },
    audioCard: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 28,
    },
    audioIcon: {
      color: colors.accent,
      fontSize: 40,
      fontWeight: '700',
    },
    audioTitle: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
      textAlign: 'center',
    },
    audioEngine: {
      height: 0,
      width: 0,
    },
    hint: {
      color: colors.muted,
      fontSize: 11,
      textAlign: 'center',
    },
    errorBox: {
      alignItems: 'center',
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      gap: 8,
      padding: 10,
    },
    errorText: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
    },
    controls: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 4,
    },
    playButton: {
      minHeight: 34,
      paddingHorizontal: 12,
    },
    bar: {
      flex: 1,
      justifyContent: 'center',
      minHeight: 32,
    },
    barTrack: {
      backgroundColor: colors.border,
      borderRadius: radius.pill,
      height: 6,
      overflow: 'hidden',
    },
    barFill: {
      backgroundColor: colors.accent,
      borderRadius: radius.pill,
      height: 6,
    },
    time: {
      color: colors.muted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
  });
};
