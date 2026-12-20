import {
  MAX_MODEL_OPTION_CHOICES,
  MAX_MODEL_OPTION_CHOICE_DESCRIPTION,
  MAX_MODEL_OPTION_CHOICE_NAME,
  MAX_MODEL_OPTION_ID,
  MAX_MODEL_OPTION_ROWS,
  MAX_MODEL_OPTION_TITLE,
  MAX_MODEL_OPTION_VALUE,
  findModelOption,
  optionChoice,
  optionSummary,
  parseModelOptions,
} from '../src/core/modelOptions';

describe('modelOptions parseModelOptions', () => {
  test('非数组输入返回空数组', () => {
    expect(parseModelOptions(null)).toEqual([]);
    expect(parseModelOptions(undefined)).toEqual([]);
    expect(parseModelOptions('speed')).toEqual([]);
    expect(parseModelOptions({ id: 'speed' })).toEqual([]);
    expect(parseModelOptions(42)).toEqual([]);
  });

  test('丢弃非对象与缺字段的行，保留顺序', () => {
    const raw = [
      null,
      'row',
      [],
      { id: 'speed', title: '速度', value: 'standard' },
      { title: '速度', value: 'standard', choices: [] },
      { id: 'speed', title: '速度', value: 'standard', choices: 'standard' },
      {
        id: 'verbosity',
        title: '输出详略',
        value: 'default',
        choices: [
          { id: 'default', name: '模型默认' },
          { id: 'low', name: '简洁', description: '更短、更直接' },
        ],
      },
      { id: 'speed', title: '速度', value: 'fast', choices: [] },
    ];
    const rows = parseModelOptions(raw);
    expect(rows.map(row => row.id)).toEqual(['verbosity', 'speed']);
    expect(rows[0]).toEqual({
      id: 'verbosity',
      title: '输出详略',
      value: 'default',
      choices: [
        { id: 'default', name: '模型默认' },
        { id: 'low', name: '简洁', description: '更短、更直接' },
      ],
    });
    expect(rows[1].value).toBe('fast');
  });

  test('choices 逐项过滤：缺 id/name、非字符串 description 被丢弃或忽略', () => {
    const rows = parseModelOptions([
      {
        id: 'speed',
        title: '速度',
        value: 'standard',
        choices: [
          null,
          'fast',
          { id: 'standard' },
          { name: '高速' },
          { id: 1, name: '高速' },
          { id: 'fast', name: 2 },
          { id: 'standard', name: '标准', description: 123 },
          { id: 'fast', name: '高速', description: '优先处理' },
        ],
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].choices).toEqual([
      { id: 'standard', name: '标准' },
      { id: 'fast', name: '高速', description: '优先处理' },
    ]);
  });

  test('截断 id/title/value 与 choice 名称、描述', () => {
    const longId = 'i'.repeat(MAX_MODEL_OPTION_ID + 50);
    const longTitle = 't'.repeat(MAX_MODEL_OPTION_TITLE + 50);
    const longValue = 'v'.repeat(MAX_MODEL_OPTION_VALUE + 50);
    const longChoiceId = 'c'.repeat(MAX_MODEL_OPTION_ID + 50);
    const longChoiceName = 'n'.repeat(MAX_MODEL_OPTION_CHOICE_NAME + 50);
    const longDescription =
      'd'.repeat(MAX_MODEL_OPTION_CHOICE_DESCRIPTION + 50);
    const rows = parseModelOptions([
      {
        id: longId,
        title: longTitle,
        value: longValue,
        choices: [
          {
            id: longChoiceId,
            name: longChoiceName,
            description: longDescription,
          },
        ],
      },
    ]);
    expect(rows[0].id).toBe('i'.repeat(MAX_MODEL_OPTION_ID));
    expect(rows[0].title).toBe('t'.repeat(MAX_MODEL_OPTION_TITLE));
    expect(rows[0].value).toBe('v'.repeat(MAX_MODEL_OPTION_VALUE));
    expect(rows[0].choices[0].id).toBe('c'.repeat(MAX_MODEL_OPTION_ID));
    expect(rows[0].choices[0].name).toBe(
      'n'.repeat(MAX_MODEL_OPTION_CHOICE_NAME),
    );
    expect(rows[0].choices[0].description).toBe(
      'd'.repeat(MAX_MODEL_OPTION_CHOICE_DESCRIPTION),
    );
  });

  test('最多保留 12 行、每行 32 个 choices', () => {
    const rawRows = Array.from(
      { length: MAX_MODEL_OPTION_ROWS + 5 },
      (_row, i) => ({
        id: `row-${i}`,
        title: `行 ${i}`,
        value: 'standard',
        choices: Array.from(
          { length: MAX_MODEL_OPTION_CHOICES + 5 },
          (_choice, j) => ({ id: `choice-${j}`, name: `选项 ${j}` }),
        ),
      }),
    );
    const rows = parseModelOptions(rawRows);
    expect(rows).toHaveLength(MAX_MODEL_OPTION_ROWS);
    expect(rows.map(row => row.id)).toEqual(
      Array.from({ length: MAX_MODEL_OPTION_ROWS }, (_, i) => `row-${i}`),
    );
    expect(rows[0].choices).toHaveLength(MAX_MODEL_OPTION_CHOICES);
    expect(rows[0].choices[MAX_MODEL_OPTION_CHOICES - 1].id).toBe(
      `choice-${MAX_MODEL_OPTION_CHOICES - 1}`,
    );
  });
});

describe('modelOptions find / optionChoice / optionSummary', () => {
  const options = parseModelOptions([
    {
      id: 'speed',
      title: '速度',
      value: 'fast',
      choices: [
        { id: 'standard', name: '标准' },
        { id: 'fast', name: '高速' },
      ],
    },
    {
      id: 'verbosity',
      title: '输出详略',
      value: 'default',
      choices: [
        { id: 'default', name: '模型默认' },
        { id: 'low', name: '简洁' },
      ],
    },
  ]);

  test('findModelOption 命中与未命中', () => {
    expect(findModelOption(options, 'speed')?.title).toBe('速度');
    expect(findModelOption(options, 'missing')).toBeNull();
    expect(findModelOption(undefined, 'speed')).toBeNull();
    expect(findModelOption(null, 'speed')).toBeNull();
  });

  test('optionChoice 命中与未命中', () => {
    expect(optionChoice(options, 'speed', 'fast')).toEqual({
      id: 'fast',
      name: '高速',
    });
    expect(optionChoice(options, 'speed', 'ultrafast')).toBeNull();
    expect(optionChoice(options, 'missing', 'fast')).toBeNull();
    expect(optionChoice(undefined, 'speed', 'fast')).toBeNull();
  });

  test('optionSummary 返回当前项名称，找不到时回退 value', () => {
    expect(optionSummary(options[0])).toBe('高速');
    expect(optionSummary(options[1])).toBe('模型默认');
    expect(
      optionSummary({
        id: 'speed',
        title: '速度',
        value: 'balanced',
        choices: [{ id: 'standard', name: '标准' }],
      }),
    ).toBe('balanced');
    expect(
      optionSummary({
        id: 'speed',
        title: '速度',
        value: 'standard',
        choices: [],
      }),
    ).toBe('standard');
  });
});
