#!/usr/bin/env node
/**
 * emit-runtime-index.mjs — write assets/runtime/index.json.
 *
 * The Android native module picks the runtime target primarily from this file:
 *   { "<abi>": "<target-id>" }
 * e.g. { "x86_64": "android-x86_64-dev", "arm64-v8a": "android-arm64" }
 *
 * Every declared target is listed (built or not): a release build for an
 * unbuilt abi must fail loudly at packaging time instead of silently falling
 * back to another abi. The file is written next to the per-target artifact
 * directories, i.e. <artifacts-root>/<target-id>/../index.json.
 *
 * Usage:
 *   node emit-runtime-index.mjs --engine <engine.json> --out <artifacts-root>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function fail(message) {
  console.error(`emit-runtime-index: error: ${message}`);
  process.exit(1);
}

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const arg = process.argv[i];
  const value = process.argv[i + 1];
  if (!arg?.startsWith('--')) fail(`unexpected argument: ${arg}`);
  if (value === undefined) fail(`${arg} requires a value`);
  args[arg.slice(2)] = value;
}
if (!args.engine || !args.out) fail('--engine and --out are required');

const engine = JSON.parse(readFileSync(resolve(args.engine), 'utf8'));
const targets = Array.isArray(engine.targets) ? engine.targets : [];
if (targets.length === 0) fail('engine.json has no targets[]');

const index = {};
for (const target of targets) {
  if (typeof target.id !== 'string' || typeof target.abi !== 'string') {
    fail('every target needs a string id and abi');
  }
  if (index[target.abi] !== undefined) {
    fail(`abi ${target.abi} is claimed by both ${index[target.abi]} and ${target.id}`);
  }
  index[target.abi] = target.id;
}

const outPath = join(resolve(args.out), 'index.json');
writeFileSync(outPath, `${JSON.stringify(index, null, 2)}\n`);
console.log(
  `emit-runtime-index: wrote ${outPath} ` +
    `(${Object.entries(index).map(([abi, id]) => `${abi}->${id}`).join(', ')})`,
);
