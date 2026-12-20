const fs = require('node:fs');

const {
  check,
  renderSummary,
  SUMMARY_PATH,
} = require('../scripts/check-parity.cjs');

test('feature parity manifest matches baseline and source evidence', () => {
  const result = check();
  expect(result.errors).toEqual([]);
  expect(result.ok).toBe(true);
  expect(result.summary.items).toBeGreaterThanOrEqual(40);
  expect(result.summary.implemented).toBeGreaterThan(0);
  expect(result.summary.partial).toBeGreaterThan(0);
  expect(result.summary.notImplemented).toBeGreaterThan(0);
  expect(result.summary.sections).toEqual([
    '2.1',
    '2.2',
    '2.3',
    '2.4',
    '2.5',
    '2.6',
    '2.7',
    '2.8',
    '2.9',
    '2.10',
    '2.11',
    '2.12',
    '2.13',
    '2.14',
    '2.15',
    '2.16',
  ]);
});

test('feature parity summary document is up to date', () => {
  const result = check();
  const expected = renderSummary(result);
  expect(fs.readFileSync(SUMMARY_PATH, 'utf8')).toBe(expected);
});
