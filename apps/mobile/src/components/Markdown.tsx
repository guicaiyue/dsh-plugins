import {
  NavigationContext,
  type NavigationProp,
} from '@react-navigation/native';
import React from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  parseInline,
  parseMarkdown,
  type InlineToken,
  type MarkdownBlock,
} from '../core/markdown';
import {
  resolveMarkdownLink,
  type MarkdownLinkPolicy,
} from '../core/previewClient';
import type { RootStackParamList } from '../navigation/types';
import { useThemedStyles, type AppTheme } from '../theme';
import { LocalImage } from './LocalImage';

type MarkdownStyles = ReturnType<typeof createStyles>;
type LinkPressHandler = (url: string) => void;

function renderInlineTokens(
  tokens: InlineToken[],
  keyPrefix: string,
  styles: MarkdownStyles,
  onLinkPress: LinkPressHandler,
  textStyle?: object,
): React.ReactNode[] {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    if (token.type === 'text') {
      return (
        <Text key={key} style={textStyle}>
          {token.text}
        </Text>
      );
    }
    if (token.type === 'code') {
      return (
        <Text key={key} style={styles.inlineCode}>
          {token.text}
        </Text>
      );
    }
    if (token.type === 'link') {
      return (
        <Text
          key={key}
          style={styles.link}
          onPress={() => {
            onLinkPress(token.url);
          }}
        >
          {token.text}
        </Text>
      );
    }
    if (token.type === 'image') {
      // 嵌套在粗体/斜体里的图片无法在 Text 内放 View/Image：退化为 alt 文本。
      // 段落与列表项的顶层图片由 renderInlineWithImages 拆出来单独渲染。
      return (
        <Text key={key} style={textStyle}>
          {token.alt || token.url}
        </Text>
      );
    }
    const style =
      token.type === 'bold'
        ? styles.bold
        : token.type === 'italic'
          ? styles.italic
          : styles.strike;
    return (
      <Text key={key} style={[style, textStyle]}>
        {renderInlineTokens(token.children, key, styles, onLinkPress, textStyle)}
      </Text>
    );
  });
}

function renderInline(
  text: string,
  prefix: string,
  styles: MarkdownStyles,
  onLinkPress: LinkPressHandler,
  textStyle?: object,
) {
  return renderInlineTokens(
    parseInline(text),
    prefix,
    styles,
    onLinkPress,
    textStyle,
  );
}

type InlinePart =
  | { kind: 'text'; tokens: InlineToken[] }
  | { kind: 'image'; alt: string; url: string };

function splitInlineParts(tokens: InlineToken[]): InlinePart[] {
  const parts: InlinePart[] = [];
  let buffer: InlineToken[] = [];
  const flush = () => {
    if (buffer.length > 0) {
      parts.push({ kind: 'text', tokens: buffer });
      buffer = [];
    }
  };
  for (const token of tokens) {
    if (token.type === 'image') {
      flush();
      parts.push({ kind: 'image', alt: token.alt, url: token.url });
    } else {
      buffer.push(token);
    }
  }
  flush();
  return parts;
}

function hasImageToken(tokens: InlineToken[]): boolean {
  return tokens.some(token => token.type === 'image');
}

/**
 * 段落 / 列表项的行内内容：没有图片时保持原来的单一 Text；
 * 含图片时拆成文本段与图片段纵向排列，避免 RN Text 内嵌 Image 的尺寸问题。
 */
function renderInlineWithImages(
  tokens: InlineToken[],
  keyPrefix: string,
  styles: MarkdownStyles,
  onLinkPress: LinkPressHandler,
  textStyle: object,
) {
  if (!hasImageToken(tokens)) {
    return (
      <Text style={textStyle} selectable>
        {renderInlineTokens(tokens, keyPrefix, styles, onLinkPress, textStyle)}
      </Text>
    );
  }
  const parts = splitInlineParts(tokens);
  return (
    <View style={styles.inlineFlow}>
      {parts.map((part, index) => {
        const key = `${keyPrefix}-part-${index}`;
        if (part.kind === 'image') {
          return <LocalImage key={key} alt={part.alt} url={part.url} />;
        }
        return (
          <Text key={key} style={textStyle} selectable>
            {renderInlineTokens(part.tokens, key, styles, onLinkPress, textStyle)}
          </Text>
        );
      })}
    </View>
  );
}

