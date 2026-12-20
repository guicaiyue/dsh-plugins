jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store[key] ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
      removeItem: jest.fn(async (key: string) => {
        delete store[key];
      }),
    },
  };
});

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/tmp/cache', DocumentDir: '/tmp/docs' },
      writeFile: jest.fn(async () => 0),
      appendFile: jest.fn(async () => 0),
      unlink: jest.fn(async () => undefined),
      readFile: jest.fn(async () => ''),
      cp: jest.fn(async () => undefined),
      exists: jest.fn(async () => true),
    },
    media: { copyToMediaStore: jest.fn(async () => 'content://downloads/file') },
    android: { actionViewIntent: jest.fn(async () => undefined) },
    ios: { presentOpenInMenu: jest.fn(async () => undefined) },
  },
}));

jest.mock('react-native-pdf', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: () => React.createElement('div', { 'data-testid': 'mock-pdf' }),
  };
});

jest.mock('react-native-video', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props: { testID?: string; paused?: boolean }) =>
      React.createElement('video', {
        'data-testid': props.testID ?? 'mock-video',
        'data-paused': String(Boolean(props.paused)),
      }),
  };
});

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useRoute: () => ({
      params:
        (globalThis as { __fileViewerParams?: Record<string, unknown> })
          .__fileViewerParams ?? {},
    }),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../src/components/ui', () => {
  const React = require('react');
  return {
    PrimaryButton: ({ label }: { label: string }) =>
      React.createElement('button', null, label),
    GhostButton: ({ label }: { label: string }) =>
      React.createElement('button', null, label),
    Badge: ({ label }: { label: string }) => React.createElement('span', null, label),
  };
});

jest.mock('../src/state/AppContext', () => ({
  useApp: () => ({
    client:
      (globalThis as { __fileViewerClient?: unknown }).__fileViewerClient ?? null,
  }),
}));

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  classifyOpenError,
  detectMediaKind,
  openErrorMessage,
} from '../src/screens/components/fileHelpers';
import { DelimitedPreview } from '../src/screens/components/fileViewer/DelimitedPreview';
import { DownloadProgressBar } from '../src/screens/components/fileViewer/DownloadProgressBar';
import {
  extractMediaError,
  formatPlaybackTime,
  parseDelimitedText,
} from '../src/screens/components/fileViewer/fileViewerModel';
import { MediaPlayer } from '../src/screens/components/fileViewer/MediaPlayer';
import { PdfViewer } from '../src/screens/components/fileViewer/PdfViewer';
import { FileViewerScreen } from '../src/screens/FileViewerScreen';
import { I18nProvider, translate } from '../src/i18n';
import { ThemeProvider } from '../src/theme';

const zhT = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
  translate('zh-CN', key, params);

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(
    <ThemeProvider>
      <I18nProvider>{element}</I18nProvider>
    </ThemeProvider>,
  );
}

function setViewerParams(params: Record<string, unknown>, client: unknown = null) {
  (globalThis as { __fileViewerParams?: Record<string, unknown> }).__fileViewerParams =
    params;
  (globalThis as { __fileViewerClient?: unknown }).__fileViewerClient = client;
}

afterEach(() => {
  setViewerParams({}, null);
});

