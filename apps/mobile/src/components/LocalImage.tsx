import React from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { type MobileClient } from '../api/client';
import { useApp } from '../state/AppContext';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { useI18n } from '../i18n';

const LOCAL_SCHEME = 'dsh-local-image:';
const MAX_WIDTH = 260;
const MAX_HEIGHT = 200;
const DEFAULT_WIDTH = 240;
const DEFAULT_HEIGHT = 135;

export interface ParsedLocalImage {
  id: string;
  w?: number;
  h?: number;
}

function positiveNumber(value: unknown): number | undefined {
  const num = typeof value === 'string' ? Number(value) : value;
  return typeof num === 'number' && Number.isFinite(num) && num > 0
    ? num
    : undefined;
}

/** 解析 `dsh-local-image:<id>?w=160&h=100`；不是这个协议就返回 null。 */
export function parseLocalImageUrl(url: string): ParsedLocalImage | null {
  const trimmed = url.trim();
  if (!trimmed.startsWith(LOCAL_SCHEME)) {
    return null;
  }
  const rest = trimmed.slice(LOCAL_SCHEME.length);
  const at = rest.indexOf('?');
  const rawId = at >= 0 ? rest.slice(0, at) : rest;
  let id = rawId;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    id = rawId;
  }
  if (!id) {
    return null;
  }
  const query = at >= 0 ? rest.slice(at + 1) : '';
  const parsed: ParsedLocalImage = { id };
  for (const pair of query.split('&')) {
    if (!pair) {
      continue;
    }
    const eq = pair.indexOf('=');
    const key = eq >= 0 ? pair.slice(0, eq) : pair;
    const rawValue = eq >= 0 ? pair.slice(eq + 1) : '';
    if (key === 'w' || key === 'h') {
      const value = positiveNumber(rawValue);
      if (value !== undefined) {
        parsed[key] = value;
      }
    }
  }
  return parsed;
}