function Block({
  block,
  index,
  onLinkPress,
}: {
  block: MarkdownBlock;
  index: number;
  onLinkPress: LinkPressHandler;
}) {
  const styles = useThemedStyles(createStyles);

  if (block.type === 'code') {
    return (
      <View style={styles.codeBlock}>
        {block.language ? (
          <Text style={styles.codeLanguage}>{block.language}</Text>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Text style={styles.codeText} selectable>
            {block.text}
          </Text>
        </ScrollView>
      </View>
    );
  }
  if (block.type === 'heading') {
    const headingStyle =
      block.level <= 1
        ? styles.h1
        : block.level === 2
          ? styles.h2
          : styles.h3;
    return (
      <Text style={[styles.block, headingStyle]} selectable>
        {renderInline(block.text, `h${index}`, styles, onLinkPress)}
      </Text>
    );
  }
  if (block.type === 'quote') {
    return (
      <View style={[styles.block, styles.quote]}>
        <Text style={styles.quoteText} selectable>
          {renderInline(
            block.text,
            `q${index}`,
            styles,
            onLinkPress,
            styles.quoteText,
          )}
        </Text>
      </View>
    );
  }
  if (block.type === 'list') {
    return (
      <View style={[styles.block, styles.list]}>
        {block.items.map((item, itemIndex) => {
          const tokens = parseInline(item);
          return (
            <View key={`list-${index}-${itemIndex}`} style={styles.listItem}>
              <Text style={styles.listMarker}>
                {block.ordered ? `${block.start + itemIndex}.` : '•'}
              </Text>
              {hasImageToken(tokens) ? (
                <View style={styles.listTextFlow}>
                  {renderInlineWithImages(
                    tokens,
                    `l${index}-${itemIndex}`,
                    styles,
                    onLinkPress,
                    styles.listTextInline,
                  )}
                </View>
              ) : (
                <Text style={styles.listText} selectable>
                  {renderInlineTokens(
                    tokens,
                    `l${index}-${itemIndex}`,
                    styles,
                    onLinkPress,
                  )}
                </Text>
              )}
            </View>
          );
        })}
      </View>
    );
  }
  if (block.type === 'hr') {
    return <View style={[styles.block, styles.hr]} />;
  }
  const paragraphTokens = parseInline(block.text);
  if (hasImageToken(paragraphTokens)) {
    return (
      <View style={styles.block}>
        {renderInlineWithImages(
          paragraphTokens,
          `p${index}`,
          styles,
          onLinkPress,
          styles.paragraph,
        )}
      </View>
    );
  }
  return (
    <Text style={[styles.block, styles.paragraph]} selectable>
      {renderInlineTokens(paragraphTokens, `p${index}`, styles, onLinkPress)}
    </Text>
  );
}

export const Markdown = React.memo(function Markdown({
  text,
  linkPolicy,
}: {
  text: string;
  /** 覆盖全局 Markdown 链接策略：默认 local-in-app（本机/私网进内置浏览器）。 */
  linkPolicy?: MarkdownLinkPolicy;
}) {
  const blocks = React.useMemo(() => parseMarkdown(text), [text]);
  const navigation = React.useContext(NavigationContext) as
    | NavigationProp<RootStackParamList>
    | undefined;
  const onLinkPress = React.useCallback(
    (url: string) => {
      const decision = resolveMarkdownLink(url, linkPolicy);
      if (decision.action === 'block') return;
      if (
        decision.action === 'in-app' &&
        navigation &&
        typeof navigation.navigate === 'function'
      ) {
        navigation.navigate('Browser', {
          url: decision.url,
          mode: decision.mode ?? 'preview',
        });
        return;
      }
      // 公网链接或没有导航上下文（如独立渲染）时保持系统浏览器。
      void Linking.openURL(decision.url).catch(() => undefined);
    },
    [linkPolicy, navigation],
  );
  if (blocks.length === 0) {
    return null;
  }
  return (
    <View>
      {blocks.map((block, index) => (
        <Block
          key={`md-${index}`}
          block={block}
          index={index}
          onLinkPress={onLinkPress}
        />
      ))}
    </View>
  );
});

const mono = 'monospace';

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  block: {
    marginBottom: 6,
  },
  paragraph: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 21,
  },
  h1: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '800',
    lineHeight: 25,
    marginTop: 4,
  },
  h2: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
    marginTop: 3,
  },
  h3: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
    marginTop: 2,
  },
  bold: {
    fontWeight: '700',
  },
  italic: {
    fontStyle: 'italic',
  },
  strike: {
    textDecorationLine: 'line-through',
    color: colors.muted,
  },
  inlineCode: {
    backgroundColor: colors.surfaceAlt,
    color: colors.warning,
    fontFamily: mono,
    fontSize: 12.5,
  },
  link: {
    color: colors.accent,
    textDecorationLine: 'underline',
  },
  codeBlock: {
    backgroundColor: theme.mode === 'dark' ? '#0D1420' : colors.surfaceAlt,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginBottom: 8,
    marginTop: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  codeLanguage: {
    color: colors.faint,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  codeText: {
    color: colors.text,
    fontFamily: mono,
    fontSize: 12,
    lineHeight: 18,
  },
  quote: {
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    paddingLeft: 9,
    paddingVertical: 1,
  },
  quoteText: {
    color: colors.muted,
    fontSize: 13.5,
    lineHeight: 20,
  },
  list: {
    gap: 3,
  },
  listItem: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 6,
  },
  listMarker: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
    minWidth: 16,
  },
  listText: {
    color: colors.text,
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  listTextFlow: {
    flex: 1,
    gap: 2,
  },
  listTextInline: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  inlineFlow: {
    alignItems: 'flex-start',
    gap: 2,
  },
  hr: {
    backgroundColor: colors.border,
    height: StyleSheet.hairlineWidth,
    marginVertical: 8,
  },
});
};