describe('file viewer model helpers', () => {
  test('detectMediaKind routes pdf, media, office, spreadsheet, image, text, archive, binary', () => {
    expect(detectMediaKind('report.pdf', undefined)).toBe('pdf');
    expect(detectMediaKind('clip.mp4', undefined)).toBe('video');
    expect(detectMediaKind('song.mp3', undefined)).toBe('audio');
    expect(detectMediaKind('doc.docx', undefined)).toBe('office');
    expect(detectMediaKind('sheet.xlsx', undefined)).toBe('office');
    expect(detectMediaKind('slides.odp', undefined)).toBe('office');
    expect(detectMediaKind('data.csv', undefined)).toBe('spreadsheet');
    expect(detectMediaKind('data.tsv', undefined)).toBe('spreadsheet');
    expect(detectMediaKind('photo.png', undefined)).toBe('image');
    expect(detectMediaKind('notes.md', undefined)).toBe('text');
    expect(detectMediaKind('icon.svg', undefined)).toBe('text');
    expect(detectMediaKind('bundle.zip', undefined)).toBe('archive');
    expect(detectMediaKind('blob.bin', undefined)).toBe('binary');
    expect(detectMediaKind('unknown', 'application/pdf')).toBe('pdf');
  });

  test('parseDelimitedText handles quotes, CRLF and row/column limits', () => {
    const parsed = parseDelimitedText(
      'name,note\r\n"Smith, J","say ""hi"""\r\n1,2\r\n',
      ',',
    );
    expect(parsed.rows).toEqual([
      ['name', 'note'],
      ['Smith, J', 'say "hi"'],
      ['1', '2'],
    ]);
    expect(parsed.totalRows).toBe(3);
    expect(parsed.truncatedRows).toBe(false);
    expect(parsed.truncatedCols).toBe(false);

    const limited = parseDelimitedText('a\tb\tc\n1\t2\t3\n4\t5\t6\n', '\t', {
      maxRows: 2,
      maxCols: 2,
    });
    expect(limited.rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(limited.truncatedRows).toBe(true);
    expect(limited.truncatedCols).toBe(true);
    expect(limited.totalRows).toBe(3);
  });

  test('formatPlaybackTime formats seconds and rejects invalid values', () => {
    expect(formatPlaybackTime(0)).toBe('00:00');
    expect(formatPlaybackTime(65)).toBe('01:05');
    expect(formatPlaybackTime(3661)).toBe('1:01:01');
    expect(formatPlaybackTime(undefined)).toBe('--:--');
    expect(formatPlaybackTime(-1)).toBe('--:--');
    expect(formatPlaybackTime(Number.NaN)).toBe('--:--');
  });

  test('extractMediaError reads nested video error payloads', () => {
    expect(
      extractMediaError({ error: { errorString: 'decoder failed' } }),
    ).toBe('decoder failed');
    expect(
      extractMediaError({ error: { localizedDescription: 'cannot play' } }),
    ).toBe('cannot play');
    expect(extractMediaError(new Error('boom'))).toBe('boom');
    expect(extractMediaError('plain')).toBe('plain');
    expect(extractMediaError(null)).toBe('playback error');
  });

  test('classifyOpenError and openErrorMessage explain missing viewers', () => {
    expect(classifyOpenError({ code: 'E_NO_VIEWER', message: 'x' })).toBe('no-viewer');
    expect(classifyOpenError({ code: 'E_UNSUPPORTED', message: 'x' })).toBe('unsupported');
    expect(classifyOpenError(new Error('No Activity found to handle Intent'))).toBe(
      'no-viewer',
    );
    expect(classifyOpenError(new Error('something else'))).toBe('failed');
    expect(openErrorMessage({ code: 'E_NO_VIEWER', message: 'x' }, zhT)).toBe(
      zhT('files.open.noViewer'),
    );
    expect(openErrorMessage({ code: 'E_UNSUPPORTED', message: 'x' }, zhT)).toBe(
      zhT('files.open.unsupported'),
    );
  });
});

describe('file viewer components (SSR)', () => {
  test('DownloadProgressBar shows percent, bytes and cancel button', () => {
    const html = render(
      <DownloadProgressBar fileName="demo.bin" bytes={50} total={100} onCancel={() => {}} />,
    );
    expect(html).toContain(zhT('files.download.progress', { name: 'demo.bin' }));
    expect(html).toContain('50%');
    expect(html).toContain('50 B / 100 B');
    expect(html).toContain(zhT('files.download.cancel'));

    const unknownTotal = render(
      <DownloadProgressBar fileName="demo.bin" bytes={2048} />,
    );
    expect(unknownTotal).toContain('2.0 KB');
    expect(unknownTotal).not.toContain('50%');
  });

  test('DelimitedPreview renders read-only table and empty state', () => {
    const html = render(<DelimitedPreview text={'name,size\na,1\n'} delimiter="," />);
    expect(html).toContain('name');
    expect(html).toContain('size');
    expect(html).toContain('a');
    expect(html).toContain('1');
    expect(render(<DelimitedPreview text="" delimiter="," />)).toContain(
      zhT('files.viewer.tableEmpty'),
    );
  });

  test('MediaPlayer renders play control, progress and audio card', () => {
    const videoHtml = render(
      <MediaPlayer uri="file:///tmp/cache/clip.mp4" kind="video" title="clip.mp4" />,
    );
    expect(videoHtml).toContain('data-testid="file-viewer-video"');
    expect(videoHtml).toContain('data-paused="true"');
    expect(videoHtml).toContain(zhT('files.viewer.play'));
    expect(videoHtml).toContain('00:00 / 00:00');

    const audioHtml = render(
      <MediaPlayer uri="file:///tmp/cache/song.mp3" kind="audio" title="song.mp3" />,
    );
    expect(audioHtml).toContain('data-testid="file-viewer-audio"');
    expect(audioHtml).toContain('song.mp3');
  });

  test('PdfViewer mounts react-native-pdf with loading hint', () => {
    const html = render(<PdfViewer uri="file:///tmp/cache/report.pdf" />);
    expect(html).toContain('data-testid="mock-pdf"');
    expect(html).toContain(zhT('files.viewer.pdfProgress', { percent: 0 }));
  });
});

describe('FileViewerScreen (SSR)', () => {
  test('renders PDF viewer for a direct file uri', () => {
    setViewerParams({
      uri: 'file:///tmp/cache/demo.pdf',
      name: 'demo.pdf',
      mimeType: 'application/pdf',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.title'));
    expect(html).toContain('demo.pdf');
    expect(html).toContain('data-testid="mock-pdf"');
    expect(html).toContain(zhT('files.share.file'));
    expect(html).toContain(zhT('files.viewer.save'));
    expect(html).toContain(zhT('files.open.system'));
  });

  test('renders media player for a direct video uri', () => {
    setViewerParams({
      uri: 'file:///tmp/cache/clip.mp4',
      name: 'clip.mp4',
      mimeType: 'video/mp4',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain('data-testid="file-viewer-video"');
    expect(html).toContain(zhT('files.viewer.play'));
  });

  test('renders Office fallback card with system viewer hint', () => {
    setViewerParams({
      uri: 'file:///tmp/cache/report.docx',
      name: 'report.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.officeTitle'));
    expect(html).toContain(zhT('files.viewer.officeHint'));
    expect(html).toContain(zhT('files.open.system'));
  });

  test('renders archive hint for zip files', () => {
    setViewerParams({
      uri: 'file:///tmp/cache/bundle.zip',
      name: 'bundle.zip',
      mimeType: 'application/zip',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.archiveHint'));
  });

  test('shows no-host error when opening a host path without a client', () => {
    setViewerParams({
      path: '/mock/workspace/report.pdf',
      name: 'report.pdf',
      mimeType: 'application/pdf',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.noClient'));
    expect(html).toContain(zhT('common.retry'));
  });

  test('shows streaming download progress state while preparing a host path', () => {
    setViewerParams(
      {
        sessionId: 's-1',
        path: '/mock/workspace/report.pdf',
        name: 'report.pdf',
        mimeType: 'application/pdf',
      },
      { fileRead: jest.fn(), sessionFile: jest.fn() },
    );
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.loading'));
    expect(html).toContain(zhT('files.download.progress', { name: 'report.pdf' }));
    expect(html).toContain(zhT('files.download.cancel'));
  });

  test('supports fullscreen toggle label in the header', () => {
    setViewerParams({
      uri: 'file:///tmp/cache/demo.pdf',
      name: 'demo.pdf',
      mimeType: 'application/pdf',
    });
    const html = render(<FileViewerScreen />);
    expect(html).toContain(zhT('files.viewer.fullscreen'));
  });
});
