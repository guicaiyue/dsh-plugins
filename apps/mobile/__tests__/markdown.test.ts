import { parseInline, parseMarkdown } from '../src/core/markdown';

describe('markdown parser', () => {
  test('parses headings, paragraphs, lists and code fences', () => {
    const blocks = parseMarkdown(
      [
        '# 标题',
        '',
        '第一段，包含 **粗体** 与 `code`。',
        '',
        '- 项目一',
        '- 项目二',
        '',
        '3. 第三',
        '4. 第四',
        '',
        '```ts',
        'const x = 1;',
        '```',
        '',
        '> 引用内容',
        '',
        '---',
      ].join('\n'),
    );
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, text: '标题' });
    expect(blocks[1]).toEqual({
      type: 'paragraph',
      text: '第一段，包含 **粗体** 与 `code`。',
    });
    expect(blocks[2]).toEqual({
      type: 'list',
      ordered: false,
      start: 1,
      items: ['项目一', '项目二'],
    });
    expect(blocks[3]).toEqual({
      type: 'list',
      ordered: true,
      start: 3,
      items: ['第三', '第四'],
    });
    expect(blocks[4]).toEqual({
      type: 'code',
      language: 'ts',
      text: 'const x = 1;',
    });
    expect(blocks[5]).toEqual({ type: 'quote', text: '引用内容' });
    expect(blocks[6]).toEqual({ type: 'hr' });
  });

  test('parses inline emphasis, code and links', () => {
    const tokens = parseInline(
      '看 [文档](https://example.com/a) 和 **重点** 以及 *斜体* 与 ~~删除~~ `x=1`',
    );
    expect(tokens.some(token => token.type === 'link' && token.url === 'https://example.com/a')).toBe(true);
    const bold = tokens.find(token => token.type === 'bold');
    expect(bold && bold.type === 'bold' && bold.children[0]).toEqual({
      type: 'text',
      text: '重点',
    });
    expect(tokens.some(token => token.type === 'italic')).toBe(true);
    const strike = tokens.find(token => token.type === 'strike');
    expect(strike && strike.type === 'strike' && strike.children[0]).toEqual({
      type: 'text',
      text: '删除',
    });
    expect(tokens.some(token => token.type === 'code' && token.text === 'x=1')).toBe(true);
  });

  test('keeps underscore italics intact around words', () => {
    const tokens = parseInline('hello_world and _emph_');
    const italic = tokens.find(token => token.type === 'italic');
    expect(italic && italic.type === 'italic' && italic.children[0]).toEqual({
      type: 'text',
      text: 'emph',
    });
    expect(tokens.some(token => token.type === 'text' && token.text.includes('hello_world'))).toBe(true);
  });

  test('unclosed fence becomes code block to end', () => {
    const blocks = parseMarkdown('before\n```\nline1\nline2');
    expect(blocks[0]).toEqual({ type: 'paragraph', text: 'before' });
    expect(blocks[1]).toEqual({
      type: 'code',
      language: '',
      text: 'line1\nline2',
    });
  });

  test('parses local image syntax into an image token between text runs', () => {
    const tokens = parseInline(
      '前文 ![alt](dsh-local-image:img-mock-1?w=120&h=80) 后文',
    );
    expect(tokens).toEqual([
      { type: 'text', text: '前文 ' },
      {
        type: 'image',
        alt: 'alt',
        url: 'dsh-local-image:img-mock-1?w=120&h=80',
      },
      { type: 'text', text: ' 后文' },
    ]);
  });

  test('parses http(s), empty alt and angle-bracketed image urls', () => {
    const httpTokens = parseInline('![示例](https://example.com/a.png)');
    expect(httpTokens).toEqual([
      {
        type: 'image',
        alt: '示例',
        url: 'https://example.com/a.png',
      },
    ]);
    const emptyAlt = parseInline('![](dsh-local-image:img-mock-1)');
    expect(emptyAlt).toEqual([
      { type: 'image', alt: '', url: 'dsh-local-image:img-mock-1' },
    ]);
    const bracketed = parseInline('![图](<dsh-local-image:img-1?w=1&h=2>)');
    expect(bracketed).toEqual([
      { type: 'image', alt: '图', url: 'dsh-local-image:img-1?w=1&h=2' },
    ]);
  });

  test('image syntax takes precedence over link and keeps links intact', () => {
    const tokens = parseInline(
      '![图](dsh-local-image:img-mock-1?w=120&h=80) 和 [链接](https://example.com/a)',
    );
    expect(tokens[0]).toEqual({
      type: 'image',
      alt: '图',
      url: 'dsh-local-image:img-mock-1?w=120&h=80',
    });
    expect(
      tokens.some(
        token =>
          token.type === 'link' &&
          token.text === '链接' &&
          token.url === 'https://example.com/a',
      ),
    ).toBe(true);
  });

  test('does not parse image syntax inside inline code', () => {
    const tokens = parseInline(
      '文字 `![alt](dsh-local-image:img-mock-1?w=1&h=2)` 结束',
    );
    expect(tokens.some(token => token.type === 'image')).toBe(false);
    expect(
      tokens.some(
        token =>
          token.type === 'code' &&
          token.text === '![alt](dsh-local-image:img-mock-1?w=1&h=2)',
      ),
    ).toBe(true);
  });

  test('paragraph with an image keeps surrounding text in one paragraph block', () => {
    const blocks = parseMarkdown(
      [
        '段落前',
        '![内联图](dsh-local-image:img-mock-1?w=120&h=80)',
        '段落后',
      ].join('\n'),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      text: '段落前\n![内联图](dsh-local-image:img-mock-1?w=120&h=80)\n段落后',
    });
  });
});
