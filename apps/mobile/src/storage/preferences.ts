/**
 * App 级偏好（主题模式与界面语言）的本地持久化。
 *
 * 统一存放在一个 key `dsh.mobile.preferences.v1` 中：
 * `{ version: 1, themeMode: 'system' | 'light' | 'dark', locale: 'zh-CN' | 'en' }`。
 *
 * 读取容错（坏 JSON / 非法字段回退默认值，读取异常返回默认值，不阻塞启动）；
 * 写入异常向上抛，由调用方（设置页等）提示保存失败。
 * 多个偏好写入通过模块级队列串行化，避免主题与语言同时切换时互相覆盖。
 */

/**
 * 惰性加载 AsyncStorage：避免仅导入 `src/theme` / `src/i18n`（它们会间接引入
 * 本模块的类型与 Provider）时在模块加载期就拉起 AsyncStorage 原生包。
 * 运行时由 Metro 解析字面量 require；Jest 中走 jest.mock 的同一模块实例。
 */
interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

declare const require: (moduleName: string) => unknown;

let cachedStorage: AsyncStorageLike | null = null;

function getAsyncStorage(): AsyncStorageLike {
  if (!cachedStorage) {
    const loaded = require('@react-native-async-storage/async-storage') as
      | { default?: AsyncStorageLike }
      | AsyncStorageLike;
    const candidate =
      (loaded as { default?: AsyncStorageLike }).default ??
      (loaded as AsyncStorageLike);
    cachedStorage = candidate;
  }
  return cachedStorage;
}

export const PREFERENCES_KEY = 'dsh.mobile.preferences.v1';

export type ThemeMode = 'system' | 'light' | 'dark';
export type Locale = 'zh-CN' | 'en';

export interface AppPreferences {
  version: 1;
  themeMode: ThemeMode;
  locale: Locale;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  version: 1,
  themeMode: 'system',
  locale: 'zh-CN',
};

const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];
const LOCALES: readonly Locale[] = ['zh-CN', 'en'];

export function isThemeMode(value: unknown): value is ThemeMode {
  return (
    typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value)
  );
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** 容错解析持久化字符串；缺字段或非法值逐项回退默认值。 */
export function parsePreferences(raw: string | null | undefined): AppPreferences {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ...DEFAULT_PREFERENCES };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ...DEFAULT_PREFERENCES };
  }
  const record = data as Record<string, unknown>;
  return {
    version: 1,
    themeMode: isThemeMode(record.themeMode)
      ? record.themeMode
      : DEFAULT_PREFERENCES.themeMode,
    locale: isLocale(record.locale) ? record.locale : DEFAULT_PREFERENCES.locale,
  };
}

/** 读取偏好；读取失败按默认偏好兜底，不向上抛。 */
export async function readPreferences(): Promise<AppPreferences> {
  try {
    const raw = await getAsyncStorage().getItem(PREFERENCES_KEY);
    return parsePreferences(raw);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/** 写入偏好；写入异常向上抛。 */
export async function writePreferences(prefs: AppPreferences): Promise<void> {
  const normalized: AppPreferences = {
    version: 1,
    themeMode: isThemeMode(prefs.themeMode)
      ? prefs.themeMode
      : DEFAULT_PREFERENCES.themeMode,
    locale: isLocale(prefs.locale) ? prefs.locale : DEFAULT_PREFERENCES.locale,
  };
  await getAsyncStorage().setItem(PREFERENCES_KEY, JSON.stringify(normalized));
}

let writeQueue: Promise<void> = Promise.resolve();

export type PreferencesPatch = Partial<Pick<AppPreferences, 'themeMode' | 'locale'>>;

/**
 * 读取最新偏好、合并 patch 后写回。写入串行化，返回合并后的完整偏好。
 * 写入异常向上抛；队列在失败后仍可继续使用。
 */
export function updatePreferences(patch: PreferencesPatch): Promise<AppPreferences> {
  const run = async (): Promise<AppPreferences> => {
    const current = await readPreferences();
    const next: AppPreferences = {
      version: 1,
      themeMode: isThemeMode(patch.themeMode)
        ? patch.themeMode
        : current.themeMode,
      locale: isLocale(patch.locale) ? patch.locale : current.locale,
    };
    await writePreferences(next);
    return next;
  };
  const task = writeQueue.then(run, run);
  writeQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export async function setThemeModePreference(
  themeMode: ThemeMode,
): Promise<AppPreferences> {
  return updatePreferences({ themeMode });
}

export async function setLocalePreference(
  locale: Locale,
): Promise<AppPreferences> {
  return updatePreferences({ locale });
}
