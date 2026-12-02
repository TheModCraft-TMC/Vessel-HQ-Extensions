// Runs Vessel's trusted builder for one extension and checks that it produced output.
// Usage: node scripts/builder.mjs [--vessel-root <path>] digest|inspect <extension-dir>
//        node scripts/builder.mjs [--vessel-root <path>] pack <extension-dir> <new-output.vesselhq>
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const builder = path.join(vesselRoot, 'scripts/native-extensions/builder.mjs');
const [source, destination] = args.map((arg) => path.resolve(arg));
const goSource = path.join(source, 'backend-src');
const temporary = existsSync(path.join(goSource, 'go.mod'))
  ? mkdtempSync(path.join(tmpdir(), 'vessel-extension-backend-'))
  : undefined;
let result;
try {
  if (temporary) prepareBackend();
  result = runBuilder(command, temporary ?? source, ...(destination ? [destination] : []));
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}

function runBuilder(...parameters) {
  return spawnSync(process.execPath, [builder, ...parameters], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

function prepareBackend() {
  const manifestFile = path.join(temporary, 'manifest.json');
  const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
  const entrypoints = Object.entries(manifest.backend?.entrypoints ?? {});
  if (manifest.backend?.type !== 'executable' || entrypoints.length === 0) {
    throw new Error('Go packages require a manifest with Linux executable entrypoints');
  }
  if (manifest.ui) cpSync(path.join(source, 'ui'), path.join(temporary, 'ui'), { recursive: true });
  const go = process.env.VESSEL_GO ?? '';
  if (!path.isAbsolute(go) || !statSync(go).isFile()) {
    throw new Error('Set VESSEL_GO to the absolute path of the Go executable');
  }
  for (const [platform, entry] of entrypoints) {
    if (!['linux-amd64', 'linux-arm64'].includes(platform) || entry !== `backend/${platform}/extension`) {
      throw new Error(`Unsupported Go entrypoint for ${platform}`);
    }
    const output = path.join(temporary, entry);
    mkdirSync(path.dirname(output), { recursive: true });
    const build = spawnSync(go, ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, '.'], {
      cwd: goSource,
      env: { ...process.env, GOWORK: 'off', CGO_ENABLED: '0', GOOS: 'linux', GOARCH: platform.slice(6) },
      stdio: 'inherit',
    });
    if (build.error) throw build.error;
    if (build.status !== 0) throw new Error(`Go build failed for ${platform}`);
  }
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  const digest = runBuilder('digest', temporary);
  manifest.packageDigest = digest.stdout?.trim();
  if (digest.status !== 0 || !/^sha256:[0-9a-f]{64}$/.test(manifest.packageDigest)) {
    throw new Error('The builder did not compute the staged Go package digest');
  }
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}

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
