// Runs Vessel's trusted builder for one extension and checks that it produced output.
// Usage: node scripts/builder.mjs [--vessel-root <path>] digest|inspect <extension-dir>
//        node scripts/builder.mjs [--vessel-root <path>] pack <extension-dir> <new-output.vesselhq>
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { parseArgs, resolveVesselRoot } from './lib/vessel.mjs';

const { vesselRoot: flag, rest } = parseArgs();
const [command, ...args] = rest;
const arity = { digest: 1, inspect: 1, pack: 2 };
if (!(command in arity) || args.length !== arity[command]) {
  console.error('Usage: node scripts/builder.mjs [--vessel-root <path>] digest|inspect <extension-dir> | pack <extension-dir> <new-output.vesselhq>');
  process.exit(2);
}
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const vesselRoot = resolveVesselRoot(flag);
const result = spawnSync(process.execPath, [path.join(vesselRoot, 'scripts/native-extensions/builder.mjs'), command, ...args.map((arg) => path.resolve(arg))], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
process.stdout.write(result.stdout ?? '');
if (result.status !== 0) process.exit(result.status ?? 1);
// The Vessel CLI has exited 0 without doing anything before; never trust the status alone.
const output = (result.stdout ?? '').trim();
if (command === 'digest' && !/^sha256:[0-9a-f]{64}$/.test(output)) fail('The builder printed no package digest');
if (command === 'inspect' || command === 'pack') {
  let report;
  try {
    report = JSON.parse(output);
  } catch {
    fail(`The builder printed no ${command} report`);
  }
  if (!/^sha256:[0-9a-f]{64}$/.test(report?.packageDigest ?? report?.manifest?.packageDigest ?? '')) fail(`The builder ${command} report has no package digest`);
}
if (command === 'pack') {
  const archive = path.resolve(args[1]);
  if (!existsSync(archive) || statSync(archive).size === 0) fail(`The builder did not write ${archive}`);
}