/** 按「query 尺寸 → 响应尺寸 → 240x135」定尺寸，并限制在 260x200 内（保持比例）。 */
export function resolveImageSize(
  preferred: { w?: number; h?: number },
  fallback?: { width?: number; height?: number },
): { width: number; height: number } {
  let width = preferred.w ?? positiveNumber(fallback?.width);
  let height = preferred.h ?? positiveNumber(fallback?.height);
  if (width === undefined && height === undefined) {
    width = DEFAULT_WIDTH;
    height = DEFAULT_HEIGHT;
  } else if (width === undefined && height !== undefined) {
    width = Math.round((height * 16) / 9);
  } else if (height === undefined && width !== undefined) {
    const aspect =
      fallback?.width && fallback?.height
        ? fallback.height / fallback.width
        : 9 / 16;
    height = Math.round(width * aspect);
  }
  const w = width as number;
  const h = height as number;
  const scale = Math.min(1, MAX_WIDTH / w, MAX_HEIGHT / h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * 从 `useApp` 取当前 client；不在 AppProvider 里（或尚未配对）时返回 null，
 * 让图片退化成 alt 文本而不是把整段正文渲染炸掉。
 */
function useOptionalClient(): MobileClient | null {
  try {
    return useApp().client;
  } catch {
    return null;
  }
}

type ErrorKind = 'too-large' | 'expired' | 'failed';

interface ErrorInfo {
  kind: ErrorKind;
  status: number;
}

function detailsOf(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const record = body as Record<string, unknown>;
  const nested =
    record.error && typeof record.error === 'object'
      ? (record.error as Record<string, unknown>)
      : null;
  const details = nested?.details ?? record.details;
  return details && typeof details === 'object'
    ? (details as Record<string, unknown>)
    : null;
}

function classifyError(error: unknown): ErrorInfo {
  const record =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : null;
  const status = positiveNumber(record?.status) ?? 0;
  const code = typeof record?.code === 'string' ? record.code : '';
  const details = detailsOf(record?.body);
  if (
    status === 413 ||
    code === 'too-large' ||
    details?.maxBytes !== undefined
  ) {
    return { kind: 'too-large', status };
  }
  if (status === 404 || code === 'not-found' || code === 'missing') {
    return { kind: 'expired', status };
  }
  return { kind: 'failed', status };
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; uri: string; width: number; height: number }
  | { status: 'error'; kind: ErrorKind };

function ErrorMessage({ kind }: { kind: ErrorKind }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  if (kind === 'too-large') {
    return <Text style={styles.errorText}>{t('components.localimage.1')}</Text>;
  }
  if (kind === 'expired') {
    return <Text style={styles.errorText}>{t('components.localimage.2')}</Text>;
  }
  return <Text style={styles.errorText}>{t('components.localimage.3')}</Text>;
}

function AltText({ alt }: { alt: string }) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  return <Text style={styles.altText}>{alt || t('components.localimage.4')}</Text>;
}

function LocalDshImage({
  alt,
  parsed,
  client,
}: {
  alt: string;
  parsed: ParsedLocalImage;
  client: MobileClient | null;
}) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { radius } = theme;
  const styles = useThemedStyles(createStyles);

  const [retryToken, setRetryToken] = React.useState(0);
  const [state, setState] = React.useState<LoadState>({ status: 'loading' });
  const { id } = parsed;
  const preferred = React.useMemo(
    () => ({ w: parsed.w, h: parsed.h }),
    [parsed.w, parsed.h],
  );

  React.useEffect(() => {
    if (!client) {
      return undefined;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    client
      .sessionLocalImage(id)
      .then(response => {
        if (cancelled) {
          return;
        }
        if (
          !response ||
          typeof response.mediaType !== 'string' ||
          !response.mediaType ||
          typeof response.data !== 'string' ||
          !response.data
        ) {
          setState({ status: 'error', kind: 'failed' });
          return;
        }
        const size = resolveImageSize(preferred, {
          width: response.width,
          height: response.height,
        });
        setState({
          status: 'ready',
          uri: `data:${response.mediaType};base64,${response.data}`,
          width: size.width,
          height: size.height,
        });
      })
      .catch(error => {
        if (cancelled) {
          return;
        }
        setState({ status: 'error', kind: classifyError(error).kind });
      });
    return () => {
      cancelled = true;
    };
  }, [client, id, preferred, retryToken]);

  if (!client) {
    return (
      <View style={styles.placeholder}>
        <AltText alt={alt} />
      </View>
    );
  }

  if (state.status === 'ready') {
    return (
      <Image
        accessibilityLabel={alt || t('components.localimage.4')}
        resizeMode="contain"
        source={{ uri: state.uri }}
        style={{
          borderRadius: radius.sm,
          height: state.height,
          width: state.width,
        }}
        testID={`local-image-${id}`}
      />
    );
  }

  if (state.status === 'error') {
    return (
      <View style={styles.placeholder}>
        <ErrorMessage kind={state.kind} />
        <AltText alt={alt} />
        {state.kind === 'failed' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setRetryToken(token => token + 1)}
            style={styles.retryButton}
          >
            <Text style={styles.retryText}>{t('components.localimage.5')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const loadingSize =
    preferred.w || preferred.h
      ? resolveImageSize(preferred)
      : { width: DEFAULT_WIDTH, height: undefined };
  return (
    <View
      style={[
        styles.placeholder,
        { width: loadingSize.width },
        loadingSize.height ? { minHeight: loadingSize.height } : null,
      ]}
    >
      <Text style={styles.statusText}>{t('components.localimage.6')}</Text>
      <AltText alt={alt} />
    </View>
  );
}

function RemoteImage({ alt, url }: { alt: string; url: string }) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const { radius } = theme;
  const styles = useThemedStyles(createStyles);

  const [failed, setFailed] = React.useState(false);
  const size = resolveImageSize({});
  if (failed) {
    return (
      <View style={styles.placeholder}>
        <AltText alt={alt} />
        <Text style={styles.errorText}>{t('components.localimage.3')}</Text>
      </View>
    );
  }
  return (
    <Image
      accessibilityLabel={alt || t('components.localimage.4')}
      onError={() => setFailed(true)}
      resizeMode="contain"
      source={{ uri: url }}
      style={{
        borderRadius: radius.sm,
        height: size.height,
        width: size.width,
      }}
    />
  );
}

/**
 * 正文内联图片：
 * - `dsh-local-image:<id>?w=&h=`：按编号向宿主取 base64（明文 JSON 在协议信封内），
 *   处理加载中 / 成功 / 太大 / 失效 / 其它失败 + 重试 / 无 client 时 alt 占位；
 * - http(s) / data: 图片直接交给 RN Image，失败退回 alt；
 * - 其它 URL 仅显示 alt 文本。
 */
export function LocalImage({
  alt,
  url,
  client,
}: {
  alt: string;
  url: string;
  client?: MobileClient | null;
}) {
  const styles = useThemedStyles(createStyles);

  const contextClient = useOptionalClient();
  const resolvedClient = client !== undefined ? client : contextClient;
  const parsed = React.useMemo(() => parseLocalImageUrl(url), [url]);

  if (parsed) {
    return (
      <LocalDshImage
        alt={alt}
        client={resolvedClient}
        parsed={parsed}
        key={`${parsed.id}:${parsed.w ?? ''}x${parsed.h ?? ''}`}
      />
    );
  }
  if (/^(https?:\/\/|data:image\/)/i.test(url.trim())) {
    return <RemoteImage alt={alt} url={url.trim()} />;
  }
  return (
    <View style={styles.placeholder}>
      <AltText alt={alt} />
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  placeholder: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginVertical: 4,
    maxWidth: MAX_WIDTH + 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  statusText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  altText: {
    color: colors.faint,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  errorText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.accentSoft,
    borderRadius: radius.pill,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  retryText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
});
};
